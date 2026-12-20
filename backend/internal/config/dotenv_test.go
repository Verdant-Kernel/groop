package config_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/config"
)

func TestApplyDotEnvLoadsParentFileWithoutOverriding(t *testing.T) {
	root := t.TempDir()
	backend := filepath.Join(root, "backend")
	if err := os.Mkdir(backend, 0o755); err != nil {
		t.Fatal(err)
	}
	content := "" +
		"# comment\n" +
		"DEV_MODE=false\n" +
		"SESSION_SECRET=\"from-file\"\n" +
		"OIDC_CLIENT_ID=file-client\n"
	if err := os.WriteFile(filepath.Join(root, ".env"), []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Chdir(backend)
	t.Setenv("GROOP_ENV_FILE", "")
	t.Setenv("SESSION_SECRET", "already-set")
	t.Setenv("DEV_MODE", "")
	t.Setenv("OIDC_CLIENT_ID", "")

	if err := config.ApplyDotEnv(); err != nil {
		t.Fatal(err)
	}
	if got := os.Getenv("SESSION_SECRET"); got != "already-set" {
		t.Fatalf("SESSION_SECRET=%q, want existing env to win", got)
	}
	if got := os.Getenv("DEV_MODE"); got != "false" {
		t.Fatalf("DEV_MODE=%q", got)
	}
	if got := os.Getenv("OIDC_CLIENT_ID"); got != "file-client" {
		t.Fatalf("OIDC_CLIENT_ID=%q", got)
	}
}

func TestApplyDotEnvMissingFileIsNoop(t *testing.T) {
	t.Chdir(t.TempDir())
	if err := config.ApplyDotEnv(); err != nil {
		t.Fatal(err)
	}
}

func TestApplyDotEnvPrefersLocalOverDotEnv(t *testing.T) {
	root := t.TempDir()
	backend := filepath.Join(root, "backend")
	if err := os.Mkdir(backend, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, ".env"), []byte("DEV_MODE=false\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, ".env.local"), []byte("DEV_MODE=true\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Chdir(backend)
	t.Setenv("GROOP_ENV_FILE", "")
	t.Setenv("DEV_MODE", "")
	if err := config.ApplyDotEnv(); err != nil {
		t.Fatal(err)
	}
	if got := os.Getenv("DEV_MODE"); got != "true" {
		t.Fatalf("DEV_MODE=%q, want .env.local to win", got)
	}
}

func TestApplyDotEnvLoadsNamedLiveFile(t *testing.T) {
	root := t.TempDir()
	backend := filepath.Join(root, "backend")
	if err := os.Mkdir(backend, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, ".env.local"), []byte("DEV_MODE=true\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, ".env.live"), []byte("DEV_MODE=false\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Chdir(backend)
	t.Setenv("GROOP_ENV_FILE", ".env.live")
	t.Setenv("DEV_MODE", "")
	if err := config.ApplyDotEnv(); err != nil {
		t.Fatal(err)
	}
	if got := os.Getenv("DEV_MODE"); got != "false" {
		t.Fatalf("DEV_MODE=%q, want .env.live", got)
	}
}

func TestApplyDotEnvNamedFileMustExist(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Setenv("GROOP_ENV_FILE", ".env.live")
	if err := config.ApplyDotEnv(); err == nil {
		t.Fatal("expected error when GROOP_ENV_FILE is missing")
	}
}

func TestApplyDotEnvStopsAtRepoRoot(t *testing.T) {
	home := t.TempDir()
	repo := filepath.Join(home, "repo")
	backend := filepath.Join(repo, "backend")
	if err := os.MkdirAll(backend, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".env"), []byte("SESSION_SECRET=from-home\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "AGENTS.md"), []byte("repo\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Chdir(backend)
	t.Setenv("GROOP_ENV_FILE", "")
	t.Setenv("SESSION_SECRET", "")
	if err := config.ApplyDotEnv(); err != nil {
		t.Fatal(err)
	}
	if got := os.Getenv("SESSION_SECRET"); got != "" {
		t.Fatalf("SESSION_SECRET=%q, want no parent env outside the repo", got)
	}
}
