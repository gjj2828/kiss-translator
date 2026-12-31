package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWinDPAPIVaultRoundTrip(t *testing.T) {
	dir := t.TempDir()
	v := diskStore{dir: dir}
	ctx := context.Background()
	token := "private_test_credential_must_not_appear_in_ciphertext"
	if err := v.withState(ctx, func(s *state) (bool, error) {
		s.Profiles = append(s.Profiles, profile{ID: "windows-test", RefreshToken: token})
		return true, nil
	}); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "accounts.dpapi"))
	if err != nil || bytes.Contains(raw, []byte(token)) {
		t.Fatal("plaintext credential in protected vault")
	}
	if err := v.withState(ctx, func(s *state) (bool, error) {
		if len(s.Profiles) != 1 || s.Profiles[0].RefreshToken != token {
			t.Fatal("could not decrypt vault")
		}
		s.Profiles[0].clearTokens()
		return true, nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := v.withState(ctx, func(s *state) (bool, error) {
		if s.Profiles[0].RefreshToken != "" {
			t.Fatal("atomic replacement did not erase token")
		}
		return false, nil
	}); err != nil {
		t.Fatal(err)
	}
	lock := filepath.Join(dir, "test.lock")
	unlock, err := lockFile(ctx, lock)
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	wait, cancel := context.WithTimeout(ctx, 100*time.Millisecond)
	defer cancel()
	if fn, err := lockFile(wait, lock); err == nil {
		fn()
		t.Fatal("rotating credentials were not serialized")
	}
}
