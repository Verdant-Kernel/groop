// Package db opens SQLite and applies embedded Goose migrations.
package db

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"

	"github.com/pressly/goose/v3"
	_ "modernc.org/sqlite" // registers the pure-Go "sqlite" database/sql driver

	"github.com/Verdant-Kernel/groop/backend/internal/config"
	"github.com/Verdant-Kernel/groop/backend/migrations"
)

// Open creates parent directories, opens SQLite with WAL/FK/busy-timeout pragmas,
// and applies migrations before returning the handle.
func Open(ctx context.Context, path string) (*sql.DB, error) {
	if path != ":memory:" {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return nil, fmt.Errorf("create db dir: %w", err)
		}
	}

	dsn := path
	if path != ":memory:" {
		dsn = "file:" + path + "?_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=journal_mode(WAL)"
	} else {
		dsn = "file:groop?mode=memory&cache=shared&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)"
	}

	sqlDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	sqlDB.SetMaxOpenConns(1)

	if err := sqlDB.PingContext(ctx); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}

	if _, err := sqlDB.ExecContext(ctx, "PRAGMA journal_mode=WAL;"); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("pragma journal_mode: %w", err)
	}
	if _, err := sqlDB.ExecContext(ctx, "PRAGMA foreign_keys=ON;"); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("pragma foreign_keys: %w", err)
	}
	if _, err := sqlDB.ExecContext(ctx, "PRAGMA busy_timeout=5000;"); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("pragma busy_timeout: %w", err)
	}

	if err := migrate(sqlDB); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}
	if err := canonicalizeUserEmails(ctx, sqlDB); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}
	return sqlDB, nil
}

func canonicalizeUserEmails(ctx context.Context, sqlDB *sql.DB) error {
	rows, err := sqlDB.QueryContext(ctx, "SELECT id, email FROM users")
	if err != nil {
		return fmt.Errorf("list user emails: %w", err)
	}
	defer func() { _ = rows.Close() }()

	type userEmail struct {
		id    int64
		email string
	}
	var users []userEmail
	for rows.Next() {
		var row userEmail
		if err := rows.Scan(&row.id, &row.email); err != nil {
			return fmt.Errorf("scan user email: %w", err)
		}
		users = append(users, row)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("list user emails: %w", err)
	}

	byCanonical := map[string]int64{}
	for _, row := range users {
		canonical := config.CanonicalEmail(row.email)
		if other, ok := byCanonical[canonical]; ok && other != row.id {
			return fmt.Errorf("users %d and %d both canonicalize to %s", other, row.id, canonical)
		}
		byCanonical[canonical] = row.id
	}

	for _, row := range users {
		canonical := config.CanonicalEmail(row.email)
		if canonical == row.email {
			continue
		}
		if _, err := sqlDB.ExecContext(ctx, "UPDATE users SET email = ? WHERE id = ?", canonical, row.id); err != nil {
			return fmt.Errorf("canonicalize user email %d: %w", row.id, err)
		}
	}
	return nil
}

func migrate(sqlDB *sql.DB) error {
	goose.SetBaseFS(migrations.FS)
	if err := goose.SetDialect("sqlite3"); err != nil {
		return fmt.Errorf("goose dialect: %w", err)
	}
	goose.SetLogger(goose.NopLogger())
	if err := goose.Up(sqlDB, "."); err != nil {
		return fmt.Errorf("goose up: %w", err)
	}
	return nil
}
