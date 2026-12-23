package api_test

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/api"
	"github.com/Verdant-Kernel/groop/backend/internal/db"
	"github.com/Verdant-Kernel/groop/backend/internal/metadata"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

func TestLaptopPCGWUploadFirstWriteEstablishesReleaseStageWithoutTransition(t *testing.T) {
	cfg := testConfig(t, false)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(nil, &stubMeta{records: map[int64]ports.SourceRecord{}}, &stubMeta{records: map[int64]ports.SourceRecord{}}))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	if _, err := sqlDB.Exec(`INSERT INTO games (id, steam_app_id, name, enrichment_status) VALUES (9, 427520, 'Factorio', 'pending')`); err != nil {
		t.Fatal(err)
	}

	upload := postPCGWUpload(t, srv.URL, "test-internal-token", map[string]any{
		"items": []map[string]any{
			{"gameId": 9, "record": map[string]any{
				"onlineMax": 8, "modes": []string{"coop"}, "releaseStage": "upcoming", "checked": true,
			}},
		},
	})
	defer func() { _ = upload.Body.Close() }()
	if upload.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(upload.Body)
		t.Fatalf("upload status %d body %s", upload.StatusCode, body)
	}

	var stage, status string
	if err := sqlDB.QueryRow(`SELECT release_stage, enrichment_status FROM games WHERE id = 9`).Scan(&stage, &status); err != nil {
		t.Fatal(err)
	}
	if stage != "upcoming" {
		t.Fatalf("release_stage=%s, want upcoming", stage)
	}
	if status != "pending" {
		t.Fatalf("enrichment_status=%s, want pending", status)
	}
	var transitions int
	if err := sqlDB.QueryRow(`SELECT COUNT(*) FROM game_stage_transitions WHERE game_id = 9`).Scan(&transitions); err != nil {
		t.Fatal(err)
	}
	if transitions != 0 {
		t.Fatalf("first laptop upload recorded %d Release Stage transitions, want 0", transitions)
	}

	later := postPCGWUpload(t, srv.URL, "test-internal-token", map[string]any{
		"items": []map[string]any{
			{"gameId": 9, "record": map[string]any{
				"onlineMax": 8, "modes": []string{"coop"}, "releaseStage": "released", "checked": true,
			}},
		},
	})
	defer func() { _ = later.Body.Close() }()
	if later.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(later.Body)
		t.Fatalf("later upload status %d body %s", later.StatusCode, body)
	}
	if err := sqlDB.QueryRow(`SELECT release_stage FROM games WHERE id = 9`).Scan(&stage); err != nil {
		t.Fatal(err)
	}
	if stage != "released" {
		t.Fatalf("later upload release_stage=%s, want released", stage)
	}
	if err := sqlDB.QueryRow(`SELECT COUNT(*) FROM game_stage_transitions WHERE game_id = 9`).Scan(&transitions); err != nil {
		t.Fatal(err)
	}
	if transitions != 1 {
		t.Fatalf("later laptop upload recorded %d Release Stage transitions, want 1", transitions)
	}
	var fromStage, toStage string
	if err := sqlDB.QueryRow(`SELECT from_stage, to_stage FROM game_stage_transitions WHERE game_id = 9`).Scan(&fromStage, &toStage); err != nil {
		t.Fatal(err)
	}
	if fromStage != "upcoming" || toStage != "released" {
		t.Fatalf("transition %s -> %s, want upcoming -> released", fromStage, toStage)
	}
}

func TestCloudRunEnrichmentFirstWriteEstablishesReleaseStageWithoutTransition(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		9000001: {OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "upcoming", Description: "PCGW blurb"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, &stubMeta{records: map[int64]ports.SourceRecord{}}, &stubMeta{records: map[int64]ports.SourceRecord{}}))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, blake)
	gameID := ownershipGameID(t, srv.URL, blake, "Starminer")

	if _, err := sqlDB.Exec(`
		UPDATE games
		SET release_stage = 'released',
		    enrichment_status = 'pending',
		    stage_changed_at = NULL,
		    source_pcgamingwiki = NULL,
		    source_igdb = NULL,
		    source_steam_store = NULL
		WHERE id = ?`, gameID); err != nil {
		t.Fatal(err)
	}
	if _, err := sqlDB.Exec(`DELETE FROM game_stage_transitions WHERE game_id = ?`, gameID); err != nil {
		t.Fatal(err)
	}

	refreshGame(t, srv.URL, ada, gameID)

	var stage, status string
	if err := sqlDB.QueryRow(`SELECT release_stage, enrichment_status FROM games WHERE id = ?`, gameID).Scan(&stage, &status); err != nil {
		t.Fatal(err)
	}
	if stage != "upcoming" {
		t.Fatalf("release_stage=%s, want upcoming", stage)
	}
	if status != "ok" {
		t.Fatalf("enrichment_status=%s, want ok", status)
	}
	var transitions int
	if err := sqlDB.QueryRow(`SELECT COUNT(*) FROM game_stage_transitions WHERE game_id = ?`, gameID).Scan(&transitions); err != nil {
		t.Fatal(err)
	}
	if transitions != 0 {
		t.Fatalf("first Cloud Run enrich recorded %d Release Stage transitions, want 0", transitions)
	}

	pcgw.records[9000001] = ports.SourceRecord{OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released", Description: "PCGW blurb"}
	refreshGame(t, srv.URL, ada, gameID)
	if err := sqlDB.QueryRow(`SELECT release_stage FROM games WHERE id = ?`, gameID).Scan(&stage); err != nil {
		t.Fatal(err)
	}
	if stage != "released" {
		t.Fatalf("later enrich release_stage=%s, want released", stage)
	}
	if err := sqlDB.QueryRow(`SELECT COUNT(*) FROM game_stage_transitions WHERE game_id = ?`, gameID).Scan(&transitions); err != nil {
		t.Fatal(err)
	}
	if transitions != 1 {
		t.Fatalf("later Cloud Run enrich recorded %d Release Stage transitions, want 1", transitions)
	}
}

func TestLaptopThenCloudRunReleaseStageChangeRecordsTransition(t *testing.T) {
	cfg := testConfig(t, false)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	igdb := &stubMeta{records: map[int64]ports.SourceRecord{
		427520: {IGDBID: 427520, OnlineMax: metadata.Int(8), Modes: []string{"coop"}, ReleaseStage: "released", Description: "IGDB blurb"},
	}}
	steamStore := &stubMeta{records: map[int64]ports.SourceRecord{
		427520: {Modes: []string{"coop"}, ReleaseStage: "released", Description: "Steam blurb"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(nil, igdb, steamStore))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	if _, err := sqlDB.Exec(`INSERT INTO games (id, steam_app_id, name, enrichment_status) VALUES (9, 427520, 'Factorio', 'pending')`); err != nil {
		t.Fatal(err)
	}
	upload := postPCGWUpload(t, srv.URL, "test-internal-token", map[string]any{
		"items": []map[string]any{
			{"gameId": 9, "record": map[string]any{
				"onlineMax": 8, "modes": []string{"coop"}, "releaseStage": "upcoming", "checked": true,
			}},
		},
	})
	defer func() { _ = upload.Body.Close() }()
	if upload.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(upload.Body)
		t.Fatalf("upload status %d body %s", upload.StatusCode, body)
	}
	var transitions int
	if err := sqlDB.QueryRow(`SELECT COUNT(*) FROM game_stage_transitions WHERE game_id = 9`).Scan(&transitions); err != nil {
		t.Fatal(err)
	}
	if transitions != 0 {
		t.Fatalf("first laptop write recorded %d transitions, want 0", transitions)
	}

	resp := postInternalSync(t, srv, "test-internal-token")
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("sync status %d body %s", resp.StatusCode, body)
	}

	var stage string
	if err := sqlDB.QueryRow(`SELECT release_stage FROM games WHERE id = 9`).Scan(&stage); err != nil {
		t.Fatal(err)
	}
	if stage != "upcoming" {
		t.Fatalf("PCGamingWiki should still win after Cloud Run enrich: stage=%s", stage)
	}

	igdb.records[427520] = ports.SourceRecord{IGDBID: 427520, OnlineMax: metadata.Int(8), Modes: []string{"coop"}, ReleaseStage: "released", Description: "IGDB blurb"}
	uploadReleased := postPCGWUpload(t, srv.URL, "test-internal-token", map[string]any{
		"items": []map[string]any{
			{"gameId": 9, "record": map[string]any{"notFound": true}},
		},
	})
	defer func() { _ = uploadReleased.Body.Close() }()
	if uploadReleased.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(uploadReleased.Body)
		t.Fatalf("notFound upload status %d body %s", uploadReleased.StatusCode, body)
	}
	if err := sqlDB.QueryRow(`SELECT release_stage FROM games WHERE id = 9`).Scan(&stage); err != nil {
		t.Fatal(err)
	}
	if stage != "released" {
		t.Fatalf("after wiki notFound, IGDB stage should win: stage=%s", stage)
	}
	if err := sqlDB.QueryRow(`SELECT COUNT(*) FROM game_stage_transitions WHERE game_id = 9`).Scan(&transitions); err != nil {
		t.Fatal(err)
	}
	if transitions != 1 {
		t.Fatalf("later writer recorded %d Release Stage transitions, want 1", transitions)
	}
}

func TestCloudRunEnrichmentAfterLaptopFirstWriteRecordsLaterStageChange(t *testing.T) {
	cfg := testConfig(t, false)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	igdb := &stubMeta{records: map[int64]ports.SourceRecord{}}
	steamStore := &stubMeta{records: map[int64]ports.SourceRecord{}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(nil, igdb, steamStore))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	if _, err := sqlDB.Exec(`INSERT INTO games (id, steam_app_id, name, enrichment_status) VALUES (9, 427520, 'Factorio', 'pending')`); err != nil {
		t.Fatal(err)
	}
	upload := postPCGWUpload(t, srv.URL, "test-internal-token", map[string]any{
		"items": []map[string]any{
			{"gameId": 9, "record": map[string]any{"onlineMax": 8, "modes": []string{"coop"}, "checked": true}},
		},
	})
	defer func() { _ = upload.Body.Close() }()
	if upload.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(upload.Body)
		t.Fatalf("upload status %d body %s", upload.StatusCode, body)
	}
	var stage string
	var transitions int
	if err := sqlDB.QueryRow(`SELECT release_stage FROM games WHERE id = 9`).Scan(&stage); err != nil {
		t.Fatal(err)
	}
	if stage != "released" {
		t.Fatalf("first laptop write without a source stage should establish released, got %s", stage)
	}
	if err := sqlDB.QueryRow(`SELECT COUNT(*) FROM game_stage_transitions WHERE game_id = 9`).Scan(&transitions); err != nil {
		t.Fatal(err)
	}
	if transitions != 0 {
		t.Fatalf("first laptop write recorded %d transitions, want 0", transitions)
	}

	igdb.records[427520] = ports.SourceRecord{IGDBID: 427520, OnlineMax: metadata.Int(8), Modes: []string{"coop"}, ReleaseStage: "upcoming"}
	resp := postInternalSync(t, srv, "test-internal-token")
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("sync status %d body %s", resp.StatusCode, body)
	}
	if err := sqlDB.QueryRow(`SELECT release_stage FROM games WHERE id = 9`).Scan(&stage); err != nil {
		t.Fatal(err)
	}
	if stage != "upcoming" {
		t.Fatalf("later Cloud Run enrich stage=%s, want upcoming", stage)
	}
	if err := sqlDB.QueryRow(`SELECT COUNT(*) FROM game_stage_transitions WHERE game_id = 9`).Scan(&transitions); err != nil {
		t.Fatal(err)
	}
	if transitions != 1 {
		t.Fatalf("later Cloud Run enrich recorded %d Release Stage transitions, want 1", transitions)
	}
}

func TestLaptopUploadPreservesStoredIGDBAndSteamStoreRecords(t *testing.T) {
	cfg := testConfig(t, false)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(nil, &stubMeta{records: map[int64]ports.SourceRecord{}}, &stubMeta{records: map[int64]ports.SourceRecord{}}))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	igdbStored := `{"onlineCoopMax":2,"igdbId":119133,"description":"IGDB blurb"}`
	steamStored := `{"modes":["multiplayer"],"description":"Steam blurb"}`
	if _, err := sqlDB.Exec(`INSERT INTO games (id, steam_app_id, name, enrichment_status, source_igdb, source_steam_store) VALUES (1, 553850, 'HELLDIVERS 2', 'ok', ?, ?)`, igdbStored, steamStored); err != nil {
		t.Fatal(err)
	}

	upload := postPCGWUpload(t, srv.URL, "test-internal-token", map[string]any{
		"items": []map[string]any{
			{"gameId": 1, "record": map[string]any{"onlineCoopMax": 4, "modes": []string{"coop"}, "checked": true}},
		},
	})
	defer func() { _ = upload.Body.Close() }()
	if upload.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(upload.Body)
		t.Fatalf("upload status %d body %s", upload.StatusCode, body)
	}

	var gotIGDB, gotSteam, status string
	if err := sqlDB.QueryRow(`SELECT source_igdb, source_steam_store, enrichment_status FROM games WHERE id = 1`).Scan(&gotIGDB, &gotSteam, &status); err != nil {
		t.Fatal(err)
	}
	if gotIGDB != igdbStored {
		t.Fatalf("laptop upload changed IGDB record: %s", gotIGDB)
	}
	if gotSteam != steamStored {
		t.Fatalf("laptop upload changed Steam Store record: %s", gotSteam)
	}
	if status != "ok" {
		t.Fatalf("laptop upload changed enrichment_status=%s", status)
	}
}

func TestMetadataCorrectionSurvivesLaptopUploadAndCloudRunRefresh(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineMax: metadata.Int(4), Modes: []string{"multiplayer"}, ReleaseStage: "released", Description: "PCGW blurb"},
	}}
	igdb := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineMax: metadata.Int(3), Modes: []string{"multiplayer"}, ReleaseStage: "released", Description: "IGDB blurb"},
	}}
	steamStore := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineMax: metadata.Int(2), Modes: []string{"multiplayer"}, ReleaseStage: "released", Description: "Steam blurb"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, igdb, steamStore))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)
	gameID := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	refreshGame(t, srv.URL, ada, gameID)

	saved := putCorrection(t, srv.URL, ada, gameID, map[string]any{"onlineMax": 8})
	if saved.Cap.Value == nil || *saved.Cap.Value != 8 || saved.Cap.Source != "Metadata Correction" {
		t.Fatalf("correction should win: %+v", saved.Cap)
	}

	upload := postPCGWUpload(t, srv.URL, "test-internal-token", map[string]any{
		"items": []map[string]any{
			{"gameId": gameID, "record": map[string]any{
				"onlineMax": 5, "modes": []string{"multiplayer"}, "releaseStage": "released", "description": "uploaded wiki", "checked": true,
			}},
		},
	})
	defer func() { _ = upload.Body.Close() }()
	if upload.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(upload.Body)
		t.Fatalf("upload status %d body %s", upload.StatusCode, body)
	}
	afterUpload := getCorrectionGame(t, srv.URL, ada, gameID)
	if afterUpload.Cap.Value == nil || *afterUpload.Cap.Value != 8 || afterUpload.Cap.Source != "Metadata Correction" {
		t.Fatalf("laptop upload clobbered correction: %+v", afterUpload.Cap)
	}

	pcgw.records[553850] = ports.SourceRecord{OnlineMax: metadata.Int(6), Modes: []string{"multiplayer"}, ReleaseStage: "released", Description: "PCGW blurb"}
	refreshGame(t, srv.URL, ada, gameID)
	afterRefresh := getCorrectionGame(t, srv.URL, ada, gameID)
	if afterRefresh.Cap.Value == nil || *afterRefresh.Cap.Value != 8 || afterRefresh.Cap.Source != "Metadata Correction" {
		t.Fatalf("Cloud Run refresh clobbered correction: %+v", afterRefresh.Cap)
	}
}
