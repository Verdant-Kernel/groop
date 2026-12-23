package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/api"
	"github.com/Verdant-Kernel/groop/backend/internal/db"
	"github.com/Verdant-Kernel/groop/backend/internal/metadata"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

type curatedGame struct {
	ID               int64    `json:"id"`
	Name             string   `json:"name"`
	ReleaseStage     string   `json:"releaseStage"`
	ReleaseDate      *string  `json:"releaseDate"`
	GroupStatus      *string  `json:"groupStatus"`
	StandingInterest *string  `json:"standingInterest"`
	CustomTags       []string `json:"customTags"`
	RecentTransition *struct {
		FromStage string `json:"fromStage"`
		ToStage   string `json:"toStage"`
		ChangedAt string `json:"changedAt"`
	} `json:"recentTransition"`
}

func TestGroupCurationIsIsolatedAcrossGroups(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	gameID := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	groupA := int64(1)
	groupB := createGroup(t, srv.URL, ada, "Friday Night")
	addMember(t, srv.URL, ada, groupB.ID, blake, "member")

	patchGameStatus(t, srv.URL, ada, groupA, gameID, "backlog")
	patchGameStatus(t, srv.URL, blake, groupB.ID, gameID, "watching")
	addGameTag(t, srv.URL, ada, groupA, gameID, "optional-pvp")
	addGameTag(t, srv.URL, blake, groupB.ID, gameID, "short-session")
	patchGameInterest(t, srv.URL, ada, groupA, gameID, "keen")
	patchGameInterest(t, srv.URL, blake, groupB.ID, gameID, "pass")

	listedA := findCuratedGame(t, listCuratedGames(t, srv.URL, ada, groupA, ""), gameID)
	if listedA.GroupStatus == nil || *listedA.GroupStatus != "backlog" {
		t.Fatalf("group A status=%v, want backlog", listedA.GroupStatus)
	}
	if listedA.StandingInterest == nil || *listedA.StandingInterest != "keen" {
		t.Fatalf("ada group A interest=%v, want keen", listedA.StandingInterest)
	}
	if !hasTag(listedA.CustomTags, "optional-pvp") || hasTag(listedA.CustomTags, "short-session") {
		t.Fatalf("group A tags=%v", listedA.CustomTags)
	}

	listedB := findCuratedGame(t, listCuratedGames(t, srv.URL, blake, groupB.ID, ""), gameID)
	if listedB.GroupStatus == nil || *listedB.GroupStatus != "watching" {
		t.Fatalf("group B status=%v, want watching", listedB.GroupStatus)
	}
	if listedB.StandingInterest == nil || *listedB.StandingInterest != "pass" {
		t.Fatalf("blake group B interest=%v, want pass", listedB.StandingInterest)
	}
	if !hasTag(listedB.CustomTags, "short-session") || hasTag(listedB.CustomTags, "optional-pvp") {
		t.Fatalf("group B tags=%v", listedB.CustomTags)
	}

	blakeOnA := findCuratedGame(t, listCuratedGames(t, srv.URL, blake, groupA, ""), gameID)
	if blakeOnA.StandingInterest != nil {
		t.Fatalf("blake group A interest=%v, want unset", blakeOnA.StandingInterest)
	}

	patchGameStatus(t, srv.URL, ada, groupA, gameID, "dismissed")
	if findGameByID(listCuratedGames(t, srv.URL, ada, groupA, ""), gameID) != nil {
		t.Fatal("dismissed games should be hidden by default")
	}
	shown := findCuratedGame(t, listCuratedGames(t, srv.URL, ada, groupA, "showDismissed=true"), gameID)
	if shown.GroupStatus == nil || *shown.GroupStatus != "dismissed" {
		t.Fatalf("opt-in dismissed status=%v", shown.GroupStatus)
	}

	filtered := listCuratedGames(t, srv.URL, blake, groupB.ID, "status=watching&interest=pass&tag=short-session")
	if findGameByID(filtered, gameID) == nil {
		t.Fatal("expected watching/pass/short-session filters to keep the game")
	}
	if findGameByID(listCuratedGames(t, srv.URL, blake, groupB.ID, "status=backlog"), gameID) != nil {
		t.Fatal("status filter leaked a watching game")
	}

	patchGameStatus(t, srv.URL, ada, groupA, gameID, nil)
	cleared := findCuratedGame(t, listCuratedGames(t, srv.URL, ada, groupA, ""), gameID)
	if cleared.GroupStatus != nil {
		t.Fatalf("cleared status=%v, want unset", cleared.GroupStatus)
	}
	removeGameTag(t, srv.URL, ada, groupA, gameID, "optional-pvp")
	cleared = findCuratedGame(t, listCuratedGames(t, srv.URL, ada, groupA, ""), gameID)
	if hasTag(cleared.CustomTags, "optional-pvp") {
		t.Fatalf("tag still present: %v", cleared.CustomTags)
	}
	patchGameInterest(t, srv.URL, ada, groupA, gameID, nil)
	cleared = findCuratedGame(t, listCuratedGames(t, srv.URL, ada, groupA, ""), gameID)
	if cleared.StandingInterest != nil {
		t.Fatalf("cleared interest=%v, want unset", cleared.StandingInterest)
	}
}

func TestGroupGamesListFiltersMultipleTagsWithAND(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	stellaris := ownershipGameID(t, srv.URL, ada, "Stellaris")
	addGameTag(t, srv.URL, ada, 1, hell, "short-session")

	andTags := listCuratedGames(t, srv.URL, ada, 1, "tags="+url.QueryEscape("TPS,short-session"))
	if findGameByID(andTags, hell) == nil {
		t.Fatal("multi-tag AND should keep Helldivers with TPS and short-session")
	}
	if findGameByID(andTags, stellaris) != nil {
		t.Fatal("multi-tag AND should drop Stellaris")
	}

	spaced := listCuratedGames(t, srv.URL, ada, 1, "tags="+url.QueryEscape("Grand Strategy"))
	if findGameByID(spaced, stellaris) == nil {
		t.Fatal("metadata tag with a space should match Stellaris")
	}
	if findGameByID(spaced, hell) != nil {
		t.Fatal("Grand Strategy should drop Helldivers")
	}

	mixed := listCuratedGames(t, srv.URL, ada, 1, "tags="+url.QueryEscape("tps,GRAND STRATEGY"))
	if findGameByID(mixed, hell) != nil || findGameByID(mixed, stellaris) != nil {
		t.Fatal("AND across metadata tags that no Game shares should match nothing")
	}
}

func TestGroupGamesListSingularTagAliasesOneTagFilter(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	stellaris := ownershipGameID(t, srv.URL, ada, "Stellaris")
	addGameTag(t, srv.URL, ada, 1, hell, "short-session")

	custom := listCuratedGames(t, srv.URL, ada, 1, "tag=short-session")
	if findGameByID(custom, hell) == nil || findGameByID(custom, stellaris) != nil {
		t.Fatal("singular tag should keep the Custom Tag Game")
	}

	metadata := listCuratedGames(t, srv.URL, ada, 1, "tag="+url.QueryEscape("Grand Strategy"))
	if findGameByID(metadata, stellaris) == nil || findGameByID(metadata, hell) != nil {
		t.Fatal("singular tag should match a metadata tag with a space")
	}
}

func TestGroupGamesListFiltersModeWithSessionFinderRules(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	civ := ownershipGameID(t, srv.URL, blake, "Sid Meier's Civilization VI")
	subnautica := ownershipGameID(t, srv.URL, ada, "Subnautica")

	coop := listCuratedGames(t, srv.URL, ada, 1, "mode=coop")
	if findGameByID(coop, hell) == nil || findGameByID(coop, civ) != nil {
		t.Fatal("Co-op Mode should keep Helldivers and drop Civilization VI")
	}

	pvp := listCuratedGames(t, srv.URL, ada, 1, "mode=pvp")
	if findGameByID(pvp, civ) == nil || findGameByID(pvp, hell) != nil {
		t.Fatal("PvP Mode should keep Civilization VI and drop Helldivers")
	}

	putCorrection(t, srv.URL, ada, subnautica, map[string]any{
		"multiplayerViaMod": true,
		"onlineCoopMax":     4,
	})
	modded := listCuratedGames(t, srv.URL, ada, 1, "mode=coop")
	if findGameByID(modded, subnautica) == nil {
		t.Fatal("multiplayerViaMod should make Subnautica match Co-op")
	}

	starminer := ownershipGameID(t, srv.URL, blake, "Starminer")
	andMode := listCuratedGames(t, srv.URL, ada, 1, "mode=coop&tags=TPS")
	if findGameByID(andMode, hell) == nil || findGameByID(andMode, starminer) != nil {
		t.Fatal("Mode and tags should AND together")
	}
}

func TestGroupGamesListUnsetInterestAndMemberIsolation(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	stellaris := ownershipGameID(t, srv.URL, ada, "Stellaris")
	patchGameInterest(t, srv.URL, ada, 1, hell, "keen")
	patchGameInterest(t, srv.URL, blake, 1, stellaris, "okay")

	adaUnset := listCuratedGames(t, srv.URL, ada, 1, "interest=unset")
	if findGameByID(adaUnset, hell) != nil {
		t.Fatal("Unset Standing Interest should drop Ada's Keen Game")
	}
	if findGameByID(adaUnset, stellaris) == nil {
		t.Fatal("Unset Standing Interest should keep Games Ada has not marked, including Blake's Okay")
	}

	blakeKeen := listCuratedGames(t, srv.URL, blake, 1, "interest=keen")
	if findGameByID(blakeKeen, hell) != nil {
		t.Fatal("interest=keen must not leak Ada's Standing Interest to Blake")
	}

	blakeListed := findCuratedGame(t, listCuratedGames(t, srv.URL, blake, 1, ""), hell)
	if blakeListed.StandingInterest != nil {
		t.Fatalf("Blake list interest=%v, want unset for Helldivers", blakeListed.StandingInterest)
	}

	patchGameInterest(t, srv.URL, ada, 1, stellaris, "okay")
	adaOkay := listCuratedGames(t, srv.URL, ada, 1, "interest=unset")
	if findGameByID(adaOkay, stellaris) != nil {
		t.Fatal("setting Okay should remove a Game from the Unset filter")
	}
}

func TestGroupGamesNeedsInfoShortCircuitsOtherFilters(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)

	stellaris := ownershipGameID(t, srv.URL, ada, "Stellaris")
	patchGameInterest(t, srv.URL, ada, 1, stellaris, "keen")

	needs := listCuratedGames(t, srv.URL, ada, 1, "needsInfo=true&mode=coop&tags="+url.QueryEscape("TPS")+"&interest=unset&q=helldivers")
	if findGameByID(needs, stellaris) == nil {
		t.Fatal("needsInfo=true should still list Stellaris when other Games filters would drop it")
	}
}

func TestStandingInterestIsRemovedWhenMemberLeavesGroup(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	gameID := ownershipGameID(t, srv.URL, blake, "HELLDIVERS 2")
	keep := createGroup(t, srv.URL, blake, "Keep")
	leave := createGroup(t, srv.URL, ada, "Leave Me")
	addMember(t, srv.URL, ada, leave.ID, blake, "member")

	patchGameInterest(t, srv.URL, blake, keep.ID, gameID, "keen")
	patchGameInterest(t, srv.URL, blake, leave.ID, gameID, "okay")

	leaveGroup(t, srv.URL, blake, leave.ID)

	kept := findCuratedGame(t, listCuratedGames(t, srv.URL, blake, keep.ID, ""), gameID)
	if kept.StandingInterest == nil || *kept.StandingInterest != "keen" {
		t.Fatalf("kept interest=%v, want keen", kept.StandingInterest)
	}

	owned := false
	for _, item := range listUserOwnership(t, srv.URL, blake) {
		if item.GameID == gameID {
			owned = true
		}
	}
	if !owned {
		t.Fatal("leaving a Group must preserve global Ownership")
	}

	invite := getInvite(t, srv.URL, ada, leave.ID)
	joinInvite(t, srv.URL, blake, invite.Token)
	rejoined := findCuratedGame(t, listCuratedGames(t, srv.URL, blake, leave.ID, ""), gameID)
	if rejoined.StandingInterest != nil {
		t.Fatalf("rejoined interest=%v, want unset after leave cleanup", rejoined.StandingInterest)
	}
}

func TestReleaseStageRefreshLeavesGroupStatusUnchanged(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		9000001: {
			OnlineCoopMax: metadata.Int(4),
			Modes:         []string{"coop"},
			ReleaseStage:  "released",
			ReleaseDate:   "2026-12-01",
		},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, &stubMeta{records: map[int64]ports.SourceRecord{}}, &stubMeta{records: map[int64]ports.SourceRecord{}}))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, blake)

	gameID := ownershipGameID(t, srv.URL, blake, "Starminer")
	if _, err := sqlDB.Exec(`UPDATE games SET release_stage = 'upcoming', enrichment_status = 'ok' WHERE id = ?`, gameID); err != nil {
		t.Fatal(err)
	}
	patchGameStatus(t, srv.URL, ada, 1, gameID, "watching")
	syncResp := postInternalSync(t, srv, "test-internal-token")
	defer func() { _ = syncResp.Body.Close() }()
	if syncResp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(syncResp.Body)
		t.Fatalf("internal sync status %d body %s", syncResp.StatusCode, body)
	}

	listed := findCuratedGame(t, listCuratedGames(t, srv.URL, ada, 1, ""), gameID)
	if listed.ReleaseStage != "released" {
		t.Fatalf("release stage=%s, want released", listed.ReleaseStage)
	}
	if listed.ReleaseDate == nil || *listed.ReleaseDate != "2026-12-01" {
		t.Fatalf("release date=%v, want 2026-12-01", listed.ReleaseDate)
	}
	if listed.GroupStatus == nil || *listed.GroupStatus != "watching" {
		t.Fatalf("group status=%v, want watching after stage refresh", listed.GroupStatus)
	}

	upcoming := listUpcoming(t, srv.URL, ada, 1)
	got := findCuratedGame(t, upcoming, gameID)
	if got.RecentTransition == nil || got.RecentTransition.FromStage != "upcoming" || got.RecentTransition.ToStage != "released" {
		t.Fatalf("recent transition=%+v", got.RecentTransition)
	}
}

func TestUpcomingKeepsTrackedGameAfterEarlyAccessRelease(t *testing.T) {
	cfg := testConfig(t, true)
	sqlDB, err := db.Open(context.Background(), cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	pcgw := &stubMeta{records: map[int64]ports.SourceRecord{
		9000001: {
			OnlineCoopMax: metadata.Int(4),
			Modes:         []string{"coop"},
			ReleaseStage:  "released",
			ReleaseDate:   "2026-12-01",
		},
	}}
	handler, _ := api.New(cfg, sqlDB, map[string]ports.AuthProvider{"google": stubGoogle("user@example.com")}, api.WithMetadata(pcgw, &stubMeta{records: map[int64]ports.SourceRecord{}}, &stubMeta{records: map[int64]ports.SourceRecord{}}))
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, blake)

	gameID := ownershipGameID(t, srv.URL, blake, "Starminer")
	if _, err := sqlDB.Exec(`UPDATE games SET release_stage = 'early_access', enrichment_status = 'ok' WHERE id = ?`, gameID); err != nil {
		t.Fatal(err)
	}
	patchGameStatus(t, srv.URL, ada, 1, gameID, "backlog")
	syncResp := postInternalSync(t, srv, "test-internal-token")
	defer func() { _ = syncResp.Body.Close() }()
	if syncResp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(syncResp.Body)
		t.Fatalf("internal sync status %d body %s", syncResp.StatusCode, body)
	}

	listed := findCuratedGame(t, listCuratedGames(t, srv.URL, ada, 1, ""), gameID)
	if listed.ReleaseStage != "released" {
		t.Fatalf("release stage=%s, want released", listed.ReleaseStage)
	}
	if listed.GroupStatus == nil || *listed.GroupStatus != "backlog" {
		t.Fatalf("group status=%v, want backlog after stage refresh", listed.GroupStatus)
	}

	got := findCuratedGame(t, listUpcoming(t, srv.URL, ada, 1), gameID)
	if got.RecentTransition == nil || got.RecentTransition.FromStage != "early_access" || got.RecentTransition.ToStage != "released" {
		t.Fatalf("recent transition=%+v", got.RecentTransition)
	}
}

func TestUpcomingViewListsWatchingAndPreReleaseGames(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	starminer := ownershipGameID(t, srv.URL, blake, "Starminer")
	helldivers := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	if findGameByID(listUpcoming(t, srv.URL, ada, 1), starminer) != nil {
		t.Fatal("untracked pre-1.0 Games should stay off Upcoming")
	}

	patchGameStatus(t, srv.URL, ada, 1, starminer, "backlog")
	patchGameStatus(t, srv.URL, ada, 1, helldivers, "watching")

	upcoming := listUpcoming(t, srv.URL, ada, 1)
	if findGameByID(upcoming, starminer) == nil {
		t.Fatal("upcoming view should list tracked pre-1.0 Games")
	}
	watching := findCuratedGame(t, upcoming, helldivers)
	if watching.GroupStatus == nil || *watching.GroupStatus != "watching" {
		t.Fatalf("watching game missing from upcoming: %+v", watching)
	}
	pre := findCuratedGame(t, upcoming, starminer)
	if pre.ReleaseStage != "upcoming" {
		t.Fatalf("starminer stage=%s", pre.ReleaseStage)
	}
	if pre.ReleaseDate == nil || *pre.ReleaseDate == "" {
		t.Fatal("upcoming Game should include expected release date")
	}
}

func ownershipGameID(t *testing.T, base string, session *http.Cookie, name string) int64 {
	t.Helper()
	for _, item := range listUserOwnership(t, base, session) {
		if item.Name == name {
			return item.GameID
		}
	}
	t.Fatalf("missing owned game %s", name)
	return 0
}

func listCuratedGames(t *testing.T, base string, session *http.Cookie, groupID int64, query string) []curatedGame {
	t.Helper()
	path := base + "/api/groups/" + strconv.FormatInt(groupID, 10) + "/games"
	if query != "" {
		path += "?" + query
	}
	resp := doJSON(t, http.MethodGet, path, session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("list games status %d body %s", resp.StatusCode, body)
	}
	var items []curatedGame
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil {
		t.Fatal(err)
	}
	return items
}

func listUpcoming(t *testing.T, base string, session *http.Cookie, groupID int64) []curatedGame {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/groups/"+strconv.FormatInt(groupID, 10)+"/upcoming", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("list upcoming status %d body %s", resp.StatusCode, body)
	}
	var items []curatedGame
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil {
		t.Fatal(err)
	}
	return items
}

func patchGameStatus(t *testing.T, base string, session *http.Cookie, groupID, gameID int64, status any) {
	t.Helper()
	resp := doJSON(t, http.MethodPatch, gameCurationURL(base, groupID, gameID, "status"), session, map[string]any{"status": status})
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("patch status %d body %s", resp.StatusCode, body)
	}
}

func patchGameInterest(t *testing.T, base string, session *http.Cookie, groupID, gameID int64, interest any) {
	t.Helper()
	resp := doJSON(t, http.MethodPatch, gameCurationURL(base, groupID, gameID, "interest"), session, map[string]any{"interest": interest})
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("patch interest %d body %s", resp.StatusCode, body)
	}
}

func addGameTag(t *testing.T, base string, session *http.Cookie, groupID, gameID int64, tag string) {
	t.Helper()
	resp := doJSON(t, http.MethodPost, gameCurationURL(base, groupID, gameID, "tags"), session, map[string]string{"tag": tag})
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("add tag status %d body %s", resp.StatusCode, body)
	}
}

func removeGameTag(t *testing.T, base string, session *http.Cookie, groupID, gameID int64, tag string) {
	t.Helper()
	resp := doJSON(t, http.MethodDelete, gameCurationURL(base, groupID, gameID, "tags")+"/"+url.PathEscape(tag), session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("remove tag status %d body %s", resp.StatusCode, body)
	}
}

func gameCurationURL(base string, groupID, gameID int64, suffix string) string {
	return base + "/api/groups/" + strconv.FormatInt(groupID, 10) + "/games/" + strconv.FormatInt(gameID, 10) + "/" + suffix
}

func findCuratedGame(t *testing.T, items []curatedGame, gameID int64) curatedGame {
	t.Helper()
	got := findGameByID(items, gameID)
	if got == nil {
		t.Fatalf("game %d missing from %+v", gameID, items)
	}
	return *got
}

func findGameByID(items []curatedGame, gameID int64) *curatedGame {
	for i := range items {
		if items[i].ID == gameID {
			return &items[i]
		}
	}
	return nil
}

func hasTag(tags []string, want string) bool {
	for _, tag := range tags {
		if tag == want {
			return true
		}
	}
	return false
}
