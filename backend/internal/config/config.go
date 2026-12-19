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

	OIDCIssuer       string
	OIDCClientID     string
	OIDCClientSecret string
	OIDCRedirectURL  string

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

	cfg := Config{
		DevMode:             devMode,
		Port:                port,
		DBPath:              env("DB_PATH", "./data/groop.db"),
		SessionSecret:       env("SESSION_SECRET", "dev-session-secret-change-me"),
		InternalSyncToken:   env("INTERNAL_SYNC_TOKEN", "dev-internal-sync-token"),
		OIDCIssuer:          os.Getenv("OIDC_ISSUER"),
		OIDCClientID:        os.Getenv("OIDC_CLIENT_ID"),
		OIDCClientSecret:    os.Getenv("OIDC_CLIENT_SECRET"),
		OIDCRedirectURL:     os.Getenv("OIDC_REDIRECT_URL"),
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
	}
	return cfg, nil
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
