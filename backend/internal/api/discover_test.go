package api_test

import (
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"testing"
)

type discoverHit struct {
	IGDBID       int64    `json:"igdbId"`
	SteamAppID   *int64   `json:"steamAppId"`
	Name         string   `json:"name"`
	ReleaseStage string   `json:"releaseStage"`
	InGroup      bool     `json:"inGroup"`
	GroupStatus  *string  `json:"groupStatus"`
	OwnerCount   int      `json:"ownerCount"`
	Modes        []string `json:"modes"`
	Genres       []string `json:"genres"`
}

type trackedGame struct {
	ID          int64   `json:"id"`
	Name        string  `json:"name"`
	GroupStatus *string `json:"groupStatus"`
	Cap         struct {
		Value *int `json:"value"`
	} `json:"cap"`
	Sources []struct {
		Source string `json:"source"`
	} `json:"sources"`
}

func TestDiscoverAnnotatesGroupPoolOwnershipAndFilters(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	hits := listDiscover(t, srv.URL, ada, 1, "q=helldivers")
	hell := findDiscoverHit(t, hits, "HELLDIVERS 2")
	if !hell.InGroup {
		t.Fatal("owned HELLDIVERS 2 should be in the Group pool")
	}
	if hell.OwnerCount < 2 {
		t.Fatalf("HELLDIVERS 2 ownerCount=%d, want Ada and Blake", hell.OwnerCount)
	}

	among := findDiscoverHit(t, listDiscover(t, srv.URL, ada, 1, "q=among"), "Among Us")
	if among.InGroup {
		t.Fatal("untracked Among Us should not be in the Group pool")
	}
	if among.OwnerCount != 0 {
		t.Fatalf("Among Us ownerCount=%d, want 0", among.OwnerCount)
	}

	coop := listDiscover(t, srv.URL, ada, 1, "playerCount=4&mode=coop&genre=Shooter&releaseStage=released")
	if findDiscoverHitOrNil(coop, "HELLDIVERS 2") == nil {
		t.Fatalf("structured filters missed HELLDIVERS 2: %+v", coop)
	}
	if findDiscoverHitOrNil(coop, "Among Us") != nil {
		t.Fatal("Among Us should fail the 4-player co-op Shooter filter")
	}

	early := listDiscover(t, srv.URL, ada, 1, "releaseStage=early_access")
	if findDiscoverHitOrNil(early, "Valheim") == nil {
		t.Fatalf("early access filter missed Valheim: %+v", early)
	}
	if findDiscoverHitOrNil(early, "HELLDIVERS 2") != nil {
		t.Fatal("released HELLDIVERS 2 leaked into early access results")
	}
}

func TestTrackImportsEnrichesAndSetsGroupStatusIdempotently(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)

	among := findDiscoverHit(t, listDiscover(t, srv.URL, ada, 1, "q=among"), "Among Us")
	tracked := trackDiscover(t, srv.URL, ada, 1, among.IGDBID, "watching")
	if tracked.Name != "Among Us" {
		t.Fatalf("tracked name=%q", tracked.Name)
	}
	if tracked.GroupStatus == nil || *tracked.GroupStatus != "watching" {
		t.Fatalf("tracked status=%v, want watching", tracked.GroupStatus)
	}
	if tracked.Cap.Value == nil || *tracked.Cap.Value != 15 {
		t.Fatalf("tracked cap=%v, want 15 after enrichment", tracked.Cap.Value)
	}
	gotSources := map[string]bool{}
	for _, src := range tracked.Sources {
		gotSources[src.Source] = true
	}
	for _, want := range []string{"PCGamingWiki", "IGDB", "Steam Store"} {
		if !gotSources[want] {
			t.Fatalf("tracked sources=%v, missing %s", tracked.Sources, want)
		}
	}

	again := trackDiscover(t, srv.URL, ada, 1, among.IGDBID, "backlog")
	if again.ID != tracked.ID {
		t.Fatalf("idempotent track created a second Game: %d vs %d", again.ID, tracked.ID)
	}
	if again.GroupStatus == nil || *again.GroupStatus != "backlog" {
		t.Fatalf("second track status=%v, want backlog", again.GroupStatus)
	}

	listed := findCuratedGame(t, listCuratedGames(t, srv.URL, ada, 1, ""), tracked.ID)
	if listed.GroupStatus == nil || *listed.GroupStatus != "backlog" {
		t.Fatalf("Games list status=%v, want backlog", listed.GroupStatus)
	}

	annotated := findDiscoverHit(t, listDiscover(t, srv.URL, ada, 1, "q=among"), "Among Us")
	if !annotated.InGroup {
		t.Fatal("tracked Among Us should appear in the Group pool")
	}
	if annotated.GroupStatus == nil || *annotated.GroupStatus != "backlog" {
		t.Fatalf("discover groupStatus=%v, want backlog", annotated.GroupStatus)
	}

	hellID := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	hell := findDiscoverHit(t, listDiscover(t, srv.URL, ada, 1, "q=helldivers"), "HELLDIVERS 2")
	reused := trackDiscover(t, srv.URL, ada, 1, hell.IGDBID, "watching")
	if reused.ID != hellID {
		t.Fatalf("tracking owned HELLDIVERS 2 created game %d, want existing %d", reused.ID, hellID)
	}
	if reused.GroupStatus == nil || *reused.GroupStatus != "watching" {
		t.Fatalf("owned game track status=%v, want watching", reused.GroupStatus)
	}
}

func TestTrackUnknownIGDBGameReturns404(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	resp := doJSON(t, http.MethodPost, srv.URL+"/api/groups/1/discover/track", ada, map[string]any{
		"igdbId": 999999, "status": "watching",
	})
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusNotFound {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("unknown track status %d body %s, want 404", resp.StatusCode, body)
	}
}

func TestDiscoverRequiresGroupMembership(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	drew := devLogin(t, srv.URL, "drew")
	resp := doJSON(t, http.MethodGet, srv.URL+"/api/groups/1/discover?q=helldivers", drew, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusNotFound {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("non-member discover status %d body %s, want 404", resp.StatusCode, body)
	}
}

func listDiscover(t *testing.T, base string, session *http.Cookie, groupID int64, query string) []discoverHit {
	t.Helper()
	path := base + "/api/groups/" + strconv.FormatInt(groupID, 10) + "/discover"
	if query != "" {
		path += "?" + query
	}
	resp := doJSON(t, http.MethodGet, path, session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("discover status %d body %s", resp.StatusCode, body)
	}
	var items []discoverHit
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil {
		t.Fatal(err)
	}
	return items
}

func trackDiscover(t *testing.T, base string, session *http.Cookie, groupID, igdbID int64, status string) trackedGame {
	t.Helper()
	path := base + "/api/groups/" + strconv.FormatInt(groupID, 10) + "/discover/track"
	resp := doJSON(t, http.MethodPost, path, session, map[string]any{"igdbId": igdbID, "status": status})
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("track status %d body %s", resp.StatusCode, body)
	}
	var item trackedGame
	if err := json.NewDecoder(resp.Body).Decode(&item); err != nil {
		t.Fatal(err)
	}
	return item
}

func findDiscoverHit(t *testing.T, hits []discoverHit, name string) discoverHit {
	t.Helper()
	got := findDiscoverHitOrNil(hits, name)
	if got == nil {
		t.Fatalf("%s missing from %+v", name, hits)
	}
	return *got
}

func findDiscoverHitOrNil(hits []discoverHit, name string) *discoverHit {
	for i := range hits {
		if hits[i].Name == name {
			return &hits[i]
		}
	}
	return nil
}
