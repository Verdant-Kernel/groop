package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/dev"
	"github.com/Verdant-Kernel/groop/backend/internal/api"
	"github.com/Verdant-Kernel/groop/backend/internal/config"
	"github.com/Verdant-Kernel/groop/backend/internal/db"
)

func TestHealthLoginAndMe(t *testing.T) {
	handler := testServer(t, true)
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	resp, err := http.Get(srv.URL + "/api/health")
	if err != nil {
		t.Fatalf("health: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("health status %d", resp.StatusCode)
	}
	var health struct {
		Status string `json:"status"`
		DB     string `json:"db"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&health); err != nil {
		t.Fatalf("health decode: %v", err)
	}
	if health.Status != "ok" || health.DB != "ok" {
		t.Fatalf("health body %+v", health)
	}

	meResp, err := http.Get(srv.URL + "/api/me")
	if err != nil {
		t.Fatalf("me unauth: %v", err)
	}
	defer func() { _ = meResp.Body.Close() }()
	if meResp.StatusCode != http.StatusUnauthorized {
		body, _ := io.ReadAll(meResp.Body)
		t.Fatalf("me unauth status %d body %s", meResp.StatusCode, body)
	}

	loginResp, err := http.Post(srv.URL+"/api/dev/login", "application/json", bytes.NewReader(nil))
	if err != nil {
		t.Fatalf("login: %v", err)
	}
	defer func() { _ = loginResp.Body.Close() }()
	if loginResp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(loginResp.Body)
		t.Fatalf("login status %d body %s", loginResp.StatusCode, body)
	}
	cookies := loginResp.Cookies()
	if len(cookies) == 0 {
		t.Fatal("login did not set a cookie")
	}
	var session *http.Cookie
	for _, c := range cookies {
		if c.Name == "groop_session" {
			session = c
			break
		}
	}
	if session == nil {
		t.Fatalf("missing groop_session cookie: %#v", cookies)
	}
	if !session.HttpOnly {
		t.Fatal("session cookie is not HttpOnly")
	}

	req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/me", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.AddCookie(session)
	authed, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("me: %v", err)
	}
	defer func() { _ = authed.Body.Close() }()
	if authed.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(authed.Body)
		t.Fatalf("me status %d body %s", authed.StatusCode, body)
	}
	var me struct {
		Email       string `json:"email"`
		DisplayName string `json:"displayName"`
	}
	if err := json.NewDecoder(authed.Body).Decode(&me); err != nil {
		t.Fatalf("me decode: %v", err)
	}
	if me.Email != dev.DevEmail {
		t.Fatalf("email=%q", me.Email)
	}
}

func TestDevLoginDisabledOutsideDevMode(t *testing.T) {
	handler := testServer(t, false)
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	resp, err := http.Post(srv.URL+"/api/dev/login", "application/json", bytes.NewReader(nil))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("status %d, want 404", resp.StatusCode)
	}
}

func TestInternalSyncRequiresToken(t *testing.T) {
	handler := testServer(t, true)
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	missing, err := http.Post(srv.URL+"/api/internal/sync", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = missing.Body.Close() }()
	if missing.StatusCode != http.StatusUnauthorized {
		t.Fatalf("missing token status %d, want 401", missing.StatusCode)
	}

	req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/internal/sync", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Internal-Token", "test-internal-token")
	okResp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = okResp.Body.Close() }()
	if okResp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(okResp.Body)
		t.Fatalf("sync status %d body %s", okResp.StatusCode, body)
	}
	var out struct {
		ID     int64  `json:"id"`
		Status string `json:"status"`
		Count  int    `json:"count"`
	}
	if err := json.NewDecoder(okResp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	if out.ID == 0 || out.Status != "ok" || out.Count != 1 {
		t.Fatalf("sync body %+v", out)
	}
}

func TestOpenAPIIncludesCoreOperations(t *testing.T) {
	cfg := testConfig(t, true)
	_, apiInst := api.New(cfg, nil, dev.AuthProvider{}, dev.DataProvider{})
	spec, err := api.OpenAPIJSON(apiInst)
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		OpenAPI string `json:"openapi"`
		Paths   map[string]map[string]struct {
			OperationID string `json:"operationId"`
		} `json:"paths"`
	}
	if err := json.Unmarshal(spec, &doc); err != nil {
		t.Fatal(err)
	}
	if doc.OpenAPI[:3] != "3.1" {
		t.Fatalf("openapi=%q", doc.OpenAPI)
	}
	if doc.Paths["/api/health"]["get"].OperationID != "getHealth" {
		t.Fatalf("health operationId=%q", doc.Paths["/api/health"]["get"].OperationID)
	}
	if doc.Paths["/api/me"]["get"].OperationID != "getMe" {
		t.Fatalf("me operationId=%q", doc.Paths["/api/me"]["get"].OperationID)
	}
}

func testServer(t *testing.T, devMode bool) http.Handler {
	t.Helper()
	cfg := testConfig(t, devMode)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatalf("db: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	handler, _ := api.New(cfg, sqlDB, dev.AuthProvider{}, dev.DataProvider{})
	return handler
}

func testConfig(t *testing.T, devMode bool) config.Config {
	t.Helper()
	return config.Config{
		DevMode:           devMode,
		Port:              8080,
		DBPath:            filepath.Join(t.TempDir(), "groop.db"),
		SessionSecret:     "test-session-secret",
		InternalSyncToken: "test-internal-token",
	}
}
