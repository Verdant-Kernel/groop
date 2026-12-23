package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/api"
	"github.com/Verdant-Kernel/groop/backend/internal/db"
	"github.com/Verdant-Kernel/groop/backend/internal/metadata"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

func TestProductionEnrichmentSkipsPCGWAndPreservesStoredRecord(t *testing.T) {
	cfg := testConfig(t, false)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	igdb := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {IGDBID: 119133, OnlineCoopMax: metadata.Int(2), Modes: []string{"coop"}, ReleaseStage: "released"},
	}}
	steamStore := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {Modes: []string{"multiplayer"}, ReleaseStage: "released"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(nil, igdb, steamStore))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	stored := `{"onlineCoopMax":4,"modes":["coop"],"checked":true}`
	if _, err := sqlDB.Exec(`INSERT INTO games (steam_app_id, name, enrichment_status, source_pcgamingwiki) VALUES (553850, 'HELLDIVERS 2', 'error', ?)`, stored); err != nil {
		t.Fatal(err)
	}

	resp := postInternalSync(t, srv, "test-internal-token")
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("sync status %d body %s", resp.StatusCode, body)
	}
	var gotPCGW, status string
	var igdbJSON string
	if err := sqlDB.QueryRow(`SELECT source_pcgamingwiki, source_igdb, enrichment_status FROM games WHERE steam_app_id = 553850`).Scan(&gotPCGW, &igdbJSON, &status); err != nil {
		t.Fatal(err)
	}
	if gotPCGW != stored {
		t.Fatalf("stored PCGamingWiki changed: %s", gotPCGW)
	}
	if status != "ok" {
		t.Fatalf("enrichment_status=%s, want ok from IGDB and Steam Store", status)
	}
	if igdbJSON == "" || igdbJSON == "{}" {
		t.Fatalf("IGDB source missing: %s", igdbJSON)
	}
}

func TestDevModeStillUsesPCGWMock(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")})
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)
	listed := listGroupGames(t, srv.URL, ada, false)
	found := false
	for _, g := range listed {
		if g.Name == "HELLDIVERS 2" {
			found = true
			if g.Cap.Value == nil || *g.Cap.Value != 4 || g.Cap.Source != "PCGamingWiki" {
				t.Fatalf("dev mock cap=%+v", g.Cap)
			}
		}
	}
	if !found {
		t.Fatal("expected HELLDIVERS 2 from DEV_MODE mock enrichment")
	}
}

func TestPCGWQueueAndUploadAuthAndMarkers(t *testing.T) {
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

	if _, err := sqlDB.Exec(`
		INSERT INTO games (id, steam_app_id, igdb_id, name, enrichment_status, source_pcgamingwiki, source_igdb) VALUES
		(1, 553850, NULL, 'HELLDIVERS 2', 'ok', '{"onlineCoopMax":2}', '{"onlineCoopMax":2,"igdbId":119133}'),
		(2, 264710, NULL, 'Subnautica', 'error', '{"notFound":true}', NULL),
		(3, 548430, NULL, 'Deep Rock Galactic', 'pending', '{"onlineCoopMax":4,"checked":true,"developer":"Ghost Ship Games","publisher":"Coffee Stain Publishing"}', NULL),
		(6, 892970, NULL, 'Valheim', 'ok', '{"onlineCoopMax":10,"checked":true}', NULL),
		(4, NULL, 42, 'IGDB Only', 'pending', NULL, NULL),
		(5, 281990, NULL, 'Stellaris', 'ok', NULL, '{"onlineMax":8}')
	`); err != nil {
		t.Fatal(err)
	}

	missing := getPCGWQueue(t, srv.URL, "")
	defer func() { _ = missing.Body.Close() }()
	if missing.StatusCode != http.StatusUnauthorized {
		t.Fatalf("missing token status %d", missing.StatusCode)
	}
	wrong := getPCGWQueue(t, srv.URL, "nope")
	defer func() { _ = wrong.Body.Close() }()
	if wrong.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong token status %d", wrong.StatusCode)
	}

	ok := getPCGWQueue(t, srv.URL, "test-internal-token")
	defer func() { _ = ok.Body.Close() }()
	if ok.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(ok.Body)
		t.Fatalf("queue status %d body %s", ok.StatusCode, body)
	}
	var queue struct {
		Games []struct {
			ID         int64  `json:"id"`
			SteamAppID int64  `json:"steamAppId"`
			Name       string `json:"name"`
		} `json:"games"`
	}
	if err := json.NewDecoder(ok.Body).Decode(&queue); err != nil {
		t.Fatal(err)
	}
	gotIDs := map[int64]bool{}
	for _, g := range queue.Games {
		gotIDs[g.ID] = true
		if g.SteamAppID == 0 {
			t.Fatalf("queue included game without steam app id: %+v", g)
		}
	}
	if !gotIDs[1] || !gotIDs[5] || !gotIDs[6] {
		t.Fatalf("queue missing unchecked or stale checked games: %+v", queue.Games)
	}
	if gotIDs[2] || gotIDs[3] || gotIDs[4] {
		t.Fatalf("queue included terminal or no-appid games: %+v", queue.Games)
	}

	forced := getPCGWQueueGame(t, srv.URL, "test-internal-token", 3)
	defer func() { _ = forced.Body.Close() }()
	if forced.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(forced.Body)
		t.Fatalf("game-id queue status %d body %s", forced.StatusCode, body)
	}
	if err := json.NewDecoder(forced.Body).Decode(&queue); err != nil {
		t.Fatal(err)
	}
	if len(queue.Games) != 1 || queue.Games[0].ID != 3 {
		t.Fatalf("game-id queue=%+v, want game 3 even if checked", queue.Games)
	}

	uploadMissing := postPCGWUpload(t, srv.URL, "", map[string]any{"items": []any{}})
	defer func() { _ = uploadMissing.Body.Close() }()
	if uploadMissing.StatusCode != http.StatusUnauthorized {
		t.Fatalf("upload missing token status %d", uploadMissing.StatusCode)
	}
	uploadWrong := postPCGWUpload(t, srv.URL, "nope", map[string]any{"items": []any{}})
	defer func() { _ = uploadWrong.Body.Close() }()
	if uploadWrong.StatusCode != http.StatusUnauthorized {
		t.Fatalf("upload wrong token status %d", uploadWrong.StatusCode)
	}

	upload := postPCGWUpload(t, srv.URL, "test-internal-token", map[string]any{
		"items": []map[string]any{
			{"gameId": 1, "record": map[string]any{"onlineCoopMax": 4, "modes": []string{"coop"}, "checked": true}},
			{"gameId": 5, "record": map[string]any{"notFound": true}},
			{"gameId": 6, "record": map[string]any{"notFound": true}},
		},
	})
	defer func() { _ = upload.Body.Close() }()
	if upload.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(upload.Body)
		t.Fatalf("upload status %d body %s", upload.StatusCode, body)
	}

	var status string
	var coop *int
	var pcgwJSON string
	if err := sqlDB.QueryRow(`SELECT enrichment_status, source_pcgamingwiki FROM games WHERE id = 1`).Scan(&status, &pcgwJSON); err != nil {
		t.Fatal(err)
	}
	if status != "ok" {
		t.Fatalf("upload changed enrichment_status=%s", status)
	}
	var rec ports.SourceRecord
	if err := json.Unmarshal([]byte(pcgwJSON), &rec); err != nil {
		t.Fatal(err)
	}
	if !rec.Checked || rec.OnlineCoopMax == nil || *rec.OnlineCoopMax != 4 {
		t.Fatalf("uploaded record=%+v", rec)
	}
	resolved := metadata.Resolve(rec, metadata.ParseRecord(`{"onlineCoopMax":2,"igdbId":119133}`), ports.SourceRecord{})
	if resolved.DisplayCap == nil || *resolved.DisplayCap != 4 || resolved.DisplayCapSource != "PCGamingWiki" {
		t.Fatalf("precedence cap=%v source=%s", resolved.DisplayCap, resolved.DisplayCapSource)
	}
	if err := sqlDB.QueryRow(`SELECT is_single_player_only FROM games WHERE id = 1`).Scan(&coop); err != nil {
		t.Fatal(err)
	}

	if err := sqlDB.QueryRow(`SELECT enrichment_status, source_pcgamingwiki FROM games WHERE id = 5`).Scan(&status, &pcgwJSON); err != nil {
		t.Fatal(err)
	}
	if status != "ok" {
		t.Fatalf("notFound upload changed enrichment_status=%s", status)
	}
	rec = ports.SourceRecord{}
	if err := json.Unmarshal([]byte(pcgwJSON), &rec); err != nil {
		t.Fatal(err)
	}
	if !rec.NotFound || rec.OnlineMax != nil || rec.OnlineCoopMax != nil || len(rec.Modes) != 0 {
		t.Fatalf("notFound record fabricated fields: %+v json=%s", rec, pcgwJSON)
	}

	after := getPCGWQueue(t, srv.URL, "test-internal-token")
	defer func() { _ = after.Body.Close() }()
	if err := json.NewDecoder(after.Body).Decode(&queue); err != nil {
		t.Fatal(err)
	}
	if len(queue.Games) != 0 {
		t.Fatalf("queue after terminal upload=%+v", queue.Games)
	}
}

func TestPCGWUploadWorksBeforeIGDBAndSteamExist(t *testing.T) {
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
			{"gameId": 9, "record": map[string]any{"onlineMax": 8, "modes": []string{"coop"}, "checked": true}},
		},
	})
	defer func() { _ = upload.Body.Close() }()
	if upload.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(upload.Body)
		t.Fatalf("upload status %d body %s", upload.StatusCode, body)
	}
	var status string
	var capOnly int
	if err := sqlDB.QueryRow(`SELECT enrichment_status FROM games WHERE id = 9`).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "pending" {
		t.Fatalf("upload changed enrichment_status=%s, want pending", status)
	}
	if err := sqlDB.QueryRow(`SELECT is_single_player_only FROM games WHERE id = 9`).Scan(&capOnly); err != nil {
		t.Fatal(err)
	}
}

func getPCGWQueue(t *testing.T, base, token string) *http.Response {
	t.Helper()
	return getPCGWQueueURL(t, base+"/api/internal/pcgw/queue", token)
}

func getPCGWQueueGame(t *testing.T, base, token string, gameID int64) *http.Response {
	t.Helper()
	return getPCGWQueueURL(t, base+"/api/internal/pcgw/queue?gameId="+strconv.FormatInt(gameID, 10), token)
}

func getPCGWQueueURL(t *testing.T, url, token string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, url, nil)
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

func postPCGWUpload(t *testing.T, base, token string, body any) *http.Response {
	t.Helper()
	payload, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(http.MethodPost, base+"/api/internal/pcgw/upload", bytes.NewReader(payload))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("X-Internal-Token", token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}
