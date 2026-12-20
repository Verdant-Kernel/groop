package api_test

import (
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

type correctionGame struct {
	ID                    int64  `json:"id"`
	Name                  string `json:"name"`
	SinglePlayerOnly      bool   `json:"singlePlayerOnly"`
	FreeToPlay            bool   `json:"freeToPlay"`
	SingleCopyFriendsPass bool   `json:"singleCopyFriendsPass"`
	MultiplayerViaMod     bool   `json:"multiplayerViaMod"`
	ModNote               string `json:"modNote"`
	Cap                   struct {
		Value  *int   `json:"value"`
		Source string `json:"source"`
	} `json:"cap"`
}

func TestMetadataCorrectionPrecedenceAuditResetAndNonClobber(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineMax: metadata.Int(4), Modes: []string{"multiplayer"}, ReleaseStage: "released"},
	}}
	igdb := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineMax: metadata.Int(3), Modes: []string{"multiplayer"}, ReleaseStage: "released"},
	}}
	steamStore := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineMax: metadata.Int(2), FreeToPlay: metadata.Bool(false), Modes: []string{"multiplayer"}, ReleaseStage: "released"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, igdb, steamStore))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)
	gameID := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	refreshGame(t, srv.URL, ada, gameID)

	listed := listCorrectionGames(t, srv.URL, ada, "")
	hell := findCorrectionGame(t, listed, "HELLDIVERS 2")
	if hell.Cap.Value == nil || *hell.Cap.Value != 4 || hell.Cap.Source != "PCGamingWiki" {
		t.Fatalf("source precedence before correction: %+v", hell.Cap)
	}

	saved := putCorrection(t, srv.URL, ada, gameID, map[string]any{
		"onlineMax":             8,
		"freeToPlay":            true,
		"singleCopyFriendsPass": true,
	})
	if saved.Cap.Value == nil || *saved.Cap.Value != 8 || saved.Cap.Source != "Metadata Correction" {
		t.Fatalf("correction should win: %+v", saved.Cap)
	}
	if !saved.FreeToPlay || !saved.SingleCopyFriendsPass {
		t.Fatalf("flags after correction: f2p=%v friends=%v", saved.FreeToPlay, saved.SingleCopyFriendsPass)
	}
	if saved.Correction == nil || saved.Correction.UpdatedByDisplayName != "Ada" || saved.Correction.UpdatedAt == "" {
		t.Fatalf("audit=%+v", saved.Correction)
	}

	pcgw.records[553850] = ports.SourceRecord{OnlineMax: metadata.Int(5), Modes: []string{"multiplayer"}, ReleaseStage: "released"}
	refreshGame(t, srv.URL, ada, gameID)
	afterRefresh := getCorrectionGame(t, srv.URL, ada, gameID)
	if afterRefresh.Cap.Value == nil || *afterRefresh.Cap.Value != 8 || afterRefresh.Cap.Source != "Metadata Correction" {
		t.Fatalf("refresh clobbered correction: %+v", afterRefresh.Cap)
	}
	if !afterRefresh.FreeToPlay || !afterRefresh.SingleCopyFriendsPass {
		t.Fatal("refresh clobbered correction flags")
	}

	resetCorrection(t, srv.URL, ada, gameID)
	restored := getCorrectionGame(t, srv.URL, ada, gameID)
	if restored.Cap.Value == nil || *restored.Cap.Value != 5 || restored.Cap.Source != "PCGamingWiki" {
		t.Fatalf("reset should restore sources: %+v", restored.Cap)
	}
	if restored.Correction != nil {
		t.Fatalf("correction remained after reset: %+v", restored.Correction)
	}
	if restored.FreeToPlay {
		t.Fatal("reset should restore free-to-play from sources")
	}
}

func TestMultiplayerViaModPromotesSinglePlayerGame(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		264710: {SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"}, ReleaseStage: "released"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, &stubMeta{records: map[int64]ports.SourceRecord{}}, &stubMeta{records: map[int64]ports.SourceRecord{}}))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)
	gameID := ownershipGameID(t, srv.URL, ada, "Subnautica")
	refreshGame(t, srv.URL, ada, gameID)

	hidden := listCorrectionGames(t, srv.URL, ada, "")
	if findCorrectionGameOrNil(hidden, "Subnautica") != nil {
		t.Fatal("single-player Subnautica should be hidden before the mod correction")
	}

	saved := putCorrection(t, srv.URL, ada, gameID, map[string]any{
		"multiplayerViaMod": true,
		"onlineCoopMax":     4,
		"modNote":           "Nitrox",
	})
	if saved.SinglePlayerOnly {
		t.Fatal("modded multiplayer should override single-player exclusion")
	}
	if !saved.MultiplayerViaMod || saved.ModNote != "Nitrox" {
		t.Fatalf("mod fields=%+v", saved)
	}

	visible := listCorrectionGames(t, srv.URL, ada, "")
	sub := findCorrectionGame(t, visible, "Subnautica")
	if sub.SinglePlayerOnly || !sub.MultiplayerViaMod {
		t.Fatalf("promoted game=%+v", sub)
	}
}

func TestPartialCorrectionSaveKeepsEarlierFields(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		281990: {Modes: []string{"multiplayer", "pvp"}, ReleaseStage: "released"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, &stubMeta{records: map[int64]ports.SourceRecord{}}, &stubMeta{records: map[int64]ports.SourceRecord{}}))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)
	stellaris := ownershipGameID(t, srv.URL, ada, "Stellaris")
	refreshGame(t, srv.URL, ada, stellaris)

	putCorrection(t, srv.URL, ada, stellaris, map[string]any{
		"freeToPlay":            true,
		"singleCopyFriendsPass": true,
		"singlePlayerOnly":      true,
	})
	saved := putCorrection(t, srv.URL, ada, stellaris, map[string]any{"onlineMax": 4})
	if !saved.FreeToPlay || !saved.SingleCopyFriendsPass {
		t.Fatalf("partial cap save wiped flags: f2p=%v friends=%v", saved.FreeToPlay, saved.SingleCopyFriendsPass)
	}
	if saved.Correction == nil || saved.Correction.UpdatedByDisplayName != "Ada" {
		t.Fatalf("audit=%+v", saved.Correction)
	}
	if saved.Cap.Value == nil || *saved.Cap.Value != 4 {
		t.Fatalf("cap after partial save=%+v", saved.Cap)
	}
}

func TestNeedsInfoListsMissingCapsAndClearsAfterBackfill(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		553850: {OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released"},
		281990: {Modes: []string{"multiplayer", "pvp"}, ReleaseStage: "released"},
		264710: {SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"}, ReleaseStage: "released"},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, &stubMeta{records: map[int64]ports.SourceRecord{}}, &stubMeta{records: map[int64]ports.SourceRecord{}}))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)
	stellaris := ownershipGameID(t, srv.URL, ada, "Stellaris")
	refreshGame(t, srv.URL, ada, stellaris)
	refreshGame(t, srv.URL, ada, ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2"))
	refreshGame(t, srv.URL, ada, ownershipGameID(t, srv.URL, ada, "Subnautica"))

	needs := listCorrectionGames(t, srv.URL, ada, "needsInfo=true")
	if findCorrectionGameOrNil(needs, "Stellaris") == nil {
		t.Fatal("Stellaris missing caps should appear in Needs Info")
	}
	if findCorrectionGameOrNil(needs, "HELLDIVERS 2") != nil {
		t.Fatal("games with a player cap should not appear in Needs Info")
	}
	if findCorrectionGameOrNil(needs, "Subnautica") != nil {
		t.Fatal("single-player games should not appear in Needs Info")
	}

	putCorrection(t, srv.URL, ada, stellaris, map[string]any{"onlineMax": 4})
	afterCap := listCorrectionGames(t, srv.URL, ada, "needsInfo=true")
	if findCorrectionGameOrNil(afterCap, "Stellaris") != nil {
		t.Fatal("backfilling a player cap should remove the Game from Needs Info")
	}

	resetCorrection(t, srv.URL, ada, stellaris)
	putCorrection(t, srv.URL, ada, stellaris, map[string]any{"singlePlayerOnly": true})
	afterSP := listCorrectionGames(t, srv.URL, ada, "needsInfo=true")
	if findCorrectionGameOrNil(afterSP, "Stellaris") != nil {
		t.Fatal("marking single-player should remove the Game from Needs Info")
	}

	resetCorrection(t, srv.URL, ada, stellaris)
	patchGameStatus(t, srv.URL, ada, 1, stellaris, "dismissed")
	afterDismiss := listCorrectionGames(t, srv.URL, ada, "needsInfo=true")
	if findCorrectionGameOrNil(afterDismiss, "Stellaris") != nil {
		t.Fatal("Dismissed games should not appear in Needs Info")
	}
}

type correctionDetail struct {
	correctionGame
	Correction *struct {
		UpdatedByDisplayName string `json:"updatedByDisplayName"`
		UpdatedAt            string `json:"updatedAt"`
	} `json:"correction"`
}

func listCorrectionGames(t *testing.T, base string, session *http.Cookie, query string) []correctionGame {
	t.Helper()
	url := base + "/api/groups/1/games"
	if query != "" {
		url += "?" + query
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
	var items []correctionGame
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil {
		t.Fatal(err)
	}
	return items
}

func getCorrectionGame(t *testing.T, base string, session *http.Cookie, gameID int64) correctionDetail {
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
	var body correctionDetail
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	return body
}

func putCorrection(t *testing.T, base string, session *http.Cookie, gameID int64, body map[string]any) correctionDetail {
	t.Helper()
	resp := doJSON(t, http.MethodPut, base+"/api/groups/1/games/"+strconv.FormatInt(gameID, 10)+"/correction", session, body)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(resp.Body)
		t.Fatalf("put correction status %d body %s", resp.StatusCode, raw)
	}
	var out correctionDetail
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func resetCorrection(t *testing.T, base string, session *http.Cookie, gameID int64) {
	t.Helper()
	resp := doJSON(t, http.MethodDelete, base+"/api/groups/1/games/"+strconv.FormatInt(gameID, 10)+"/correction", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		raw, _ := io.ReadAll(resp.Body)
		t.Fatalf("reset correction status %d body %s", resp.StatusCode, raw)
	}
}

func findCorrectionGame(t *testing.T, items []correctionGame, name string) correctionGame {
	t.Helper()
	if found := findCorrectionGameOrNil(items, name); found != nil {
		return *found
	}
	t.Fatalf("missing %s in %+v", name, items)
	return correctionGame{}
}

func findCorrectionGameOrNil(items []correctionGame, name string) *correctionGame {
	for i := range items {
		if items[i].Name == name {
			return &items[i]
		}
	}
	return nil
}
