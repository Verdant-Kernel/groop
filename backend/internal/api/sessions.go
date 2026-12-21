package api

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"

	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
)

const sessionTTL = 24 * time.Hour

func (s *Server) registerSessions(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "getGroupSession",
		Method:      http.MethodGet,
		Path:        "/api/groups/{id}/session",
		Summary:     "Get the Group's active Session",
		Tags:        []string{"sessions"},
	}, s.getGroupSession)

	huma.Register(api, huma.Operation{
		OperationID:   "startGroupSession",
		Method:        http.MethodPost,
		Path:          "/api/groups/{id}/session",
		Summary:       "Start or join the Group's single active Session",
		Tags:          []string{"sessions"},
		DefaultStatus: http.StatusCreated,
	}, s.startGroupSession)

	huma.Register(api, huma.Operation{
		OperationID: "updateGroupSession",
		Method:      http.MethodPatch,
		Path:        "/api/groups/{id}/session",
		Summary:     "Update the active Session roster",
		Tags:        []string{"sessions"},
	}, s.updateGroupSession)

	huma.Register(api, huma.Operation{
		OperationID:   "closeGroupSession",
		Method:        http.MethodPost,
		Path:          "/api/groups/{id}/session/close",
		Summary:       "Close the active Session without a Play Log",
		Tags:          []string{"sessions"},
		DefaultStatus: http.StatusNoContent,
	}, s.closeGroupSession)

	huma.Register(api, huma.Operation{
		OperationID: "putGroupSessionSignal",
		Method:      http.MethodPut,
		Path:        "/api/groups/{id}/session/games/{gameId}/signal",
		Summary:     "Set a Boost or Veto Session Signal",
		Tags:        []string{"sessions"},
	}, s.putGroupSessionSignal)

	huma.Register(api, huma.Operation{
		OperationID:   "clearGroupSessionSignal",
		Method:        http.MethodDelete,
		Path:          "/api/groups/{id}/session/games/{gameId}/signal",
		Summary:       "Clear the current Member's Session Signal",
		Tags:          []string{"sessions"},
		DefaultStatus: http.StatusNoContent,
	}, s.clearGroupSessionSignal)

	huma.Register(api, huma.Operation{
		OperationID: "proposeGroupSessionGame",
		Method:      http.MethodPut,
		Path:        "/api/groups/{id}/session/proposal",
		Summary:     "Pick a Game as the Session proposal",
		Tags:        []string{"sessions"},
	}, s.proposeGroupSessionGame)

	huma.Register(api, huma.Operation{
		OperationID: "clearGroupSessionProposal",
		Method:      http.MethodDelete,
		Path:        "/api/groups/{id}/session/proposal",
		Summary:     "Clear the Session proposal and keep the Session active",
		Tags:        []string{"sessions"},
	}, s.clearGroupSessionProposal)

	huma.Register(api, huma.Operation{
		OperationID: "confirmGroupSession",
		Method:      http.MethodPost,
		Path:        "/api/groups/{id}/session/confirm",
		Summary:     "Confirm the proposed Game, close the Session, and write a Play Log",
		Tags:        []string{"sessions"},
	}, s.confirmGroupSession)

	huma.Register(api, huma.Operation{
		OperationID: "listGroupPlayLogs",
		Method:      http.MethodGet,
		Path:        "/api/groups/{id}/play-logs",
		Summary:     "List recent Play Log entries for a Group",
		Tags:        []string{"sessions"},
	}, s.listGroupPlayLogs)
}

// GroupSessionBody is the Group's current Session, or an inactive placeholder.
type GroupSessionBody struct {
	Active                bool                `json:"active"`
	ID                    int64               `json:"id,omitempty"`
	Status                string              `json:"status,omitempty"`
	Roster                []int64             `json:"roster"`
	ProposedGameID        *int64              `json:"proposedGameId,omitempty"`
	ProposedGameName      string              `json:"proposedGameName,omitempty"`
	ProposedByUserID      *int64              `json:"proposedByUserId,omitempty"`
	ProposedByDisplayName string              `json:"proposedByDisplayName,omitempty"`
	ExpiresAt             string              `json:"expiresAt,omitempty"`
	Signals               []SessionSignalBody `json:"signals"`
}

// SessionSignalBody is one Member's Boost or Veto for a Game in a Session.
type SessionSignalBody struct {
	UserID int64  `json:"userId"`
	GameID int64  `json:"gameId"`
	Signal string `json:"signal"`
}

// PlayLogBody is a confirmed Session pick recorded for a Group.
type PlayLogBody struct {
	ID          int64    `json:"id"`
	GameID      int64    `json:"gameId"`
	GameName    string   `json:"gameName"`
	PlayedAt    string   `json:"playedAt"`
	MemberIDs   []int64  `json:"memberIds"`
	MemberNames []string `json:"memberNames"`
}

type groupSessionOutput struct {
	Body GroupSessionBody
}

type playLogsOutput struct {
	Body []PlayLogBody
}

type startGroupSessionInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	Body    struct {
		MemberIDs []int64 `json:"memberIds,omitempty"`
	}
}

type updateGroupSessionInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	Body    struct {
		MemberIDs    []int64 `json:"memberIds,omitempty"`
		AddUserID    *int64  `json:"addUserId,omitempty"`
		RemoveUserID *int64  `json:"removeUserId,omitempty"`
	}
}

type groupSessionGameInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	GameID  int64       `path:"gameId"`
}

type putGroupSessionSignalInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	GameID  int64       `path:"gameId"`
	Body    struct {
		Signal string `json:"signal" enum:"boost,veto"`
	}
}

type proposeGroupSessionGameInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	Body    struct {
		GameID int64 `json:"gameId"`
	}
}

func (s *Server) getGroupSession(ctx context.Context, in *groupIDInput) (*groupSessionOutput, error) {
	if _, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID); err != nil {
		return nil, err
	}
	body, err := s.currentSessionBody(ctx, s.q, in.ID)
	if err != nil {
		return nil, err
	}
	return &groupSessionOutput{Body: body}, nil
}

func (s *Server) startGroupSession(ctx context.Context, in *startGroupSessionInput) (*groupSessionOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	roster, err := s.sessionRosterIDs(ctx, in.ID, in.Body.MemberIDs)
	if err != nil {
		return nil, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, huma.Error500InternalServerError("session start failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	existing, err := s.activeSession(ctx, q, in.ID)
	if err != nil {
		return nil, err
	}
	if existing == nil {
		now := s.now().UTC()
		created, insertErr := q.InsertGroupSession(ctx, gendb.InsertGroupSessionParams{
			GroupID:         in.ID,
			CreatedByUserID: user.ID,
			ExpiresAt:       now.Add(sessionTTL).Format(time.RFC3339),
			CreatedAt:       now.Format(time.RFC3339),
		})
		if insertErr != nil {
			existing, err = s.activeSession(ctx, q, in.ID)
			if err != nil {
				return nil, err
			}
			if existing == nil {
				return nil, huma.Error500InternalServerError("session start failed")
			}
		} else {
			if err := replaceSessionRoster(ctx, q, created.ID, roster); err != nil {
				return nil, err
			}
			existing = &created
		}
	}
	if existing == nil {
		return nil, huma.Error500InternalServerError("session start failed")
	}
	if err := q.InsertGroupSessionRosterMember(ctx, gendb.InsertGroupSessionRosterMemberParams{
		SessionID: existing.ID,
		UserID:    user.ID,
	}); err != nil {
		return nil, huma.Error500InternalServerError("session start failed")
	}
	if err := tx.Commit(); err != nil {
		return nil, huma.Error500InternalServerError("session start failed")
	}
	body, err := s.currentSessionBody(ctx, s.q, in.ID)
	if err != nil {
		return nil, err
	}
	return &groupSessionOutput{Body: body}, nil
}

func (s *Server) updateGroupSession(ctx context.Context, in *updateGroupSessionInput) (*groupSessionOutput, error) {
	if _, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID); err != nil {
		return nil, err
	}
	var roster []int64
	switch {
	case in.Body.AddUserID != nil || in.Body.RemoveUserID != nil:
		if in.Body.AddUserID != nil {
			if _, rosterErr := s.finderRoster(ctx, in.ID, strconv.FormatInt(*in.Body.AddUserID, 10)); rosterErr != nil {
				return nil, rosterErr
			}
		}
	case len(in.Body.MemberIDs) > 0:
		var rosterErr error
		roster, rosterErr = s.sessionRosterIDs(ctx, in.ID, in.Body.MemberIDs)
		if rosterErr != nil {
			return nil, rosterErr
		}
	default:
		return nil, huma.Error400BadRequest("memberIds, addUserId, or removeUserId required")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, huma.Error500InternalServerError("session update failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)
	session, err := s.activeSession(ctx, q, in.ID)
	if err != nil {
		return nil, err
	}
	if session == nil {
		return nil, huma.Error404NotFound("no active session")
	}
	switch {
	case in.Body.AddUserID != nil || in.Body.RemoveUserID != nil:
		if in.Body.AddUserID != nil {
			if err := q.InsertGroupSessionRosterMember(ctx, gendb.InsertGroupSessionRosterMemberParams{
				SessionID: session.ID,
				UserID:    *in.Body.AddUserID,
			}); err != nil {
				return nil, huma.Error500InternalServerError("session update failed")
			}
		}
		if in.Body.RemoveUserID != nil {
			if err := removeSessionRosterMember(ctx, q, session.ID, *in.Body.RemoveUserID); err != nil {
				return nil, err
			}
		}
	default:
		if err := replaceSessionRoster(ctx, q, session.ID, roster); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, huma.Error500InternalServerError("session update failed")
	}
	body, err := s.currentSessionBody(ctx, s.q, in.ID)
	if err != nil {
		return nil, err
	}
	return &groupSessionOutput{Body: body}, nil
}

func (s *Server) closeGroupSession(ctx context.Context, in *groupIDInput) (*emptyOutput, error) {
	if _, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID); err != nil {
		return nil, err
	}
	session, err := s.activeSession(ctx, s.q, in.ID)
	if err != nil {
		return nil, err
	}
	if session != nil {
		if err := s.q.CloseGroupSession(ctx, gendb.CloseGroupSessionParams{
			ClosedAt: sql.NullString{String: s.now().UTC().Format(time.RFC3339), Valid: true},
			ID:       session.ID,
		}); err != nil {
			return nil, huma.Error500InternalServerError("session close failed")
		}
	}
	return &emptyOutput{}, nil
}

func (s *Server) putGroupSessionSignal(ctx context.Context, in *putGroupSessionSignalInput) (*groupSessionOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.requirePoolGame(ctx, in.ID, in.GameID); err != nil {
		return nil, err
	}
	signal := strings.ToLower(strings.TrimSpace(in.Body.Signal))
	if signal != "boost" && signal != "veto" {
		return nil, huma.Error400BadRequest("signal must be boost or veto")
	}
	session, err := s.requireRosterSession(ctx, in.ID, user.ID)
	if err != nil {
		return nil, err
	}
	if err := s.q.UpsertGroupSessionSignal(ctx, gendb.UpsertGroupSessionSignalParams{
		SessionID: session.ID,
		UserID:    user.ID,
		GameID:    in.GameID,
		Signal:    signal,
		UpdatedAt: s.now().UTC().Format(time.RFC3339),
	}); err != nil {
		return nil, huma.Error500InternalServerError("session signal update failed")
	}
	body, err := s.currentSessionBody(ctx, s.q, in.ID)
	if err != nil {
		return nil, err
	}
	return &groupSessionOutput{Body: body}, nil
}

func (s *Server) clearGroupSessionSignal(ctx context.Context, in *groupSessionGameInput) (*emptyOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	session, err := s.requireRosterSession(ctx, in.ID, user.ID)
	if err != nil {
		return nil, err
	}
	if err := s.q.DeleteGroupSessionSignal(ctx, gendb.DeleteGroupSessionSignalParams{
		SessionID: session.ID,
		UserID:    user.ID,
		GameID:    in.GameID,
	}); err != nil {
		return nil, huma.Error500InternalServerError("session signal update failed")
	}
	return &emptyOutput{}, nil
}

func (s *Server) proposeGroupSessionGame(ctx context.Context, in *proposeGroupSessionGameInput) (*groupSessionOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.requirePoolGame(ctx, in.ID, in.Body.GameID); err != nil {
		return nil, err
	}
	session, err := s.requireRosterSession(ctx, in.ID, user.ID)
	if err != nil {
		return nil, err
	}
	if err := s.q.SetGroupSessionProposal(ctx, gendb.SetGroupSessionProposalParams{
		ProposedGameID:   sql.NullInt64{Int64: in.Body.GameID, Valid: true},
		ProposedByUserID: sql.NullInt64{Int64: user.ID, Valid: true},
		ID:               session.ID,
	}); err != nil {
		return nil, huma.Error500InternalServerError("session proposal failed")
	}
	body, err := s.currentSessionBody(ctx, s.q, in.ID)
	if err != nil {
		return nil, err
	}
	return &groupSessionOutput{Body: body}, nil
}

func (s *Server) clearGroupSessionProposal(ctx context.Context, in *groupIDInput) (*groupSessionOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	session, err := s.requireRosterSession(ctx, in.ID, user.ID)
	if err != nil {
		return nil, err
	}
	if err := s.q.ClearGroupSessionProposal(ctx, session.ID); err != nil {
		return nil, huma.Error500InternalServerError("session proposal failed")
	}
	body, err := s.currentSessionBody(ctx, s.q, in.ID)
	if err != nil {
		return nil, err
	}
	return &groupSessionOutput{Body: body}, nil
}

func (s *Server) confirmGroupSession(ctx context.Context, in *groupIDInput) (*groupSessionOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, huma.Error500InternalServerError("session confirm failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	session, err := s.activeSession(ctx, q, in.ID)
	if err != nil {
		return nil, err
	}
	if session == nil {
		return nil, huma.Error404NotFound("no active session")
	}
	if err := s.requireOnRoster(ctx, q, session.ID, user.ID); err != nil {
		return nil, err
	}
	if !session.ProposedGameID.Valid {
		return nil, huma.Error400BadRequest("session has no proposed Game")
	}
	now := s.now().UTC().Format(time.RFC3339)
	roster, err := q.ListGroupSessionRoster(ctx, session.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("session confirm failed")
	}
	updated, err := q.DecideGroupSession(ctx, gendb.DecideGroupSessionParams{
		DecidedGameID: session.ProposedGameID,
		ClosedAt:      sql.NullString{String: now, Valid: true},
		ID:            session.ID,
	})
	if err != nil {
		return nil, huma.Error500InternalServerError("session confirm failed")
	}
	if updated == 0 {
		return nil, huma.Error404NotFound("no active session")
	}
	log, err := q.InsertPlayLog(ctx, gendb.InsertPlayLogParams{
		GroupID:   in.ID,
		GameID:    session.ProposedGameID.Int64,
		SessionID: session.ID,
		PlayedAt:  now,
	})
	if err != nil {
		return nil, huma.Error500InternalServerError("session confirm failed")
	}
	for _, userID := range roster {
		if err := q.InsertPlayLogMember(ctx, gendb.InsertPlayLogMemberParams{PlayLogID: log.ID, UserID: userID}); err != nil {
			return nil, huma.Error500InternalServerError("session confirm failed")
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, huma.Error500InternalServerError("session confirm failed")
	}
	return &groupSessionOutput{Body: GroupSessionBody{
		Active:  false,
		ID:      session.ID,
		Status:  "decided",
		Roster:  roster,
		Signals: []SessionSignalBody{},
	}}, nil
}

func (s *Server) listGroupPlayLogs(ctx context.Context, in *groupIDInput) (*playLogsOutput, error) {
	if _, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID); err != nil {
		return nil, err
	}
	rows, err := s.q.ListPlayLogsForGroup(ctx, in.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("play log lookup failed")
	}
	members, err := s.q.ListPlayLogMembers(ctx, in.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("play log lookup failed")
	}
	idsByLog := map[int64][]int64{}
	namesByLog := map[int64][]string{}
	for _, member := range members {
		idsByLog[member.PlayLogID] = append(idsByLog[member.PlayLogID], member.UserID)
		namesByLog[member.PlayLogID] = append(namesByLog[member.PlayLogID], member.DisplayName)
	}
	out := make([]PlayLogBody, 0, len(rows))
	for _, row := range rows {
		ids := idsByLog[row.ID]
		if ids == nil {
			ids = []int64{}
		}
		names := namesByLog[row.ID]
		if names == nil {
			names = []string{}
		}
		out = append(out, PlayLogBody{
			ID:          row.ID,
			GameID:      row.GameID,
			GameName:    row.Name,
			PlayedAt:    row.PlayedAt,
			MemberIDs:   ids,
			MemberNames: names,
		})
	}
	return &playLogsOutput{Body: out}, nil
}

func (s *Server) currentSessionBody(ctx context.Context, q *gendb.Queries, groupID int64) (GroupSessionBody, error) {
	session, err := s.activeSession(ctx, q, groupID)
	if err != nil {
		return GroupSessionBody{}, err
	}
	if session == nil {
		return GroupSessionBody{Roster: []int64{}, Signals: []SessionSignalBody{}}, nil
	}
	roster, err := q.ListGroupSessionRoster(ctx, session.ID)
	if err != nil {
		return GroupSessionBody{}, huma.Error500InternalServerError("session lookup failed")
	}
	signals, err := q.ListGroupSessionSignals(ctx, session.ID)
	if err != nil {
		return GroupSessionBody{}, huma.Error500InternalServerError("session lookup failed")
	}
	body := GroupSessionBody{
		Active:    true,
		ID:        session.ID,
		Status:    session.Status,
		Roster:    roster,
		ExpiresAt: session.ExpiresAt,
		Signals:   make([]SessionSignalBody, 0, len(signals)),
	}
	for _, signal := range signals {
		body.Signals = append(body.Signals, SessionSignalBody{
			UserID: signal.UserID,
			GameID: signal.GameID,
			Signal: signal.Signal,
		})
	}
	if session.ProposedGameID.Valid {
		id := session.ProposedGameID.Int64
		body.ProposedGameID = &id
		game, nameErr := q.GetGame(ctx, id)
		if nameErr != nil {
			return GroupSessionBody{}, huma.Error500InternalServerError("session lookup failed")
		}
		body.ProposedGameName = game.Name
	}
	if session.ProposedByUserID.Valid {
		id := session.ProposedByUserID.Int64
		body.ProposedByUserID = &id
		user, userErr := q.GetUser(ctx, id)
		if userErr != nil {
			return GroupSessionBody{}, huma.Error500InternalServerError("session lookup failed")
		}
		body.ProposedByDisplayName = user.DisplayName
	}
	return body, nil
}

func (s *Server) requireActiveSession(ctx context.Context, groupID int64) (gendb.GroupSession, error) {
	session, err := s.activeSession(ctx, s.q, groupID)
	if err != nil {
		return gendb.GroupSession{}, err
	}
	if session == nil {
		return gendb.GroupSession{}, huma.Error404NotFound("no active session")
	}
	return *session, nil
}

func (s *Server) requireRosterSession(ctx context.Context, groupID, userID int64) (gendb.GroupSession, error) {
	session, err := s.requireActiveSession(ctx, groupID)
	if err != nil {
		return gendb.GroupSession{}, err
	}
	if err := s.requireOnRoster(ctx, s.q, session.ID, userID); err != nil {
		return gendb.GroupSession{}, err
	}
	return session, nil
}

func (s *Server) requireOnRoster(ctx context.Context, q *gendb.Queries, sessionID, userID int64) error {
	roster, err := q.ListGroupSessionRoster(ctx, sessionID)
	if err != nil {
		return huma.Error500InternalServerError("session lookup failed")
	}
	for _, id := range roster {
		if id == userID {
			return nil
		}
	}
	return huma.Error403Forbidden("join the Session roster first")
}

func (s *Server) activeSession(ctx context.Context, q *gendb.Queries, groupID int64) (*gendb.GroupSession, error) {
	session, err := q.GetActiveGroupSession(ctx, groupID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, huma.Error500InternalServerError("session lookup failed")
	}
	expires, parseErr := time.Parse(time.RFC3339, session.ExpiresAt)
	if parseErr != nil || !s.now().UTC().Before(expires) {
		if closeErr := q.CloseGroupSession(ctx, gendb.CloseGroupSessionParams{
			ClosedAt: sql.NullString{String: s.now().UTC().Format(time.RFC3339), Valid: true},
			ID:       session.ID,
		}); closeErr != nil {
			return nil, huma.Error500InternalServerError("session lookup failed")
		}
		return nil, nil
	}
	return &session, nil
}

func (s *Server) sessionRosterIDs(ctx context.Context, groupID int64, memberIDs []int64) ([]int64, error) {
	if len(memberIDs) == 0 {
		members, err := s.q.ListGroupMembers(ctx, groupID)
		if err != nil {
			return nil, huma.Error500InternalServerError("group lookup failed")
		}
		ids := make([]int64, 0, len(members))
		for _, member := range members {
			ids = append(ids, member.ID)
		}
		return ids, nil
	}
	raw := make([]string, 0, len(memberIDs))
	for _, id := range memberIDs {
		raw = append(raw, strconv.FormatInt(id, 10))
	}
	return s.finderRoster(ctx, groupID, strings.Join(raw, ","))
}

func replaceSessionRoster(ctx context.Context, q *gendb.Queries, sessionID int64, roster []int64) error {
	if err := q.DeleteGroupSessionRoster(ctx, sessionID); err != nil {
		return huma.Error500InternalServerError("session update failed")
	}
	for _, userID := range roster {
		if err := q.InsertGroupSessionRosterMember(ctx, gendb.InsertGroupSessionRosterMemberParams{
			SessionID: sessionID,
			UserID:    userID,
		}); err != nil {
			return huma.Error500InternalServerError("session update failed")
		}
	}
	if err := q.DeleteGroupSessionSignalsNotOnRoster(ctx, gendb.DeleteGroupSessionSignalsNotOnRosterParams{
		SessionID:       sessionID,
		RosterSessionID: sessionID,
	}); err != nil {
		return huma.Error500InternalServerError("session update failed")
	}
	return nil
}

func removeSessionRosterMember(ctx context.Context, q *gendb.Queries, sessionID, userID int64) error {
	if err := q.DeleteGroupSessionRosterMember(ctx, gendb.DeleteGroupSessionRosterMemberParams{
		SessionID: sessionID,
		UserID:    userID,
	}); err != nil {
		return huma.Error500InternalServerError("session update failed")
	}
	if err := q.DeleteGroupSessionSignalsForMember(ctx, gendb.DeleteGroupSessionSignalsForMemberParams{
		SessionID: sessionID,
		UserID:    userID,
	}); err != nil {
		return huma.Error500InternalServerError("session update failed")
	}
	return nil
}

func (s *Server) cleanupMemberSession(ctx context.Context, q *gendb.Queries, groupID, userID int64) error {
	session, err := s.activeSession(ctx, q, groupID)
	if err != nil || session == nil {
		return err
	}
	if err := q.DeleteGroupSessionRosterMember(ctx, gendb.DeleteGroupSessionRosterMemberParams{
		SessionID: session.ID,
		UserID:    userID,
	}); err != nil {
		return huma.Error500InternalServerError("leave failed")
	}
	if err := q.DeleteGroupSessionSignalsForMember(ctx, gendb.DeleteGroupSessionSignalsForMemberParams{
		SessionID: session.ID,
		UserID:    userID,
	}); err != nil {
		return huma.Error500InternalServerError("leave failed")
	}
	return nil
}
