package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/dev"
	"github.com/Verdant-Kernel/groop/backend/internal/adapters/live"
	"github.com/Verdant-Kernel/groop/backend/internal/api"
	"github.com/Verdant-Kernel/groop/backend/internal/config"
	"github.com/Verdant-Kernel/groop/backend/internal/db"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

func TestHealthMeUnauthenticated(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("allowed@example.com"))
	resp, err := http.Get(srv.URL + "/api/health")
	if err != nil {
		t.Fatalf("health: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("health status %d", resp.StatusCode)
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
}

func TestListLoginProviders(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	resp, err := http.Get(srv.URL + "/api/auth/providers")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status %d", resp.StatusCode)
	}
	var body struct {
		Providers []string `json:"providers"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if len(body.Providers) != 1 || body.Providers[0] != "google" {
		t.Fatalf("providers=%v", body.Providers)
	}
}

func TestGoogleOIDCSignInCreatesUserAndSession(t *testing.T) {
	google := stubGoogle("User@Example.COM")
	srv := startServer(t, testConfig(t, false), google)
	client := noRedirectClient()

	start, err := client.Get(srv.URL + "/api/auth/google/start")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = start.Body.Close() }()
	if start.StatusCode != http.StatusFound {
		body, _ := io.ReadAll(start.Body)
		t.Fatalf("start status %d body %s", start.StatusCode, body)
	}
	loc := start.Header.Get("Location")
	if !strings.Contains(loc, "https://accounts.google.test/auth") {
		t.Fatalf("location=%q", loc)
	}
	stateCookie := cookieNamed(start.Cookies(), "groop_oauth_state")
	if stateCookie == nil || stateCookie.Value == "" {
		t.Fatal("missing oauth state cookie")
	}
	if !stateCookie.HttpOnly {
		t.Fatal("state cookie is not HttpOnly")
	}
	parsed, err := url.Parse(loc)
	if err != nil {
		t.Fatal(err)
	}
	state := parsed.Query().Get("state")
	if state == "" || state != stateCookie.Value {
		t.Fatalf("state query %q cookie %q", state, stateCookie.Value)
	}

	req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/auth/google/callback?code=good-code&state="+url.QueryEscape(state), nil)
	if err != nil {
		t.Fatal(err)
	}
	req.AddCookie(stateCookie)
	callback, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = callback.Body.Close() }()
	if callback.StatusCode != http.StatusFound {
		body, _ := io.ReadAll(callback.Body)
		t.Fatalf("callback status %d body %s", callback.StatusCode, body)
	}
	session := cookieNamed(callback.Cookies(), "groop_session")
	if session == nil || session.Value == "" {
		t.Fatal("callback did not set session cookie")
	}
	if !session.HttpOnly {
		t.Fatal("session cookie is not HttpOnly")
	}

	me := getMe(t, srv.URL, session)
	if me.Email != "user@example.com" {
		t.Fatalf("email=%q", me.Email)
	}
	if len(me.Providers) != 1 || me.Providers[0] != "google" {
		t.Fatalf("providers=%v", me.Providers)
	}
}

func TestGoogleCallbackRejectsMismatchedState(t *testing.T) {
	srv := startServer(t, testConfig(t, false), stubGoogle("user@example.com"))
	client := noRedirectClient()

	start, err := client.Get(srv.URL + "/api/auth/google/start")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = start.Body.Close() }()
	stateCookie := cookieNamed(start.Cookies(), "groop_oauth_state")
	if stateCookie == nil {
		t.Fatal("missing state cookie")
	}

	req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/auth/google/callback?code=good-code&state=tampered", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.AddCookie(stateCookie)
	callback, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = callback.Body.Close() }()
	if callback.StatusCode != http.StatusBadRequest {
		t.Fatalf("status %d, want 400", callback.StatusCode)
	}
	if cookieNamed(callback.Cookies(), "groop_session") != nil {
		t.Fatal("mismatched state must not create a session")
	}
}

func TestAllowlistBlocksUnknownEmailAndAllowsCaseInsensitiveMatch(t *testing.T) {
	cfg := testConfig(t, false)
	cfg.EmailAllowlist = []string{"allowed@example.com"}

	denied := startServer(t, cfg, stubGoogle("other@example.com"))
	if status := completeGoogleLogin(t, denied.URL); status != http.StatusForbidden {
		t.Fatalf("denied status %d, want 403", status)
	}
	meDenied, err := http.Get(denied.URL + "/api/me")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = meDenied.Body.Close() }()
	if meDenied.StatusCode != http.StatusUnauthorized {
		t.Fatalf("denied user should have no session, status %d", meDenied.StatusCode)
	}

	allowed := startServer(t, cfg, stubGoogle("Allowed@Example.COM"))
	if status := completeGoogleLogin(t, allowed.URL); status != http.StatusFound {
		t.Fatalf("allowed status %d, want 302", status)
	}
}

func TestAllowlistBlocksReturningUser(t *testing.T) {
	cfg := testConfig(t, false)
	cfg.EmailAllowlist = []string{"user@example.com"}
	first := startServer(t, cfg, stubGoogle("user@example.com"))
	if status := completeGoogleLogin(t, first.URL); status != http.StatusFound {
		t.Fatalf("first login status %d, want 302", status)
	}

	cfg.EmailAllowlist = []string{"other@example.com"}
	second := startServer(t, cfg, stubGoogle("user@example.com"))
	if status := completeGoogleLogin(t, second.URL); status != http.StatusForbidden {
		t.Fatalf("returning login status %d, want 403", status)
	}
}

func TestConcurrentFirstGoogleLoginCreatesOneUser(t *testing.T) {
	srv := startServer(t, testConfig(t, false), stubGoogle("race@example.com"))
	var wg sync.WaitGroup
	statuses := make([]int, 2)
	errs := make([]error, 2)
	for i := range 2 {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			statuses[i], errs[i] = googleLoginStatus(srv.URL)
		}(i)
	}
	wg.Wait()
	for i := range 2 {
		if errs[i] != nil {
			t.Fatal(errs[i])
		}
		if statuses[i] != http.StatusFound {
			t.Fatalf("login %d status %d, want 302", i, statuses[i])
		}
	}
}

func TestAllowlistOpenWhenUnset(t *testing.T) {
	srv := startServer(t, testConfig(t, false), stubGoogle("anyone@example.com"))
	if status := completeGoogleLogin(t, srv.URL); status != http.StatusFound {
		t.Fatalf("status %d, want 302", status)
	}
}

func TestLogoutClearsSession(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	session := devLogin(t, srv.URL, "ada")
	_ = getMe(t, srv.URL, session)

	logoutResp, err := http.Post(srv.URL+"/api/auth/logout", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = logoutResp.Body.Close() }()
	if logoutResp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(logoutResp.Body)
		t.Fatalf("logout status %d body %s", logoutResp.StatusCode, body)
	}
	cleared := cookieNamed(logoutResp.Cookies(), "groop_session")
	if cleared == nil || cleared.MaxAge >= 0 {
		t.Fatalf("logout cookie %#v", cleared)
	}

	req2, err := http.NewRequest(http.MethodGet, srv.URL+"/api/me", nil)
	if err != nil {
		t.Fatal(err)
	}
	req2.AddCookie(cleared)
	after, err := http.DefaultClient.Do(req2)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = after.Body.Close() }()
	if after.StatusCode != http.StatusUnauthorized {
		t.Fatalf("cleared cookie status %d, want 401", after.StatusCode)
	}
}

func TestDevUsersAndPersonaSwitch(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))

	resp, err := http.Get(srv.URL + "/api/dev/users")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("dev users status %d body %s", resp.StatusCode, body)
	}
	var users []struct {
		Subject     string `json:"subject"`
		Email       string `json:"email"`
		DisplayName string `json:"displayName"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&users); err != nil {
		t.Fatal(err)
	}
	if len(users) < 4 {
		t.Fatalf("got %d dev users, want at least 4", len(users))
	}

	ada := devLogin(t, srv.URL, "ada")
	meAda := getMe(t, srv.URL, ada)
	if meAda.Email != "ada@localhost" {
		t.Fatalf("ada email=%q", meAda.Email)
	}
	if len(meAda.Providers) != 1 || meAda.Providers[0] != "dev" {
		t.Fatalf("ada providers=%v", meAda.Providers)
	}

	blake := devLogin(t, srv.URL, "blake")
	meBlake := getMe(t, srv.URL, blake)
	if meBlake.Email != "blake@localhost" {
		t.Fatalf("blake email=%q", meBlake.Email)
	}
	if meBlake.ID == meAda.ID {
		t.Fatal("persona switch should sign in a different User")
	}
}

func TestDevEndpointsDisabledOutsideDevMode(t *testing.T) {
	srv := startServer(t, testConfig(t, false), stubGoogle("user@example.com"))

	users, err := http.Get(srv.URL + "/api/dev/users")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = users.Body.Close() }()
	if users.StatusCode != http.StatusNotFound {
		t.Fatalf("dev users status %d, want 404", users.StatusCode)
	}

	login, err := http.Post(srv.URL+"/api/dev/login", "application/json", bytes.NewReader([]byte(`{"subject":"ada"}`)))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = login.Body.Close() }()
	if login.StatusCode != http.StatusNotFound {
		t.Fatalf("dev login status %d, want 404", login.StatusCode)
	}
}

func postInternalSync(t *testing.T, srv *httptest.Server, token string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/internal/sync", nil)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("X-Internal-Token", token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

func TestInternalSyncRequiresToken(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))

	missing := postInternalSync(t, srv, "")
	defer func() { _ = missing.Body.Close() }()
	if missing.StatusCode != http.StatusUnauthorized {
		t.Fatalf("missing token status %d, want 401", missing.StatusCode)
	}

	wrongResp := postInternalSync(t, srv, "wrong-token")
	defer func() { _ = wrongResp.Body.Close() }()
	if wrongResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong token status %d, want 401", wrongResp.StatusCode)
	}

	okResp := postInternalSync(t, srv, "test-internal-token")
	defer func() { _ = okResp.Body.Close() }()
	if okResp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(okResp.Body)
		t.Fatalf("sync status %d body %s", okResp.StatusCode, body)
	}
	var body struct {
		Status string `json:"status"`
		Count  int    `json:"count"`
	}
	if err := json.NewDecoder(okResp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if body.Status != "ok" || body.Count != 1 {
		t.Fatalf("dev sync status=%q count=%d, want fixture catalog count 1", body.Status, body.Count)
	}
}

func TestProductionInternalSyncSucceedsWithoutExternalCatalog(t *testing.T) {
	cfg := testConfig(t, false)
	catalogHits := 0
	catalog := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		catalogHits++
	}))
	t.Cleanup(catalog.Close)
	cfg.ExternalDataBaseURL = catalog.URL

	srv := startServerWithData(t, cfg, stubGoogle("user@example.com"), live.NewDataProvider(cfg.ExternalDataBaseURL, cfg.ExternalDataAPIKey))

	missing := postInternalSync(t, srv, "")
	defer func() { _ = missing.Body.Close() }()
	if missing.StatusCode != http.StatusUnauthorized {
		t.Fatalf("missing token status %d, want 401", missing.StatusCode)
	}

	wrongResp := postInternalSync(t, srv, "wrong-token")
	defer func() { _ = wrongResp.Body.Close() }()
	if wrongResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong token status %d, want 401", wrongResp.StatusCode)
	}

	okResp := postInternalSync(t, srv, "test-internal-token")
	defer func() { _ = okResp.Body.Close() }()
	if okResp.StatusCode < 200 || okResp.StatusCode > 299 {
		body, _ := io.ReadAll(okResp.Body)
		t.Fatalf("sync status %d body %s, want 2XX", okResp.StatusCode, body)
	}
	if catalogHits != 0 {
		t.Fatalf("production sync fetched external catalog %d time(s)", catalogHits)
	}
}

func TestProductionInternalSyncSucceedsWithoutExternalDataURL(t *testing.T) {
	cfg := testConfig(t, false)
	srv := startServerWithData(t, cfg, stubGoogle("user@example.com"), live.NewDataProvider(cfg.ExternalDataBaseURL, cfg.ExternalDataAPIKey))

	okResp := postInternalSync(t, srv, "test-internal-token")
	defer func() { _ = okResp.Body.Close() }()
	if okResp.StatusCode < 200 || okResp.StatusCode > 299 {
		body, _ := io.ReadAll(okResp.Body)
		t.Fatalf("sync status %d body %s, want 2XX without EXTERNAL_DATA_BASE_URL", okResp.StatusCode, body)
	}
}

func TestOpenAPIIncludesCoreOperations(t *testing.T) {
	cfg := testConfig(t, true)
	_, apiInst := api.New(cfg, nil, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, dev.DataProvider{})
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
	if doc.Paths["/api/auth/{provider}/start"]["get"].OperationID != "authStart" {
		t.Fatalf("auth start missing: %#v", doc.Paths["/api/auth/{provider}/start"])
	}
	if doc.Paths["/api/auth/{provider}/link"]["get"].OperationID != "authLinkStart" {
		t.Fatalf("auth link start missing: %#v", doc.Paths["/api/auth/{provider}/link"])
	}
	if doc.Paths["/api/auth/logout"]["post"].OperationID != "logout" {
		t.Fatalf("logout missing")
	}
	if doc.Paths["/api/platform"]["get"].OperationID != "getPlatformStatus" {
		t.Fatalf("platform status missing")
	}
	if doc.Paths["/api/platform/steam/start"]["get"].OperationID != "steamConnectStart" {
		t.Fatalf("steam start missing")
	}
	if doc.Paths["/api/platform/steam/sync"]["post"].OperationID != "syncSteam" {
		t.Fatalf("steam sync missing")
	}
	if doc.Paths["/api/platform/{provider}"]["delete"].OperationID != "unlinkPlatformAccount" {
		t.Fatalf("platform unlink missing")
	}
	if doc.Paths["/api/me/ownership"]["get"].OperationID != "listUserOwnership" {
		t.Fatalf("list ownership missing")
	}
	if doc.Paths["/api/me/ownership/{gameId}"]["put"].OperationID != "addManualOwnership" {
		t.Fatalf("add manual ownership missing")
	}
}

func TestDiscordSignInAndVerifiedEmailAutoLinking(t *testing.T) {
	srv := startServerProviders(t, testConfig(t, false), map[string]ports.AuthProvider{
		"google":  stubProvider("google", "g-pat", "pat@example.com", true),
		"discord": stubProvider("discord", "d-pat", "Pat@Example.COM", true),
	})

	googleSession, status := completeProviderLogin(t, srv.URL, "google")
	if status != http.StatusFound || googleSession == nil {
		t.Fatalf("google login status=%d session=%v", status, googleSession)
	}
	first := getMe(t, srv.URL, googleSession)
	if len(first.Providers) != 1 || first.Providers[0] != "google" {
		t.Fatalf("first providers=%v", first.Providers)
	}

	discordSession, status := completeProviderLogin(t, srv.URL, "discord")
	if status != http.StatusFound || discordSession == nil {
		t.Fatalf("discord login status=%d session=%v", status, discordSession)
	}
	second := getMe(t, srv.URL, discordSession)
	if second.ID != first.ID {
		t.Fatalf("expected auto-link onto user %d, got duplicate user %d", first.ID, second.ID)
	}
	if len(second.Providers) != 2 || second.Providers[0] != "discord" || second.Providers[1] != "google" {
		t.Fatalf("auto-linked providers=%v", second.Providers)
	}
}

func TestDiscordToGoogleVerifiedEmailAutoLinking(t *testing.T) {
	srv := startServerProviders(t, testConfig(t, false), map[string]ports.AuthProvider{
		"discord": stubProvider("discord", "d-sam", "sam@example.com", true),
		"google":  stubProvider("google", "g-sam", "SAM@example.com", true),
	})

	discordSession, status := completeProviderLogin(t, srv.URL, "discord")
	if status != http.StatusFound || discordSession == nil {
		t.Fatalf("discord login status=%d", status)
	}
	first := getMe(t, srv.URL, discordSession)

	googleSession, status := completeProviderLogin(t, srv.URL, "google")
	if status != http.StatusFound || googleSession == nil {
		t.Fatalf("google login status=%d", status)
	}
	second := getMe(t, srv.URL, googleSession)
	if second.ID != first.ID {
		t.Fatalf("expected auto-link onto user %d, got %d", first.ID, second.ID)
	}
}

func TestGmailDotAndPlusAliasesAutoLinkToSameUser(t *testing.T) {
	srv := startServerProviders(t, testConfig(t, false), map[string]ports.AuthProvider{
		"google":  stubProvider("google", "g-horv", "Dr.Horv@gmail.com", true),
		"discord": stubProvider("discord", "d-horv", "drhorv+games@googlemail.com", true),
	})

	googleSession, status := completeProviderLogin(t, srv.URL, "google")
	if status != http.StatusFound || googleSession == nil {
		t.Fatalf("google login status=%d", status)
	}
	first := getMe(t, srv.URL, googleSession)
	if first.Email != "drhorv@gmail.com" {
		t.Fatalf("canonical email=%q, want drhorv@gmail.com", first.Email)
	}

	discordSession, status := completeProviderLogin(t, srv.URL, "discord")
	if status != http.StatusFound || discordSession == nil {
		t.Fatalf("discord login status=%d", status)
	}
	second := getMe(t, srv.URL, discordSession)
	if second.ID != first.ID {
		t.Fatalf("gmail alias created duplicate user %d, want %d", second.ID, first.ID)
	}
}

func TestNonGmailDotsStayDistinctUsers(t *testing.T) {
	google := &mutableStubProvider{ident: ports.Identity{
		Provider:      "google",
		Subject:       "g-dotted",
		Email:         "first.last@example.com",
		EmailVerified: true,
		DisplayName:   "Dotted",
	}}
	srv := startServerProviders(t, testConfig(t, false), map[string]ports.AuthProvider{
		"google": google,
	})

	firstSession, status := completeProviderLogin(t, srv.URL, "google")
	if status != http.StatusFound || firstSession == nil {
		t.Fatalf("dotted login status=%d", status)
	}
	first := getMe(t, srv.URL, firstSession)

	google.ident = ports.Identity{
		Provider:      "google",
		Subject:       "g-undotted",
		Email:         "firstlast@example.com",
		EmailVerified: true,
		DisplayName:   "Undotted",
	}
	secondSession, status := completeProviderLogin(t, srv.URL, "google")
	if status != http.StatusFound || secondSession == nil {
		t.Fatalf("undotted login status=%d", status)
	}
	second := getMe(t, srv.URL, secondSession)
	if second.ID == first.ID {
		t.Fatal("non-Gmail dotted and undotted emails must stay distinct Users")
	}
}

func TestAllowlistMatchesGmailAliases(t *testing.T) {
	cfg := testConfig(t, false)
	cfg.EmailAllowlist = []string{"Dr.Horv@gmail.com"}
	srv := startServer(t, cfg, stubGoogle("drhorv+invite@gmail.com"))
	if status := completeGoogleLogin(t, srv.URL); status != http.StatusFound {
		t.Fatalf("gmail alias allowlist status %d, want 302", status)
	}
}

func TestUnverifiedEmailRejectedAndNeverAutoLinksExistingUser(t *testing.T) {
	srv := startServerProviders(t, testConfig(t, false), map[string]ports.AuthProvider{
		"google":  stubProvider("google", "g-victim", "victim@example.com", true),
		"discord": stubProvider("discord", "d-spoof", "victim@example.com", false),
	})

	victimSession, status := completeProviderLogin(t, srv.URL, "google")
	if status != http.StatusFound || victimSession == nil {
		t.Fatalf("google login status=%d", status)
	}

	unverifiedSession, status := completeProviderLogin(t, srv.URL, "discord")
	if status != http.StatusForbidden {
		t.Fatalf("unverified discord login status=%d, want 403", status)
	}
	if unverifiedSession != nil {
		t.Fatal("unverified email must not receive a session cookie")
	}

	victim := getMe(t, srv.URL, victimSession)
	if len(victim.Providers) != 1 || victim.Providers[0] != "google" {
		t.Fatalf("unverified email must not auto-link onto victim, providers=%v", victim.Providers)
	}
}

func TestExplicitSecondaryProviderLinkingWithDifferingEmailAndConflict(t *testing.T) {
	discord := &mutableStubProvider{ident: ports.Identity{
		Provider:      "discord",
		Subject:       "discord-alice",
		Email:         "alice.gaming@chat.example",
		EmailVerified: false,
		DisplayName:   "AliceDiscord",
	}}
	google := &mutableStubProvider{ident: ports.Identity{
		Provider:      "google",
		Subject:       "google-alice",
		Email:         "alice@work.example",
		EmailVerified: true,
		DisplayName:   "Alice",
	}}
	cfg := testConfig(t, false)
	cfg.EmailAllowlist = []string{"alice@work.example", "bob@work.example"}
	srv := startServerProviders(t, cfg, map[string]ports.AuthProvider{
		"google":  google,
		"discord": discord,
	})

	client := noRedirectClient()
	unauthLink, err := client.Get(srv.URL + "/api/auth/discord/link")
	if err != nil {
		t.Fatal(err)
	}
	_ = unauthLink.Body.Close()
	if unauthLink.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated link start status=%d, want 401", unauthLink.StatusCode)
	}

	aliceSession, status := completeProviderLogin(t, srv.URL, "google")
	if status != http.StatusFound || aliceSession == nil {
		t.Fatalf("alice login status=%d", status)
	}
	aliceBefore := getMe(t, srv.URL, aliceSession)

	linkLoc, linkStatus := completeProviderLink(t, srv.URL, "discord", aliceSession, "good-code")
	if linkStatus != http.StatusFound {
		t.Fatalf("alice link status=%d, want 302", linkStatus)
	}
	if linkLoc != "/?view=settings&linked=discord" {
		t.Fatalf("alice link location=%q", linkLoc)
	}
	aliceAfter := getMe(t, srv.URL, aliceSession)
	if aliceAfter.ID != aliceBefore.ID || aliceAfter.Email != "alice@work.example" {
		t.Fatalf("alice user mutated: %+v", aliceAfter)
	}
	if len(aliceAfter.Providers) != 2 || aliceAfter.Providers[0] != "discord" || aliceAfter.Providers[1] != "google" {
		t.Fatalf("alice providers=%v", aliceAfter.Providers)
	}

	// Alice can now sign in directly with that linked Discord identity, even though its email differed and was not in EMAIL_ALLOWLIST.
	aliceViaDiscord, status := completeProviderLogin(t, srv.URL, "discord")
	if status != http.StatusFound || aliceViaDiscord == nil {
		t.Fatalf("alice login via linked discord status=%d", status)
	}
	if got := getMe(t, srv.URL, aliceViaDiscord); got.ID != aliceBefore.ID {
		t.Fatalf("linked discord signed into user %d, want %d", got.ID, aliceBefore.ID)
	}

	// Bob signs in and tries to link the exact same Discord subject -> rejected with a clear conflict redirect.
	google.ident = ports.Identity{
		Provider:      "google",
		Subject:       "google-bob",
		Email:         "bob@work.example",
		EmailVerified: true,
		DisplayName:   "Bob",
	}
	bobSession, status := completeProviderLogin(t, srv.URL, "google")
	if status != http.StatusFound || bobSession == nil {
		t.Fatalf("bob login status=%d", status)
	}
	bobBefore := getMe(t, srv.URL, bobSession)
	if bobBefore.ID == aliceBefore.ID {
		t.Fatal("bob should be a distinct User")
	}

	conflictLoc, conflictStatus := completeProviderLink(t, srv.URL, "discord", bobSession, "good-code")
	if conflictStatus != http.StatusFound {
		t.Fatalf("conflict link status=%d, want 302", conflictStatus)
	}
	if conflictLoc != "/?view=settings&link_error=conflict&provider=discord" {
		t.Fatalf("conflict location=%q", conflictLoc)
	}
	bobAfter := getMe(t, srv.URL, bobSession)
	if len(bobAfter.Providers) != 1 || bobAfter.Providers[0] != "google" {
		t.Fatalf("bob providers after rejected link=%v, want [google]", bobAfter.Providers)
	}

	// Verify Discord identity still resolves to Alice, not Bob.
	stillAliceSession, status := completeProviderLogin(t, srv.URL, "discord")
	if status != http.StatusFound || stillAliceSession == nil {
		t.Fatalf("discord login after conflict status=%d", status)
	}
	if got := getMe(t, srv.URL, stillAliceSession); got.ID != aliceBefore.ID {
		t.Fatalf("discord identity reassigned to %d, want %d", got.ID, aliceBefore.ID)
	}

	// Alice cannot attach a second distinct Discord subject onto the same User.
	discord.ident.Subject = "discord-alice-second"
	dupLoc, dupStatus := completeProviderLink(t, srv.URL, "discord", aliceSession, "good-code")
	if dupStatus != http.StatusFound || dupLoc != "/?view=settings&link_error=already_linked&provider=discord" {
		t.Fatalf("duplicate provider link status=%d loc=%q", dupStatus, dupLoc)
	}
	if got := getMe(t, srv.URL, aliceSession); len(got.Providers) != 2 {
		t.Fatalf("duplicate provider should not add row, providers=%v", got.Providers)
	}

	// Sign-in auto-link by email also rejects a second distinct Discord subject when Alice already linked Discord.
	discord.ident = ports.Identity{
		Provider:      "discord",
		Subject:       "discord-alice-second",
		Email:         "alice@work.example",
		EmailVerified: true,
		DisplayName:   "AliceOtherDiscord",
	}
	if dupSession, status := completeProviderLogin(t, srv.URL, "discord"); status != http.StatusConflict || dupSession != nil {
		t.Fatalf("auto-link onto already-linked provider status=%d session=%v, want 409", status, dupSession)
	}

	// Cancelling OAuth consent during an explicit link flow clears temporary cookies and returns to Profile Settings.
	cancelStartReq, err := http.NewRequest(http.MethodGet, srv.URL+"/api/auth/discord/link", nil)
	if err != nil {
		t.Fatal(err)
	}
	cancelStartReq.AddCookie(bobSession)
	cancelStart, err := client.Do(cancelStartReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = cancelStart.Body.Close()
	cancelState, err := url.Parse(cancelStart.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	cancelReq, err := http.NewRequest(http.MethodGet, srv.URL+"/api/auth/discord/callback?error=access_denied&state="+url.QueryEscape(cancelState.Query().Get("state")), nil)
	if err != nil {
		t.Fatal(err)
	}
	cancelReq.AddCookie(bobSession)
	for _, c := range cancelStart.Cookies() {
		cancelReq.AddCookie(c)
	}
	cancelResp, err := client.Do(cancelReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = cancelResp.Body.Close()
	if cancelResp.StatusCode != http.StatusFound || cancelResp.Header.Get("Location") != "/?view=settings&link_error=cancelled&provider=discord" {
		t.Fatalf("cancelled link status=%d loc=%q", cancelResp.StatusCode, cancelResp.Header.Get("Location"))
	}
	if clearedLink := cookieNamed(cancelResp.Cookies(), "groop_oauth_link"); clearedLink == nil || clearedLink.MaxAge >= 0 {
		t.Fatalf("expected groop_oauth_link cleared on cancel, got %#v", clearedLink)
	}

	failLoc, failStatus := completeProviderLink(t, srv.URL, "discord", bobSession, "bad-code")
	if failStatus != http.StatusFound || failLoc != "/?view=settings&link_error=exchange_failed&provider=discord" {
		t.Fatalf("failed exchange link status=%d loc=%q", failStatus, failLoc)
	}

	// Cross-session link CSRF: link cookies minted for Alice must be rejected if replayed with Bob's session.
	startReq, err := http.NewRequest(http.MethodGet, srv.URL+"/api/auth/discord/link", nil)
	if err != nil {
		t.Fatal(err)
	}
	startReq.AddCookie(aliceSession)
	startResp, err := client.Do(startReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = startResp.Body.Close()
	parsedLoc, err := url.Parse(startResp.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	replayReq, err := http.NewRequest(http.MethodGet, srv.URL+"/api/auth/discord/callback?code=good-code&state="+url.QueryEscape(parsedLoc.Query().Get("state")), nil)
	if err != nil {
		t.Fatal(err)
	}
	replayReq.AddCookie(bobSession)
	for _, c := range startResp.Cookies() {
		replayReq.AddCookie(c)
	}
	replayResp, err := client.Do(replayReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = replayResp.Body.Close()
	if replayResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("cross-session link replay status=%d, want 400", replayResp.StatusCode)
	}
}

func TestDevModeMockProviderLinkingAndConflictOffline(t *testing.T) {
	srv := startServerProviders(t, testConfig(t, true), map[string]ports.AuthProvider{
		"google":  dev.NewOAuthProvider("google"),
		"discord": dev.NewOAuthProvider("discord"),
	})

	adaSession := devLogin(t, srv.URL, "ada")
	loc, status := completeProviderLink(t, srv.URL, "discord", adaSession, "")
	if status != http.StatusFound || loc != "/?view=settings&linked=discord" {
		t.Fatalf("ada dev link status=%d loc=%q", status, loc)
	}
	meAda := getMe(t, srv.URL, adaSession)
	if len(meAda.Providers) != 2 || meAda.Providers[0] != "dev" || meAda.Providers[1] != "discord" {
		t.Fatalf("ada providers=%v", meAda.Providers)
	}

	blakeSession := devLogin(t, srv.URL, "blake")
	conflictLoc, conflictStatus := completeProviderLink(t, srv.URL, "discord", blakeSession, "")
	if conflictStatus != http.StatusFound || conflictLoc != "/?view=settings&link_error=conflict&provider=discord" {
		t.Fatalf("blake dev conflict status=%d loc=%q", conflictStatus, conflictLoc)
	}
	meBlake := getMe(t, srv.URL, blakeSession)
	if len(meBlake.Providers) != 1 || meBlake.Providers[0] != "dev" {
		t.Fatalf("blake providers=%v", meBlake.Providers)
	}
}

type meBody struct {
	ID          int64    `json:"id"`
	Email       string   `json:"email"`
	DisplayName string   `json:"displayName"`
	Providers   []string `json:"providers"`
}

func getMe(t *testing.T, base string, session *http.Cookie) meBody {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, base+"/api/me", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.AddCookie(session)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("me status %d body %s", resp.StatusCode, body)
	}
	var me meBody
	if err := json.NewDecoder(resp.Body).Decode(&me); err != nil {
		t.Fatal(err)
	}
	return me
}

func completeGoogleLogin(t *testing.T, base string) int {
	t.Helper()
	status, err := googleLoginStatus(base)
	if err != nil {
		t.Fatal(err)
	}
	return status
}

func googleLoginStatus(base string) (int, error) {
	client := noRedirectClient()
	start, err := client.Get(base + "/api/auth/google/start")
	if err != nil {
		return 0, err
	}
	defer func() { _ = start.Body.Close() }()
	if start.StatusCode != http.StatusFound {
		return start.StatusCode, nil
	}
	stateCookie := cookieNamed(start.Cookies(), "groop_oauth_state")
	loc, err := url.Parse(start.Header.Get("Location"))
	if err != nil {
		return 0, err
	}
	req, err := http.NewRequest(http.MethodGet, base+"/api/auth/google/callback?code=good-code&state="+url.QueryEscape(loc.Query().Get("state")), nil)
	if err != nil {
		return 0, err
	}
	if stateCookie != nil {
		req.AddCookie(stateCookie)
	}
	callback, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer func() { _ = callback.Body.Close() }()
	return callback.StatusCode, nil
}

func devLogin(t *testing.T, base, subject string) *http.Cookie {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"subject": subject})
	resp, err := http.Post(base+"/api/dev/login", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		t.Fatalf("dev login status %d body %s", resp.StatusCode, b)
	}
	session := cookieNamed(resp.Cookies(), "groop_session")
	if session == nil {
		t.Fatal("dev login missing session cookie")
	}
	if !session.HttpOnly {
		t.Fatal("session cookie is not HttpOnly")
	}
	return session
}

func startServer(t *testing.T, cfg config.Config, google ports.AuthProvider) *httptest.Server {
	t.Helper()
	return startServerWithData(t, cfg, google, dev.DataProvider{})
}

func startServerWithData(t *testing.T, cfg config.Config, google ports.AuthProvider, data ports.ExternalDataProvider) *httptest.Server {
	t.Helper()
	return startServerWithProvidersAndData(t, cfg, map[string]ports.AuthProvider{"google": google}, data)
}

func startServerProviders(t *testing.T, cfg config.Config, login map[string]ports.AuthProvider) *httptest.Server {
	t.Helper()
	return startServerWithProvidersAndData(t, cfg, login, dev.DataProvider{})
}

func startServerWithProvidersAndData(t *testing.T, cfg config.Config, login map[string]ports.AuthProvider, data ports.ExternalDataProvider) *httptest.Server {
	t.Helper()
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatalf("db: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	handler, _ := api.New(cfg, sqlDB, login, data)
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return srv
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

func noRedirectClient() *http.Client {
	return &http.Client{
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func cookieNamed(cookies []*http.Cookie, name string) *http.Cookie {
	for _, c := range cookies {
		if c.Name == name {
			return c
		}
	}
	return nil
}

type stubAuth struct {
	ident ports.Identity
}

func stubGoogle(email string) stubAuth {
	return stubAuth{ident: ports.Identity{
		Provider:      "google",
		Subject:       "google-" + strings.ToLower(email),
		Email:         email,
		EmailVerified: true,
		DisplayName:   "Google User",
	}}
}

func (s stubAuth) AuthorizationURL(state string) string {
	return "https://accounts.google.test/auth?state=" + url.QueryEscape(state)
}

func (s stubAuth) Exchange(_ context.Context, code string) (ports.Identity, error) {
	if code != "good-code" {
		return ports.Identity{}, errBadCode
	}
	return s.ident, nil
}

func stubProvider(provider, subject, email string, verified bool) stubAuth {
	return stubAuth{ident: ports.Identity{
		Provider:      provider,
		Subject:       subject,
		Email:         email,
		EmailVerified: verified,
		DisplayName:   provider + " user",
	}}
}

type mutableStubProvider struct {
	ident ports.Identity
}

func (m *mutableStubProvider) AuthorizationURL(state string) string {
	return "https://auth.test/" + m.ident.Provider + "?state=" + url.QueryEscape(state)
}

func (m *mutableStubProvider) Exchange(_ context.Context, code string) (ports.Identity, error) {
	if code != "good-code" {
		return ports.Identity{}, errBadCode
	}
	return m.ident, nil
}

func completeProviderLogin(t *testing.T, base, provider string) (*http.Cookie, int) {
	t.Helper()
	client := noRedirectClient()
	start, err := client.Get(base + "/api/auth/" + provider + "/start")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = start.Body.Close() }()
	if start.StatusCode != http.StatusFound {
		return nil, start.StatusCode
	}
	stateCookie := cookieNamed(start.Cookies(), "groop_oauth_state")
	loc, err := url.Parse(start.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(http.MethodGet, base+"/api/auth/"+provider+"/callback?code=good-code&state="+url.QueryEscape(loc.Query().Get("state")), nil)
	if err != nil {
		t.Fatal(err)
	}
	if stateCookie != nil {
		req.AddCookie(stateCookie)
	}
	callback, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = callback.Body.Close() }()
	return cookieNamed(callback.Cookies(), "groop_session"), callback.StatusCode
}

func completeProviderLink(t *testing.T, base, provider string, session *http.Cookie, codeOverride string) (string, int) {
	t.Helper()
	client := noRedirectClient()
	startReq, err := http.NewRequest(http.MethodGet, base+"/api/auth/"+provider+"/link", nil)
	if err != nil {
		t.Fatal(err)
	}
	startReq.AddCookie(session)
	start, err := client.Do(startReq)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = start.Body.Close() }()
	if start.StatusCode != http.StatusFound {
		return "", start.StatusCode
	}
	cbURL := base + start.Header.Get("Location")
	if codeOverride != "" {
		loc, parseErr := url.Parse(start.Header.Get("Location"))
		if parseErr != nil {
			t.Fatal(parseErr)
		}
		cbURL = base + "/api/auth/" + provider + "/callback?code=" + url.QueryEscape(codeOverride) + "&state=" + url.QueryEscape(loc.Query().Get("state"))
	}
	cbReq, err := http.NewRequest(http.MethodGet, cbURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	cbReq.AddCookie(session)
	for _, c := range start.Cookies() {
		cbReq.AddCookie(c)
	}
	callback, err := client.Do(cbReq)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = callback.Body.Close() }()
	return callback.Header.Get("Location"), callback.StatusCode
}

type constError string

func (e constError) Error() string { return string(e) }

const errBadCode = constError("bad code")
