package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/api"
)

type groupSession struct {
	Active                bool    `json:"active"`
	ID                    int64   `json:"id"`
	Status                string  `json:"status"`
	Roster                []int64 `json:"roster"`
	ProposedGameID        *int64  `json:"proposedGameId"`
	ProposedGameName      string  `json:"proposedGameName"`
	ProposedByUserID      *int64  `json:"proposedByUserId"`
	ProposedByDisplayName string  `json:"proposedByDisplayName"`
	ExpiresAt             string  `json:"expiresAt"`
	Signals               []struct {
		UserID int64  `json:"userId"`
		GameID int64  `json:"gameId"`
		Signal string `json:"signal"`
	} `json:"signals"`
}

type playLogEntry struct {
	ID          int64    `json:"id"`
	GameID      int64    `json:"gameId"`
	GameName    string   `json:"gameName"`
	PlayedAt    string   `json:"playedAt"`
	Members     []int64  `json:"memberIds"`
	MemberNames []string `json:"memberNames"`
}

type finderSignalItem struct {
	finderItem
	BoostCount   int     `json:"boostCount"`
	VetoCount    int     `json:"vetoCount"`
	LastPlayedAt *string `json:"lastPlayedAt"`
}

func TestGroupHasAtMostOneActiveSessionWithSharedRosterAndClose(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)

	started := startSession(t, srv.URL, ada, []int64{adaID})
	if !started.Active || started.ID == 0 || started.Status != "active" {
		t.Fatalf("start session: %+v", started)
	}
	joined := startSession(t, srv.URL, blake, []int64{adaID})
	if joined.ID != started.ID {
		t.Fatalf("join created a second Session: first=%d second=%d", started.ID, joined.ID)
	}
	if !containsID(joined.Roster, adaID) || !containsID(joined.Roster, blakeID) {
		t.Fatalf("join should add Blake to the shared roster, got %v", joined.Roster)
	}

	updated := patchSessionRoster(t, srv.URL, blake, []int64{adaID, blakeID})
	if len(updated.Roster) != 2 {
		t.Fatalf("updated roster=%v", updated.Roster)
	}
	got := getSession(t, srv.URL, ada)
	if got.ID != started.ID || !containsID(got.Roster, blakeID) {
		t.Fatalf("Ada should see Blake's roster update: %+v", got)
	}

	closeSession(t, srv.URL, ada)
	closed := getSession(t, srv.URL, blake)
	if closed.Active {
		t.Fatalf("closed Session still active: %+v", closed)
	}
	restarted := startSession(t, srv.URL, blake, []int64{blakeID})
	if !restarted.Active || restarted.ID == started.ID {
		t.Fatalf("restart after close: %+v", restarted)
	}
}

func TestActiveSessionExpiresAfter24Hours(t *testing.T) {
	now := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	srv := startServerWithOptions(t, testConfig(t, true), stubGoogle("user@example.com"), api.WithClock(func() time.Time { return now }))
	ada := devLogin(t, srv.URL, "ada")
	adaID, _, _ := groupMemberIDs(t, srv.URL, ada)

	started := startSession(t, srv.URL, ada, []int64{adaID})
	now = now.Add(23 * time.Hour)
	if !getSession(t, srv.URL, ada).Active {
		t.Fatal("Session should still be active before 24 hours")
	}
	now = now.Add(2 * time.Hour)
	expired := getSession(t, srv.URL, ada)
	if expired.Active {
		t.Fatalf("Session should expire after 24 hours: %+v", expired)
	}
	restarted := startSession(t, srv.URL, ada, []int64{adaID})
	if !restarted.Active || restarted.ID == started.ID {
		t.Fatalf("expired Session should allow a new start: %+v", restarted)
	}
}

func TestSessionSignalsRankWithoutMutatingStandingInterest(t *testing.T) {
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

	patchGameInterest(t, srv.URL, ada, 1, drg, "keen")
	patchGameInterest(t, srv.URL, blake, 1, hell, "pass")
	startSession(t, srv.URL, ada, []int64{adaID, blakeID})
	putSessionSignal(t, srv.URL, ada, hell, "boost")
	putSessionSignal(t, srv.URL, blake, bg3, "veto")

	ranked := listFinderSignals(t, srv.URL, ada, "memberIds="+roster+"&ownership=any")
	if indexOfSignals(ranked, drg) > indexOfSignals(ranked, hell) {
		t.Fatal("combined Boost + Keen should rank Deep Rock ahead of boosted Helldivers with a standing Pass")
	}
	if indexOfSignals(ranked, hell) > indexOfSignals(ranked, bg3) {
		t.Fatal("tonight Veto should rank Baldur's Gate 3 after non-vetoed Games")
	}
	if findFinderSignals(ranked, hell).BoostCount != 1 {
		t.Fatalf("Helldivers boostCount=%d, want 1", findFinderSignals(ranked, hell).BoostCount)
	}
	if findFinderSignals(ranked, bg3).VetoCount != 1 {
		t.Fatalf("Baldur's Gate 3 vetoCount=%d, want 1", findFinderSignals(ranked, bg3).VetoCount)
	}

	adaDRG := findCuratedGame(t, listCuratedGames(t, srv.URL, ada, 1, ""), drg)
	if adaDRG.StandingInterest == nil || *adaDRG.StandingInterest != "keen" {
		t.Fatalf("Session Boost must not change Standing Interest, got %+v", adaDRG.StandingInterest)
	}
	blakeHell := findCuratedGame(t, listCuratedGames(t, srv.URL, blake, 1, ""), hell)
	if blakeHell.StandingInterest == nil || *blakeHell.StandingInterest != "pass" {
		t.Fatalf("Session Boost must not change Blake's Standing Interest, got %+v", blakeHell.StandingInterest)
	}

	clearSessionSignal(t, srv.URL, ada, hell)
	cleared := findFinderSignals(listFinderSignals(t, srv.URL, ada, "memberIds="+roster+"&ownership=any"), hell)
	if cleared.BoostCount != 0 {
		t.Fatalf("cleared Boost still counted: %+v", cleared)
	}
}

func TestLeavingGroupRemovesSessionRosterAndSignals(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)
	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")

	startSession(t, srv.URL, ada, []int64{adaID, blakeID})
	putSessionSignal(t, srv.URL, blake, hell, "veto")
	leaveGroup(t, srv.URL, blake, 1)

	session := getSession(t, srv.URL, ada)
	if containsID(session.Roster, blakeID) {
		t.Fatalf("leaving Member still on roster: %+v", session.Roster)
	}
	for _, signal := range session.Signals {
		if signal.UserID == blakeID {
			t.Fatalf("leaving Member Session Signal still present: %+v", signal)
		}
	}
	ranked := findFinderSignals(listFinderSignals(t, srv.URL, ada, "memberIds="+strconv.FormatInt(adaID, 10)+"&ownership=any"), hell)
	if ranked != nil && ranked.VetoCount != 0 {
		t.Fatalf("leaving Member Veto still ranks: %+v", ranked)
	}
	stale := findFinderSignals(
		listFinderSignals(t, srv.URL, ada, fmt.Sprintf("memberIds=%d,%d&ownership=any", adaID, blakeID)),
		hell,
	)
	if stale == nil {
		t.Fatal("stale memberIds after leave should still load Session Finder")
	}
}

func TestIdleSessionFinderIgnoresADepartedMemberInQueryRoster(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)

	leaveGroup(t, srv.URL, blake, 1)
	ranked := listFinderSignals(t, srv.URL, ada, fmt.Sprintf("memberIds=%d,%d&ownership=any", adaID, blakeID))
	if len(ranked) == 0 {
		t.Fatal("idle Session Finder should still rank after a Member leaves")
	}
	started := startSession(t, srv.URL, ada, []int64{adaID, blakeID})
	if !containsID(started.Roster, adaID) {
		t.Fatalf("start after leave should keep remaining Members: %+v", started.Roster)
	}
	if containsID(started.Roster, blakeID) {
		t.Fatalf("departed Member still on started roster: %+v", started.Roster)
	}
}

func TestTwoStepPickClearVsConfirmWritesPlayLog(t *testing.T) {
	now := time.Date(2026, 12, 21, 18, 30, 0, 0, time.UTC)
	srv := startServerWithOptions(t, testConfig(t, true), stubGoogle("user@example.com"), api.WithClock(func() time.Time { return now }))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)
	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")
	drg := ownershipGameID(t, srv.URL, ada, "Deep Rock Galactic")

	startSession(t, srv.URL, ada, []int64{adaID, blakeID})
	proposed := proposeSessionGame(t, srv.URL, ada, hell)
	if proposed.ProposedGameID == nil || *proposed.ProposedGameID != hell || !proposed.Active {
		t.Fatalf("Pick should highlight without closing: %+v", proposed)
	}
	replaced := proposeSessionGame(t, srv.URL, blake, drg)
	if replaced.ProposedGameID == nil || *replaced.ProposedGameID != drg {
		t.Fatalf("replacement Pick: %+v", replaced)
	}
	cleared := clearSessionProposal(t, srv.URL, ada)
	if !cleared.Active || cleared.ProposedGameID != nil {
		t.Fatalf("Clear should keep Session active without a proposal: %+v", cleared)
	}
	if logs := listPlayLogs(t, srv.URL, ada); len(logs) != 0 {
		t.Fatalf("Clear must not write Play Log: %+v", logs)
	}

	_ = proposeSessionGame(t, srv.URL, ada, hell)
	decided := confirmSession(t, srv.URL, blake)
	if decided.Active || decided.Status != "decided" {
		t.Fatalf("Confirm should close as decided: %+v", decided)
	}
	if getSession(t, srv.URL, ada).Active {
		t.Fatal("Confirm should close the Session")
	}

	logs := listPlayLogs(t, srv.URL, ada)
	if len(logs) != 1 || logs[0].GameID != hell || logs[0].GameName != "HELLDIVERS 2" {
		t.Fatalf("Play Log=%+v, want HELLDIVERS 2", logs)
	}
	if logs[0].PlayedAt != now.Format(time.RFC3339) {
		t.Fatalf("playedAt=%s, want %s", logs[0].PlayedAt, now.Format(time.RFC3339))
	}
	if !containsID(logs[0].Members, adaID) || !containsID(logs[0].Members, blakeID) {
		t.Fatalf("Play Log members=%v, want roster", logs[0].Members)
	}
	if len(logs[0].MemberNames) != 2 || logs[0].MemberNames[0] == "" || logs[0].MemberNames[1] == "" {
		t.Fatalf("Play Log memberNames=%v, want roster names", logs[0].MemberNames)
	}

	listed := findFinderSignals(listFinderSignals(t, srv.URL, ada, "ownership=any"), hell)
	if listed == nil || listed.LastPlayedAt == nil || *listed.LastPlayedAt != now.Format(time.RFC3339) {
		t.Fatalf("last-played timestamp missing: %+v", listed)
	}
}

func TestOffRosterMemberCannotSignalAndJoinDoesNotReviveARejectedVeto(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	casey := devLogin(t, srv.URL, "casey")
	_ = devConnectSteam(t, srv.URL, ada)
	adaID, blakeID, caseyID := groupMemberIDs(t, srv.URL, ada)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")

	startSession(t, srv.URL, ada, []int64{adaID, blakeID})
	if status := putSessionSignalStatus(t, srv.URL, casey, hell, "veto"); status != http.StatusForbidden {
		t.Fatalf("off-roster Casey Veto status %d, want 403", status)
	}
	ranked := findFinderSignals(listFinderSignals(t, srv.URL, ada, "ownership=any"), hell)
	if ranked != nil && ranked.VetoCount != 0 {
		t.Fatalf("off-roster Veto ranked: %+v", ranked)
	}

	joined := startSession(t, srv.URL, casey, []int64{adaID, blakeID})
	if !containsID(joined.Roster, caseyID) {
		t.Fatalf("Join should add Casey: %+v", joined)
	}
	afterJoin := findFinderSignals(listFinderSignals(t, srv.URL, ada, "ownership=any"), hell)
	if afterJoin != nil && afterJoin.VetoCount != 0 {
		t.Fatalf("Join revived an off-roster Veto: %+v", afterJoin)
	}
}

func TestRemovingRosterMemberDropsTheirSignals(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)
	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")

	startSession(t, srv.URL, ada, []int64{adaID, blakeID})
	putSessionSignal(t, srv.URL, blake, hell, "veto")
	removed := patchSessionRosterChange(t, srv.URL, ada, map[string]any{"removeUserId": blakeID})
	if containsID(removed.Roster, blakeID) {
		t.Fatalf("Blake still on roster: %+v", removed.Roster)
	}
	for _, signal := range removed.Signals {
		if signal.UserID == blakeID {
			t.Fatalf("removed Member Session Signal still present: %+v", signal)
		}
	}
	ranked := findFinderSignals(listFinderSignals(t, srv.URL, ada, "ownership=any"), hell)
	if ranked != nil && ranked.VetoCount != 0 {
		t.Fatalf("removed Member Veto still ranks: %+v", ranked)
	}

	added := patchSessionRosterChange(t, srv.URL, ada, map[string]any{"addUserId": blakeID})
	if !containsID(added.Roster, blakeID) {
		t.Fatalf("Blake was not added back: %+v", added.Roster)
	}
	revived := findFinderSignals(listFinderSignals(t, srv.URL, ada, "ownership=any"), hell)
	if revived != nil && revived.VetoCount != 0 {
		t.Fatalf("re-adding Blake revived the old Veto: %+v", revived)
	}
}

func TestIncrementalRosterUpdatesKeepConcurrentEdits(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	adaID, blakeID, caseyID := groupMemberIDs(t, srv.URL, ada)

	startSession(t, srv.URL, ada, []int64{adaID, blakeID, caseyID})
	_ = patchSessionRosterChange(t, srv.URL, ada, map[string]any{"removeUserId": caseyID})
	updated := patchSessionRosterChange(t, srv.URL, blake, map[string]any{"removeUserId": adaID})
	if containsID(updated.Roster, adaID) || containsID(updated.Roster, caseyID) {
		t.Fatalf("concurrent roster edits restored a removed Member: %+v", updated.Roster)
	}
	if !containsID(updated.Roster, blakeID) || len(updated.Roster) != 1 {
		t.Fatalf("roster=%v, want only Blake", updated.Roster)
	}
}

func TestStartSessionPutsTheStarterOnTheRoster(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	_ = devConnectSteam(t, srv.URL, ada)
	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")

	started := startSession(t, srv.URL, ada, []int64{blakeID})
	if !containsID(started.Roster, adaID) {
		t.Fatalf("starter missing from roster: %+v", started.Roster)
	}
	putSessionSignal(t, srv.URL, ada, hell, "boost")
	ranked := findFinderSignals(listFinderSignals(t, srv.URL, ada, "ownership=any"), hell)
	if ranked == nil || ranked.BoostCount != 1 {
		t.Fatalf("starter Boost did not rank: %+v", ranked)
	}
}

func TestActiveSessionFinderUsesTheSessionRosterForStandingInterest(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	casey := devLogin(t, srv.URL, "casey")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)
	adaID, blakeID, caseyID := groupMemberIDs(t, srv.URL, ada)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")

	patchGameInterest(t, srv.URL, blake, 1, hell, "pass")
	startSession(t, srv.URL, ada, []int64{adaID, caseyID})
	_ = startSession(t, srv.URL, casey, []int64{adaID, caseyID})

	ranked := findFinderSignals(
		listFinderSignals(t, srv.URL, ada, fmt.Sprintf("memberIds=%d,%d,%d&ownership=any", adaID, blakeID, caseyID)),
		hell,
	)
	if ranked == nil {
		t.Fatal("HELLDIVERS 2 missing from Session Finder")
	}
	if ranked.PassCount != 0 {
		t.Fatalf("off-roster Blake Pass counted: %+v", ranked)
	}
}

func TestPlayLogKeepsMemberNamesAfterAMemberLeaves(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	_ = devConnectSteam(t, srv.URL, blake)
	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")

	startSession(t, srv.URL, ada, []int64{adaID, blakeID})
	_ = proposeSessionGame(t, srv.URL, ada, hell)
	_ = confirmSession(t, srv.URL, ada)
	leaveGroup(t, srv.URL, blake, 1)

	logs := listPlayLogs(t, srv.URL, ada)
	if len(logs) != 1 {
		t.Fatalf("Play Log=%+v, want one entry", logs)
	}
	if !containsID(logs[0].Members, blakeID) {
		t.Fatalf("Play Log lost Blake's id: %+v", logs[0])
	}
	foundBlake := false
	for _, name := range logs[0].MemberNames {
		if name == "Blake" {
			foundBlake = true
		}
	}
	if !foundBlake {
		t.Fatalf("Play Log memberNames=%v, want Blake after leave", logs[0].MemberNames)
	}
}

func TestConcurrentConfirmsWriteOnePlayLog(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	_ = devConnectSteam(t, srv.URL, ada)
	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)
	hell := ownershipGameID(t, srv.URL, ada, "HELLDIVERS 2")

	startSession(t, srv.URL, ada, []int64{adaID, blakeID})
	_ = proposeSessionGame(t, srv.URL, ada, hell)

	out := make(chan int, 2)
	confirm := func(session *http.Cookie) {
		resp := doJSON(t, http.MethodPost, srv.URL+"/api/groups/1/session/confirm", session, nil)
		defer func() { _ = resp.Body.Close() }()
		out <- resp.StatusCode
	}
	go confirm(ada)
	go confirm(blake)
	first, second := <-out, <-out
	if (first == http.StatusOK) == (second == http.StatusOK) {
		t.Fatalf("concurrent confirm statuses %d and %d, want one 200", first, second)
	}
	logs := listPlayLogs(t, srv.URL, ada)
	if len(logs) != 1 {
		t.Fatalf("concurrent Confirm wrote %d Play Logs, want 1", len(logs))
	}
}

func TestConcurrentSessionStartsShareOneActiveSession(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	adaID, blakeID, _ := groupMemberIDs(t, srv.URL, ada)

	type result struct {
		session groupSession
		status  int
	}
	out := make(chan result, 2)
	postStart := func(session *http.Cookie, roster []int64) {
		raw, err := json.Marshal(map[string]any{"memberIds": roster})
		if err != nil {
			out <- result{status: 0}
			return
		}
		req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/groups/1/session", bytes.NewReader(raw))
		if err != nil {
			out <- result{status: 0}
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(session)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			out <- result{status: 0}
			return
		}
		defer func() { _ = resp.Body.Close() }()
		out <- result{session: decodeSessionAllowError(resp), status: resp.StatusCode}
	}
	go postStart(ada, []int64{adaID})
	go postStart(blake, []int64{blakeID})
	first, second := <-out, <-out
	if first.status != http.StatusCreated || second.status != http.StatusCreated {
		t.Fatalf("concurrent start statuses %d and %d, want 201", first.status, second.status)
	}
	if first.session.ID == 0 || first.session.ID != second.session.ID {
		t.Fatalf("concurrent starts created Sessions %d and %d", first.session.ID, second.session.ID)
	}
}

func decodeSessionAllowError(resp *http.Response) groupSession {
	var body groupSession
	_ = json.NewDecoder(resp.Body).Decode(&body)
	return body
}

func startSession(t *testing.T, base string, session *http.Cookie, roster []int64) groupSession {
	t.Helper()
	resp := doJSON(t, http.MethodPost, base+"/api/groups/1/session", session, map[string]any{"memberIds": roster})
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("start session status %d body %s", resp.StatusCode, body)
	}
	return decodeSession(t, resp)
}

func getSession(t *testing.T, base string, session *http.Cookie) groupSession {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/groups/1/session", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("get session status %d body %s", resp.StatusCode, body)
	}
	return decodeSession(t, resp)
}

func patchSessionRoster(t *testing.T, base string, session *http.Cookie, roster []int64) groupSession {
	t.Helper()
	return patchSessionRosterChange(t, base, session, map[string]any{"memberIds": roster})
}

func patchSessionRosterChange(t *testing.T, base string, session *http.Cookie, body map[string]any) groupSession {
	t.Helper()
	resp := doJSON(t, http.MethodPatch, base+"/api/groups/1/session", session, body)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(resp.Body)
		t.Fatalf("patch session status %d body %s", resp.StatusCode, raw)
	}
	return decodeSession(t, resp)
}

func closeSession(t *testing.T, base string, session *http.Cookie) {
	t.Helper()
	resp := doJSON(t, http.MethodPost, base+"/api/groups/1/session/close", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("close session status %d body %s", resp.StatusCode, body)
	}
}

func putSessionSignal(t *testing.T, base string, session *http.Cookie, gameID int64, signal string) {
	t.Helper()
	if status := putSessionSignalStatus(t, base, session, gameID, signal); status != http.StatusOK && status != http.StatusNoContent {
		t.Fatalf("put signal status %d", status)
	}
}

func putSessionSignalStatus(t *testing.T, base string, session *http.Cookie, gameID int64, signal string) int {
	t.Helper()
	resp := doJSON(t, http.MethodPut, base+"/api/groups/1/session/games/"+strconv.FormatInt(gameID, 10)+"/signal", session, map[string]any{"signal": signal})
	defer func() { _ = resp.Body.Close() }()
	return resp.StatusCode
}

func clearSessionSignal(t *testing.T, base string, session *http.Cookie, gameID int64) {
	t.Helper()
	resp := doJSON(t, http.MethodDelete, base+"/api/groups/1/session/games/"+strconv.FormatInt(gameID, 10)+"/signal", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("clear signal status %d body %s", resp.StatusCode, body)
	}
}

func proposeSessionGame(t *testing.T, base string, session *http.Cookie, gameID int64) groupSession {
	t.Helper()
	resp := doJSON(t, http.MethodPut, base+"/api/groups/1/session/proposal", session, map[string]any{"gameId": gameID})
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("propose status %d body %s", resp.StatusCode, body)
	}
	return decodeSession(t, resp)
}

func clearSessionProposal(t *testing.T, base string, session *http.Cookie) groupSession {
	t.Helper()
	resp := doJSON(t, http.MethodDelete, base+"/api/groups/1/session/proposal", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("clear proposal status %d body %s", resp.StatusCode, body)
	}
	if resp.StatusCode == http.StatusNoContent {
		return getSession(t, base, session)
	}
	return decodeSession(t, resp)
}

func confirmSession(t *testing.T, base string, session *http.Cookie) groupSession {
	t.Helper()
	resp := doJSON(t, http.MethodPost, base+"/api/groups/1/session/confirm", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("confirm status %d body %s", resp.StatusCode, body)
	}
	return decodeSession(t, resp)
}

func listPlayLogs(t *testing.T, base string, session *http.Cookie) []playLogEntry {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/groups/1/play-logs", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("play logs status %d body %s", resp.StatusCode, body)
	}
	var items []playLogEntry
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil {
		t.Fatal(err)
	}
	return items
}

func listFinderSignals(t *testing.T, base string, session *http.Cookie, query string) []finderSignalItem {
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
	var items []finderSignalItem
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil {
		t.Fatal(err)
	}
	return items
}

func decodeSession(t *testing.T, resp *http.Response) groupSession {
	t.Helper()
	var body groupSession
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	return body
}

func findFinderSignals(items []finderSignalItem, id int64) *finderSignalItem {
	for i := range items {
		if items[i].ID == id {
			return &items[i]
		}
	}
	return nil
}

func indexOfSignals(items []finderSignalItem, id int64) int {
	for i, item := range items {
		if item.ID == id {
			return i
		}
	}
	return len(items)
}

func containsID(ids []int64, want int64) bool {
	for _, id := range ids {
		if id == want {
			return true
		}
	}
	return false
}
