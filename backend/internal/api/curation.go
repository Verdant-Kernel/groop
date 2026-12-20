package api

import (
	"context"
	"database/sql"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/danielgtaylor/huma/v2"

	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
)

var (
	groupStatuses     = map[string]bool{"watching": true, "backlog": true, "playing": true, "played": true, "dismissed": true}
	standingInterests = map[string]bool{"keen": true, "okay": true, "pass": true}
)

func (s *Server) registerCuration(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "listGroupUpcoming",
		Method:      http.MethodGet,
		Path:        "/api/groups/{id}/upcoming",
		Summary:     "List Watching and tracked Upcoming or Early Access Games for a Group",
		Tags:        []string{"games"},
	}, s.listGroupUpcoming)

	huma.Register(api, huma.Operation{
		OperationID: "updateGroupGameStatus",
		Method:      http.MethodPatch,
		Path:        "/api/groups/{id}/games/{gameId}/status",
		Summary:     "Set or clear a Game's Group Status",
		Tags:        []string{"games"},
	}, s.updateGroupGameStatus)

	huma.Register(api, huma.Operation{
		OperationID: "updateStandingInterest",
		Method:      http.MethodPatch,
		Path:        "/api/groups/{id}/games/{gameId}/interest",
		Summary:     "Set or clear the current Member's Standing Interest",
		Tags:        []string{"games"},
	}, s.updateStandingInterest)

	huma.Register(api, huma.Operation{
		OperationID:   "addGroupGameTag",
		Method:        http.MethodPost,
		Path:          "/api/groups/{id}/games/{gameId}/tags",
		Summary:       "Add a Group Custom Tag to a Game",
		Tags:          []string{"games"},
		DefaultStatus: http.StatusCreated,
	}, s.addGroupGameTag)

	huma.Register(api, huma.Operation{
		OperationID:   "removeGroupGameTag",
		Method:        http.MethodDelete,
		Path:          "/api/groups/{id}/games/{gameId}/tags/{tag}",
		Summary:       "Remove a Group Custom Tag from a Game",
		Tags:          []string{"games"},
		DefaultStatus: http.StatusNoContent,
	}, s.removeGroupGameTag)
}

type listGroupUpcomingInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
}

type updateGroupGameStatusInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	GameID  int64       `path:"gameId"`
	Body    struct {
		Status *string `json:"status" enum:"watching,backlog,playing,played,dismissed"`
	}
}

type updateStandingInterestInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	GameID  int64       `path:"gameId"`
	Body    struct {
		Interest *string `json:"interest" enum:"keen,okay,pass"`
	}
}

type addGroupGameTagInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	GameID  int64       `path:"gameId"`
	Body    struct {
		Tag string `json:"tag"`
	}
}

type removeGroupGameTagInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	GameID  int64       `path:"gameId"`
	Tag     string      `path:"tag"`
}

func (s *Server) listGroupUpcoming(ctx context.Context, in *listGroupUpcomingInput) (*listGroupGamesOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	items, err := s.groupGameItems(ctx, user.ID, in.ID)
	if err != nil {
		return nil, err
	}
	out := make([]GroupGameListItem, 0, len(items))
	for _, item := range items {
		if item.GroupStatus != nil && *item.GroupStatus == "dismissed" {
			continue
		}
		watching := item.GroupStatus != nil && *item.GroupStatus == "watching"
		tracked := item.GroupStatus != nil
		preRelease := item.ReleaseStage == "upcoming" || item.ReleaseStage == "early_access"
		recentRelease := item.RecentTransition != nil
		if watching || (tracked && (preRelease || recentRelease)) {
			out = append(out, item)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if stageRank(out[i].ReleaseStage) != stageRank(out[j].ReleaseStage) {
			return stageRank(out[i].ReleaseStage) < stageRank(out[j].ReleaseStage)
		}
		leftDate, rightDate := "", ""
		if out[i].ReleaseDate != nil {
			leftDate = *out[i].ReleaseDate
		}
		if out[j].ReleaseDate != nil {
			rightDate = *out[j].ReleaseDate
		}
		if leftDate != rightDate {
			return leftDate < rightDate
		}
		return out[i].Name < out[j].Name
	})
	return &listGroupGamesOutput{Body: out}, nil
}

func stageRank(stage string) int {
	switch stage {
	case "early_access":
		return 0
	case "upcoming":
		return 1
	default:
		return 2
	}
}

func (s *Server) updateGroupGameStatus(ctx context.Context, in *updateGroupGameStatusInput) (*groupGameDetailOutput, error) {
	if _, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID); err != nil {
		return nil, err
	}
	if err := s.requirePoolGame(ctx, in.ID, in.GameID); err != nil {
		return nil, err
	}
	var status sql.NullString
	if in.Body.Status != nil {
		value := strings.ToLower(strings.TrimSpace(*in.Body.Status))
		if !groupStatuses[value] {
			return nil, huma.Error400BadRequest("invalid group status")
		}
		status = sql.NullString{String: value, Valid: true}
	}
	if err := s.q.UpsertGroupGameStatus(ctx, gendb.UpsertGroupGameStatusParams{
		GroupID:   in.ID,
		GameID:    in.GameID,
		Status:    status,
		UpdatedAt: s.now().UTC().Format(time.RFC3339),
	}); err != nil {
		return nil, huma.Error500InternalServerError("group status update failed")
	}
	return s.getGroupGame(ctx, &groupGameInput{Session: in.Session, ID: in.ID, GameID: in.GameID})
}

func (s *Server) updateStandingInterest(ctx context.Context, in *updateStandingInterestInput) (*groupGameDetailOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.requirePoolGame(ctx, in.ID, in.GameID); err != nil {
		return nil, err
	}
	if in.Body.Interest == nil {
		if err := s.q.DeleteStandingInterest(ctx, gendb.DeleteStandingInterestParams{
			GroupID: in.ID,
			UserID:  user.ID,
			GameID:  in.GameID,
		}); err != nil {
			return nil, huma.Error500InternalServerError("standing interest update failed")
		}
	} else {
		value := strings.ToLower(strings.TrimSpace(*in.Body.Interest))
		if !standingInterests[value] {
			return nil, huma.Error400BadRequest("invalid standing interest")
		}
		if err := s.q.UpsertStandingInterest(ctx, gendb.UpsertStandingInterestParams{
			GroupID:   in.ID,
			UserID:    user.ID,
			GameID:    in.GameID,
			Interest:  value,
			UpdatedAt: s.now().UTC().Format(time.RFC3339),
		}); err != nil {
			return nil, huma.Error500InternalServerError("standing interest update failed")
		}
	}
	return s.getGroupGame(ctx, &groupGameInput{Session: in.Session, ID: in.ID, GameID: in.GameID})
}

func (s *Server) addGroupGameTag(ctx context.Context, in *addGroupGameTagInput) (*groupGameDetailOutput, error) {
	_, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.requirePoolGame(ctx, in.ID, in.GameID); err != nil {
		return nil, err
	}
	tag := normalizeCustomTag(in.Body.Tag)
	if tag == "" {
		return nil, huma.Error400BadRequest("custom tag must be 1-40 letters, digits, or hyphens")
	}
	if err := s.q.AddGroupGameTag(ctx, gendb.AddGroupGameTagParams{GroupID: in.ID, GameID: in.GameID, Tag: tag}); err != nil {
		return nil, huma.Error500InternalServerError("custom tag update failed")
	}
	return s.getGroupGame(ctx, &groupGameInput{Session: in.Session, ID: in.ID, GameID: in.GameID})
}

func (s *Server) removeGroupGameTag(ctx context.Context, in *removeGroupGameTagInput) (*emptyOutput, error) {
	_, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.requirePoolGame(ctx, in.ID, in.GameID); err != nil {
		return nil, err
	}
	tag := normalizeCustomTag(in.Tag)
	if tag == "" {
		return nil, huma.Error400BadRequest("custom tag must be 1-40 letters, digits, or hyphens")
	}
	if err := s.q.RemoveGroupGameTag(ctx, gendb.RemoveGroupGameTagParams{GroupID: in.ID, GameID: in.GameID, Tag: tag}); err != nil {
		return nil, huma.Error500InternalServerError("custom tag update failed")
	}
	return &emptyOutput{}, nil
}

func (s *Server) groupGameItems(ctx context.Context, userID, groupID int64) ([]GroupGameListItem, error) {
	rows, err := s.q.ListGroupPoolGames(ctx, gendb.ListGroupPoolGamesParams{GroupID: groupID, GroupID_2: groupID})
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	pending := make([]gendb.Game, 0, enrichBatchSize)
	for _, row := range rows {
		if row.EnrichmentStatus == "pending" {
			pending = append(pending, row)
			if len(pending) == enrichBatchSize {
				break
			}
		}
	}
	if len(pending) > 0 {
		_ = s.enrichGames(ctx, pending, false)
		rows, err = s.q.ListGroupPoolGames(ctx, gendb.ListGroupPoolGamesParams{GroupID: groupID, GroupID_2: groupID})
		if err != nil {
			return nil, huma.Error500InternalServerError("game lookup failed")
		}
	}
	owners, err := s.groupOwners(ctx, groupID)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	manual, steamOwned, err := s.userOwnershipSets(ctx, userID)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	corrections, err := s.correctionByGame(ctx)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	items := make([]GroupGameListItem, 0, len(rows))
	for _, row := range rows {
		var corr *gendb.GetMetadataCorrectionRow
		if found, ok := corrections[row.ID]; ok {
			value := found
			corr = &value
		}
		items = append(items, groupGameFromRow(row, corr, owners[row.ID], steamOwned[row.ID] || manual[row.ID], manual[row.ID]))
	}
	if err := s.applyCuration(ctx, userID, groupID, items); err != nil {
		return nil, err
	}
	return items, nil
}

func (s *Server) applyCuration(ctx context.Context, userID, groupID int64, items []GroupGameListItem) error {
	statuses, err := s.q.ListGroupGameStatuses(ctx, groupID)
	if err != nil {
		return huma.Error500InternalServerError("game lookup failed")
	}
	statusByGame := map[int64]string{}
	for _, row := range statuses {
		if row.Status.Valid && row.Status.String != "" {
			statusByGame[row.GameID] = row.Status.String
		}
	}
	tags, err := s.q.ListGroupGameTags(ctx, groupID)
	if err != nil {
		return huma.Error500InternalServerError("game lookup failed")
	}
	tagsByGame := map[int64][]string{}
	for _, row := range tags {
		tagsByGame[row.GameID] = append(tagsByGame[row.GameID], row.Tag)
	}
	interests, err := s.q.ListStandingInterestsForMember(ctx, gendb.ListStandingInterestsForMemberParams{GroupID: groupID, UserID: userID})
	if err != nil {
		return huma.Error500InternalServerError("game lookup failed")
	}
	interestByGame := map[int64]string{}
	for _, row := range interests {
		interestByGame[row.GameID] = row.Interest
	}
	transitions, err := s.q.ListLatestStageTransitions(ctx)
	if err != nil {
		return huma.Error500InternalServerError("game lookup failed")
	}
	transitionByGame := map[int64]StageTransitionBody{}
	recentAfter := s.now().UTC().Add(-30 * 24 * time.Hour)
	for _, row := range transitions {
		changedAt, parseErr := time.Parse(time.RFC3339, row.ChangedAt)
		if parseErr != nil || changedAt.Before(recentAfter) {
			continue
		}
		transitionByGame[row.GameID] = StageTransitionBody{FromStage: row.FromStage, ToStage: row.ToStage, ChangedAt: row.ChangedAt}
	}
	for i := range items {
		if status, ok := statusByGame[items[i].ID]; ok {
			value := status
			items[i].GroupStatus = &value
		}
		if interest, ok := interestByGame[items[i].ID]; ok {
			value := interest
			items[i].StandingInterest = &value
		}
		if gameTags := tagsByGame[items[i].ID]; len(gameTags) > 0 {
			items[i].CustomTags = gameTags
		} else if items[i].CustomTags == nil {
			items[i].CustomTags = []string{}
		}
		if transition, ok := transitionByGame[items[i].ID]; ok {
			value := transition
			items[i].RecentTransition = &value // shortcut: recent means the last 30 days, tighten if Groups want a shorter highlight window
		}
	}
	return nil
}

func (s *Server) requirePoolGame(ctx context.Context, groupID, gameID int64) error {
	count, err := s.q.GameInGroupPool(ctx, gendb.GameInGroupPoolParams{
		GroupID: groupID, GameID: gameID, GroupID_2: groupID, GameID_2: gameID,
	})
	if err != nil {
		return huma.Error500InternalServerError("game lookup failed")
	}
	if count == 0 {
		return huma.Error404NotFound("game not found")
	}
	return nil
}

func matchesOptionalFilter(value *string, want string) bool {
	if want == "unset" {
		return value == nil
	}
	return value != nil && *value == want
}

func hasCustomTag(tags []string, want string) bool {
	for _, tag := range tags {
		if tag == want {
			return true
		}
	}
	return false
}

func normalizeCustomTag(raw string) string {
	tag := strings.ToLower(strings.TrimSpace(raw))
	if tag == "" || len(tag) > 40 {
		return ""
	}
	for _, r := range tag {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '-' {
			continue
		}
		return ""
	}
	return tag
}
