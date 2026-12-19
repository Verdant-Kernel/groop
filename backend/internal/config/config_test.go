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
	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if cfg.InternalSyncToken != "prod-sync-token" {
		t.Fatalf("token=%q", cfg.InternalSyncToken)
	}
}
