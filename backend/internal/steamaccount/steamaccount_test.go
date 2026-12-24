package steamaccount_test

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/db"
	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
	"github.com/Verdant-Kernel/groop/backend/internal/steamaccount"
)

type stubSteam struct {
	mu      sync.Mutex
	steamID string
	library ports.SteamLibrary
	syncErr error
	onFetch func()
	started chan struct{}
	release chan struct{}
}

func (s *stubSteam) AuthorizationURL(returnTo, _ string) (string, error) {
	return "https://steamcommunity.test/openid/login?return_to=" + url.QueryEscape(returnTo), nil
}

func (s *stubSteam) VerifyOpenID(_ context.Context, query url.Values) (string, error) {
	if query.Get("openid.mode") != "id_res" {
		return "", errors.New("bad openid mode")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.steamID, nil
}

func (s *stubSteam) GetOwnedGames(_ context.Context, _ string) (ports.SteamLibrary, error) {
	if s.started != nil {
		select {
		case <-s.started:
		default:
			close(s.started)
		}
		<-s.release
	}
	if s.onFetch != nil {
		s.onFetch()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.syncErr != nil {
		return ports.SteamLibrary{}, s.syncErr
	}
	return s.library, nil
}

func (s *stubSteam) setSteamID(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.steamID = id
}

func (s *stubSteam) setLibrary(lib ports.SteamLibrary) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.library = lib
}

func (s *stubSteam) setSyncErr(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.syncErr = err
}

type recorder struct {
	mu    sync.Mutex
	calls []int64
	err   error
}

func (r *recorder) enrich(_ context.Context, userID int64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.calls = append(r.calls, userID)
	return r.err
}

func (r *recorder) count() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.calls)
}

type harness struct {
	t      *testing.T
	db     *sql.DB
	q      *gendb.Queries
	steam  *stubSteam
	enrich *recorder
	now    time.Time
	mod    *steamaccount.Module
}

func newHarness(t *testing.T, devMode bool) *harness {
	t.Helper()
	sqlDB, err := db.Open(context.Background(), filepath.Join(t.TempDir(), "groop.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	h := &harness{
		t:      t,
		db:     sqlDB,
		q:      gendb.New(sqlDB),
		steam:  &stubSteam{steamID: "76561198055555555", library: publicLibrary("HELLDIVERS 2", 553850, 40)},
		enrich: &recorder{},
		now:    time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC),
	}
	h.mod = steamaccount.New(sqlDB, h.steam, h.enrich.enrich, func() time.Time { return h.now }, devMode)
	return h
}

func publicLibrary(name string, appID, playtime int64) ports.SteamLibrary {
	return ports.SteamLibrary{Games: []ports.SteamOwnedGame{{AppID: appID, Name: name, PlaytimeMinutes: playtime}}}
}

func (h *harness) user(email string) int64 {
	h.t.Helper()
	row, err := h.q.CreateUser(context.Background(), gendb.CreateUserParams{Email: email, DisplayName: email})
	if err != nil {
		h.t.Fatal(err)
	}
	return row.ID
}

func (h *harness) finishOpenID(userID int64, email string) (steamaccount.Account, error) {
	h.t.Helper()
	start, err := h.mod.StartOpenID("http://localhost:3000/api/platform/steam/callback")
	if err != nil {
		h.t.Fatal(err)
	}
	query := url.Values{}
	query.Set("state", start.State)
	query.Set("openid.mode", "id_res")
	query.Set("openid.return_to", "http://localhost:3000/api/platform/steam/callback?state="+url.QueryEscape(start.State))
	return h.mod.FinishOpenID(context.Background(), userID, email, start.State, start.State, query)
}

func (h *harness) steamGames(userID int64) []string {
	h.t.Helper()
	rows, err := h.db.Query(`
		SELECT g.name FROM user_game_ownership ugo
		JOIN games g ON g.id = ugo.game_id
		WHERE ugo.user_id = ? AND ugo.source = 'steam'
		ORDER BY g.name`, userID)
	if err != nil {
		h.t.Fatal(err)
	}
	defer func() { _ = rows.Close() }()
	var names []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			h.t.Fatal(err)
		}
		names = append(names, name)
	}
	return names
}

func (h *harness) playtime(userID int64, name string) int64 {
	h.t.Helper()
	var playtime int64
	err := h.db.QueryRow(`
		SELECT ugo.playtime_minutes FROM user_game_ownership ugo
		JOIN games g ON g.id = ugo.game_id
		WHERE ugo.user_id = ? AND ugo.source = 'steam' AND g.name = ?`, userID, name).Scan(&playtime)
	if err != nil {
		h.t.Fatal(err)
	}
	return playtime
}

func (h *harness) addManual(userID int64, name string, appID int64) {
	h.t.Helper()
	game, err := h.q.UpsertSteamGame(context.Background(), gendb.UpsertSteamGameParams{
		SteamAppID: sql.NullInt64{Int64: appID, Valid: true},
		Name:       name,
	})
	if err != nil {
		h.t.Fatal(err)
	}
	if err := h.q.UpsertUserGameOwnership(context.Background(), gendb.UpsertUserGameOwnershipParams{
		UserID:          userID,
		GameID:          game.ID,
		Source:          "manual",
		PlaytimeMinutes: 0,
		SyncedAt:        h.now.Format(time.RFC3339),
	}); err != nil {
		h.t.Fatal(err)
	}
}

func (h *harness) hasManual(userID int64, name string) bool {
	h.t.Helper()
	var n int
	err := h.db.QueryRow(`
		SELECT COUNT(*) FROM user_game_ownership ugo
		JOIN games g ON g.id = ugo.game_id
		WHERE ugo.user_id = ? AND ugo.source = 'manual' AND g.name = ?`, userID, name).Scan(&n)
	if err != nil {
		h.t.Fatal(err)
	}
	return n == 1
}

func (h *harness) ageAccount(userID int64, age time.Duration) {
	h.t.Helper()
	aged := h.now.Add(-age).UTC().Format(time.RFC3339)
	if _, err := h.db.Exec(`UPDATE platform_accounts SET last_synced_at = ? WHERE user_id = ? AND provider = 'steam'`, aged, userID); err != nil {
		h.t.Fatal(err)
	}
}

func (h *harness) accountStatus(userID int64) (externalID, status string, lastSynced sql.NullString, ok bool) {
	h.t.Helper()
	err := h.db.QueryRow(`
		SELECT external_id, last_sync_status, last_synced_at
		FROM platform_accounts WHERE user_id = ? AND provider = 'steam'`, userID).Scan(&externalID, &status, &lastSynced)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", sql.NullString{}, false
	}
	if err != nil {
		h.t.Fatal(err)
	}
	return externalID, status, lastSynced, true
}

func TestSyncCooldownBoundaryAllowsExactTenMinutes(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); err != nil {
		t.Fatal(err)
	}

	h.now = h.now.Add(9*time.Minute + 59*time.Second)
	if _, err := h.mod.Sync(context.Background(), userID); !errors.Is(err, steamaccount.ErrCooldown) {
		t.Fatalf("9m59s sync err=%v, want cooldown", err)
	}

	h.now = h.now.Add(1 * time.Second)
	h.steam.setLibrary(ports.SteamLibrary{Games: []ports.SteamOwnedGame{
		{AppID: 553850, Name: "HELLDIVERS 2", PlaytimeMinutes: 90},
		{AppID: 281990, Name: "Stellaris", PlaytimeMinutes: 12},
	}})
	acct, err := h.mod.Sync(context.Background(), userID)
	if err != nil {
		t.Fatal(err)
	}
	if acct.LastSyncStatus != "ok" || acct.SyncedGameCount != 2 {
		t.Fatalf("account=%+v", acct)
	}
	if h.playtime(userID, "HELLDIVERS 2") != 90 {
		t.Fatalf("playtime=%d", h.playtime(userID, "HELLDIVERS 2"))
	}
}

func TestSyncErrorDoesNotStartCooldown(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	connected, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost")
	if err != nil {
		t.Fatal(err)
	}
	if connected.LastSyncedAt == nil {
		t.Fatal("expected last synced time after connect")
	}
	syncedAt := *connected.LastSyncedAt

	h.now = h.now.Add(10 * time.Minute)
	h.steam.setSyncErr(errors.New("steam upstream 503"))
	if _, err := h.mod.Sync(context.Background(), userID); !errors.Is(err, steamaccount.ErrLibraryFetch) {
		t.Fatalf("sync err=%v, want library fetch", err)
	}
	_, status, lastSynced, ok := h.accountStatus(userID)
	if !ok || status != "error" || !lastSynced.Valid || lastSynced.String != syncedAt {
		t.Fatalf("status=%s lastSynced=%+v want error and unchanged %s", status, lastSynced, syncedAt)
	}

	h.now = h.now.Add(1 * time.Second)
	h.steam.setSyncErr(nil)
	if _, err := h.mod.Sync(context.Background(), userID); err != nil {
		t.Fatalf("immediate retry after error: %v", err)
	}
}

func TestConnectSwitchingSteamIDDropsSteamOwnershipAndKeepsManual(t *testing.T) {
	h := newHarness(t, false)
	userID := h.user("pat@example.com")
	if _, err := h.finishOpenID(userID, "pat@example.com"); err != nil {
		t.Fatal(err)
	}
	h.addManual(userID, "Factorio", 427520)

	h.steam.setSteamID("76561198066666666")
	h.steam.setLibrary(publicLibrary("Stellaris", 281990, 15))
	acct, err := h.finishOpenID(userID, "pat@example.com")
	if err != nil {
		t.Fatal(err)
	}
	if acct.ExternalID != "76561198066666666" {
		t.Fatalf("external id=%s", acct.ExternalID)
	}
	games := h.steamGames(userID)
	if len(games) != 1 || games[0] != "Stellaris" {
		t.Fatalf("steam ownership after switch=%v", games)
	}
	if !h.hasManual(userID, "Factorio") {
		t.Fatal("manual Ownership should survive SteamID switch")
	}
}

func TestConnectRejectsSteamIDAlreadyLinkedToAnotherUser(t *testing.T) {
	h := newHarness(t, false)
	first := h.user("one@example.com")
	second := h.user("two@example.com")
	if _, err := h.finishOpenID(first, "one@example.com"); err != nil {
		t.Fatal(err)
	}
	if _, err := h.finishOpenID(second, "two@example.com"); !errors.Is(err, steamaccount.ErrAlreadyLinked) {
		t.Fatalf("duplicate steam id err=%v, want already linked", err)
	}
}

func TestOpenIDKeepsLinkWhenLibraryFetchFails(t *testing.T) {
	h := newHarness(t, false)
	userID := h.user("pat@example.com")
	h.steam.setSyncErr(errors.New("steam library down"))
	acct, err := h.finishOpenID(userID, "pat@example.com")
	if err != nil {
		t.Fatal(err)
	}
	if acct.LastSyncStatus != "error" || acct.ExternalID != "76561198055555555" || acct.NextSyncAt != nil {
		t.Fatalf("keep-link account=%+v", acct)
	}
	if h.enrich.count() != 0 {
		t.Fatalf("keep-link must not enrich, calls=%d", h.enrich.count())
	}
}

func TestDEVConnectAbortsWhenLibraryFetchFails(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	h.steam.setSyncErr(errors.New("steam library down"))
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); !errors.Is(err, steamaccount.ErrLibraryFetch) {
		t.Fatalf("dev connect err=%v, want library fetch", err)
	}
	if _, _, _, ok := h.accountStatus(userID); ok {
		t.Fatal("failed DEV connect must not leave a Platform Account")
	}
}

func TestPrivatePersistPreservesExistingSteamOwnership(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); err != nil {
		t.Fatal(err)
	}
	h.now = h.now.Add(10 * time.Minute)
	h.steam.setLibrary(ports.SteamLibrary{Private: true})
	acct, err := h.mod.Sync(context.Background(), userID)
	if err != nil {
		t.Fatal(err)
	}
	if acct.LastSyncStatus != "private" || !acct.PrivacyWarning || acct.SyncedGameCount != 1 {
		t.Fatalf("private account=%+v", acct)
	}
	games := h.steamGames(userID)
	if len(games) != 1 || games[0] != "HELLDIVERS 2" {
		t.Fatalf("private persist should keep steam ownership, got %v", games)
	}
}

func TestRefreshDueSkipsLockedUserAndDoesNotCountThem(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); err != nil {
		t.Fatal(err)
	}
	h.ageAccount(userID, 8*24*time.Hour)

	h.steam.started = make(chan struct{})
	h.steam.release = make(chan struct{})
	syncDone := make(chan error, 1)
	go func() {
		_, err := h.mod.Sync(context.Background(), userID)
		syncDone <- err
	}()
	<-h.steam.started

	refreshed, err := h.mod.RefreshDue(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if refreshed != 0 {
		t.Fatalf("locked user counted as refreshed: %d", refreshed)
	}

	close(h.steam.release)
	if err := <-syncDone; err != nil {
		t.Fatal(err)
	}
}

func TestUnlinkBusyWhileSyncHoldsLock(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); err != nil {
		t.Fatal(err)
	}
	h.now = h.now.Add(10 * time.Minute)

	h.steam.started = make(chan struct{})
	h.steam.release = make(chan struct{})
	syncDone := make(chan error, 1)
	go func() {
		_, err := h.mod.Sync(context.Background(), userID)
		syncDone <- err
	}()
	<-h.steam.started

	if err := h.mod.Unlink(context.Background(), userID); !errors.Is(err, steamaccount.ErrInProgress) {
		t.Fatalf("unlink during sync err=%v, want in progress", err)
	}

	close(h.steam.release)
	if err := <-syncDone; err != nil {
		t.Fatal(err)
	}
	if _, _, _, ok := h.accountStatus(userID); !ok {
		t.Fatal("busy unlink must not drop the Platform Account")
	}
}

func TestSyncAbortsWhenSteamIDChangesDuringFetch(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); err != nil {
		t.Fatal(err)
	}
	h.now = h.now.Add(10 * time.Minute)
	h.steam.onFetch = func() {
		if _, err := h.db.Exec(`UPDATE platform_accounts SET external_id = ? WHERE user_id = ? AND provider = 'steam'`, "76561198000000999", userID); err != nil {
			t.Errorf("switch steam id: %v", err)
		}
	}
	h.steam.setLibrary(publicLibrary("Stellaris", 281990, 12))
	if _, err := h.mod.Sync(context.Background(), userID); !errors.Is(err, steamaccount.ErrAccountChanged) {
		t.Fatalf("sync err=%v, want account changed", err)
	}
	games := h.steamGames(userID)
	if len(games) != 1 || games[0] != "HELLDIVERS 2" {
		t.Fatalf("changed steam id must not persist fetched library, got %v", games)
	}
}

func TestSyncFailedFetchDoesNotMarkErrorOnSwitchedSteamID(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); err != nil {
		t.Fatal(err)
	}
	h.now = h.now.Add(10 * time.Minute)
	h.steam.setSyncErr(errors.New("steam upstream 503"))
	h.steam.onFetch = func() {
		if _, err := h.db.Exec(`UPDATE platform_accounts SET external_id = ? WHERE user_id = ? AND provider = 'steam'`, "76561198000000999", userID); err != nil {
			t.Errorf("switch steam id: %v", err)
		}
	}
	if _, err := h.mod.Sync(context.Background(), userID); !errors.Is(err, steamaccount.ErrLibraryFetch) {
		t.Fatalf("sync err=%v, want library fetch", err)
	}
	externalID, status, _, ok := h.accountStatus(userID)
	if !ok || externalID != "76561198000000999" || status == "error" {
		t.Fatalf("switched account externalID=%s status=%s, want new id and not error", externalID, status)
	}
}

func TestRefreshDueFailedFetchDoesNotMarkErrorOnSwitchedSteamID(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); err != nil {
		t.Fatal(err)
	}
	h.ageAccount(userID, 8*24*time.Hour)
	h.steam.setSyncErr(errors.New("steam upstream 503"))
	h.steam.onFetch = func() {
		if _, err := h.db.Exec(`UPDATE platform_accounts SET external_id = ? WHERE user_id = ? AND provider = 'steam'`, "76561198000000999", userID); err != nil {
			t.Errorf("switch steam id: %v", err)
		}
	}
	if _, err := h.mod.RefreshDue(context.Background()); err != nil {
		t.Fatal(err)
	}
	externalID, status, _, ok := h.accountStatus(userID)
	if !ok || externalID != "76561198000000999" || status == "error" {
		t.Fatalf("switched account externalID=%s status=%s, want new id and not error", externalID, status)
	}
}

func TestRefreshDueSkipsPersistWhenSteamIDChangesDuringFetch(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); err != nil {
		t.Fatal(err)
	}
	h.ageAccount(userID, 8*24*time.Hour)
	h.steam.onFetch = func() {
		if _, err := h.db.Exec(`UPDATE platform_accounts SET external_id = ? WHERE user_id = ? AND provider = 'steam'`, "76561198000000999", userID); err != nil {
			t.Errorf("switch steam id: %v", err)
		}
	}
	h.steam.setLibrary(publicLibrary("Stellaris", 281990, 12))
	refreshed, err := h.mod.RefreshDue(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if refreshed != 0 {
		t.Fatalf("refreshed=%d, want 0 after SteamID switch", refreshed)
	}
	games := h.steamGames(userID)
	if len(games) != 1 || games[0] != "HELLDIVERS 2" {
		t.Fatalf("changed steam id must not persist fetched library, got %v", games)
	}
}

func TestSyncRechecksCooldownAfterLock(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); err != nil {
		t.Fatal(err)
	}
	h.now = h.now.Add(10 * time.Minute)
	fetches := 0
	h.steam.onFetch = func() { fetches++ }
	h.mod.SetBeforeLock(func() {
		now := h.now.UTC().Format(time.RFC3339)
		if _, err := h.db.Exec(`UPDATE platform_accounts SET last_synced_at = ?, last_sync_status = 'ok' WHERE user_id = ? AND provider = 'steam'`, now, userID); err != nil {
			t.Errorf("mark just synced: %v", err)
		}
	})
	if _, err := h.mod.Sync(context.Background(), userID); !errors.Is(err, steamaccount.ErrCooldown) {
		t.Fatalf("sync err=%v, want cooldown after post-lock re-read", err)
	}
	if fetches != 0 {
		t.Fatalf("cooldown after lock must skip Steam, fetches=%d", fetches)
	}
}

func TestRefreshDueSkipsAccountSyncedAfterListing(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	if _, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost"); err != nil {
		t.Fatal(err)
	}
	h.ageAccount(userID, 8*24*time.Hour)
	h.steam.setLibrary(publicLibrary("Stellaris", 281990, 12))
	h.mod.SetBeforeLock(func() {
		now := h.now.UTC().Format(time.RFC3339)
		if _, err := h.db.Exec(`UPDATE platform_accounts SET last_synced_at = ?, last_sync_status = 'ok' WHERE user_id = ? AND provider = 'steam'`, now, userID); err != nil {
			t.Errorf("mark just synced: %v", err)
		}
	})
	refreshed, err := h.mod.RefreshDue(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if refreshed != 0 {
		t.Fatalf("refreshed=%d, want 0 after account became current", refreshed)
	}
	games := h.steamGames(userID)
	if len(games) != 1 || games[0] != "HELLDIVERS 2" {
		t.Fatalf("recent sync must not be refreshed again, got %v", games)
	}
}

func TestEnrichRunsAfterPersistAndFailureDoesNotUndoSync(t *testing.T) {
	h := newHarness(t, true)
	userID := h.user("ada@localhost")
	h.enrich.err = errors.New("metadata sources down")
	acct, err := h.mod.ConnectDEV(context.Background(), userID, "ada@localhost")
	if err != nil {
		t.Fatal(err)
	}
	if acct.SyncedGameCount != 1 {
		t.Fatalf("account=%+v", acct)
	}
	if h.enrich.count() != 1 {
		t.Fatalf("enrich calls=%d, want 1", h.enrich.count())
	}
	if games := h.steamGames(userID); len(games) != 1 {
		t.Fatalf("ownership should survive enrich failure, got %v", games)
	}
}
