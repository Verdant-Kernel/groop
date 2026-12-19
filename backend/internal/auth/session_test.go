package auth

import (
	"testing"
	"time"
)

func TestVerifyRejectsExpiredSession(t *testing.T) {
	secret := "test-session-secret"
	now := time.Unix(1_700_000_000, 0)
	value := sign(42, secret, now)

	id, err := verify(value, secret, now.Add(time.Hour))
	if err != nil {
		t.Fatalf("fresh session: %v", err)
	}
	if id != 42 {
		t.Fatalf("id=%d", id)
	}

	if _, err := verify(value, secret, now.Add(cookieTTL+time.Second)); err == nil {
		t.Fatal("expected expired session to fail")
	}
}
