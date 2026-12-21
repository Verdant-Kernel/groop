package api

import (
	"context"
	"net/http"
	"sort"
	"strconv"
	"strings"

	"github.com/danielgtaylor/huma/v2"
)

func (s *Server) registerSessionFinder(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "listSessionFinder",
		Method:      http.MethodGet,
		Path:        "/api/groups/{id}/session-finder",
		Summary:     "List ranked Session Finder candidates for a Group roster",
		Tags:        []string{"sessions"},
	}, s.listSessionFinder)
}

// SessionRosterInterest is one other roster Member's expressed Standing Interest.
type SessionRosterInterest struct {
	UserID   int64  `json:"userId"`
	Interest string `json:"interest"`
}

// SessionFinderItem is a ranked Session Finder candidate with roster coverage and consensus.
type SessionFinderItem struct {
	GroupGameListItem
	Rank             int                     `json:"rank"`
	RosterSize       int                     `json:"rosterSize"`
	RosterOwnerCount int                     `json:"rosterOwnerCount"`
	RosterCoverage   int                     `json:"rosterCoverage"`
	KeenCount        int                     `json:"keenCount"`
	OkayCount        int                     `json:"okayCount"`
	PassCount        int                     `json:"passCount"`
	BoostCount       int                     `json:"boostCount"`
	VetoCount        int                     `json:"vetoCount"`
	RosterInterests  []SessionRosterInterest `json:"rosterInterests"`
	LastPlayedAt     *string                 `json:"lastPlayedAt,omitempty"`
}

type sessionFinderInput struct {
	Session                   http.Cookie `cookie:"groop_session"`
	ID                        int64       `path:"id"`
	MemberIDs                 string      `query:"memberIds"`
	PlayerCount               int         `query:"playerCount"`
	Mode                      string      `query:"mode"`
	Ownership                 string      `query:"ownership"`
	Statuses                  string      `query:"statuses"`
	ExcludePlaying            bool        `query:"excludePlaying"`
	ExcludePlayed             bool        `query:"excludePlayed"`
	ShowDismissed             bool        `query:"showDismissed"`
	Tags                      string      `query:"tags"`
	IncludeUnknownPlayerCount bool        `query:"includeUnknownPlayerCount"`
}

type sessionFinderOutput struct {
	Body []SessionFinderItem
}

func (s *Server) listSessionFinder(ctx context.Context, in *sessionFinderInput) (*sessionFinderOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	var roster []int64
	session, err := s.activeSession(ctx, s.q, in.ID)
	if err != nil {
		return nil, err
	}
	if session != nil {
		sessionRoster, rosterErr := s.q.ListGroupSessionRoster(ctx, session.ID)
		if rosterErr != nil {
			return nil, huma.Error500InternalServerError("session lookup failed")
		}
		roster = sessionRoster
	}
	if len(roster) == 0 {
		roster, err = s.finderRoster(ctx, in.ID, in.MemberIDs)
		if err != nil {
			return nil, err
		}
	}
	mode := strings.ToLower(strings.TrimSpace(in.Mode))
	if mode == "" {
		mode = "any"
	}
	if mode != "any" && mode != "coop" && mode != "pvp" && mode != "singleplayer" {
		return nil, huma.Error400BadRequest("mode must be any, coop, pvp, or singleplayer")
	}
	ownership := strings.ToLower(strings.TrimSpace(in.Ownership))
	if ownership == "" {
		ownership = "any"
	}
	if ownership != "everyone" && ownership != "at_most_one_missing" && ownership != "any" {
		return nil, huma.Error400BadRequest("ownership must be everyone, at_most_one_missing, or any")
	}
	playerCount := in.PlayerCount
	if playerCount < 1 {
		playerCount = len(roster)
	}
	statuses := splitCSV(in.Statuses)
	for _, status := range statuses {
		if status != "unset" && !groupStatuses[status] {
			return nil, huma.Error400BadRequest("invalid group status")
		}
	}
	tags := splitCSV(in.Tags)

	items, err := s.groupGameItems(ctx, user.ID, in.ID)
	if err != nil {
		return nil, err
	}
	interests, err := s.q.ListStandingInterestsForGroup(ctx, in.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	byGame := map[int64]map[int64]string{}
	for _, row := range interests {
		if byGame[row.GameID] == nil {
			byGame[row.GameID] = map[int64]string{}
		}
		byGame[row.GameID][row.UserID] = row.Interest
	}
	boosts, vetoes, err := s.sessionSignalCounts(ctx, in.ID)
	if err != nil {
		return nil, err
	}
	lastPlayed, err := s.lastPlayedByGame(ctx, in.ID)
	if err != nil {
		return nil, err
	}

	out := make([]SessionFinderItem, 0, len(items))
	for _, item := range items {
		if !finderModeOK(item, mode) {
			continue
		}
		if !finderCapOK(item, mode, playerCount, in.IncludeUnknownPlayerCount) {
			continue
		}
		if !finderStatusOK(item, statuses, in.ExcludePlaying, in.ExcludePlayed, in.ShowDismissed) {
			continue
		}
		if !finderTagsOK(item, tags) {
			continue
		}
		ownerCount := rosterOwnerCount(item.Owners, roster)
		coverage := rosterCoverage(item, ownerCount, len(roster))
		if !finderOwnershipOK(ownership, coverage, len(roster)) {
			continue
		}
		keen, okay, pass := rosterInterestCounts(byGame[item.ID], roster)
		item.Cap = finderModeCap(item, mode)
		finderItem := SessionFinderItem{
			GroupGameListItem: item,
			RosterSize:        len(roster),
			RosterOwnerCount:  ownerCount,
			RosterCoverage:    coverage,
			KeenCount:         keen,
			OkayCount:         okay,
			PassCount:         pass,
			BoostCount:        boosts[item.ID],
			VetoCount:         vetoes[item.ID],
			RosterInterests:   rosterInterestMarks(byGame[item.ID], roster, user.ID),
		}
		if played := lastPlayed[item.ID]; played != "" {
			finderItem.LastPlayedAt = &played
		}
		out = append(out, finderItem)
	}
	sort.SliceStable(out, func(i, j int) bool {
		return finderLess(out[i], out[j])
	})
	for i := range out {
		out[i].Rank = i + 1
	}
	return &sessionFinderOutput{Body: out}, nil
}

func (s *Server) finderRoster(ctx context.Context, groupID int64, raw string) ([]int64, error) {
	members, err := s.q.ListGroupMembers(ctx, groupID)
	if err != nil {
		return nil, huma.Error500InternalServerError("group lookup failed")
	}
	allowed := map[int64]bool{}
	all := make([]int64, 0, len(members))
	for _, member := range members {
		allowed[member.ID] = true
		all = append(all, member.ID)
	}
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return all, nil
	}
	seen := map[int64]bool{}
	roster := make([]int64, 0, len(members))
	for _, part := range strings.Split(raw, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		id, convErr := strconv.ParseInt(part, 10, 64)
		if convErr != nil {
			return nil, huma.Error400BadRequest("memberIds must be Group Members")
		}
		if !allowed[id] {
			continue
		}
		if seen[id] {
			continue
		}
		seen[id] = true
		roster = append(roster, id)
	}
	if len(roster) == 0 {
		return nil, huma.Error400BadRequest("memberIds must include at least one Member")
	}
	return roster, nil
}

func finderModeOK(item GroupGameListItem, mode string) bool {
	switch mode {
	case "singleplayer":
		return item.SinglePlayerOnly
	case "coop":
		return !item.SinglePlayerOnly && (item.MultiplayerViaMod || hasPlayMode(item.Modes, "coop", "co-op"))
	case "pvp":
		return !item.SinglePlayerOnly && hasPlayMode(item.Modes, "pvp", "competitive")
	default:
		return !item.SinglePlayerOnly
	}
}

func finderCapOK(item GroupGameListItem, mode string, playerCount int, includeUnknown bool) bool {
	if mode == "singleplayer" {
		return true
	}
	cap := finderCapValue(item, mode)
	if cap == nil {
		return includeUnknown
	}
	return *cap >= playerCount
}

func finderCapValue(item GroupGameListItem, mode string) *int {
	switch mode {
	case "coop":
		if item.coopCap != nil {
			return item.coopCap
		}
		if item.MultiplayerViaMod || hasPlayMode(item.Modes, "coop", "co-op") {
			return maxCap(item.onlineCap, item.lanCap, item.localCap, item.Cap.Value)
		}
		return item.Cap.Value
	case "pvp":
		if item.onlineCap != nil {
			return item.onlineCap
		}
		return maxCap(item.lanCap, item.localCap, item.Cap.Value)
	default:
		return maxCap(item.coopCap, item.onlineCap, item.lanCap, item.localCap, item.Cap.Value)
	}
}

func finderModeCap(item GroupGameListItem, mode string) GameCapBody {
	value := finderCapValue(item, mode)
	if value == nil {
		return item.Cap
	}
	if item.Cap.Value != nil && *item.Cap.Value == *value {
		return item.Cap
	}
	if item.coopCap != nil && *item.coopCap == *value {
		return GameCapBody{Value: item.coopCap, Source: item.coopCapSource, Kind: "co-op"}
	}
	if item.onlineCap != nil && *item.onlineCap == *value {
		return GameCapBody{Value: item.onlineCap, Source: item.onlineCapSource, Kind: "multiplayer"}
	}
	if item.lanCap != nil && *item.lanCap == *value {
		return GameCapBody{Value: item.lanCap, Source: item.lanCapSource, Kind: "LAN"}
	}
	if item.localCap != nil && *item.localCap == *value {
		return GameCapBody{Value: item.localCap, Source: item.localCapSource, Kind: "local"}
	}
	return item.Cap
}

func maxCap(values ...*int) *int {
	var best *int
	for _, value := range values {
		if value == nil {
			continue
		}
		if best == nil || *value > *best {
			best = value
		}
	}
	return best
}

func finderStatusOK(item GroupGameListItem, statuses []string, excludePlaying, excludePlayed, showDismissed bool) bool {
	status := ""
	if item.GroupStatus != nil {
		status = *item.GroupStatus
	}
	wantsDismissed := showDismissed || containsCSV(statuses, "dismissed")
	if status == "dismissed" && !wantsDismissed {
		return false
	}
	if excludePlaying && status == "playing" {
		return false
	}
	if excludePlayed && status == "played" {
		return false
	}
	if len(statuses) == 0 {
		return true
	}
	if status == "" {
		return containsCSV(statuses, "unset")
	}
	return containsCSV(statuses, status)
}

func finderTagsOK(item GroupGameListItem, tags []string) bool {
	for _, tag := range tags {
		if !gameHasFinderTag(item, tag) {
			return false
		}
	}
	return true
}

func gameHasFinderTag(item GroupGameListItem, want string) bool {
	want = strings.ToLower(strings.TrimSpace(want))
	if want == "" {
		return true
	}
	if custom := normalizeCustomTag(want); custom != "" && hasCustomTag(item.CustomTags, custom) {
		return true
	}
	for _, tag := range item.Tags {
		if strings.EqualFold(tag, want) {
			return true
		}
	}
	return false
}

func rosterOwnerCount(owners []GameOwnerBody, roster []int64) int {
	owned := map[int64]bool{}
	for _, owner := range owners {
		owned[owner.UserID] = true
	}
	count := 0
	for _, id := range roster {
		if owned[id] {
			count++
		}
	}
	return count
}

func rosterCoverage(item GroupGameListItem, ownerCount, rosterSize int) int {
	if item.FreeToPlay {
		return rosterSize
	}
	if item.SingleCopyFriendsPass && ownerCount >= 1 {
		return rosterSize
	}
	return ownerCount
}

func finderOwnershipOK(filter string, coverage, rosterSize int) bool {
	switch filter {
	case "everyone":
		return rosterSize > 0 && coverage == rosterSize
	case "at_most_one_missing":
		return rosterSize-coverage <= 1
	default:
		return true
	}
}

func rosterInterestCounts(interests map[int64]string, roster []int64) (int, int, int) {
	keen, okay, pass := 0, 0, 0
	for _, id := range roster {
		switch interests[id] {
		case "keen":
			keen++
		case "okay":
			okay++
		case "pass":
			pass++
		}
	}
	return keen, okay, pass
}

func rosterInterestMarks(interests map[int64]string, roster []int64, selfID int64) []SessionRosterInterest {
	marks := make([]SessionRosterInterest, 0, len(roster))
	for _, id := range roster {
		if id == selfID {
			continue
		}
		if interest := interests[id]; interest != "" {
			marks = append(marks, SessionRosterInterest{UserID: id, Interest: interest})
		}
	}
	return marks
}

func finderLess(left, right SessionFinderItem) bool {
	leftBlocked := left.VetoCount > 0 || left.PassCount > 0
	rightBlocked := right.VetoCount > 0 || right.PassCount > 0
	if leftBlocked != rightBlocked {
		return !leftBlocked
	}
	leftScore, rightScore := left.BoostCount+left.KeenCount, right.BoostCount+right.KeenCount
	if leftScore != rightScore {
		return leftScore > rightScore
	}
	if left.KeenCount != right.KeenCount {
		return left.KeenCount > right.KeenCount
	}
	if left.OkayCount != right.OkayCount {
		return left.OkayCount > right.OkayCount
	}
	if left.RosterCoverage != right.RosterCoverage {
		return left.RosterCoverage > right.RosterCoverage
	}
	if trackedPref(left.GroupStatus) != trackedPref(right.GroupStatus) {
		return trackedPref(left.GroupStatus) > trackedPref(right.GroupStatus)
	}
	if !strings.EqualFold(left.Name, right.Name) {
		return strings.ToLower(left.Name) < strings.ToLower(right.Name)
	}
	return left.ID < right.ID
}

func trackedPref(status *string) int {
	if status == nil {
		return 0
	}
	switch *status {
	case "playing", "backlog":
		return 1
	default:
		return 0
	}
}

func hasPlayMode(modes []string, wants ...string) bool {
	for _, mode := range modes {
		for _, want := range wants {
			if strings.EqualFold(strings.TrimSpace(mode), want) {
				return true
			}
		}
	}
	return false
}

func splitCSV(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	seen := map[string]bool{}
	for _, part := range parts {
		value := strings.ToLower(strings.TrimSpace(part))
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		out = append(out, value)
	}
	return out
}

func containsCSV(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

func (s *Server) sessionSignalCounts(ctx context.Context, groupID int64) (map[int64]int, map[int64]int, error) {
	boosts := map[int64]int{}
	vetoes := map[int64]int{}
	session, err := s.activeSession(ctx, s.q, groupID)
	if err != nil || session == nil {
		return boosts, vetoes, err
	}
	roster, err := s.q.ListGroupSessionRoster(ctx, session.ID)
	if err != nil {
		return nil, nil, huma.Error500InternalServerError("session lookup failed")
	}
	onRoster := map[int64]bool{}
	for _, userID := range roster {
		onRoster[userID] = true
	}
	signals, err := s.q.ListGroupSessionSignals(ctx, session.ID)
	if err != nil {
		return nil, nil, huma.Error500InternalServerError("session lookup failed")
	}
	for _, signal := range signals {
		if !onRoster[signal.UserID] {
			continue
		}
		switch signal.Signal {
		case "boost":
			boosts[signal.GameID]++
		case "veto":
			vetoes[signal.GameID]++
		}
	}
	return boosts, vetoes, nil
}

func (s *Server) lastPlayedByGame(ctx context.Context, groupID int64) (map[int64]string, error) {
	rows, err := s.q.ListLastPlayedForGroup(ctx, groupID)
	if err != nil {
		return nil, huma.Error500InternalServerError("play log lookup failed")
	}
	out := map[int64]string{}
	for _, row := range rows {
		out[row.GameID] = row.LastPlayedAt
	}
	return out, nil
}
