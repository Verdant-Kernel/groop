package api

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"

	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/metadata"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

func (s *Server) registerPCGW(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "listPCGWQueue",
		Method:      http.MethodGet,
		Path:        "/api/internal/pcgw/queue",
		Summary:     "List Games waiting for a laptop PCGamingWiki lookup",
		Tags:        []string{"internal"},
	}, s.listPCGWQueue)

	huma.Register(api, huma.Operation{
		OperationID: "uploadPCGW",
		Method:      http.MethodPost,
		Path:        "/api/internal/pcgw/upload",
		Summary:     "Store laptop PCGamingWiki records and recompute Game fields",
		Tags:        []string{"internal"},
	}, s.uploadPCGW)
}

type pcgwQueueInput struct {
	Token  string `header:"X-Internal-Token"`
	Limit  int    `query:"limit"`
	GameID int64  `query:"gameId"`
}

type pcgwQueueGame struct {
	ID         int64  `json:"id"`
	SteamAppID int64  `json:"steamAppId"`
	Name       string `json:"name"`
}

type pcgwQueueOutput struct {
	Body struct {
		Games []pcgwQueueGame `json:"games"`
	}
}

func (s *Server) listPCGWQueue(ctx context.Context, in *pcgwQueueInput) (*pcgwQueueOutput, error) {
	if !tokenOK(in.Token, s.cfg.InternalSyncToken) {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	if s.q == nil {
		return nil, huma.Error503ServiceUnavailable("queue unavailable")
	}

	out := &pcgwQueueOutput{}
	out.Body.Games = []pcgwQueueGame{}
	if in.GameID > 0 {
		row, err := s.q.GetGameMetadata(ctx, in.GameID)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, huma.Error404NotFound("game not found")
			}
			return nil, huma.Error500InternalServerError("queue lookup failed")
		}
		if !row.SteamAppID.Valid {
			return nil, huma.Error400BadRequest("game has no Steam AppID")
		}
		out.Body.Games = append(out.Body.Games, pcgwQueueGame{
			ID: row.ID, SteamAppID: row.SteamAppID.Int64, Name: row.Name,
		})
		return out, nil
	}

	rows, err := s.q.ListGamesWithSteamAppID(ctx)
	if err != nil {
		return nil, huma.Error500InternalServerError("queue lookup failed")
	}
	for _, row := range rows {
		raw := nullString(row.SourcePcgamingwiki)
		rec := metadata.ParseRecord(raw)
		if metadata.PCGWTerminal(rec) && (rec.NotFound || metadata.RecordHasCompanyFields(raw)) {
			continue
		}
		out.Body.Games = append(out.Body.Games, pcgwQueueGame{
			ID: row.ID, SteamAppID: row.SteamAppID.Int64, Name: row.Name,
		})
		if in.Limit > 0 && len(out.Body.Games) >= in.Limit {
			break
		}
	}
	return out, nil
}

type pcgwUploadItem struct {
	GameID int64              `json:"gameId"`
	Record ports.SourceRecord `json:"record"`
}

type pcgwUploadInput struct {
	Token string `header:"X-Internal-Token"`
	Body  struct {
		Items []pcgwUploadItem `json:"items"`
	}
}

type pcgwUploadOutput struct {
	Body struct {
		Updated int `json:"updated"`
	}
}

func (s *Server) uploadPCGW(ctx context.Context, in *pcgwUploadInput) (*pcgwUploadOutput, error) {
	if !tokenOK(in.Token, s.cfg.InternalSyncToken) {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	if s.q == nil || s.db == nil {
		return nil, huma.Error503ServiceUnavailable("upload unavailable")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, huma.Error500InternalServerError("upload failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	updated := 0
	for _, item := range in.Body.Items {
		if err := applyPCGWUpload(ctx, q, s.now, item); err != nil {
			return nil, err
		}
		updated++
	}
	if err := tx.Commit(); err != nil {
		return nil, huma.Error500InternalServerError("upload failed")
	}
	out := &pcgwUploadOutput{}
	out.Body.Updated = updated
	return out, nil
}

func applyPCGWUpload(ctx context.Context, q *gendb.Queries, now func() time.Time, item pcgwUploadItem) error {
	if item.GameID <= 0 {
		return huma.Error400BadRequest("gameId required")
	}
	rec := item.Record
	if rec.NotFound {
		if pcgwRecordHasFacts(rec) {
			return huma.Error400BadRequest("notFound record must not invent fields")
		}
		rec = ports.SourceRecord{NotFound: true}
	} else if !rec.Checked {
		return huma.Error400BadRequest("upload needs a checked or notFound marker")
	}

	row, err := q.GetGameMetadata(ctx, item.GameID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return huma.Error404NotFound("game not found")
		}
		return huma.Error500InternalServerError("game lookup failed")
	}

	igdbRec := metadata.ParseRecord(nullString(row.SourceIgdb))
	steamRec := metadata.ParseRecord(nullString(row.SourceSteamStore))
	resolved := metadata.Resolve(rec, igdbRec, steamRec)
	stage := resolved.ReleaseStage
	if stage == "" {
		stage = "released"
	}
	nowStr := now().UTC().Format(time.RFC3339)
	stageChanged := row.StageChangedAt
	if row.ReleaseStage != "" && row.ReleaseStage != stage {
		stageChanged = sql.NullString{String: nowStr, Valid: true}
		if err := q.InsertStageTransition(ctx, gendb.InsertStageTransitionParams{
			GameID:    row.ID,
			FromStage: row.ReleaseStage,
			ToStage:   stage,
			ChangedAt: nowStr,
		}); err != nil {
			return huma.Error500InternalServerError("upload failed")
		}
	} else if !stageChanged.Valid {
		stageChanged = sql.NullString{String: nowStr, Valid: true}
	}
	single := int64(0)
	if resolved.SinglePlayerOnly {
		single = 1
	}
	cover := resolved.CoverURL
	if cover == "" {
		cover = row.CoverUrl
	}
	var releaseDate sql.NullString
	if resolved.ReleaseDate != "" {
		releaseDate = sql.NullString{String: resolved.ReleaseDate, Valid: true}
	} else {
		releaseDate = row.ReleaseDate
	}
	if err := q.SaveGamePCGWUpload(ctx, gendb.SaveGamePCGWUploadParams{
		CoverUrl:           cover,
		ReleaseStage:       stage,
		ReleaseDate:        releaseDate,
		StageChangedAt:     stageChanged,
		IsSinglePlayerOnly: single,
		SourcePcgamingwiki: sql.NullString{String: metadata.EncodeRecord(rec), Valid: true},
		ID:                 row.ID,
	}); err != nil {
		return huma.Error500InternalServerError("upload failed")
	}
	return nil
}

func pcgwRecordHasFacts(rec ports.SourceRecord) bool {
	return rec.IGDBID != 0 || rec.OnlineMax != nil || rec.OnlineCoopMax != nil || rec.LanMax != nil || rec.LocalMax != nil ||
		len(rec.Modes) > 0 || rec.FreeToPlay != nil || rec.CoverURL != "" || rec.Description != "" || rec.Developer != "" || rec.Publisher != "" ||
		len(rec.Tags) > 0 || len(rec.Genres) > 0 || rec.ReleaseStage != "" || rec.ReleaseDate != "" || rec.SinglePlayerOnly != nil
}
