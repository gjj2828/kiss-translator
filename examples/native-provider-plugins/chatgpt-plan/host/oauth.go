package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
)

const (
	issuer       = "https://auth.openai.com"
	discoveryURL = issuer + "/.well-known/openid-configuration"
	authorizeURL = issuer + "/api/accounts/authorize"
	tokenURL     = issuer + "/api/accounts/oauth/token"
	resource     = "https://api.openai.com/v1"
	callbackPath = "/auth/callback"
	allScopes    = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
	maxProfiles  = 24
)

var clientIDPattern = regexp.MustCompile(`^oaiapp_[A-Za-z0-9_-]{1,180}$`)
var safeCode = regexp.MustCompile(`^[a-zA-Z0-9_.:-]{1,128}$`)

type app struct {
	store stateStore
	http  *http.Client
	open  func(string) error
}

func newApp(store stateStore) *app {
	return &app{store: store, open: openBrowser, http: &http.Client{
		// 授权 HTTP 客户端不跟随重定向，避免凭据发往非预期端点。
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

type tokens struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	IDToken      string `json:"id_token"`
	Type         string `json:"token_type"`
	Scope        string `json:"scope"`
	Expires      int64  `json:"expires_in"`
	Error        string `json:"error"`
}

func hasScope(scopes, scope string) bool {
	for _, s := range strings.Fields(scopes) {
		if s == scope {
			return true
		}
	}
	return false
}

func (a *app) tokenRequest(ctx context.Context, form url.Values) (tokens, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	form.Set("resource", resource)
	response, err := a.request(ctx, http.MethodPost, tokenURL, "application/x-www-form-urlencoded", form.Encode(), "")
	if err != nil {
		return tokens{}, err
	}
	defer response.Body.Close()
	var t tokens
	if response.StatusCode != 200 {
		_ = readJSON(response.Body, &t, 1<<16)
		code := "OAUTH_FAILED"
		switch t.Error {
		case "invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused":
			code = "SESSION_EXPIRED"
		case "invalid_client":
			code = "INVALID_CLIENT"
		}
		return tokens{}, &problem{Code: code, Status: response.StatusCode, RequestID: requestID(response)}
	}
	if err := readJSON(response.Body, &t, 1<<18); err != nil ||
		t.AccessToken == "" || !strings.EqualFold(t.Type, "Bearer") ||
		strings.ContainsAny(t.AccessToken, " \r\n\t") || t.Expires <= 0 || t.Expires > 604800 {
		return tokens{}, fail("OAUTH_INVALID_RESPONSE")
	}
	return t, nil
}

type returnedCode struct{ code, clientID, oauthError string }

func oneValue(q url.Values, key string) string {
	if len(q[key]) != 1 {
		return ""
	}
	return q[key][0]
}

func awaitCallback(ctx context.Context, listen net.Listener, state string, launch func() error) (returnedCode, error) {
	got := make(chan returnedCode, 1)
	received := false
	var guard sync.Mutex
	srv := &http.Server{ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second, IdleTimeout: 5 * time.Second, MaxHeaderBytes: 8192,
		ErrorLog: log.New(io.Discard, "", 0),
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			if r.Method != http.MethodGet || r.Host != listen.Addr().String() || r.URL.EscapedPath() != callbackPath {
				http.NotFound(w, r)
				return
			}
			q, err := url.ParseQuery(r.URL.RawQuery)
			s := oneValue(q, "state")
			iss := oneValue(q, "iss")
			if err != nil || len(q["iss"]) > 1 || (iss != "" && iss != issuer) ||
				subtle.ConstantTimeCompare([]byte(s), []byte(state)) != 1 {
				http.Error(w, "Invalid sign-in callback.", http.StatusBadRequest)
				return
			}
			guard.Lock()
			defer guard.Unlock()
			if received {
				http.Error(w, "Sign-in callback already received.", http.StatusConflict)
				return
			}
			received = true
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = io.WriteString(w, "<!doctype html><html lang=en><meta charset=utf-8><title>KISS ChatGPT Plan Provider</title><h1>Return to KISS ChatGPT Plan Provider</h1><p>Sign-in response received. Check the extension’s settings for the result.</p>")
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}
			got <- returnedCode{oneValue(q, "code"), oneValue(q, "client_id"), oneValue(q, "error")}
		}),
	}
	errs := make(chan error, 1)
	go func() { errs <- srv.Serve(listen) }()
	defer srv.Close()
	// 监听套接字已在 127.0.0.1 上建立；不会启动常驻服务。
	if err := launch(); err != nil {
		return returnedCode{}, fail("BROWSER_OPEN_FAILED")
	}
	select {
	case v := <-got:
		return v, nil
	case <-ctx.Done():
		return returnedCode{}, fail("SIGN_IN_TIMEOUT")
	case <-errs:
		return returnedCode{}, fail("CALLBACK_FAILED")
	}
}

func (a *app) login(ctx context.Context, id string, newPlanConsent bool) (safeState, error) {
	var out safeState
	ctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
	defer cancel()
	var saved profile
	var hostID string
	if err := a.store.withState(ctx, func(s *state) (bool, error) {
		if id != "" {
			p := s.find(id)
			if p == nil {
				return false, fail("ACCOUNT_NOT_FOUND")
			}
			saved = *p
		} else if len(s.Profiles) >= maxProfiles {
			return false, fail("ACCOUNT_LIMIT")
		}
		if s.HostID == "" {
			s.HostID = "urn:kiss-plan-translator:host:" + randomString(24)
			hostID = s.HostID
			return true, nil
		}
		hostID = s.HostID
		return false, nil
	}); err != nil {
		return out, err
	}
	var t tokens
	var client, nonce string
	var err error
	// invalid_grant 消耗掉该 code；只重开一次全新授权，并复用本次已签发的 client ID。
	// 只有最终通过 ID token 校验后才会更改本地注册信息。
	for attempt := 0; attempt < 2; attempt++ {
		previousClient := client
		if previousClient == "" {
			previousClient = saved.ClientID
		}
		t, client, nonce, err = a.loginAttempt(ctx, saved, hostID, previousClient, newPlanConsent)
		if err == nil {
			break
		}
		if problemCode(err) != "SESSION_EXPIRED" || client == "" || attempt != 0 {
			return out, err
		}
	}
	claims, err := a.validateIdentity(ctx, t, client, nonce)
	if err != nil {
		return out, err
	}
	if saved.Subject != "" && saved.Subject != claims.Subject {
		return out, fail("ACCOUNT_MISMATCH")
	}
	err = a.store.withState(ctx, func(s *state) (bool, error) {
		p := s.find(id)
		if id == "" {
			if len(s.Profiles) >= maxProfiles {
				return false, fail("ACCOUNT_LIMIT")
			}
			for _, existing := range s.Profiles {
				if existing.ClientID == client {
					return false, fail("ACCOUNT_MISMATCH")
				}
			}
			s.Profiles = append(s.Profiles, profile{ID: randomString(16)})
			p = &s.Profiles[len(s.Profiles)-1]
		} else if p == nil || p.ClientID != saved.ClientID || p.Generation != saved.Generation {
			return false, fail("ACCOUNT_CHANGED")
		}
		p.ClientID, p.Subject, p.Email = client, claims.Subject, claims.Email
		p.AccessToken, p.RefreshToken, p.IDToken, p.Scope = t.AccessToken, t.RefreshToken, t.IDToken, t.Scope
		p.Generation, p.Expires = randomString(16), time.Now().Add(time.Duration(t.Expires)*time.Second)
		// 未授权套餐时保留登录，但不能发推理；须在本地再次明确授权。
		p.Consented = p.canUsePlan()
		s.ActiveID = p.ID
		out = s.safe()
		return true, nil
	})
	return out, err
}

func (a *app) loginAttempt(ctx context.Context, saved profile, hostID, previousClient string, newPlanConsent bool) (tokens, string, string, error) {
	listen, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return tokens{}, "", "", fail("CALLBACK_FAILED")
	}
	defer listen.Close()
	redirect := "http://" + listen.Addr().String() + callbackPath
	csrf, nonce, verifier := randomString(32), randomString(32), randomString(48)
	digest := sha256.Sum256([]byte(verifier))
	q := url.Values{
		"client_id": {"dynamic_agent_client"}, "agent_name_hint": {appName},
		"ext_agent_host_id": {hostID}, "response_type": {"code"}, "redirect_uri": {redirect},
		"scope": {allScopes}, "resource": {resource}, "state": {csrf}, "nonce": {nonce},
		"code_challenge_method": {"S256"}, "code_challenge": {base64.RawURLEncoding.EncodeToString(digest[:])},
	}
	if previousClient != "" {
		q.Set("client_id", previousClient)
		q.Del("agent_name_hint")
		if saved.IDToken != "" {
			q.Set("id_token_hint", saved.IDToken)
		}
		if saved.Email != "" {
			q.Set("login_hint", saved.Email)
		}
		// 仅用户明确点击“启用套餐”时重取同意，不强制普通登录再次同意。
		if newPlanConsent && !saved.canUsePlan() {
			q.Set("prompt", "consent")
		}
	}
	cb, err := awaitCallback(ctx, listen, csrf, func() error { return a.open(authorizeURL + "?" + q.Encode()) })
	if err != nil {
		return tokens{}, "", "", err
	}
	if cb.oauthError != "" {
		if cb.oauthError == "access_denied" {
			return tokens{}, "", "", fail("CONSENT_DECLINED")
		}
		return tokens{}, "", "", fail("OAUTH_FAILED")
	}
	client := previousClient
	if client == "" {
		client = cb.clientID
	}
	if cb.code == "" || !clientIDPattern.MatchString(client) || (cb.clientID != "" && client != cb.clientID) {
		return tokens{}, "", "", fail("INVALID_CALLBACK")
	}

	t, err := a.tokenRequest(ctx, url.Values{
		"grant_type": {"authorization_code"}, "client_id": {client},
		"code": {cb.code}, "code_verifier": {verifier}, "redirect_uri": {redirect},
	})
	return t, client, nonce, err
}

type identity struct {
	Subject         string
	Email           string `json:"email"`
	AuthorizedParty string `json:"azp"`
}

func (a *app) validateIdentity(ctx context.Context, t tokens, client, nonce string) (identity, error) {
	var claims identity
	if t.IDToken == "" {
		return claims, fail("ID_TOKEN_INVALID")
	}
	verifyCtx, cancel := context.WithTimeout(oidc.ClientContext(ctx, a.http), 15*time.Second)
	defer cancel()
	provider, err := oidc.NewProvider(verifyCtx, issuer)
	if err != nil {
		return claims, fail("OIDC_DISCOVERY_FAILED")
	}
	token, err := provider.VerifierContext(verifyCtx, &oidc.Config{ClientID: client, SupportedSigningAlgs: []string{"RS256"}}).Verify(verifyCtx, t.IDToken)
	if err != nil || token.Subject == "" || token.Nonce != nonce || token.Claims(&claims) != nil ||
		(len(token.Audience) > 1 && claims.AuthorizedParty != client) ||
		(claims.AuthorizedParty != "" && claims.AuthorizedParty != client) {
		return claims, fail("ID_TOKEN_INVALID")
	}
	claims.Subject = token.Subject
	if len(claims.Email) > 320 {
		claims.Email = ""
	}
	return claims, nil
}

func (a *app) authorize(ctx context.Context, forTranslation bool) (profile, error) {
	var authorized profile
	err := a.store.withState(ctx, func(s *state) (bool, error) {
		p := s.find(s.ActiveID)
		if p == nil || p.AccessToken == "" {
			return false, fail("SIGN_IN_REQUIRED")
		}
		if !p.canUsePlan() || !p.Consented {
			return false, fail("PLAN_PERMISSION_REQUIRED")
		}
		if forTranslation && !s.NoticeSeen {
			return false, fail("PLAN_NOTICE_REQUIRED")
		}
		if forTranslation && time.Now().Before(p.PausedUntil) {
			return false, fail("PLAN_PAUSED")
		}
		if forTranslation && p.Model == "" {
			return false, fail("MODEL_REQUIRED")
		}
		if time.Until(p.Expires) > 90*time.Second {
			authorized = *p
			return false, nil
		}
		if p.RefreshToken == "" {
			p.clearTokens()
			return true, fail("SESSION_EXPIRED")
		}
		t, err := a.tokenRequest(ctx, url.Values{
			"grant_type": {"refresh_token"}, "client_id": {p.ClientID}, "refresh_token": {p.RefreshToken},
		})
		if err != nil {
			if problemCode(err) == "SESSION_EXPIRED" {
				p.clearTokens()
				return true, err
			}
			return false, err
		}
		p.AccessToken = t.AccessToken
		p.Expires = time.Now().Add(time.Duration(t.Expires) * time.Second)
		if t.RefreshToken != "" {
			p.RefreshToken = t.RefreshToken
		}
		// 省略 scope 表示保留 grant；若服务器返回降权 scope，则立即禁止推理。
		if t.Scope != "" {
			p.Scope = t.Scope
		}
		if !p.canUsePlan() {
			p.Consented = false
			return true, fail("PLAN_PERMISSION_REQUIRED")
		}
		authorized = *p
		return true, nil
	})
	return authorized, err
}

func (a *app) logout(ctx context.Context, id string) (any, error) {
	returnValue := struct {
		State           safeState `json:"state"`
		RemoteConfirmed bool      `json:"remoteConfirmed"`
	}{RemoteConfirmed: true}
	err := a.store.withState(ctx, func(s *state) (bool, error) {
		p := s.find(id)
		if p == nil {
			return false, fail("ACCOUNT_NOT_FOUND")
		}
		if p.RefreshToken != "" {
			returnValue.RemoteConfirmed = a.revoke(ctx, *p)
		} else if p.AccessToken != "" {
			returnValue.RemoteConfirmed = false
		}
		p.clearTokens()
		if s.ActiveID == id {
			s.ActiveID = ""
		}
		returnValue.State = s.safe()
		return true, nil
	})
	return returnValue, err
}

func (a *app) revoke(ctx context.Context, p profile) bool {
	ctx, cancel := context.WithTimeout(ctx, 14*time.Second)
	defer cancel()
	res, err := a.request(ctx, http.MethodGet, discoveryURL, "", "", "")
	if err != nil {
		return false
	}
	var metadata struct {
		Revocation string `json:"revocation_endpoint"`
	}
	readErr := readJSON(res.Body, &metadata, 1<<16)
	res.Body.Close()
	if res.StatusCode != 200 || readErr != nil || metadata.Revocation != issuer+"/api/accounts/oauth/revoke" {
		return false
	}
	form := url.Values{"token": {p.RefreshToken}, "client_id": {p.ClientID}, "token_type_hint": {"refresh_token"}}
	for i := range 3 {
		attemptCtx, done := context.WithTimeout(ctx, 3*time.Second)
		response, err := a.request(attemptCtx, http.MethodPost, metadata.Revocation, "application/x-www-form-urlencoded", form.Encode(), "")
		if err == nil {
			response.Body.Close()
			done()
			if response.StatusCode == 200 {
				return true
			}
			if response.StatusCode < 500 {
				return false
			}
		} else {
			done()
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(time.Duration(1<<i) * 250 * time.Millisecond):
		}
	}
	return false
}

func (a *app) request(ctx context.Context, method, endpoint, contentType, body, bearer string) (*http.Response, error) {
	r, err := http.NewRequestWithContext(ctx, method, endpoint, strings.NewReader(body))
	if err != nil {
		return nil, fail("NETWORK_ERROR")
	}
	if contentType != "" {
		r.Header.Set("Content-Type", contentType)
	}
	if bearer != "" {
		r.Header.Set("Authorization", "Bearer "+bearer)
	}
	response, err := a.http.Do(r)
	if err != nil {
		return nil, fail("NETWORK_ERROR")
	}
	return response, nil
}

func readJSON(stream io.Reader, dst any, max int64) error {
	buf, err := io.ReadAll(io.LimitReader(stream, max+1))
	if err != nil {
		return err
	}
	if int64(len(buf)) > max {
		return errors.New("response too large")
	}
	return json.Unmarshal(buf, dst)
}

func requestID(r *http.Response) string {
	id := r.Header.Get("x-request-id")
	if safeCode.MatchString(id) {
		return id
	}
	return ""
}
