// Package config loads process configuration from the environment.
package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

// Config is the full process configuration.
type Config struct {
	DevMode           bool
	Port              int
	DBPath            string
	SessionSecret     string
	InternalSyncToken string

	OIDCClientID     string
	OIDCClientSecret string
	OIDCRedirectURL  string

	EmailAllowlist []string

	ExternalDataBaseURL string
	ExternalDataAPIKey  string
}

// Load reads configuration from the environment, applying development defaults.
func Load() (Config, error) {
	devMode := envBool("DEV_MODE", true)
	port, err := envInt("PORT", 8080)
	if err != nil {
		return Config{}, err
	}

	redirectFallback := ""
	if devMode {
		redirectFallback = "http://localhost:3000/api/auth/google/callback"
	}

	cfg := Config{
		DevMode:             devMode,
		Port:                port,
		DBPath:              env("DB_PATH", "./data/groop.db"),
		SessionSecret:       env("SESSION_SECRET", "dev-session-secret-change-me"),
		InternalSyncToken:   env("INTERNAL_SYNC_TOKEN", "dev-internal-sync-token"),
		OIDCClientID:        strings.TrimSpace(os.Getenv("OIDC_CLIENT_ID")),
		OIDCClientSecret:    strings.TrimSpace(os.Getenv("OIDC_CLIENT_SECRET")),
		OIDCRedirectURL:     env("OIDC_REDIRECT_URL", redirectFallback),
		EmailAllowlist:      parseAllowlist(os.Getenv("EMAIL_ALLOWLIST")),
		ExternalDataBaseURL: os.Getenv("EXTERNAL_DATA_BASE_URL"),
		ExternalDataAPIKey:  os.Getenv("EXTERNAL_DATA_API_KEY"),
	}

	if !cfg.DevMode {
		if cfg.SessionSecret == "" || cfg.SessionSecret == "dev-session-secret-change-me" {
			return Config{}, fmt.Errorf("SESSION_SECRET must be set when DEV_MODE=false")
		}
		if cfg.InternalSyncToken == "" || cfg.InternalSyncToken == "dev-internal-sync-token" {
			return Config{}, fmt.Errorf("INTERNAL_SYNC_TOKEN must be set when DEV_MODE=false")
		}
		if cfg.OIDCClientID == "" || cfg.OIDCClientSecret == "" || cfg.OIDCRedirectURL == "" {
			return Config{}, fmt.Errorf("OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, and OIDC_REDIRECT_URL must be set when DEV_MODE=false")
		}
	}
	return cfg, nil
}

// EmailAllowed reports whether email may sign in. An empty allowlist is open.
func (c Config) EmailAllowed(email string) bool {
	if len(c.EmailAllowlist) == 0 {
		return true
	}
	got := strings.ToLower(strings.TrimSpace(email))
	for _, allowed := range c.EmailAllowlist {
		if allowed == got {
			return true
		}
	}
	return false
}

func parseAllowlist(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	seen := map[string]struct{}{}
	for _, part := range parts {
		email := strings.ToLower(strings.TrimSpace(part))
		if email == "" {
			continue
		}
		if _, ok := seen[email]; ok {
			continue
		}
		seen[email] = struct{}{}
		out = append(out, email)
	}
	return out
}

func env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envBool(key string, fallback bool) bool {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return fallback
	}
	return b
}

func envInt(key string, fallback int) (int, error) {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return 0, fmt.Errorf("%s: %w", key, err)
	}
	return n, nil
}
