package config_test

import (
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/config"
)

func TestLoadProductionRejectsDevSecrets(t *testing.T) {
	t.Setenv("DEV_MODE", "false")
	t.Setenv("SESSION_SECRET", "prod-session-secret")
	t.Setenv("INTERNAL_SYNC_TOKEN", "")

	if _, err := config.Load(); err == nil {
		t.Fatal("expected error when INTERNAL_SYNC_TOKEN is the development default")
	}

	t.Setenv("INTERNAL_SYNC_TOKEN", "prod-sync-token")
	if _, err := config.Load(); err == nil {
		t.Fatal("expected error when Google OIDC credentials are missing")
	}

	t.Setenv("OIDC_CLIENT_ID", "prod-client")
	t.Setenv("OIDC_CLIENT_SECRET", "prod-secret")
	t.Setenv("OIDC_REDIRECT_URL", "https://groop.example/api/auth/google/callback")
	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if cfg.InternalSyncToken != "prod-sync-token" {
		t.Fatalf("token=%q", cfg.InternalSyncToken)
	}
	if cfg.SteamReturnURL != "https://groop.example/api/platform/steam/callback" {
		t.Fatalf("steam return url=%q", cfg.SteamReturnURL)
	}
}

func TestLoadParsesEmailAllowlistCaseInsensitively(t *testing.T) {
	t.Setenv("DEV_MODE", "true")
	t.Setenv("EMAIL_ALLOWLIST", " Alice@Example.COM, bob@example.com , ")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.EmailAllowed("alice@example.com") || !cfg.EmailAllowed("BOB@example.com") {
		t.Fatalf("allowlist=%v", cfg.EmailAllowlist)
	}
	if cfg.EmailAllowed("other@example.com") {
		t.Fatal("unexpected allow")
	}
}

func TestEmptyAllowlistAllowsAnyEmail(t *testing.T) {
	t.Setenv("DEV_MODE", "true")
	t.Setenv("EMAIL_ALLOWLIST", "")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.EmailAllowed("anyone@example.com") {
		t.Fatal("empty allowlist should stay open")
	}
}
