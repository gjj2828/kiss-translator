package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

//go:embed extension-public-key.txt
var extensionKey string

const maxMessage = 384 << 10

var profileKey = regexp.MustCompile(`^[a-f0-9]{32}$`)

type problem struct {
	Code      string `json:"code"`
	Status    int    `json:"status,omitempty"`
	Upstream  string `json:"upstreamCode,omitempty"`
	RequestID string `json:"requestId,omitempty"`
	Parameter string `json:"parameter,omitempty"`
	Shape     string `json:"bodyShape,omitempty"`
}

func (p *problem) Error() string { return p.Code }
func fail(code string) *problem  { return &problem{Code: code} }
func seq(n int) string           { return strconv.Itoa(n) }

func extensionOrigin() string {
	der, err := base64.StdEncoding.DecodeString(strings.TrimSpace(extensionKey))
	if err != nil {
		panic("invalid build key")
	}
	digest := sha256.Sum256(der)
	var out strings.Builder
	out.WriteString("chrome-extension://")
	for _, b := range digest[:16] {
		out.WriteByte('a' + (b >> 4))
		out.WriteByte('a' + (b & 15))
	}
	return out.String()
}

func hostManifest(name, path string) []byte {
	value, err := json.MarshalIndent(map[string]any{
		"name": name, "description": appName + " Windows helper",
		"path": path, "type": "stdio", "allowed_origins": []string{extensionOrigin() + "/"},
	}, "", "  ")
	if err != nil {
		panic("cannot create native manifest")
	}
	return value
}

type envelope struct {
	ProtocolVersion int `json:"protocolVersion"`
	ProviderID string `json:"providerId"`
	Profile string          `json:"profile"`
	Method  string          `json:"method"`
	Payload json.RawMessage `json:"payload"`
}
func validProviderEnvelope(m envelope) bool {
	return m.ProtocolVersion == 1 && m.ProviderID == "chatgpt-plan" && profileKey.MatchString(m.Profile)
}

type reply struct {
	Result any      `json:"result,omitempty"`
	Error  *problem `json:"error,omitempty"`
}

func (a *app) dispatch(ctx context.Context, m envelope) (any, error) {
	switch m.Method {
	case "status", "models", "acknowledge-plan", "resume":
		if !bytes.Equal(m.Payload, []byte("{}")) {
			return nil, fail("INVALID_MESSAGE")
		}
		if m.Method == "models" {
			v, _, err := a.catalog(ctx)
			return v, err
		}
		var out safeState
		err := a.store.withState(ctx, func(s *state) (bool, error) {
			save := false
			if m.Method == "acknowledge-plan" {
				if p := s.find(s.ActiveID); p == nil || !p.canUsePlan() || p.AccessToken == "" {
					return false, fail("PLAN_PERMISSION_REQUIRED")
				}
				s.NoticeSeen, save = true, true
			}
			if m.Method == "resume" {
				if p := s.find(s.ActiveID); p != nil && !p.PausedUntil.IsZero() {
					p.PausedUntil, save = time.Time{}, true
				}
			}
			out = s.safe()
			return save, nil
		})
		return out, err
	case "login":
		var args struct {
			ID         string `json:"id"`
			Consent    bool   `json:"consent"`
			EnablePlan bool   `json:"enablePlan"`
		}
		if decodeStrict(m.Payload, &args) != nil || !args.Consent || len(args.ID) > 64 {
			return nil, fail("CONSENT_REQUIRED")
		}
		return a.login(ctx, args.ID, args.EnablePlan)
	case "logout", "activate":
		var args struct {
			ID string `json:"id"`
		}
		if decodeStrict(m.Payload, &args) != nil || args.ID == "" || len(args.ID) > 64 {
			return nil, fail("INVALID_MESSAGE")
		}
		if m.Method == "logout" {
			return a.logout(ctx, args.ID)
		}
		var out safeState
		err := a.store.withState(ctx, func(s *state) (bool, error) {
			p := s.find(args.ID)
			if p == nil || p.AccessToken == "" || (time.Now().After(p.Expires) && p.RefreshToken == "") {
				return false, fail("SIGN_IN_REQUIRED")
			}
			s.ActiveID = p.ID
			out = s.safe()
			return true, nil
		})
		return out, err
	case "choose-model":
		var args struct {
			ID    string `json:"id"`
			Model string `json:"model"`
		}
		if decodeStrict(m.Payload, &args) != nil || args.ID == "" || len(args.ID) > 64 {
			return nil, fail("INVALID_MESSAGE")
		}
		return a.chooseModel(ctx, args.ID, args.Model)
	case "translate":
		var args translationInput
		if decodeStrict(m.Payload, &args) != nil {
			return nil, fail("INVALID_TRANSLATION_INPUT")
		}
		return a.translate(ctx, args)
	default:
		return nil, fail("UNKNOWN_METHOD")
	}
}

func decodeStrict(b []byte, d any) error {
	dc := json.NewDecoder(bytes.NewReader(b))
	dc.DisallowUnknownFields()
	err := dc.Decode(d)
	if err == nil && dc.Decode(new(any)) != io.EOF {
		return errors.New("trailing JSON")
	}
	return err
}

func readFrame(in io.Reader) (envelope, error) {
	var size uint32
	if err := binary.Read(in, binary.LittleEndian, &size); err != nil {
		return envelope{}, err
	}
	if size == 0 || size > maxMessage {
		return envelope{}, fail("INVALID_MESSAGE")
	}
	raw := make([]byte, size)
	if _, err := io.ReadFull(in, raw); err != nil {
		return envelope{}, err
	}
	var message envelope
	if err := decodeStrict(raw, &message); err != nil {
		return envelope{}, fail("INVALID_MESSAGE")
	}
	return message, nil
}

func writeFrame(out io.Writer, value reply) error {
	b, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if len(b) > maxMessage {
		b = []byte(`{"error":{"code":"RESPONSE_TOO_LARGE"}}`)
	}
	if err := binary.Write(out, binary.LittleEndian, uint32(len(b))); err != nil {
		return err
	}
	_, err = out.Write(b)
	return err
}

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "--install" || os.Args[1] == "--uninstall") {
		if err := installHost(os.Args[1] == "--install"); err != nil {
			fmt.Fprintln(os.Stderr, "ChatGPT Plan provider setup failed:", err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) < 2 || strings.TrimSuffix(os.Args[1], "/") != extensionOrigin() {
		os.Exit(1)
	}
	m, err := readFrame(os.Stdin)
	if err != nil || !validProviderEnvelope(m) {
		_ = writeFrame(os.Stdout, reply{Error: fail("INVALID_MESSAGE")})
		return
	}
	store, err := secureStore(m.Profile)
	if err != nil {
		_ = writeFrame(os.Stdout, reply{Error: fail("UNSUPPORTED_PLATFORM")})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	// 浏览器关闭连接会关闭 stdin。让取消随后台端口传递到 OAuth 监听器和 API 请求。
	go func() { var b [1]byte; _, _ = os.Stdin.Read(b[:]); cancel() }()
	out, err := newApp(store).dispatch(ctx, m)
	if err == nil {
		_ = writeFrame(os.Stdout, reply{Result: out})
		return
	}
	var p *problem
	if !errors.As(err, &p) {
		p = fail("HELPER_ERROR")
	}
	_ = writeFrame(os.Stdout, reply{Error: p})
}
