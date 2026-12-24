package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/api"
	"github.com/Verdant-Kernel/groop/backend/internal/config"
	"github.com/Verdant-Kernel/groop/backend/internal/db"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

type platformAccountBody struct {
	Provider        string  `json:"provider"`
	ExternalID      string  `json:"externalId"`
	DisplayName     string  `json:"displayName"`
	LastSyncedAt    *string `json:"lastSyncedAt"`
	LastSyncStatus  string  `json:"lastSyncStatus"`
	PrivacyWarning  bool    `json:"privacyWarning"`
	SyncedGameCount int64   `json:"syncedGameCount"`
	NextSyncAt      *string `json:"nextSyncAt"`
}

type platformStatusBody struct {
	SteamConfigured bool                  `json:"steamConfigured"`
	Accounts        []platformAccountBody `json:"accounts"`
}

type ownershipItemBody struct {
	GameID          int64    `json:"gameId"`
	SteamAppID      *int64   `json:"steamAppId"`
	Name            string   `json:"name"`
	Sources         []string `json:"sources"`
	PlaytimeMinutes int64    `json:"playtimeMinutes"`
}

type stubSteamProvider struct {
	steamID string
	library ports.SteamLibrary
	syncErr error
	hits    int
}

func (s *stubSteamProvider) AuthorizationURL(returnTo, _ string) (string, error) {
	return "https://steamcommunity.test/openid/login?return_to=" + url.QueryEscape(returnTo), nil
}

func (s *stubSteamProvider) VerifyOpenID(_ context.Context, query url.Values) (string, error) {
	if query.Get("openid.mode") != "id_res" {
		return "", errors.New("bad openid mode")
	}
	return s.steamID, nil
}

func (s *stubSteamProvider) GetOwnedGames(_ context.Context, _ string) (ports.SteamLibrary, error) {
	s.hits++
	if s.syncErr != nil {
		return ports.SteamLibrary{}, s.syncErr
	}
	return s.library, nil
}

func startServerWithOptions(t *testing.T, cfg config.Config, google ports.AuthProvider, opts ...api.Option) *httptest.Server {
	t.Helper()
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatalf("db: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": google}, opts...)
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return srv
}

func sessionForGoogleLogin(t *testing.T, base string) *http.Cookie {
	t.Helper()
	client := noRedirectClient()
	start, err := client.Get(base + "/api/auth/google/start")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = start.Body.Close() }()
	stateCookie := cookieNamed(start.Cookies(), "groop_oauth_state")
	loc, err := url.Parse(start.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(http.MethodGet, base+"/api/auth/google/callback?code=good-code&state="+url.QueryEscape(loc.Query().Get("state")), nil)
	if err != nil {
		t.Fatal(err)
	}
	req.AddCookie(stateCookie)
	cb, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cb.Body.Close() }()
	if cb.StatusCode != http.StatusFound {
		body, _ := io.ReadAll(cb.Body)
		t.Fatalf("google callback status %d body %s", cb.StatusCode, body)
	}
	session := cookieNamed(cb.Cookies(), "groop_session")
	if session == nil {
		t.Fatal("missing session cookie")
	}
	return session
}

func TestSteamOpenIDConnectSyncsLibraryAndEnforcesCSRFAndUniqueness(t *testing.T) {
	t.Run("unconfigured live steam reports false and 503 on start", func(t *testing.T) {
		cfg := testConfig(t, false)
		srv := startServerWithOptions(t, cfg, stubGoogle("pat@example.com"))
		session := sessionForGoogleLogin(t, srv.URL)

		status := getPlatformStatus(t, srv.URL, session)
		if status.SteamConfigured || len(status.Accounts) != 0 {
			t.Fatalf("expected unconfigured empty status, got %+v", status)
		}

		req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/platform/steam/start", nil)
		req.AddCookie(session)
		resp, err := noRedirectClient().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = resp.Body.Close() }()
		if resp.StatusCode != http.StatusServiceUnavailable {
			t.Fatalf("status=%d, want 503", resp.StatusCode)
		}
	})

	cfg := testConfig(t, false)
	cfg.SteamReturnURL = "https://groop.test/api/platform/steam/callback"
	steam := &stubSteamProvider{
		steamID: "76561198055555555",
		library: ports.SteamLibrary{
			Games: []ports.SteamOwnedGame{
				{AppID: 553850, Name: "HELLDIVERS 2", PlaytimeMinutes: 400},
				{AppID: 548430, Name: "Deep Rock Galactic", PlaytimeMinutes: 250},
			},
		},
	}

	// Allow two distinct users to log in sequentially.
	currentGoogleEmail := "first@example.com"
	dynamicGoogle := dynamicStubAuth{emailFn: func() string { return currentGoogleEmail }}

	srv := startServerWithOptions(t, cfg, dynamicGoogle, api.WithSteam(steam))
	client := noRedirectClient()

	unauthStart, err := client.Get(srv.URL + "/api/platform/steam/start")
	if err != nil {
		t.Fatal(err)
	}
	_ = unauthStart.Body.Close()
	if unauthStart.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauth start status=%d, want 401", unauthStart.StatusCode)
	}

	user1 := sessionForGoogleLogin(t, srv.URL)
	startReq, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/platform/steam/start", nil)
	startReq.AddCookie(user1)
	startResp, err := client.Do(startReq)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = startResp.Body.Close() }()
	if startResp.StatusCode != http.StatusFound {
		body, _ := io.ReadAll(startResp.Body)
		t.Fatalf("steam start status=%d body=%s", startResp.StatusCode, body)
	}
	steamStateCookie := cookieNamed(startResp.Cookies(), "groop_steam_state")
	if steamStateCookie == nil || !steamStateCookie.HttpOnly {
		t.Fatalf("missing or non-HttpOnly groop_steam_state cookie: %#v", steamStateCookie)
	}

	loc, err := url.Parse(startResp.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	returnTo, err := url.Parse(loc.Query().Get("return_to"))
	if err != nil {
		t.Fatal(err)
	}
	state := returnTo.Query().Get("state")
	if state == "" || state != steamStateCookie.Value {
		t.Fatalf("state=%q cookie=%q", state, steamStateCookie.Value)
	}

	// Tampered CSRF state must be rejected.
	badReq, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/platform/steam/callback?state=tampered&openid.mode=id_res", nil)
	badReq.AddCookie(user1)
	badReq.AddCookie(steamStateCookie)
	badResp, err := client.Do(badReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = badResp.Body.Close()
	if badResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("tampered state status=%d, want 400", badResp.StatusCode)
	}

	// Signed return_to state must match the CSRF cookie, not only the unsigned query.
	mismatchReturnTo := url.QueryEscape(cfg.SteamReturnURL + "?state=attacker-state")
	mismatchReq, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/platform/steam/callback?state="+url.QueryEscape(state)+"&openid.mode=id_res&openid.return_to="+mismatchReturnTo, nil)
	mismatchReq.AddCookie(user1)
	mismatchReq.AddCookie(steamStateCookie)
	mismatchResp, err := client.Do(mismatchReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = mismatchResp.Body.Close()
	if mismatchResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("mismatched return_to state status=%d, want 400", mismatchResp.StatusCode)
	}

	// Valid callback links account and immediately syncs library.
	cbReq, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/platform/steam/callback?state="+url.QueryEscape(state)+"&openid.mode=id_res&openid.return_to="+url.QueryEscape(returnTo.String()), nil)
	cbReq.AddCookie(user1)
	cbReq.AddCookie(steamStateCookie)
	cbResp, err := client.Do(cbReq)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cbResp.Body.Close() }()
	if cbResp.StatusCode != http.StatusFound {
		body, _ := io.ReadAll(cbResp.Body)
		t.Fatalf("steam callback status=%d body=%s", cbResp.StatusCode, body)
	}
	if cbResp.Header.Get("Location") != "/?view=settings" {
		t.Fatalf("callback redirect=%q, want /?view=settings", cbResp.Header.Get("Location"))
	}

	status := getPlatformStatus(t, srv.URL, user1)
	if !status.SteamConfigured || len(status.Accounts) != 1 {
		t.Fatalf("status=%+v", status)
	}
	acct := status.Accounts[0]
	if acct.Provider != "steam" || acct.ExternalID != "76561198055555555" || acct.LastSyncStatus != "ok" || acct.PrivacyWarning || acct.SyncedGameCount != 2 || acct.LastSyncedAt == nil {
		t.Fatalf("account=%+v", acct)
	}

	// Second distinct User trying to link the same SteamID64 receives 409 Conflict.
	currentGoogleEmail = "second@example.com"
	user2 := sessionForGoogleLogin(t, srv.URL)
	start2Req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/platform/steam/start", nil)
	start2Req.AddCookie(user2)
	start2Resp, err := client.Do(start2Req)
	if err != nil {
		t.Fatal(err)
	}
	_ = start2Resp.Body.Close()
	cookie2 := cookieNamed(start2Resp.Cookies(), "groop_steam_state")
	cb2Req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/platform/steam/callback?state="+url.QueryEscape(cookie2.Value)+"&openid.mode=id_res&openid.return_to="+url.QueryEscape(cfg.SteamReturnURL+"?state="+cookie2.Value), nil)
	cb2Req.AddCookie(user2)
	cb2Req.AddCookie(cookie2)
	cb2Resp, err := client.Do(cb2Req)
	if err != nil {
		t.Fatal(err)
	}
	_ = cb2Resp.Body.Close()
	if cb2Resp.StatusCode != http.StatusConflict {
		t.Fatalf("duplicate steamid link status=%d, want 409", cb2Resp.StatusCode)
	}
}

func TestSteamSyncCooldownBoundaryAndTransientFailure(t *testing.T) {
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	steam := &stubSteamProvider{
		steamID: "76561198000000001",
		library: ports.SteamLibrary{
			Games: []ports.SteamOwnedGame{
				{AppID: 553850, Name: "HELLDIVERS 2", PlaytimeMinutes: 100},
				{AppID: 548430, Name: "Deep Rock Galactic", PlaytimeMinutes: 50},
			},
		},
	}
	cfg := testConfig(t, true)
	srv := startServerWithOptions(t, cfg, stubGoogle("user@example.com"), api.WithSteam(steam), api.WithClock(func() time.Time { return now }))
	ada := devLogin(t, srv.URL, "ada")

	connected := devConnectSteam(t, srv.URL, ada)
	if connected.SyncedGameCount != 2 || steam.hits != 1 {
		t.Fatalf("connected=%+v hits=%d", connected, steam.hits)
	}

	// Just below 10-minute cooldown (9m59s): rejected with 429, no upstream call.
	now = now.Add(9*time.Minute + 59*time.Second)
	early := doJSON(t, http.MethodPost, srv.URL+"/api/platform/steam/sync", ada, nil)
	_ = early.Body.Close()
	if early.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("9m59s sync status=%d, want 429", early.StatusCode)
	}
	if steam.hits != 1 {
		t.Fatalf("expected no upstream hit during cooldown, hits=%d", steam.hits)
	}

	// Exact 10-minute boundary (10m00s): allowed, prunes removed game and adds new game.
	now = now.Add(1 * time.Second)
	steam.library = ports.SteamLibrary{
		Games: []ports.SteamOwnedGame{
			{AppID: 553850, Name: "HELLDIVERS 2", PlaytimeMinutes: 180},
			{AppID: 281990, Name: "Stellaris", PlaytimeMinutes: 900},
		},
	}
	okResp := doJSON(t, http.MethodPost, srv.URL+"/api/platform/steam/sync", ada, nil)
	defer func() { _ = okResp.Body.Close() }()
	if okResp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(okResp.Body)
		t.Fatalf("10m00s sync status=%d body=%s", okResp.StatusCode, body)
	}
	if steam.hits != 2 {
		t.Fatalf("hits=%d, want 2", steam.hits)
	}

	owned := listUserOwnership(t, srv.URL, ada)
	if !hasOwnershipSource(owned, "HELLDIVERS 2", "steam") || !hasOwnershipSource(owned, "Stellaris", "steam") {
		t.Fatalf("expected updated steam ownership, got %+v", owned)
	}
	if hasOwnershipSource(owned, "Deep Rock Galactic", "steam") {
		t.Fatalf("refunded steam game should have been pruned: %+v", owned)
	}

	// Upstream error after cooldown does not reset cooldown clock, allowing immediate retry.
	now = now.Add(10 * time.Minute)
	steam.syncErr = errors.New("steam upstream 503")
	failResp := doJSON(t, http.MethodPost, srv.URL+"/api/platform/steam/sync", ada, nil)
	_ = failResp.Body.Close()
	if failResp.StatusCode != http.StatusBadGateway {
		t.Fatalf("upstream failure status=%d, want 502", failResp.StatusCode)
	}
	errStatus := getPlatformStatus(t, srv.URL, ada)
	if errStatus.Accounts[0].LastSyncStatus != "error" {
		t.Fatalf("status after error=%+v", errStatus.Accounts[0])
	}

	now = now.Add(1 * time.Second)
	steam.syncErr = nil
	retryResp := doJSON(t, http.MethodPost, srv.URL+"/api/platform/steam/sync", ada, nil)
	_ = retryResp.Body.Close()
	if retryResp.StatusCode != http.StatusOK {
		t.Fatalf("immediate retry after error status=%d, want 200", retryResp.StatusCode)
	}
}

func TestSteamPrivateLibraryDetectionAndDevModePersonas(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	casey := devLogin(t, srv.URL, "casey")

	adaAcct := devConnectSteam(t, srv.URL, ada)
	if adaAcct.PrivacyWarning || adaAcct.LastSyncStatus != "ok" || adaAcct.SyncedGameCount != 5 {
		t.Fatalf("ada steam account=%+v", adaAcct)
	}

	// Casey's seeded dev Steam library is private.
	caseyAcct := devConnectSteam(t, srv.URL, casey)
	if !caseyAcct.PrivacyWarning || caseyAcct.LastSyncStatus != "private" || caseyAcct.SyncedGameCount != 0 {
		t.Fatalf("casey private steam account=%+v", caseyAcct)
	}

	// Casey still sees known Games so manual Ownership fallback works immediately.
	caseyGames := listUserOwnership(t, srv.URL, casey)
	if len(caseyGames) < 5 {
		t.Fatalf("expected seeded known Games for manual fallback, got %d", len(caseyGames))
	}

	// Offline OpenID redirect + callback flow also works in DEV_MODE=true.
	blake := devLogin(t, srv.URL, "blake")
	client := noRedirectClient()
	startReq, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/platform/steam/start", nil)
	startReq.AddCookie(blake)
	startResp, err := client.Do(startReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = startResp.Body.Close()
	if startResp.StatusCode != http.StatusFound {
		t.Fatalf("dev steam start status=%d, want 302", startResp.StatusCode)
	}
	blakeState := cookieNamed(startResp.Cookies(), "groop_steam_state")
	locURL, err := url.Parse(startResp.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	cbReq, _ := http.NewRequest(http.MethodGet, srv.URL+locURL.Path+"?"+locURL.RawQuery, nil)
	cbReq.AddCookie(blake)
	cbReq.AddCookie(blakeState)
	cbResp, err := client.Do(cbReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = cbResp.Body.Close()
	if cbResp.StatusCode != http.StatusFound {
		t.Fatalf("dev steam callback status=%d, want 302", cbResp.StatusCode)
	}
	blakeStatus := getPlatformStatus(t, srv.URL, blake)
	if len(blakeStatus.Accounts) != 1 || blakeStatus.Accounts[0].SyncedGameCount != 5 {
		t.Fatalf("blake status after dev openid=%+v", blakeStatus)
	}

	// Switching an existing public library to private sets privacyWarning without wiping existing synced games.
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	toggleSteam := &stubSteamProvider{
		steamID: "76561198077777777",
		library: ports.SteamLibrary{
			Games: []ports.SteamOwnedGame{{AppID: 553850, Name: "HELLDIVERS 2", PlaytimeMinutes: 60}},
		},
	}
	toggleSrv := startServerWithOptions(t, testConfig(t, true), stubGoogle("user@example.com"), api.WithSteam(toggleSteam), api.WithClock(func() time.Time { return now }))
	drew := devLogin(t, toggleSrv.URL, "drew")
	_ = devConnectSteam(t, toggleSrv.URL, drew)

	now = now.Add(11 * time.Minute)
	toggleSteam.library = ports.SteamLibrary{Private: true}
	privSync := doJSON(t, http.MethodPost, toggleSrv.URL+"/api/platform/steam/sync", drew, nil)
	_ = privSync.Body.Close()
	if privSync.StatusCode != http.StatusOK {
		t.Fatalf("private resync status=%d, want 200", privSync.StatusCode)
	}
	drewStatus := getPlatformStatus(t, toggleSrv.URL, drew)
	if !drewStatus.Accounts[0].PrivacyWarning || drewStatus.Accounts[0].LastSyncStatus != "private" || drewStatus.Accounts[0].SyncedGameCount != 1 {
		t.Fatalf("expected privacyWarning while preserving existing game: %+v", drewStatus.Accounts[0])
	}

	// Outside DEV_MODE, /api/dev/steam/connect returns 404.
	prodSrv := startServer(t, testConfig(t, false), stubGoogle("prod@example.com"))
	prodSession := sessionForGoogleLogin(t, prodSrv.URL)
	devResp := doJSON(t, http.MethodPost, prodSrv.URL+"/api/dev/steam/connect", prodSession, nil)
	_ = devResp.Body.Close()
	if devResp.StatusCode != http.StatusNotFound {
		t.Fatalf("prod dev steam connect status=%d, want 404", devResp.StatusCode)
	}
}

func TestUnlinkBusyWhileSteamSyncInFlight(t *testing.T) {
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	steam := &blockingSteamProvider{
		stubSteamProvider: stubSteamProvider{
			steamID: "76561198000000001",
			library: ports.SteamLibrary{
				Games: []ports.SteamOwnedGame{{AppID: 553850, Name: "HELLDIVERS 2", PlaytimeMinutes: 40}},
			},
		},
	}
	cfg := testConfig(t, true)
	srv := startServerWithOptions(t, cfg, stubGoogle("user@example.com"), api.WithSteam(steam), api.WithClock(func() time.Time { return now }))
	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)

	now = now.Add(10 * time.Minute)
	steam.started = make(chan struct{})
	steam.release = make(chan struct{})
	syncDone := make(chan int, 1)
	go func() {
		req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/platform/steam/sync", nil)
		if err != nil {
			syncDone <- 0
			return
		}
		req.AddCookie(ada)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			syncDone <- 0
			return
		}
		syncDone <- resp.StatusCode
		_ = resp.Body.Close()
	}()
	<-steam.started

	unlinkResp := doJSON(t, http.MethodDelete, srv.URL+"/api/platform/steam", ada, nil)
	_ = unlinkResp.Body.Close()
	if unlinkResp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("unlink during sync status=%d, want 429", unlinkResp.StatusCode)
	}

	close(steam.release)
	if status := <-syncDone; status != http.StatusOK {
		t.Fatalf("in-flight sync status=%d, want 200", status)
	}
	status := getPlatformStatus(t, srv.URL, ada)
	if len(status.Accounts) != 1 {
		t.Fatalf("busy unlink must leave the Platform Account, got %+v", status.Accounts)
	}
}

type blockingSteamProvider struct {
	stubSteamProvider
	started chan struct{}
	release chan struct{}
}

func (s *blockingSteamProvider) GetOwnedGames(ctx context.Context, steamID string) (ports.SteamLibrary, error) {
	if s.started != nil {
		select {
		case <-s.started:
		default:
			close(s.started)
		}
		<-s.release
	}
	return s.stubSteamProvider.GetOwnedGames(ctx, steamID)
}

func TestManualOwnershipAndUnlinkPreservesManual(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")

	// Unknown Game ID returns 404.
	unknownResp := doJSON(t, http.MethodPut, srv.URL+"/api/me/ownership/999999", ada, nil)
	_ = unknownResp.Body.Close()
	if unknownResp.StatusCode != http.StatusNotFound {
		t.Fatalf("unknown game manual ownership status=%d, want 404", unknownResp.StatusCode)
	}

	// Connect Ada's Steam (owns HELLDIVERS 2, Deep Rock Galactic, etc., does NOT own Factorio).
	_ = devConnectSteam(t, srv.URL, ada)
	games := listUserOwnership(t, srv.URL, ada)
	helldiversID := findGameIDByName(t, games, "HELLDIVERS 2")
	drgID := findGameIDByName(t, games, "Deep Rock Galactic")
	factorioID := findGameIDByName(t, games, "Factorio")

	// Mark manual Ownership on both a Steam-owned Game (HELLDIVERS 2) and a non-Steam Game (Factorio).
	putManualOwnership(t, srv.URL, ada, helldiversID)
	putManualOwnership(t, srv.URL, ada, factorioID)

	// Toggle manual Ownership on DRG then remove manual Ownership on DRG -> Steam Ownership on DRG stays intact!
	putManualOwnership(t, srv.URL, ada, drgID)
	deleteManualOwnership(t, srv.URL, ada, drgID)

	beforeUnlink := listUserOwnership(t, srv.URL, ada)
	if !hasOwnershipSource(beforeUnlink, "HELLDIVERS 2", "steam") || !hasOwnershipSource(beforeUnlink, "HELLDIVERS 2", "manual") {
		t.Fatalf("expected both steam and manual on HELLDIVERS 2: %+v", beforeUnlink)
	}
	if !hasOwnershipSource(beforeUnlink, "Deep Rock Galactic", "steam") || hasOwnershipSource(beforeUnlink, "Deep Rock Galactic", "manual") {
		t.Fatalf("expected steam-only on DRG after removing manual: %+v", beforeUnlink)
	}
	if !hasOwnershipSource(beforeUnlink, "Factorio", "manual") || hasOwnershipSource(beforeUnlink, "Factorio", "steam") {
		t.Fatalf("expected manual-only on Factorio: %+v", beforeUnlink)
	}

	// Unlink Steam Platform Account.
	unlinkResp := doJSON(t, http.MethodDelete, srv.URL+"/api/platform/steam", ada, nil)
	_ = unlinkResp.Body.Close()
	if unlinkResp.StatusCode != http.StatusNoContent {
		t.Fatalf("unlink status=%d, want 204", unlinkResp.StatusCode)
	}

	status := getPlatformStatus(t, srv.URL, ada)
	if len(status.Accounts) != 0 {
		t.Fatalf("expected 0 platform accounts after unlink, got %+v", status.Accounts)
	}

	afterUnlink := listUserOwnership(t, srv.URL, ada)
	if hasOwnershipSource(afterUnlink, "HELLDIVERS 2", "steam") || !hasOwnershipSource(afterUnlink, "HELLDIVERS 2", "manual") {
		t.Fatalf("HELLDIVERS 2 should keep manual and drop steam: %+v", afterUnlink)
	}
	if hasOwnershipSource(afterUnlink, "Deep Rock Galactic", "steam") || hasOwnershipSource(afterUnlink, "Deep Rock Galactic", "manual") {
		t.Fatalf("DRG should have no ownership after unlink: %+v", afterUnlink)
	}
	if !hasOwnershipSource(afterUnlink, "Factorio", "manual") {
		t.Fatalf("Factorio manual ownership should survive unlink: %+v", afterUnlink)
	}
}

type dynamicStubAuth struct {
	emailFn func() string
}

func (d dynamicStubAuth) AuthorizationURL(state string) string {
	return "https://accounts.google.test/auth?state=" + url.QueryEscape(state)
}

func (d dynamicStubAuth) Exchange(_ context.Context, code string) (ports.Identity, error) {
	if code != "good-code" {
		return ports.Identity{}, errBadCode
	}
	email := d.emailFn()
	return ports.Identity{
		Provider:      "google",
		Subject:       "google-" + email,
		Email:         email,
		EmailVerified: true,
		DisplayName:   email,
	}, nil
}

func getPlatformStatus(t *testing.T, base string, session *http.Cookie) platformStatusBody {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/platform", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("get platform status %d body %s", resp.StatusCode, body)
	}
	var out platformStatusBody
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func devConnectSteam(t *testing.T, base string, session *http.Cookie) platformAccountBody {
	t.Helper()
	resp := doJSON(t, http.MethodPost, base+"/api/dev/steam/connect", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("dev connect steam status %d body %s", resp.StatusCode, body)
	}
	var out platformAccountBody
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func listUserOwnership(t *testing.T, base string, session *http.Cookie) []ownershipItemBody {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/me/ownership", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("list ownership status %d body %s", resp.StatusCode, body)
	}
	var out []ownershipItemBody
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func putManualOwnership(t *testing.T, base string, session *http.Cookie, gameID int64) {
	t.Helper()
	resp := doJSON(t, http.MethodPut, base+"/api/me/ownership/"+strconv.FormatInt(gameID, 10), session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("put manual ownership status %d body %s", resp.StatusCode, body)
	}
}

func deleteManualOwnership(t *testing.T, base string, session *http.Cookie, gameID int64) {
	t.Helper()
	resp := doJSON(t, http.MethodDelete, base+"/api/me/ownership/"+strconv.FormatInt(gameID, 10), session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("delete manual ownership status %d body %s", resp.StatusCode, body)
	}
}

func findGameIDByName(t *testing.T, items []ownershipItemBody, name string) int64 {
	t.Helper()
	for _, item := range items {
		if item.Name == name {
			return item.GameID
		}
	}
	t.Fatalf("game %q not found in %+v", name, items)
	return 0
}

func hasOwnershipSource(items []ownershipItemBody, name, want string) bool {
	for _, item := range items {
		if item.Name == name {
			for _, src := range item.Sources {
				if src == want {
					return true
				}
			}
		}
	}
	return false
}
