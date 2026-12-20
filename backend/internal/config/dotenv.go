package config

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// ApplyDotEnv loads a local env file from the working directory upward.
// GROOP_ENV_FILE selects the filename. Otherwise `.env.local` wins over `.env`.
// Existing environment variables win. A missing default file is ignored.
func ApplyDotEnv() error {
	path, ok, err := findDotEnv()
	if err != nil {
		return err
	}
	if !ok {
		return nil
	}
	return applyDotEnvFile(path)
}

func findDotEnv() (string, bool, error) {
	if name := strings.TrimSpace(os.Getenv("GROOP_ENV_FILE")); name != "" {
		path, ok := findNamedEnv(name)
		if !ok {
			return "", false, fmt.Errorf("GROOP_ENV_FILE %s not found", name)
		}
		return path, true, nil
	}
	if path, ok := findNamedEnv(".env.local"); ok {
		return path, true, nil
	}
	path, ok := findNamedEnv(".env")
	return path, ok, nil
}

func findNamedEnv(name string) (string, bool) {
	if filepath.IsAbs(name) {
		if st, err := os.Stat(name); err == nil && !st.IsDir() {
			return name, true
		}
		return "", false
	}
	dir, err := os.Getwd()
	if err != nil {
		return "", false
	}
	for {
		path := filepath.Join(dir, name)
		if st, err := os.Stat(path); err == nil && !st.IsDir() {
			return path, true
		}
		if atRepoRoot(dir) {
			return "", false
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", false
		}
		dir = parent
	}
}

func atRepoRoot(dir string) bool {
	if _, err := os.Stat(filepath.Join(dir, ".git")); err == nil {
		return true
	}
	_, err := os.Stat(filepath.Join(dir, "AGENTS.md"))
	return err == nil
}

func applyDotEnvFile(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("open %s: %w", path, err)
	}
	defer func() { _ = f.Close() }()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		key, value, ok := parseDotEnvLine(scanner.Text())
		if !ok {
			continue
		}
		if strings.TrimSpace(os.Getenv(key)) != "" {
			continue
		}
		if err := os.Setenv(key, value); err != nil {
			return fmt.Errorf("set %s: %w", key, err)
		}
	}
	if err := scanner.Err(); err != nil {
		return fmt.Errorf("read %s: %w", path, err)
	}
	return nil
}

func parseDotEnvLine(line string) (string, string, bool) {
	line = strings.TrimSpace(line)
	if line == "" || strings.HasPrefix(line, "#") {
		return "", "", false
	}
	key, value, ok := strings.Cut(line, "=")
	if !ok {
		return "", "", false
	}
	key = strings.TrimSpace(key)
	if key == "" {
		return "", "", false
	}
	value = strings.TrimSpace(value)
	if len(value) >= 2 {
		if (value[0] == '"' && value[len(value)-1] == '"') || (value[0] == '\'' && value[len(value)-1] == '\'') {
			value = value[1 : len(value)-1]
		}
	}
	return key, value, true
}
