package api_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"testing"
)

type finderItem struct {
	ID                    int64                  `json:"id"`
	Name                  string                 `json:"name"`
	Rank                  int                    `json:"rank"`
	SinglePlayerOnly      bool                   `json:"singlePlayerOnly"`
	FreeToPlay            bool                   `json:"freeToPlay"`
	SingleCopyFriendsPass bool                   `json:"singleCopyFriendsPass"`
	MultiplayerViaMod     bool                   `json:"multiplayerViaMod"`
	RosterOwnerCount      int                    `json:"rosterOwnerCount"`
	RosterCoverage        int                    `json:"rosterCoverage"`
	KeenCount             int                    `json:"keenCount"`
	OkayCount             int                    `json:"okayCount"`
	PassCount             int                    `json:"passCount"`
	RosterInterests       []finderRosterInterest `json:"rosterInterests"`
	GroupStatus           *string
	Cap                   struct {
		Value  *int   `json:"value"`
		Source string `json:"source"`
	} `json:"cap"`
}

type finderRosterInterest struct {
	UserID   int64  `json:"userId"`
	Interest string `json:"interest"`
}

func TestSessionFinderFiltersOwnershipAndRanking(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	casey := devLogin(t, srv.URL, "casey")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	adaID, blakeID, caseyID := groupMemberIDs(t, srv.URL, ada)
	roster := fmt.Sprintf("%d,%d", adaID, blakeID)

	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	drg := ownershipGameID(t, srv.URL, ada, "Deep Rock Galactic")
	bg3 := ownershipGameID(t, srv.URL, ada, "Baldur's Gate 3")
	stellaris := ownershipGameID(t, srv.URL, ada, "Stellaris")
	factorio := ownershipGameID(t, srv.URL, blake, "Factorio")
	civ := ownershipGameID(t, srv.URL, blake, "Sid Meier's Civilization VI")
	subnautica := ownershipGameID(t, srv.URL, ada, "Subnautica")

	listed := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if findFinder(listed, subnautica) != nil {
		t.Fatal("non-modded single-player Games should be hidden by default")
	}
	if findFinder(listed, stellaris) != nil {
		t.Fatal("unknown player-count Games should be hidden by default")
	}
	if findFinder(listed, hell) == nil || findFinder(listed, drg) == nil {
		t.Fatal("expected Helldivers and Deep Rock on the default finder")
	}
	if listed[0].Rank != 1 {
		t.Fatalf("first rank=%d, want 1", listed[0].Rank)
	}

	withUnknown := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&includeUnknownPlayerCount=true")
	if findFinder(withUnknown, stellaris) == nil {
		t.Fatal("includeUnknownPlayerCount should reveal Stellaris")
	}

	solo := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&mode=singleplayer")
	if findFinder(solo, subnautica) == nil {
		t.Fatal("opt-in Single-player mode should reveal Subnautica")
	}

	coop := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&mode=coop")
	if findFinder(coop, hell) == nil || findFinder(coop, civ) != nil {
		t.Fatal("Co-op mode should keep Helldivers and drop Civilization VI")
	}
	pvp := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&mode=pvp")
	if findFinder(pvp, civ) == nil || findFinder(pvp, hell) != nil {
		t.Fatal("PvP mode should keep Civilization VI and drop Helldivers")
	}

	capped := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&playerCount=5")
	if findFinder(capped, hell) != nil {
		t.Fatal("playerCount 5 should drop Helldivers cap 4")
	}
	if findFinder(capped, factorio) == nil {
		t.Fatal("playerCount 5 should keep Factorio cap 8")
	}

	everyone := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=everyone")
	if findFinder(everyone, hell) == nil {
		t.Fatal("Everyone owns should keep Helldivers owned by Ada and Blake")
	}
	if findFinder(everyone, factorio) != nil || findFinder(everyone, bg3) != nil {
		t.Fatal("Everyone owns should drop Games missing a roster Member")
	}

	oneMissing := listFinder(t, srv.URL, ada, "memberIds="+fmt.Sprintf("%d,%d,%d", adaID, blakeID, caseyID)+"&ownership=at_most_one_missing")
	if got := findFinder(oneMissing, hell); got == nil || got.RosterOwnerCount != 2 {
		t.Fatalf("At most 1 missing should keep Helldivers with Casey missing, got %+v", got)
	}

	putCorrection(t, srv.URL, ada, factorio, map[string]any{"freeToPlay": true})
	f2p := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=everyone")
	gotF2P := findFinder(f2p, factorio)
	if gotF2P == nil || !gotF2P.FreeToPlay || gotF2P.RosterCoverage != 2 {
		t.Fatalf("free_to_play should satisfy Everyone owns: %+v", gotF2P)
	}
	resetCorrection(t, srv.URL, ada, factorio)

	putCorrection(t, srv.URL, ada, bg3, map[string]any{"singleCopyFriendsPass": true})
	passGame := findFinder(listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=everyone"), bg3)
	if passGame == nil || !passGame.SingleCopyFriendsPass || passGame.RosterCoverage != 2 {
		t.Fatal("single_copy_friends_pass should satisfy Everyone owns when one roster Member owns a copy")
	}
	resetCorrection(t, srv.URL, ada, bg3)

	putCorrection(t, srv.URL, ada, stellaris, map[string]any{
		"singleCopyFriendsPass": true,
		"onlineMax":             4,
	})
	noOwnerRoster := fmt.Sprintf("%d,%d", blakeID, caseyID)
	if findFinder(listFinder(t, srv.URL, ada, "memberIds="+noOwnerRoster+"&ownership=everyone"), stellaris) != nil {
		t.Fatal("Friend's Pass with zero roster owners should not satisfy Everyone owns")
	}
	resetCorrection(t, srv.URL, ada, stellaris)

	putCorrection(t, srv.URL, ada, subnautica, map[string]any{
		"multiplayerViaMod": true,
		"onlineCoopMax":     4,
	})
	modded := findFinder(listFinder(t, srv.URL, ada, "memberIds="+adaIDStr(adaID)+"&ownership=any"), subnautica)
	if modded == nil || !modded.MultiplayerViaMod || modded.SinglePlayerOnly {
		t.Fatalf("multiplayer_via_mod should make Subnautica eligible: %+v", modded)
	}
	resetCorrection(t, srv.URL, ada, subnautica)

	addGameTag(t, srv.URL, ada, 1, hell, "short-session")
	tagged := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&tags=short-session")
	if findFinder(tagged, hell) == nil || findFinder(tagged, drg) != nil {
		t.Fatal("Custom Tag filter should keep only tagged Games")
	}
	genre := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&tags=TPS")
	if findFinder(genre, hell) == nil || findFinder(genre, drg) != nil {
		t.Fatal("external tag filter should keep Helldivers")
	}

	patchGameStatus(t, srv.URL, ada, 1, hell, "playing")
	patchGameStatus(t, srv.URL, ada, 1, drg, "dismissed")
	if findFinder(listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any"), drg) != nil {
		t.Fatal("Dismissed Games should be hidden by default")
	}
	if findFinder(listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&showDismissed=true"), drg) == nil {
		t.Fatal("Show dismissed should reveal Deep Rock")
	}
	if findFinder(listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&excludePlaying=true"), hell) != nil {
		t.Fatal("Exclude Playing should drop Helldivers")
	}
	onlyPlaying := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&statuses=playing")
	if findFinder(onlyPlaying, hell) == nil || findFinder(onlyPlaying, bg3) != nil {
		t.Fatal("Group Status multi-select should keep only Playing")
	}
	patchGameStatus(t, srv.URL, ada, 1, hell, nil)
	patchGameStatus(t, srv.URL, ada, 1, drg, nil)

	patchGameInterest(t, srv.URL, blake, 1, hell, "pass")
	patchGameInterest(t, srv.URL, ada, 1, drg, "keen")
	patchGameInterest(t, srv.URL, blake, 1, drg, "keen")
	patchGameStatus(t, srv.URL, ada, 1, bg3, "backlog")
	ranked := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if indexOf(ranked, drg) > indexOf(ranked, bg3) {
		t.Fatal("higher Keen count should rank Deep Rock ahead of Backlog Baldur's Gate 3")
	}
	if indexOf(ranked, bg3) > indexOf(ranked, hell) {
		t.Fatal("zero standing-Pass should rank Baldur's Gate 3 ahead of Helldivers")
	}
	if findFinder(ranked, hell).PassCount != 1 {
		t.Fatalf("Helldivers passCount=%d, want 1", findFinder(ranked, hell).PassCount)
	}

	patchGameInterest(t, srv.URL, blake, 1, hell, nil)
	patchGameInterest(t, srv.URL, ada, 1, drg, nil)
	patchGameInterest(t, srv.URL, blake, 1, drg, nil)
	patchGameStatus(t, srv.URL, ada, 1, hell, "playing")
	patchGameStatus(t, srv.URL, ada, 1, bg3, nil)
	statusRank := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if indexOf(statusRank, hell) > indexOf(statusRank, drg) {
		t.Fatal("Playing should rank ahead of untracked Deep Rock when consensus and coverage match")
	}

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/groups/1/session-finder?memberIds=999", ada, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusBadRequest {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("unknown roster Member status %d body %s", resp.StatusCode, body)
	}

	_ = casey
}

func adaIDStr(id int64) string {
	return strconv.FormatInt(id, 10)
}

func groupMemberIDs(t *testing.T, base string, session *http.Cookie) (int64, int64, int64) {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/groups/1", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("get group status %d body %s", resp.StatusCode, body)
	}
	var group struct {
		Members []struct {
			ID    int64  `json:"id"`
			Email string `json:"email"`
		} `json:"members"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&group); err != nil {
		t.Fatal(err)
	}
	var ada, blake, casey int64
	for _, member := range group.Members {
		switch member.Email {
		case "ada@localhost":
			ada = member.ID
		case "blake@localhost":
			blake = member.ID
		case "casey@localhost":
			casey = member.ID
		}
	}
	if ada == 0 || blake == 0 || casey == 0 {
		t.Fatalf("missing members: %+v", group.Members)
	}
	return ada, blake, casey
}

func listFinder(t *testing.T, base string, session *http.Cookie, query string) []finderItem {
	t.Helper()
	url := base + "/api/groups/1/session-finder"
	if query != "" {
		url += "?" + query
	}
	resp := doJSON(t, http.MethodGet, url, session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("session finder status %d body %s", resp.StatusCode, body)
	}
	var items []finderItem
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil {
		t.Fatal(err)
	}
	return items
}

func findFinder(items []finderItem, id int64) *finderItem {
	for i := range items {
		if items[i].ID == id {
			return &items[i]
		}
	}
	return nil
}

func indexOf(items []finderItem, id int64) int {
	for i, item := range items {
		if item.ID == id {
			return i
		}
	}
	return len(items)
}

func TestSessionFinderUsesModeCapsAndModCoop(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)
	roster := fmt.Sprintf("%d,%d", adaID, blakeID)
	civ := ownershipGameID(t, srv.URL, blake, "Sid Meier's Civilization VI")
	subnautica := ownershipGameID(t, srv.URL, ada, "Subnautica")
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	drg := ownershipGameID(t, srv.URL, ada, "Deep Rock Galactic")
	bg3 := ownershipGameID(t, srv.URL, ada, "Baldur's Gate 3")

	putCorrection(t, srv.URL, ada, civ, map[string]any{"onlineCoopMax": 2})
	pvp := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&mode=pvp&playerCount=4")
	if findFinder(pvp, civ) == nil {
		t.Fatal("PvP should keep Civilization VI when online max fits even if a smaller co-op cap is shown")
	}
	resetCorrection(t, srv.URL, ada, civ)

	putCorrection(t, srv.URL, ada, hell, map[string]any{"onlineCoopMax": 2})
	if findFinder(listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&mode=coop&playerCount=4"), hell) != nil {
		t.Fatal("Co-op should drop Helldivers when co-op max is below the roster")
	}
	anyFit := findFinder(listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&playerCount=4"), hell)
	if anyFit == nil {
		t.Fatal("Any multiplayer should keep Helldivers when online max still fits the roster")
	}
	if anyFit.Cap.Value == nil || *anyFit.Cap.Value < 4 {
		t.Fatalf("Any multiplayer should show a fitting player cap, got %+v", anyFit.Cap)
	}
	resetCorrection(t, srv.URL, ada, hell)

	putCorrection(t, srv.URL, ada, subnautica, map[string]any{
		"multiplayerViaMod": true,
		"onlineCoopMax":     4,
	})
	modCoop := findFinder(listFinder(t, srv.URL, ada, "memberIds="+fmt.Sprintf("%d", adaID)+"&ownership=any&mode=coop"), subnautica)
	if modCoop == nil || !modCoop.MultiplayerViaMod {
		t.Fatal("multiplayer_via_mod with a co-op cap should appear in Co-op mode")
	}
	resetCorrection(t, srv.URL, ada, subnautica)

	patchGameStatus(t, srv.URL, ada, 1, hell, "played")
	if findFinder(listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any&excludePlayed=true"), hell) != nil {
		t.Fatal("Exclude Played should drop Helldivers")
	}
	patchGameStatus(t, srv.URL, ada, 1, hell, "playing")
	addGameTag(t, srv.URL, ada, 1, drg, "short-session")
	combined := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=everyone&mode=coop&excludePlaying=true&tags=short-session")
	if findFinder(combined, drg) == nil {
		t.Fatal("combined Co-op + Everyone owns + Exclude Playing + tag should keep Deep Rock")
	}
	if findFinder(combined, hell) != nil || findFinder(combined, bg3) != nil {
		t.Fatal("combined filters should drop Playing Helldivers and Baldur's Gate 3 missing Blake")
	}
	patchGameStatus(t, srv.URL, ada, 1, hell, nil)

	ranked := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if indexOf(ranked, hell) > indexOf(ranked, bg3) {
		t.Fatal("higher roster Ownership coverage should rank Helldivers ahead of Baldur's Gate 3")
	}
}

func TestSessionFinderRanksOkayAsExpressedStandingInterest(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)
	roster := fmt.Sprintf("%d,%d", adaID, blakeID)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	drg := ownershipGameID(t, srv.URL, ada, "Deep Rock Galactic")
	bg3 := ownershipGameID(t, srv.URL, ada, "Baldur's Gate 3")

	before := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if indexOf(before, drg) > indexOf(before, hell) {
		t.Fatal("Deep Rock should rank ahead of Helldivers by name when Standing Interest is unset")
	}

	patchGameInterest(t, srv.URL, ada, 1, hell, "okay")
	patchGameInterest(t, srv.URL, blake, 1, hell, "okay")
	okayRanked := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if indexOf(okayRanked, hell) > indexOf(okayRanked, drg) {
		t.Fatal("more Okay should rank Helldivers ahead of Deep Rock when Keen count and coverage match")
	}

	patchGameInterest(t, srv.URL, ada, 1, drg, "keen")
	keenBeatsOkay := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if indexOf(keenBeatsOkay, drg) > indexOf(keenBeatsOkay, hell) {
		t.Fatal("one Keen should rank Deep Rock ahead of any number of Okays with no Keen")
	}

	patchGameInterest(t, srv.URL, ada, 1, hell, "pass")
	passSunk := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if indexOf(passSunk, bg3) > indexOf(passSunk, hell) {
		t.Fatal("standing Pass should sink Helldivers after unblocked Baldur's Gate 3")
	}
	if indexOf(passSunk, drg) > indexOf(passSunk, hell) {
		t.Fatal("standing Pass should sink Helldivers after unblocked Deep Rock")
	}
}

func TestSessionFinderKeenOutranksBoostAndOkayWhenScoreTies(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)
	roster := fmt.Sprintf("%d,%d", adaID, blakeID)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	drg := ownershipGameID(t, srv.URL, ada, "Deep Rock Galactic")

	patchGameInterest(t, srv.URL, ada, 1, hell, "keen")
	patchGameInterest(t, srv.URL, ada, 1, drg, "okay")
	patchGameInterest(t, srv.URL, blake, 1, drg, "okay")
	startSession(t, srv.URL, ada, []int64{adaID, blakeID})
	putSessionSignal(t, srv.URL, blake, drg, "boost")

	ranked := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if indexOf(ranked, hell) > indexOf(ranked, drg) {
		t.Fatal("one Keen should rank Helldivers ahead of a Boost plus Okays when Boost+Keen scores tie")
	}
}

func TestSessionFinderBoostStacksWithKeen(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)
	roster := fmt.Sprintf("%d,%d", adaID, blakeID)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	drg := ownershipGameID(t, srv.URL, ada, "Deep Rock Galactic")
	bg3 := ownershipGameID(t, srv.URL, ada, "Baldur's Gate 3")

	patchGameInterest(t, srv.URL, ada, 1, hell, "keen")
	patchGameInterest(t, srv.URL, blake, 1, hell, "keen")
	patchGameInterest(t, srv.URL, ada, 1, drg, "keen")
	patchGameInterest(t, srv.URL, ada, 1, bg3, "keen")
	startSession(t, srv.URL, ada, []int64{adaID, blakeID})
	putSessionSignal(t, srv.URL, blake, drg, "boost")

	ranked := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if indexOf(ranked, hell) > indexOf(ranked, bg3) || indexOf(ranked, drg) > indexOf(ranked, bg3) {
		t.Fatal("two Keens and one Boost plus one Keen should both rank ahead of one Keen")
	}
	if indexOf(ranked, hell) > indexOf(ranked, drg) {
		t.Fatal("two Keens should rank ahead of one Boost plus one Keen when scores tie")
	}
}

func TestSessionFinderPayloadIncludesOkayAndOtherRosterStandingInterest(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	casey := devLogin(t, srv.URL, "casey")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)

	adaID, blakeID, caseyID := groupMemberIDs(t, srv.URL, ada)
	roster := fmt.Sprintf("%d,%d", adaID, blakeID)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	drg := ownershipGameID(t, srv.URL, ada, "Deep Rock Galactic")

	patchGameInterest(t, srv.URL, ada, 1, hell, "keen")
	patchGameInterest(t, srv.URL, blake, 1, hell, "okay")
	patchGameInterest(t, srv.URL, casey, 1, hell, "pass")
	patchGameInterest(t, srv.URL, blake, 1, drg, "keen")

	ranked := listFinder(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	hellItem := findFinder(ranked, hell)
	if hellItem == nil {
		t.Fatal("expected Helldivers on the finder")
	}
	if hellItem.OkayCount != 1 {
		t.Fatalf("Helldivers okayCount=%d, want 1", hellItem.OkayCount)
	}
	if hellItem.PassCount != 0 {
		t.Fatalf("off-roster Casey Pass counted: passCount=%d", hellItem.PassCount)
	}
	if !hasRosterInterest(hellItem.RosterInterests, blakeID, "okay") {
		t.Fatalf("Helldivers rosterInterests=%+v, want Blake Okay", hellItem.RosterInterests)
	}
	if hasRosterInterest(hellItem.RosterInterests, adaID, "keen") {
		t.Fatalf("rosterInterests should omit the current Member: %+v", hellItem.RosterInterests)
	}
	if hasRosterInterest(hellItem.RosterInterests, caseyID, "pass") {
		t.Fatalf("off-roster Casey Pass should be omitted: %+v", hellItem.RosterInterests)
	}

	drgItem := findFinder(ranked, drg)
	if drgItem == nil {
		t.Fatal("expected Deep Rock on the finder")
	}
	if !hasRosterInterest(drgItem.RosterInterests, blakeID, "keen") {
		t.Fatalf("Deep Rock rosterInterests=%+v, want Blake Keen", drgItem.RosterInterests)
	}
}

func hasRosterInterest(marks []finderRosterInterest, userID int64, interest string) bool {
	for _, mark := range marks {
		if mark.UserID == userID && mark.Interest == interest {
			return true
		}
	}
	return false
}

func TestSessionFinderDefaultRosterUsesGroupMembers(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, devLogin(t, srv.URL, "blake"))

	listed := listFinder(t, srv.URL, ada, "ownership=any")
	if len(listed) == 0 {
		t.Fatal("default roster should still return Games")
	}
	for _, item := range listed {
		if item.Cap.Value != nil && *item.Cap.Value < 3 {
			t.Fatalf("%s cap %d is below default roster size 3", item.Name, *item.Cap.Value)
		}
	}
}
