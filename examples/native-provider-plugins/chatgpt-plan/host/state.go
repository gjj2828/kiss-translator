package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"time"
)

const appName = "KISS ChatGPT Plan Provider"
const maxState = 2 << 20

type profile struct {
	ID, ClientID, Subject, Email, Model, Generation string
	AccessToken, RefreshToken, IDToken, Scope       string
	Expires, PausedUntil                            time.Time
	Consented                                       bool
}

func (p *profile) clearTokens() {
	p.AccessToken, p.RefreshToken, p.IDToken, p.Scope = "", "", "", ""
	p.Generation = ""
	p.Expires, p.PausedUntil = time.Time{}, time.Time{}
	p.Consented = false
}
func (p profile) canUsePlan() bool {
	return hasScope(p.Scope, "chatgpt.tokens.use.direct") && hasScope(p.Scope, "resource.invoke")
}

type state struct {
	HostID, ActiveID string
	NoticeSeen       bool
	Profiles         []profile
}

func (s *state) find(id string) *profile {
	if id == "" {
		return nil
	}
	for i := range s.Profiles {
		if s.Profiles[i].ID == id {
			return &s.Profiles[i]
		}
	}
	return nil
}

type safeProfile struct {
	ID          string     `json:"id"`
	Label       string     `json:"label"`
	Model       string     `json:"model"`
	SignedIn    bool       `json:"signedIn"`
	PlanEnabled bool       `json:"planEnabled"`
	Consented   bool       `json:"consented"`
	PausedUntil *time.Time `json:"pausedUntil,omitempty"`
}
type safeState struct {
	ActiveID   string        `json:"activeId"`
	NoticeSeen bool          `json:"noticeSeen"`
	Profiles   []safeProfile `json:"profiles"`
}

func (s *state) safe() safeState {
	out := safeState{ActiveID: s.ActiveID, NoticeSeen: s.NoticeSeen, Profiles: []safeProfile{}}
	for i, p := range s.Profiles {
		label := p.Email
		if label == "" {
			label = "ChatGPT"
		}
		q := safeProfile{
			ID: p.ID, Label: label + " · " + seq(i+1), Model: p.Model,
			SignedIn: p.AccessToken != "", PlanEnabled: p.canUsePlan(), Consented: p.Consented,
		}
		if time.Now().Before(p.PausedUntil) {
			q.PausedUntil = &p.PausedUntil
		}
		out.Profiles = append(out.Profiles, q)
	}
	return out
}

type stateStore interface {
	withState(ctx context.Context, change func(*state) (bool, error)) error
}

type diskStore struct{ dir string }

func (d diskStore) withState(ctx context.Context, change func(*state) (bool, error)) error {
	if err := os.MkdirAll(d.dir, 0700); err != nil {
		return fail("SECURE_STORAGE")
	}
	// 独立锁文件在凭据被原子替换时保持不变；Chrome 与 Edge 也不会并发刷新同一 token。
	unlock, err := lockFile(ctx, filepath.Join(d.dir, "accounts.lock"))
	if err != nil {
		return fail("SECURE_STORAGE")
	}
	defer unlock()
	path := filepath.Join(d.dir, "accounts.dpapi")
	var s state
	f, err := os.Open(path)
	if err == nil {
		cipher, readErr := io.ReadAll(io.LimitReader(f, maxState+1))
		f.Close()
		if readErr != nil || len(cipher) > maxState {
			return fail("SECURE_STORAGE")
		}
		plain, decryptErr := unprotect(cipher)
		defer clear(plain)
		if decryptErr != nil || len(plain) > maxState || json.Unmarshal(plain, &s) != nil {
			return fail("SECURE_STORAGE")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return fail("SECURE_STORAGE")
	}
	save, opErr := change(&s)
	if !save {
		return opErr
	}
	plain, err := json.Marshal(s)
	if err != nil || len(plain) > maxState {
		return fail("SECURE_STORAGE")
	}
	defer clear(plain)
	cipher, err := protect(plain)
	if err != nil || len(cipher) > maxState || atomicWrite(path, cipher) != nil {
		return fail("SECURE_STORAGE")
	}
	return opErr
}

func atomicWrite(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".pending-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return replaceFile(f.Name(), path)
}

func randomString(n int) string {
	b := make([]byte, n)
	_, err := rand.Read(b)
	if err != nil {
		panic("system randomness unavailable")
	}
	return base64.RawURLEncoding.EncodeToString(b)
}
