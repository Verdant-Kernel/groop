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

func TestVerifyLinkValidatesBindingAndExpiry(t *testing.T) {
	secret := "test-session-secret"
	now := time.Unix(1_700_000_000, 0)
	value := signLink(LinkClaims{UserID: 7, Provider: "discord", State: "state-123"}, secret, now)

	claims, err := verifyLink(value, secret, now.Add(time.Minute))
	if err != nil {
		t.Fatalf("verifyLink: %v", err)
	}
	if claims.UserID != 7 || claims.Provider != "discord" || claims.State != "state-123" {
		t.Fatalf("got claims=%+v", claims)
	}
	if _, err := verifyLink(value, "wrong-secret", now); err == nil {
		t.Fatal("expected tampered secret to fail")
	}
	if _, err := verifyLink(value, secret, now.Add(stateTTL+time.Second)); err == nil {
		t.Fatal("expected expired link token to fail")
	}
}
