package live_test

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/live"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

func TestIGDBCachesTokenAndBatchesSteamLookups(t *testing.T) {
	var tokenHits atomic.Int32
	var extHits atomic.Int32
	var gameHits atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/oauth2/token", func(w http.ResponseWriter, r *http.Request) {
		tokenHits.Add(1)
		if r.URL.Query().Get("grant_type") != "client_credentials" {
			t.Errorf("grant_type=%q", r.URL.Query().Get("grant_type"))
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "tok-1", "expires_in": 3600})
	})
	mux.HandleFunc("/external_games", func(w http.ResponseWriter, r *http.Request) {
		extHits.Add(1)
		if r.Header.Get("Client-ID") != "cid" || r.Header.Get("Authorization") != "Bearer tok-1" {
			t.Errorf("igdb auth headers missing")
		}
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), `"553850"`) || !strings.Contains(string(body), "external_game_source") {
			t.Errorf("apicalypse body=%s", body)
		}
		_ = json.NewEncoder(w).Encode([]map[string]any{{"game": 119133, "uid": "553850", "external_game_source": 1}})
	})
	mux.HandleFunc("/games", func(w http.ResponseWriter, r *http.Request) {
		gameHits.Add(1)
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), "multiplayer_modes") || !strings.Contains(string(body), "summary") {
			t.Errorf("games query=%s", body)
		}
		if !strings.Contains(string(body), "involved_companies") {
			t.Errorf("games query missing companies: %s", body)
		}
		_ = json.NewEncoder(w).Encode([]map[string]any{{
			"id":                 119133,
			"name":               "HELLDIVERS 2",
			"summary":            "A co-op shooter set in a war for Super Earth.",
			"cover":              map[string]string{"url": "//images.igdb.com/igdb/image/upload/t_thumb/co1.jpg"},
			"game_modes":         []int{2, 3},
			"multiplayer_modes":  []map[string]int{{"onlinecoopmax": 4, "onlinemax": 4}},
			"first_release_date": 1707350400,
			"game_status":        0,
			"genres":             []map[string]string{{"name": "Shooter"}},
			"involved_companies": []map[string]any{
				{"developer": true, "company": map[string]string{"name": "Arrowhead Game Studios"}},
				{"publisher": true, "company": map[string]string{"name": "Sony Interactive Entertainment"}},
			},
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	p := live.NewIGDB("cid", "secret")
	p.APIBaseURL = srv.URL
	p.TokenURL = srv.URL + "/oauth2/token"
	p.HTTP = srv.Client()

	games := []ports.GameRef{{ID: 1, SteamAppID: 553850, Name: "HELLDIVERS 2"}}
	got, err := p.Fetch(t.Context(), games)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.Fetch(t.Context(), games); err != nil {
		t.Fatal(err)
	}
	if tokenHits.Load() != 1 {
		t.Fatalf("token hits=%d, want cached token", tokenHits.Load())
	}
	if extHits.Load() != 2 || gameHits.Load() != 2 {
		t.Fatalf("lookup hits ext=%d games=%d", extHits.Load(), gameHits.Load())
	}
	rec := got[1]
	if rec.IGDBID != 119133 || rec.OnlineCoopMax == nil || *rec.OnlineCoopMax != 4 {
		t.Fatalf("record=%+v", rec)
	}
	if rec.CoverURL != "https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg" {
		t.Fatalf("cover=%q", rec.CoverURL)
	}
	if rec.Description != "A co-op shooter set in a war for Super Earth." {
		t.Fatalf("description=%q", rec.Description)
	}
	if rec.Developer != "Arrowhead Game Studios" {
		t.Fatalf("developer=%q", rec.Developer)
	}
	if rec.Publisher != "Sony Interactive Entertainment" {
		t.Fatalf("publisher=%q", rec.Publisher)
	}
}

func TestIGDBStructuredSearchSerializesFiltersAndSteamIDs(t *testing.T) {
	var gameQuery string
	var extQuery string
	mux := http.NewServeMux()
	mux.HandleFunc("/oauth2/token", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "tok-1", "expires_in": 3600})
	})
	mux.HandleFunc("/games", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		gameQuery = string(body)
		_ = json.NewEncoder(w).Encode([]map[string]any{{
			"id":                 1942,
			"name":               "Among Us",
			"cover":              map[string]string{"url": "//images.igdb.com/igdb/image/upload/t_thumb/among.jpg"},
			"game_modes":         []int{2},
			"multiplayer_modes":  []map[string]int{{"onlinemax": 15}},
			"first_release_date": 1542326400,
			"game_status":        0,
			"genres":             []map[string]string{{"name": "Indie"}},
			"themes":             []map[string]string{{"name": "Party"}},
		}})
	})
	mux.HandleFunc("/external_games", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		extQuery = string(body)
		_ = json.NewEncoder(w).Encode([]map[string]any{{"game": 1942, "uid": "945360", "external_game_source": 1}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	p := live.NewIGDB("cid", "secret")
	p.APIBaseURL = srv.URL
	p.TokenURL = srv.URL + "/oauth2/token"
	p.HTTP = srv.Client()

	hits, err := p.Search(t.Context(), ports.DiscoverQuery{
		Text: "among", PlayerCount: 8, Mode: "multiplayer", Genre: "Party", ReleaseStage: "released",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(gameQuery, `search "among"`) {
		t.Fatalf("search query=%s", gameQuery)
	}
	if !strings.Contains(gameQuery, "multiplayer_modes") || !strings.Contains(gameQuery, "game_modes = (2,3,4,5,6)") {
		t.Fatalf("structured fields missing: %s", gameQuery)
	}
	if !strings.Contains(gameQuery, "game_status") || !strings.Contains(gameQuery, "first_release_date") {
		t.Fatalf("release stage filter missing: %s", gameQuery)
	}
	if !strings.Contains(gameQuery, "onlinemax") && !strings.Contains(gameQuery, "onlinecoopmax") {
		t.Fatalf("player count filter missing: %s", gameQuery)
	}
	if !strings.Contains(strings.ToLower(gameQuery), "party") {
		t.Fatalf("genre/theme filter missing: %s", gameQuery)
	}
	if !strings.Contains(extQuery, "1942") {
		t.Fatalf("external_games query=%s", extQuery)
	}
	if len(hits) != 1 || hits[0].IGDBID != 1942 || hits[0].Name != "Among Us" {
		t.Fatalf("hits=%+v", hits)
	}
	if hits[0].SteamAppID != 945360 {
		t.Fatalf("steamAppId=%d, want 945360", hits[0].SteamAppID)
	}
	if hits[0].CoverURL != "https://images.igdb.com/igdb/image/upload/t_cover_big/among.jpg" {
		t.Fatalf("cover=%q", hits[0].CoverURL)
	}

	got, err := p.Lookup(t.Context(), 1942)
	if err != nil {
		t.Fatal(err)
	}
	if got.IGDBID != 1942 || got.SteamAppID != 945360 {
		t.Fatalf("lookup=%+v", got)
	}
}

func TestIGDBFetchLooksUpByIGDBIDWithoutSteamAppID(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/oauth2/token", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "tok-1", "expires_in": 3600})
	})
	mux.HandleFunc("/games", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), "1942") {
			t.Errorf("games query=%s", body)
		}
		_ = json.NewEncoder(w).Encode([]map[string]any{{
			"id": 1942, "name": "Among Us", "game_modes": []int{2},
			"multiplayer_modes":  []map[string]int{{"onlinemax": 15}},
			"first_release_date": 1542326400, "game_status": 0,
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	p := live.NewIGDB("cid", "secret")
	p.APIBaseURL = srv.URL
	p.TokenURL = srv.URL + "/oauth2/token"
	p.HTTP = srv.Client()
	got, err := p.Fetch(t.Context(), []ports.GameRef{{ID: 9, IGDBID: 1942, Name: "Among Us"}})
	if err != nil {
		t.Fatal(err)
	}
	rec := got[9]
	if rec.IGDBID != 1942 || rec.OnlineMax == nil || *rec.OnlineMax != 15 {
		t.Fatalf("record=%+v", rec)
	}
}

func TestPCGamingWikiCargoExportBatch(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") == "" {
			t.Errorf("missing user agent")
		}
		if !strings.Contains(r.URL.Query().Get("where"), "Steam_AppID") {
			t.Errorf("query=%s", r.URL.RawQuery)
		}
		_, _ = w.Write([]byte(`[{"Page":"Deep Rock Galactic","Steam AppID":[548430],"Modes":["Singleplayer"," Multiplayer"],"Online":"true","Online players":4,"Cover URL":"https://images.pcgamingwiki.com/drg.png","Genres":["FPS"],"Released":["2020-05-13"],"Developers":["Company:Ghost Ship Games"],"Publishers":["Company:Coffee Stain Studios"]}]`))
	}))
	t.Cleanup(srv.Close)

	p := live.NewPCGamingWiki("", "")
	p.ExportURL = srv.URL
	p.HTTP = srv.Client()
	got, err := p.Fetch(t.Context(), []ports.GameRef{{ID: 7, SteamAppID: 548430, Name: "Deep Rock Galactic"}})
	if err != nil {
		t.Fatal(err)
	}
	rec := got[7]
	if rec.OnlineMax == nil || *rec.OnlineMax != 4 || rec.CoverURL == "" {
		t.Fatalf("record=%+v", rec)
	}
	if rec.ReleaseStage != "" {
		t.Fatalf("pcgamingwiki should not invent a release stage, got %q", rec.ReleaseStage)
	}
	if rec.Developer != "Ghost Ship Games" {
		t.Fatalf("developer=%q", rec.Developer)
	}
	if rec.Publisher != "Coffee Stain Studios" {
		t.Fatalf("publisher=%q", rec.Publisher)
	}
}

func TestPCGamingWikiLogsFetchFailureWithoutSuccessBodies(t *testing.T) {
	var logs bytes.Buffer
	prev := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(prev) })

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte("<!DOCTYPE html><html><title>Just a moment...</title></html>"))
	}))
	t.Cleanup(srv.Close)

	p := live.NewPCGamingWiki("", "")
	p.ExportURL = srv.URL
	p.HTTP = srv.Client()
	if _, err := p.Fetch(t.Context(), []ports.GameRef{{ID: 1, SteamAppID: 945360, Name: "Among Us"}}); err == nil {
		t.Fatal("expected cargo failure")
	}
	got := logs.String()
	if !strings.Contains(got, "pcgamingwiki cargo failed:") || !strings.Contains(got, "status=403") || !strings.Contains(got, `content_type="text/html"`) || !strings.Contains(got, "Just a moment") {
		t.Fatalf("logs=%q", got)
	}

	logs.Reset()
	ok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[{"Page":"Among Us","Steam AppID":[945360],"Modes":["Multiplayer"]}]`))
	}))
	t.Cleanup(ok.Close)
	p.ExportURL = ok.URL
	p.HTTP = ok.Client()
	if _, err := p.Fetch(t.Context(), []ports.GameRef{{ID: 1, SteamAppID: 945360, Name: "Among Us"}}); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(logs.String(), "pcgamingwiki cargo failed:") || strings.Contains(logs.String(), "Among Us") {
		t.Fatalf("success logged body: %q", logs.String())
	}
}

func TestPCGamingWikiFlagsSinglePlayerFromModes(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`[{"Page":"Subnautica","Steam AppID":[264710],"Modes":["Singleplayer"],"Online":null,"Cover URL":"https://images.pcgamingwiki.com/subnautica.jpg"}]`))
	}))
	t.Cleanup(srv.Close)

	p := live.NewPCGamingWiki("", "")
	p.ExportURL = srv.URL
	p.HTTP = srv.Client()
	got, err := p.Fetch(t.Context(), []ports.GameRef{{ID: 8, SteamAppID: 264710, Name: "Subnautica"}})
	if err != nil {
		t.Fatal(err)
	}
	rec := got[8]
	if rec.SinglePlayerOnly == nil || !*rec.SinglePlayerOnly {
		t.Fatalf("record=%+v", rec)
	}
}

func TestPCGamingWikiCargoQueryLogsInAndParsesStringFields(t *testing.T) {
	var loginHits atomic.Int32
	var queryHits atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") == "" {
			t.Errorf("missing user agent")
		}
		action := r.URL.Query().Get("action")
		if action == "" && r.Method == http.MethodPost {
			if err := r.ParseForm(); err != nil {
				t.Fatal(err)
			}
			action = r.Form.Get("action")
		}
		switch action {
		case "query":
			if r.URL.Query().Get("meta") != "tokens" || r.URL.Query().Get("type") != "login" {
				t.Errorf("token query=%s", r.URL.RawQuery)
			}
			http.SetCookie(w, &http.Cookie{Name: "pcgw_session", Value: "tok"})
			_, _ = w.Write([]byte(`{"query":{"tokens":{"logintoken":"login-token"}}}`))
		case "login":
			loginHits.Add(1)
			if r.Form.Get("lgname") != "Horv@Groop" || r.Form.Get("lgpassword") != "bot-pass" || r.Form.Get("lgtoken") != "login-token" {
				t.Errorf("login form=%v", r.Form)
			}
			if c, err := r.Cookie("pcgw_session"); err != nil || c.Value != "tok" {
				t.Errorf("login cookie missing")
			}
			_, _ = w.Write([]byte(`{"login":{"result":"Success"}}`))
		case "cargoquery":
			queryHits.Add(1)
			if c, err := r.Cookie("pcgw_session"); err != nil || c.Value != "tok" {
				t.Errorf("cargoquery cookie missing")
			}
			if !strings.Contains(r.URL.Query().Get("where"), "Steam_AppID") {
				t.Errorf("query=%s", r.URL.RawQuery)
			}
			_, _ = w.Write([]byte(`{"cargoquery":[{"title":{"Page":"Among Us","Steam AppID":"945360","Modes":"Multiplayer","Online":"true","Online players":"15","LAN players":"15","Local players":"15","Cover URL":"https://images.pcgamingwiki.com/among-us.png","Genres":"Party, Social deduction","Released":"2018-11-16;2018-11-17"}}]}`))
		default:
			t.Errorf("unexpected action %q", action)
			w.WriteHeader(http.StatusBadRequest)
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	p := live.NewPCGamingWiki("Horv@Groop", "bot-pass")
	p.APIURL = srv.URL
	p.HTTP = srv.Client()
	got, err := p.Fetch(t.Context(), []ports.GameRef{{ID: 1, SteamAppID: 945360, Name: "Among Us"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.Fetch(t.Context(), []ports.GameRef{{ID: 1, SteamAppID: 945360, Name: "Among Us"}}); err != nil {
		t.Fatal(err)
	}
	if loginHits.Load() != 1 {
		t.Fatalf("login hits=%d, want cached session", loginHits.Load())
	}
	if queryHits.Load() != 4 {
		t.Fatalf("cargoquery hits=%d, want two queries per fetch", queryHits.Load())
	}
	rec := got[1]
	if rec.OnlineMax == nil || *rec.OnlineMax != 15 || rec.CoverURL == "" {
		t.Fatalf("record=%+v", rec)
	}
	if rec.ReleaseDate != "2018-11-16" {
		t.Fatalf("release date=%q", rec.ReleaseDate)
	}
	if len(rec.Genres) != 2 || rec.Genres[0] != "Party" {
		t.Fatalf("genres=%v", rec.Genres)
	}
}

func TestPCGamingWikiCargoQueryRelogsInAfterExpiredSession(t *testing.T) {
	var loginHits atomic.Int32
	var queryHits atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		action := r.URL.Query().Get("action")
		if action == "" && r.Method == http.MethodPost {
			_ = r.ParseForm()
			action = r.Form.Get("action")
		}
		switch action {
		case "query":
			_, _ = w.Write([]byte(`{"query":{"tokens":{"logintoken":"login-token"}}}`))
		case "login":
			loginHits.Add(1)
			_, _ = w.Write([]byte(`{"login":{"result":"Success"}}`))
		case "cargoquery":
			n := queryHits.Add(1)
			if n == 1 {
				_, _ = w.Write([]byte(`{"error":{"code":"notloggedin","info":"session expired"}}`))
				return
			}
			_, _ = w.Write([]byte(`{"cargoquery":[{"title":{"Page":"Among Us","Steam AppID":"945360","Modes":"Multiplayer","Online players":"15"}}]}`))
		default:
			t.Errorf("unexpected action %q", action)
			w.WriteHeader(http.StatusBadRequest)
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	p := live.NewPCGamingWiki("Horv@Groop", "bot-pass")
	p.APIURL = srv.URL
	p.HTTP = srv.Client()
	got, err := p.Fetch(t.Context(), []ports.GameRef{{ID: 1, SteamAppID: 945360, Name: "Among Us"}})
	if err != nil {
		t.Fatal(err)
	}
	if loginHits.Load() != 2 {
		t.Fatalf("login hits=%d, want re-login after notloggedin", loginHits.Load())
	}
	rec := got[1]
	if rec.OnlineMax == nil || *rec.OnlineMax != 15 {
		t.Fatalf("record=%+v", rec)
	}
}

func TestPCGamingWikiCargoQueryLogsForbiddenBodies(t *testing.T) {
	var logs bytes.Buffer
	prev := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(prev) })

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		action := r.URL.Query().Get("action")
		if action == "" && r.Method == http.MethodPost {
			_ = r.ParseForm()
			action = r.Form.Get("action")
		}
		switch action {
		case "query":
			_, _ = w.Write([]byte(`{"query":{"tokens":{"logintoken":"login-token"}}}`))
		case "login":
			_, _ = w.Write([]byte(`{"login":{"result":"Success"}}`))
		default:
			w.Header().Set("Content-Type", "text/html")
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte("<!DOCTYPE html><html><title>Just a moment...</title></html>"))
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	p := live.NewPCGamingWiki("Horv@Groop", "bot-pass")
	p.APIURL = srv.URL
	p.HTTP = srv.Client()
	if _, err := p.Fetch(t.Context(), []ports.GameRef{{ID: 1, SteamAppID: 945360, Name: "Among Us"}}); err == nil {
		t.Fatal("expected cargoquery failure")
	}
	got := logs.String()
	if !strings.Contains(got, "pcgamingwiki cargo failed:") || !strings.Contains(got, "status=403") || !strings.Contains(got, "Just a moment") {
		t.Fatalf("logs=%q", got)
	}
}

func TestSteamStoreAppDetails(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("appids") != "264710" {
			t.Errorf("appids=%q", r.URL.Query().Get("appids"))
		}
		_, _ = w.Write([]byte(`{"264710":{"success":true,"data":{"name":"Subnautica","is_free":false,"header_image":"https://cdn.steam/sub.jpg","short_description":"Descend into the depths of an alien underwater world.","developers":["Unknown Worlds Entertainment"],"publishers":["Unknown Worlds Entertainment"],"categories":[{"description":"Single-player"}],"genres":[{"id":"23","description":"Indie"}],"release_date":{"coming_soon":false,"date":"Jan 23, 2018"}}}}`))
	}))
	t.Cleanup(srv.Close)

	p := live.NewSteamStore()
	p.BaseURL = srv.URL
	p.HTTP = srv.Client()
	got, err := p.Fetch(t.Context(), []ports.GameRef{{ID: 3, SteamAppID: 264710, Name: "Subnautica"}})
	if err != nil {
		t.Fatal(err)
	}
	rec := got[3]
	if rec.SinglePlayerOnly == nil || !*rec.SinglePlayerOnly || rec.ReleaseStage != "released" {
		t.Fatalf("record=%+v", rec)
	}
	if rec.Description != "Descend into the depths of an alien underwater world." {
		t.Fatalf("description=%q", rec.Description)
	}
	if rec.Developer != "Unknown Worlds Entertainment" {
		t.Fatalf("developer=%q", rec.Developer)
	}
	if rec.Publisher != "Unknown Worlds Entertainment" {
		t.Fatalf("publisher=%q", rec.Publisher)
	}
}
