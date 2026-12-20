package api

import (
	"path/filepath"
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/dev"
	"github.com/Verdant-Kernel/groop/backend/internal/config"
)

func TestProductionServerDoesNotConstructPCGWClient(t *testing.T) {
	cfg := config.Config{
		DevMode:           false,
		DBPath:            filepath.Join(t.TempDir(), "groop.db"),
		SessionSecret:     "test-session-secret",
		InternalSyncToken: "test-internal-token",
		PCGWBotUser:       "bot",
		PCGWBotPassword:   "secret",
	}
	s := newServer(cfg, nil, nil)
	if s.pcgw != nil {
		t.Fatalf("DEV_MODE=false constructed PCGamingWiki client %T", s.pcgw)
	}
	if s.steamStore == nil {
		t.Fatal("DEV_MODE=false should still construct Steam Store")
	}
}

func TestDevModeServerUsesPCGWMock(t *testing.T) {
	cfg := config.Config{DevMode: true, InternalSyncToken: "test-internal-token"}
	s := newServer(cfg, nil, nil)
	if _, ok := s.pcgw.(dev.PCGWProvider); !ok {
		t.Fatalf("DEV_MODE=true pcgw=%T, want mock", s.pcgw)
	}
}
