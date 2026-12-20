package db_test

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/db"
)

func TestOpenAppliesMigrations(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "groop.db")

	sqlDB, err := db.Open(ctx, path)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	var journal string
	if err := sqlDB.QueryRowContext(ctx, "PRAGMA journal_mode;").Scan(&journal); err != nil {
		t.Fatalf("journal_mode: %v", err)
	}
	if journal != "wal" {
		t.Fatalf("journal_mode=%q, want wal", journal)
	}

	var fk int
	if err := sqlDB.QueryRowContext(ctx, "PRAGMA foreign_keys;").Scan(&fk); err != nil {
		t.Fatalf("foreign_keys: %v", err)
	}
	if fk != 1 {
		t.Fatalf("foreign_keys=%d, want 1", fk)
	}

	var n int
	if err := sqlDB.QueryRowContext(ctx, "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('users','user_identities','sync_runs')").Scan(&n); err != nil {
		t.Fatalf("tables: %v", err)
	}
	if n != 3 {
		t.Fatalf("found %d core tables, want 3", n)
	}

	if _, err := sqlDB.ExecContext(ctx, "SELECT 1"); err != nil {
		t.Fatalf("select 1: %v", err)
	}

	if _, err := sqlDB.ExecContext(ctx, "INSERT INTO users (email, display_name) VALUES ('Dr.Horv@gmail.com', 'Horv')"); err != nil {
		t.Fatalf("seed dotted gmail: %v", err)
	}
	_ = sqlDB.Close()

	sqlDB2, err := db.Open(ctx, path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB2.Close() })

	var email string
	if err := sqlDB2.QueryRowContext(ctx, "SELECT email FROM users WHERE display_name = 'Horv'").Scan(&email); err != nil {
		t.Fatalf("canonical email: %v", err)
	}
	if email != "drhorv@gmail.com" {
		t.Fatalf("stored email=%q, want drhorv@gmail.com", email)
	}
}
