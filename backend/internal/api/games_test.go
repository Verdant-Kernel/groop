package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/api"
	"github.com/Verdant-Kernel/groop/backend/internal/db"
	"github.com/Verdant-Kernel/groop/backend/internal/metadata"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

type stubMeta struct {
	records map[int64]ports.SourceRecord
	err     error
}

func (s *stubMeta) Fetch(_ context.Context, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	if s.err != nil {
		return nil, s.err
	}
	out := map[int64]ports.SourceRecord{}
	for _, g := range games {
		if rec, ok := s.records[g.SteamAppID]; ok {
			out[g.ID] = rec
		}
	}
	return out, nil
}

type errMeta struct{}

func (errMeta) Fetch(context.Context, []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	return nil, errors.New("metadata source down")
}

type groupGameItem struct {
	ID               int64  `json:"id"`
	Name             string `json:"name"`
	SinglePlayerOnly bool   `json:"singlePlayerOnly"`
	Cap              struct {
		Value  *int   `json:"value"`
		Source string `json:"source"`
	} `json:"cap"`
}

func TestGroupGamesPrecedenceSinglePlayerRefreshAndScheduledSync(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		553850:  {OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released", ReleaseDate: "2024-02-08", Description: "PCGW blurb", Developer: "Arrowhead Game Studios", Publisher: "Sony Interactive Entertainment"},
		264710:  {SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"}, ReleaseStage: "released"},
		9000001: {OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "upcoming"},
	}}
	igdb := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineCoopMax: metadata.Int(2), Modes: []string{"coop"}, ReleaseStage: "released", Description: "IGDB blurb"},
		264710: {SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"}, ReleaseStage: "released"},
	}}
	steamStore := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {Modes: []string{"multiplayer"}, ReleaseStage: "released", Description: "Steam blurb"},
		264710: {SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"}, ReleaseStage: "released"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, igdb, steamStore))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	byName := map[string]ownershipItemBody{}
	for _, g := range listUserOwnership(t, srv.URL, ada) {
		byName[g.Name] = g
	}
	hell := byName["HELLDIVERS 2"]
	sub := byName["Subnautica"]
	if hell.GameID == 0 || sub.GameID == 0 {
		t.Fatalf("missing seeded games: %+v", byName)
	}

	refreshGame(t, srv.URL, ada, hell.GameID)
	refreshGame(t, srv.URL, ada, sub.GameID)

	listed := listGroupGames(t, srv.URL, ada, false)
	foundHell, foundSub := false, false
	for _, g := range listed {
		if g.Name == "HELLDIVERS 2" {
			foundHell = true
			if g.Cap.Value == nil || *g.Cap.Value != 4 || g.Cap.Source != "PCGamingWiki" {
				t.Fatalf("helldivers cap=%+v", g.Cap)
			}
		}
		if g.Name == "Subnautica" {
			foundSub = true
		}
	}
	if !foundHell {
		t.Fatal("expected HELLDIVERS 2 in group games")
	}
	if foundSub {
		t.Fatal("confirmed single-player game should be hidden by default")
	}

	revealed := listGroupGames(t, srv.URL, ada, true)
	foundSub = false
	for _, g := range revealed {
		if g.Name == "Subnautica" {
			foundSub = true
			if !g.SinglePlayerOnly {
				t.Fatal("subnautica should be flagged single-player")
			}
		}
	}
	if !foundSub {
		t.Fatal("opt-in should reveal single-player games")
	}

	detail := getGroupGame(t, srv.URL, ada, hell.GameID)
	attr, _ := detail["attribution"].(map[string]any)
	if attr["cap"] != "PCGamingWiki" {
		t.Fatalf("detail attribution=%v", detail["attribution"])
	}
	if detail["description"] != "PCGW blurb" {
		t.Fatalf("detail description=%v", detail["description"])
	}
	if detail["releaseDate"] != "2024-02-08" {
		t.Fatalf("detail releaseDate=%v", detail["releaseDate"])
	}
	if detail["developer"] != "Arrowhead Game Studios" {
		t.Fatalf("detail developer=%v", detail["developer"])
	}
	if detail["publisher"] != "Sony Interactive Entertainment" {
		t.Fatalf("detail publisher=%v", detail["publisher"])
	}

	pcgw.records[553850] = ports.SourceRecord{OnlineCoopMax: metadata.Int(3), Modes: []string{"coop"}, ReleaseStage: "released"}
	refreshGame(t, srv.URL, ada, hell.GameID)
	listed = listGroupGames(t, srv.URL, ada, false)
	for _, g := range listed {
		if g.Name == "HELLDIVERS 2" && (g.Cap.Value == nil || *g.Cap.Value != 3) {
			t.Fatalf("refresh did not update cap: %+v", g.Cap)
		}
	}

	if _, err := sqlDB.Exec(`UPDATE games SET enrichment_status = 'pending'`); err != nil {
		t.Fatal(err)
	}
	if _, err := sqlDB.Exec(`UPDATE platform_accounts SET last_synced_at = ?`, time.Now().UTC().Add(-8*24*time.Hour).Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	syncResp := postInternalSync(t, srv, "test-internal-token")
	defer func() { _ = syncResp.Body.Close() }()
	if syncResp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(syncResp.Body)
		t.Fatalf("internal sync status %d body %s", syncResp.StatusCode, body)
	}
	var syncBody struct {
		SteamAccountsRefreshed int `json:"steamAccountsRefreshed"`
		GamesEnriched          int `json:"gamesEnriched"`
	}
	if err := json.NewDecoder(syncResp.Body).Decode(&syncBody); err != nil {
		t.Fatal(err)
	}
	if syncBody.SteamAccountsRefreshed == 0 || syncBody.SteamAccountsRefreshed > 2 {
		t.Fatalf("bounded steam refresh=%d", syncBody.SteamAccountsRefreshed)
	}
	if syncBody.GamesEnriched == 0 || syncBody.GamesEnriched > 8 {
		t.Fatalf("bounded enrich=%d", syncBody.GamesEnriched)
	}

	drew := devLogin(t, srv.URL, "drew")
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/games/"+strconv.FormatInt(hell.GameID, 10)+"/refresh-metadata", nil)
	req.AddCookie(drew)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("non-member refresh status %d, want 404", resp.StatusCode)
	}
}

func TestGroupGameDetailFillsMissingDescription(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released"},
	}}
	igdb := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineCoopMax: metadata.Int(2), Modes: []string{"coop"}, ReleaseStage: "released", Description: "IGDB blurb"},
	}}
	steamStore := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {Modes: []string{"multiplayer"}, ReleaseStage: "released", Description: "Steam blurb"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, igdb, steamStore))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)

	var gameID int64
	if err := sqlDB.QueryRow(`SELECT id FROM games WHERE steam_app_id = 553850`).Scan(&gameID); err != nil {
		t.Fatal(err)
	}
	refreshGame(t, srv.URL, ada, gameID)
	if _, err := sqlDB.Exec(`
		UPDATE games
		SET source_pcgamingwiki = json_remove(COALESCE(source_pcgamingwiki, '{}'), '$.description'),
		    source_igdb = json_remove(COALESCE(source_igdb, '{}'), '$.description'),
		    source_steam_store = json_remove(COALESCE(source_steam_store, '{}'), '$.description'),
		    enrichment_status = 'ok'
		WHERE id = ?`, gameID); err != nil {
		t.Fatal(err)
	}

	detail := getGroupGame(t, srv.URL, ada, gameID)
	if detail["description"] != "IGDB blurb" {
		t.Fatalf("detail description=%v", detail["description"])
	}
}

func TestGroupGameDetailFillsMissingDeveloperAndPublisher(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released"},
	}}
	igdb := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineCoopMax: metadata.Int(2), Modes: []string{"coop"}, ReleaseStage: "released", Developer: "Arrowhead Game Studios", Publisher: "Sony Interactive Entertainment"},
	}}
	steamStore := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {Modes: []string{"multiplayer"}, ReleaseStage: "released"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, igdb, steamStore))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)

	var gameID int64
	if err := sqlDB.QueryRow(`SELECT id FROM games WHERE steam_app_id = 553850`).Scan(&gameID); err != nil {
		t.Fatal(err)
	}
	refreshGame(t, srv.URL, ada, gameID)
	if _, err := sqlDB.Exec(`
		UPDATE games
		SET source_pcgamingwiki = json_remove(COALESCE(source_pcgamingwiki, '{}'), '$.developer', '$.publisher'),
		    source_igdb = json_remove(COALESCE(source_igdb, '{}'), '$.developer', '$.publisher'),
		    source_steam_store = json_remove(COALESCE(source_steam_store, '{}'), '$.developer', '$.publisher'),
		    enrichment_status = 'ok'
		WHERE id = ?`, gameID); err != nil {
		t.Fatal(err)
	}

	detail := getGroupGame(t, srv.URL, ada, gameID)
	if detail["developer"] != "Arrowhead Game Studios" {
		t.Fatalf("detail developer=%v", detail["developer"])
	}
	if detail["publisher"] != "Sony Interactive Entertainment" {
		t.Fatalf("detail publisher=%v", detail["publisher"])
	}
}

func TestGroupGameDetailRetriesCompanyBackfillAfterPartialEnrich(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released"},
	}}
	igdb := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineCoopMax: metadata.Int(2), Modes: []string{"coop"}, ReleaseStage: "released"},
	}}
	steamStore := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {Modes: []string{"multiplayer"}, ReleaseStage: "released", Developer: "Arrowhead Game Studios", Publisher: "Sony Interactive Entertainment"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, igdb, steamStore))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)

	var gameID int64
	if err := sqlDB.QueryRow(`SELECT id FROM games WHERE steam_app_id = 553850`).Scan(&gameID); err != nil {
		t.Fatal(err)
	}
	refreshGame(t, srv.URL, ada, gameID)
	if _, err := sqlDB.Exec(`
		UPDATE games
		SET source_pcgamingwiki = json_remove(COALESCE(source_pcgamingwiki, '{}'), '$.developer', '$.publisher'),
		    source_igdb = json_remove(COALESCE(source_igdb, '{}'), '$.developer', '$.publisher'),
		    source_steam_store = json_remove(COALESCE(source_steam_store, '{}'), '$.developer', '$.publisher'),
		    enrichment_status = 'ok'
		WHERE id = ?`, gameID); err != nil {
		t.Fatal(err)
	}

	steamStore.err = errors.New("steam store down")
	_ = getGroupGame(t, srv.URL, ada, gameID)

	var steamRaw string
	if err := sqlDB.QueryRow(`SELECT COALESCE(source_steam_store, '') FROM games WHERE id = ?`, gameID).Scan(&steamRaw); err != nil {
		t.Fatal(err)
	}
	if metadata.RecordHasCompanyFields(steamRaw) {
		t.Fatalf("failed Steam enrich stamped company keys: %s", steamRaw)
	}

	steamStore.err = nil
	detail := getGroupGame(t, srv.URL, ada, gameID)
	if detail["developer"] != "Arrowhead Game Studios" {
		t.Fatalf("detail developer=%v", detail["developer"])
	}
	if detail["publisher"] != "Sony Interactive Entertainment" {
		t.Fatalf("detail publisher=%v", detail["publisher"])
	}
}

func TestReleaseStageTransitionIsRecorded(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		9000001: {OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released"},
	}}
	igdb := &stubMeta{records: map[int64]ports.SourceRecord{}}
	steamStore := &stubMeta{records: map[int64]ports.SourceRecord{}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, igdb, steamStore))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	var gameID int64
	if err := sqlDB.QueryRow(`SELECT id FROM games WHERE steam_app_id = 9000001`).Scan(&gameID); err != nil {
		t.Fatal(err)
	}
	if _, err := sqlDB.Exec(`UPDATE games SET release_stage = 'upcoming', enrichment_status = 'ok' WHERE id = ?`, gameID); err != nil {
		t.Fatal(err)
	}

	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, blake)
	refreshGame(t, srv.URL, ada, gameID)

	var stage string
	if err := sqlDB.QueryRow(`SELECT release_stage FROM games WHERE id = ?`, gameID).Scan(&stage); err != nil {
		t.Fatal(err)
	}
	if stage != "released" {
		t.Fatalf("stage=%s, want released", stage)
	}
	var transitions int
	if err := sqlDB.QueryRow(`SELECT COUNT(*) FROM game_stage_transitions WHERE game_id = ?`, gameID).Scan(&transitions); err != nil {
		t.Fatal(err)
	}
	if transitions == 0 {
		t.Fatal("expected a recorded release stage transition")
	}
}

func TestPartialSourceFailureLeavesGameRetryable(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, errMeta{}, &stubMeta{records: map[int64]ports.SourceRecord{}}))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = listGroupGames(t, srv.URL, ada, true)

	var status string
	if err := sqlDB.QueryRow(`SELECT enrichment_status FROM games WHERE steam_app_id = 553850`).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "error" {
		t.Fatalf("enrichment_status=%s, want error so scheduled sync retries", status)
	}

	_ = listGroupGames(t, srv.URL, ada, true)
	if err := sqlDB.QueryRow(`SELECT enrichment_status FROM games WHERE steam_app_id = 553850`).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "error" {
		t.Fatalf("list retry changed enrichment_status=%s", status)
	}
}

func listGroupGames(t *testing.T, base string, session *http.Cookie, includeSP bool) []groupGameItem {
	t.Helper()
	url := base + "/api/groups/1/games"
	if includeSP {
		url += "?includeSinglePlayer=true"
	}
	req, _ := http.NewRequest(http.MethodGet, url, nil)
	req.AddCookie(session)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("list games status %d body %s", resp.StatusCode, body)
	}
	var items []groupGameItem
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil {
		t.Fatal(err)
	}
	return items
}

func getGroupGame(t *testing.T, base string, session *http.Cookie, gameID int64) map[string]any {
	t.Helper()
	req, _ := http.NewRequest(http.MethodGet, base+"/api/groups/1/games/"+strconv.FormatInt(gameID, 10), nil)
	req.AddCookie(session)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("game detail status %d body %s", resp.StatusCode, body)
	}
	var body map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	return body
}

func refreshGame(t *testing.T, base string, session *http.Cookie, gameID int64) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodPost, base+"/api/games/"+strconv.FormatInt(gameID, 10)+"/refresh-metadata", nil)
	req.AddCookie(session)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("refresh status %d body %s", resp.StatusCode, body)
	}
}
