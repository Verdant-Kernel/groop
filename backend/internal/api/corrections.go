package api

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/danielgtaylor/huma/v2"

	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/metadata"
)

func (s *Server) registerCorrections(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "upsertMetadataCorrection",
		Method:      http.MethodPut,
		Path:        "/api/groups/{id}/games/{gameId}/correction",
		Summary:     "Save a global Metadata Correction for a Game",
		Tags:        []string{"games"},
	}, s.upsertMetadataCorrection)

	huma.Register(api, huma.Operation{
		OperationID: "resetMetadataCorrection",
		Method:      http.MethodDelete,
		Path:        "/api/groups/{id}/games/{gameId}/correction",
		Summary:     "Reset a Game's Metadata Correction back to external sources",
		Tags:        []string{"games"},
	}, s.resetMetadataCorrection)
}

// MetadataCorrectionBody is the stored global override plus audit fields.
type MetadataCorrectionBody struct {
	OnlineMax             *int    `json:"onlineMax,omitempty"`
	OnlineCoopMax         *int    `json:"onlineCoopMax,omitempty"`
	LanMax                *int    `json:"lanMax,omitempty"`
	LocalMax              *int    `json:"localMax,omitempty"`
	FreeToPlay            *bool   `json:"freeToPlay,omitempty"`
	SingleCopyFriendsPass *bool   `json:"singleCopyFriendsPass,omitempty"`
	MultiplayerViaMod     *bool   `json:"multiplayerViaMod,omitempty"`
	ModNote               *string `json:"modNote,omitempty"`
	SinglePlayerOnly      *bool   `json:"singlePlayerOnly,omitempty"`
	UpdatedByUserID       int64   `json:"updatedByUserId"`
	UpdatedByDisplayName  string  `json:"updatedByDisplayName"`
	UpdatedAt             string  `json:"updatedAt"`
}

type upsertCorrectionInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	GameID  int64       `path:"gameId"`
	Body    struct {
		OnlineMax             *int    `json:"onlineMax,omitempty"`
		OnlineCoopMax         *int    `json:"onlineCoopMax,omitempty"`
		LanMax                *int    `json:"lanMax,omitempty"`
		LocalMax              *int    `json:"localMax,omitempty"`
		FreeToPlay            *bool   `json:"freeToPlay,omitempty"`
		SingleCopyFriendsPass *bool   `json:"singleCopyFriendsPass,omitempty"`
		MultiplayerViaMod     *bool   `json:"multiplayerViaMod,omitempty"`
		ModNote               *string `json:"modNote,omitempty"`
		SinglePlayerOnly      *bool   `json:"singlePlayerOnly,omitempty"`
	}
}

func (s *Server) upsertMetadataCorrection(ctx context.Context, in *upsertCorrectionInput) (*groupGameDetailOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.requirePoolGame(ctx, in.ID, in.GameID); err != nil {
		return nil, err
	}
	if err := validateCorrectionCaps(in.Body.OnlineMax, in.Body.OnlineCoopMax, in.Body.LanMax, in.Body.LocalMax); err != nil {
		return nil, err
	}
	note := ""
	if in.Body.ModNote != nil {
		note = strings.TrimSpace(*in.Body.ModNote)
	}
	if utf8.RuneCountInString(note) > 80 {
		return nil, huma.Error400BadRequest("mod note must be 80 characters or fewer")
	}
	existing, err := s.correctionForGame(ctx, in.GameID)
	if err != nil {
		return nil, huma.Error500InternalServerError("metadata correction save failed")
	}
	params := gendb.UpsertMetadataCorrectionParams{
		GameID:                in.GameID,
		OnlineMax:             intPtrToNull(in.Body.OnlineMax),
		OnlineCoopMax:         intPtrToNull(in.Body.OnlineCoopMax),
		LanMax:                intPtrToNull(in.Body.LanMax),
		LocalMax:              intPtrToNull(in.Body.LocalMax),
		FreeToPlay:            boolPtrToNull(in.Body.FreeToPlay),
		SingleCopyFriendsPass: boolPtrToNull(in.Body.SingleCopyFriendsPass),
		MultiplayerViaMod:     boolPtrToNull(in.Body.MultiplayerViaMod),
		ModNote:               sql.NullString{String: note, Valid: note != ""},
		SinglePlayerOnly:      boolPtrToNull(in.Body.SinglePlayerOnly),
		UpdatedByUserID:       user.ID,
		UpdatedAt:             s.now().UTC().Format(time.RFC3339),
	}
	if existing != nil {
		if in.Body.OnlineMax == nil {
			params.OnlineMax = existing.OnlineMax
		}
		if in.Body.OnlineCoopMax == nil {
			params.OnlineCoopMax = existing.OnlineCoopMax
		}
		if in.Body.LanMax == nil {
			params.LanMax = existing.LanMax
		}
		if in.Body.LocalMax == nil {
			params.LocalMax = existing.LocalMax
		}
		if in.Body.FreeToPlay == nil {
			params.FreeToPlay = existing.FreeToPlay
		}
		if in.Body.SingleCopyFriendsPass == nil {
			params.SingleCopyFriendsPass = existing.SingleCopyFriendsPass
		}
		if in.Body.MultiplayerViaMod == nil {
			params.MultiplayerViaMod = existing.MultiplayerViaMod
		}
		if in.Body.ModNote == nil {
			params.ModNote = existing.ModNote
		}
		if in.Body.SinglePlayerOnly == nil {
			params.SinglePlayerOnly = existing.SinglePlayerOnly
		}
	}
	if err := s.q.UpsertMetadataCorrection(ctx, params); err != nil {
		return nil, huma.Error500InternalServerError("metadata correction save failed")
	}
	return s.getGroupGame(ctx, &groupGameInput{Session: in.Session, ID: in.ID, GameID: in.GameID})
}

func (s *Server) resetMetadataCorrection(ctx context.Context, in *groupGameInput) (*groupGameDetailOutput, error) {
	if _, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID); err != nil {
		return nil, err
	}
	if err := s.requirePoolGame(ctx, in.ID, in.GameID); err != nil {
		return nil, err
	}
	if err := s.q.DeleteMetadataCorrection(ctx, in.GameID); err != nil {
		return nil, huma.Error500InternalServerError("metadata correction reset failed")
	}
	return s.getGroupGame(ctx, in)
}

func validateCorrectionCaps(caps ...*int) error {
	for _, cap := range caps {
		if cap == nil {
			continue
		}
		if *cap < 1 || *cap > 256 {
			return huma.Error400BadRequest("player cap must be between 1 and 256")
		}
	}
	return nil
}

func (s *Server) correctionByGame(ctx context.Context) (map[int64]gendb.GetMetadataCorrectionRow, error) {
	rows, err := s.q.ListMetadataCorrections(ctx)
	if err != nil {
		return nil, err
	}
	out := make(map[int64]gendb.GetMetadataCorrectionRow, len(rows))
	for _, row := range rows {
		out[row.GameID] = gendb.GetMetadataCorrectionRow(row)
	}
	return out, nil
}

func (s *Server) correctionForGame(ctx context.Context, gameID int64) (*gendb.GetMetadataCorrectionRow, error) {
	row, err := s.q.GetMetadataCorrection(ctx, gameID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	return &row, nil
}

func correctionFromRow(row *gendb.GetMetadataCorrectionRow) *metadata.Correction {
	if row == nil {
		return nil
	}
	return &metadata.Correction{
		OnlineMax:             nullIntPtr(row.OnlineMax),
		OnlineCoopMax:         nullIntPtr(row.OnlineCoopMax),
		LanMax:                nullIntPtr(row.LanMax),
		LocalMax:              nullIntPtr(row.LocalMax),
		FreeToPlay:            nullBoolPtr(row.FreeToPlay),
		SingleCopyFriendsPass: nullBoolPtr(row.SingleCopyFriendsPass),
		MultiplayerViaMod:     nullBoolPtr(row.MultiplayerViaMod),
		ModNote:               nullString(row.ModNote),
		SinglePlayerOnly:      nullBoolPtr(row.SinglePlayerOnly),
	}
}

func correctionBodyFromRow(row *gendb.GetMetadataCorrectionRow) *MetadataCorrectionBody {
	if row == nil {
		return nil
	}
	body := &MetadataCorrectionBody{
		OnlineMax:             nullIntPtr(row.OnlineMax),
		OnlineCoopMax:         nullIntPtr(row.OnlineCoopMax),
		LanMax:                nullIntPtr(row.LanMax),
		LocalMax:              nullIntPtr(row.LocalMax),
		FreeToPlay:            nullBoolPtr(row.FreeToPlay),
		SingleCopyFriendsPass: nullBoolPtr(row.SingleCopyFriendsPass),
		MultiplayerViaMod:     nullBoolPtr(row.MultiplayerViaMod),
		SinglePlayerOnly:      nullBoolPtr(row.SinglePlayerOnly),
		UpdatedByUserID:       row.UpdatedByUserID,
		UpdatedByDisplayName:  row.UpdatedByDisplayName,
		UpdatedAt:             row.UpdatedAt,
	}
	if note := nullString(row.ModNote); note != "" {
		body.ModNote = &note
	}
	return body
}

func intPtrToNull(v *int) sql.NullInt64 {
	if v == nil {
		return sql.NullInt64{}
	}
	return sql.NullInt64{Int64: int64(*v), Valid: true}
}

func boolPtrToNull(v *bool) sql.NullInt64 {
	if v == nil {
		return sql.NullInt64{}
	}
	n := int64(0)
	if *v {
		n = 1
	}
	return sql.NullInt64{Int64: n, Valid: true}
}

func nullIntPtr(v sql.NullInt64) *int {
	if !v.Valid {
		return nil
	}
	n := int(v.Int64)
	return &n
}

func nullBoolPtr(v sql.NullInt64) *bool {
	if !v.Valid {
		return nil
	}
	b := v.Int64 != 0
	return &b
}
