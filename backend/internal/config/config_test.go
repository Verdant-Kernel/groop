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

func TestCanonicalEmailAppliesGmailMailboxRules(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"  Dr.Horv@Gmail.COM ", "drhorv@gmail.com"},
		{"drhorv+games@googlemail.com", "drhorv@gmail.com"},
		{"first.last@example.com", "first.last@example.com"},
		{"ada@localhost", "ada@localhost"},
	}
	for _, tc := range cases {
		if got := config.CanonicalEmail(tc.in); got != tc.want {
			t.Fatalf("CanonicalEmail(%q)=%q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestAllowlistMatchesGmailAliases(t *testing.T) {
	t.Setenv("DEV_MODE", "true")
	t.Setenv("EMAIL_ALLOWLIST", "Dr.Horv@gmail.com")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.EmailAllowed("drhorv+invite@gmail.com") {
		t.Fatalf("allowlist=%v", cfg.EmailAllowlist)
	}
	if cfg.EmailAllowed("other@gmail.com") {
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

func TestLoadProductionSupportsDiscordAndRejectsPartialDiscordConfig(t *testing.T) {
	t.Setenv("DEV_MODE", "false")
	t.Setenv("SESSION_SECRET", "prod-session-secret")
	t.Setenv("INTERNAL_SYNC_TOKEN", "prod-sync-token")
	t.Setenv("OIDC_CLIENT_ID", "")
	t.Setenv("OIDC_CLIENT_SECRET", "")
	t.Setenv("OIDC_REDIRECT_URL", "http://localhost:3000/api/auth/google/callback")
	t.Setenv("DISCORD_CLIENT_ID", "discord-client")
	t.Setenv("DISCORD_CLIENT_SECRET", "")
	t.Setenv("DISCORD_REDIRECT_URL", "http://localhost:3000/api/auth/discord/callback")

	if _, err := config.Load(); err == nil {
		t.Fatal("expected error on partial Discord OAuth2 config")
	}

	t.Setenv("DISCORD_CLIENT_SECRET", "discord-secret")
	t.Setenv("DISCORD_REDIRECT_URL", "https://groop.example/api/auth/discord/callback")
	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("load with Discord only while OIDC_REDIRECT_URL is pre-filled from .env.example: %v", err)
	}
	if cfg.DiscordClientID != "discord-client" || cfg.DiscordRedirectURL != "https://groop.example/api/auth/discord/callback" {
		t.Fatalf("unexpected discord config: %+v", cfg)
	}
	if cfg.SteamReturnURL != "https://groop.example/api/platform/steam/callback" {
		t.Fatalf("steam return url from Discord callback=%q", cfg.SteamReturnURL)
	}

	t.Setenv("OIDC_CLIENT_ID", "prod-client")
	t.Setenv("OIDC_CLIENT_SECRET", "prod-secret")
	t.Setenv("OIDC_REDIRECT_URL", "https://groop.example/api/auth/google/callback")
	t.Setenv("DISCORD_CLIENT_ID", "")
	t.Setenv("DISCORD_CLIENT_SECRET", "")
	t.Setenv("DISCORD_REDIRECT_URL", "http://localhost:3000/api/auth/discord/callback")
	cfg, err = config.Load()
	if err != nil {
		t.Fatalf("load with Google only while DISCORD_REDIRECT_URL is pre-filled from .env.example: %v", err)
	}
	if cfg.OIDCClientID != "prod-client" || cfg.OIDCRedirectURL != "https://groop.example/api/auth/google/callback" {
		t.Fatalf("unexpected google config: %+v", cfg)
	}
}
