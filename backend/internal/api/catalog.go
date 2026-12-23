package api

import (
	"context"
	"database/sql"
	"time"

	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/metadata"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

// catalogWrite is one Game catalog persist: merge changed source records,
// recompute cache through Game facts without applying a Metadata Correction,
// and apply the shared Release Stage transition rule.
type catalogWrite struct {
	pcgw  *ports.SourceRecord
	igdb  *ports.SourceRecord
	steam *ports.SourceRecord

	laptopWiki             bool
	enrichmentStatus       string
	keepReleaseDateIfEmpty bool
}

func writeCatalog(ctx context.Context, q *gendb.Queries, now func() time.Time, prev gendb.Game, in catalogWrite) error {
	pcgwRec := metadata.ParseRecord(nullString(prev.SourcePcgamingwiki))
	igdbRec := metadata.ParseRecord(nullString(prev.SourceIgdb))
	steamRec := metadata.ParseRecord(nullString(prev.SourceSteamStore))
	pcgwRaw := prev.SourcePcgamingwiki
	igdbRaw := prev.SourceIgdb
	steamRaw := prev.SourceSteamStore
	if in.pcgw != nil {
		pcgwRec = *in.pcgw
		pcgwRaw = sql.NullString{String: metadata.EncodeRecord(pcgwRec), Valid: true}
	}
	if in.igdb != nil {
		igdbRec = *in.igdb
		igdbRaw = sql.NullString{String: metadata.EncodeRecord(igdbRec), Valid: true}
	}
	if in.steam != nil {
		steamRec = *in.steam
		steamRaw = sql.NullString{String: metadata.EncodeRecord(steamRec), Valid: true}
	}

	resolved := metadata.Facts(pcgwRec, igdbRec, steamRec, nil)
	stage := resolved.ReleaseStage
	if stage == "" {
		stage = "released"
	}
	nowStr := now().UTC().Format(time.RFC3339)
	stageChanged := prev.StageChangedAt
	if catalogStageEstablished(prev) && prev.ReleaseStage != "" && prev.ReleaseStage != stage {
		stageChanged = sql.NullString{String: nowStr, Valid: true}
		if err := q.InsertStageTransition(ctx, gendb.InsertStageTransitionParams{
			GameID:    prev.ID,
			FromStage: prev.ReleaseStage,
			ToStage:   stage,
			ChangedAt: nowStr,
		}); err != nil {
			return err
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
		cover = prev.CoverUrl
	}
	var releaseDate sql.NullString
	if resolved.ReleaseDate != "" {
		releaseDate = sql.NullString{String: resolved.ReleaseDate, Valid: true}
	} else if in.keepReleaseDateIfEmpty {
		releaseDate = prev.ReleaseDate
	}

	if in.laptopWiki {
		return q.SaveGamePCGWUpload(ctx, gendb.SaveGamePCGWUploadParams{
			CoverUrl:           cover,
			ReleaseStage:       stage,
			ReleaseDate:        releaseDate,
			StageChangedAt:     stageChanged,
			IsSinglePlayerOnly: single,
			SourcePcgamingwiki: pcgwRaw,
			ID:                 prev.ID,
		})
	}

	igdbID := prev.IgdbID
	if igdbRec.IGDBID > 0 {
		igdbID = sql.NullInt64{Int64: igdbRec.IGDBID, Valid: true}
	}
	return q.SaveGameEnrichment(ctx, gendb.SaveGameEnrichmentParams{
		IgdbID:             igdbID,
		CoverUrl:           cover,
		ReleaseStage:       stage,
		ReleaseDate:        releaseDate,
		StageChangedAt:     stageChanged,
		IsSinglePlayerOnly: single,
		EnrichmentStatus:   in.enrichmentStatus,
		EnrichedAt:         sql.NullString{String: nowStr, Valid: true},
		SourcePcgamingwiki: pcgwRaw,
		SourceIgdb:         igdbRaw,
		SourceSteamStore:   steamRaw,
		ID:                 prev.ID,
	})
}

func catalogStageEstablished(prev gendb.Game) bool {
	return prev.StageChangedAt.Valid || prev.EnrichmentStatus == "ok"
}
