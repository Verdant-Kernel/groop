// Package config loads process configuration from the environment.
package config

import (
	"fmt"
	"net/url"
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

	DiscordClientID     string
	DiscordClientSecret string
	DiscordRedirectURL  string

	SteamWebAPIKey string
	SteamReturnURL string

	IGDBClientID     string
	IGDBClientSecret string

	PCGWBotUser     string
	PCGWBotPassword string

	EmailAllowlist []string
}

// Load reads configuration from the environment, applying development defaults.
func Load() (Config, error) {
	devMode := envBool("DEV_MODE", true)
	port, err := envInt("PORT", 8080)
	if err != nil {
		return Config{}, err
	}

	oidcClientID := strings.TrimSpace(os.Getenv("OIDC_CLIENT_ID"))
	oidcRedirectURL := strings.TrimSpace(os.Getenv("OIDC_REDIRECT_URL"))
	discordClientID := strings.TrimSpace(os.Getenv("DISCORD_CLIENT_ID"))
	discordRedirectURL := strings.TrimSpace(os.Getenv("DISCORD_REDIRECT_URL"))
	steamReturnFallback := defaultSteamReturnURL(
		oidcClientID, oidcRedirectURL, discordClientID, discordRedirectURL, devMode,
	)

	cfg := Config{
		DevMode:             devMode,
		Port:                port,
		DBPath:              env("DB_PATH", "./data/groop.db"),
		SessionSecret:       env("SESSION_SECRET", "dev-session-secret-change-me"),
		InternalSyncToken:   env("INTERNAL_SYNC_TOKEN", "dev-internal-sync-token"),
		OIDCClientID:        oidcClientID,
		OIDCClientSecret:    strings.TrimSpace(os.Getenv("OIDC_CLIENT_SECRET")),
		OIDCRedirectURL:     oidcRedirectURL,
		DiscordClientID:     discordClientID,
		DiscordClientSecret: strings.TrimSpace(os.Getenv("DISCORD_CLIENT_SECRET")),
		DiscordRedirectURL:  discordRedirectURL,
		SteamWebAPIKey:      strings.TrimSpace(os.Getenv("STEAM_WEB_API_KEY")),
		SteamReturnURL:      env("STEAM_RETURN_URL", steamReturnFallback),
		IGDBClientID:        strings.TrimSpace(os.Getenv("IGDB_CLIENT_ID")),
		IGDBClientSecret:    strings.TrimSpace(os.Getenv("IGDB_CLIENT_SECRET")),
		PCGWBotUser:         strings.TrimSpace(os.Getenv("PCGW_BOT_USER")),
		PCGWBotPassword:     strings.TrimSpace(os.Getenv("PCGW_BOT_PASSWORD")),
		EmailAllowlist:      parseAllowlist(os.Getenv("EMAIL_ALLOWLIST")),
	}

	if !cfg.DevMode {
		if cfg.SessionSecret == "" || cfg.SessionSecret == "dev-session-secret-change-me" {
			return Config{}, fmt.Errorf("SESSION_SECRET must be set when DEV_MODE=false")
		}
		if cfg.InternalSyncToken == "" || cfg.InternalSyncToken == "dev-internal-sync-token" {
			return Config{}, fmt.Errorf("INTERNAL_SYNC_TOKEN must be set when DEV_MODE=false")
		}
		hasGoogle := cfg.OIDCClientID != "" || cfg.OIDCClientSecret != ""
		if hasGoogle && (cfg.OIDCClientID == "" || cfg.OIDCClientSecret == "" || cfg.OIDCRedirectURL == "") {
			return Config{}, fmt.Errorf("OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, and OIDC_REDIRECT_URL must all be set")
		}
		hasDiscord := cfg.DiscordClientID != "" || cfg.DiscordClientSecret != ""
		if hasDiscord && (cfg.DiscordClientID == "" || cfg.DiscordClientSecret == "" || cfg.DiscordRedirectURL == "") {
			return Config{}, fmt.Errorf("DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, and DISCORD_REDIRECT_URL must all be set")
		}
		if !hasGoogle && !hasDiscord {
			return Config{}, fmt.Errorf("at least one login provider (Google OIDC or Discord OAuth2) must be configured when DEV_MODE=false")
		}
	}
	return cfg, nil
}

func defaultSteamReturnURL(oidcClientID, oidcRedirectURL, discordClientID, discordRedirectURL string, devMode bool) string {
	redirects := make([]string, 0, 2)
	if oidcClientID != "" {
		redirects = append(redirects, oidcRedirectURL)
	}
	if discordClientID != "" {
		redirects = append(redirects, discordRedirectURL)
	}
	if len(redirects) == 0 {
		redirects = append(redirects, oidcRedirectURL, discordRedirectURL)
	}
	for _, raw := range redirects {
		if raw == "" {
			continue
		}
		if u, err := url.Parse(raw); err == nil && u.Scheme != "" && u.Host != "" {
			return u.Scheme + "://" + u.Host + "/api/platform/steam/callback"
		}
	}
	if devMode {
		return "http://localhost:3000/api/platform/steam/callback"
	}
	return ""
}

// EmailAllowed reports whether email may sign in. An empty allowlist is open.
func (c Config) EmailAllowed(email string) bool {
	if len(c.EmailAllowlist) == 0 {
		return true
	}
	got := CanonicalEmail(email)
	for _, allowed := range c.EmailAllowlist {
		if CanonicalEmail(allowed) == got {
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
		email := CanonicalEmail(part)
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
