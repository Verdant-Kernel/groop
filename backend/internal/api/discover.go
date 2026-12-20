package api

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"

	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

func (s *Server) registerDiscover(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "listGroupDiscover",
		Method:      http.MethodGet,
		Path:        "/api/groups/{id}/discover",
		Summary:     "Search IGDB for Games and annotate Group pool membership",
		Tags:        []string{"discover"},
	}, s.listGroupDiscover)

	huma.Register(api, huma.Operation{
		OperationID:   "trackDiscoverGame",
		Method:        http.MethodPost,
		Path:          "/api/groups/{id}/discover/track",
		Summary:       "Import a Discover Game, enrich it, and set Group Status",
		Tags:          []string{"discover"},
		DefaultStatus: http.StatusOK,
	}, s.trackDiscoverGame)
}

// DiscoverHitBody is one Discover search result with Group annotations.
type DiscoverHitBody struct {
	IGDBID       int64    `json:"igdbId"`
	SteamAppID   *int64   `json:"steamAppId,omitempty"`
	Name         string   `json:"name"`
	CoverURL     string   `json:"coverUrl"`
	ReleaseStage string   `json:"releaseStage"`
	Genres       []string `json:"genres"`
	Themes       []string `json:"themes"`
	Modes        []string `json:"modes"`
	InGroup      bool     `json:"inGroup"`
	GroupStatus  *string  `json:"groupStatus,omitempty"`
	OwnerCount   int      `json:"ownerCount"`
}

type listGroupDiscoverInput struct {
	Session      http.Cookie `cookie:"groop_session"`
	ID           int64       `path:"id"`
	Q            string      `query:"q"`
	PlayerCount  int         `query:"playerCount"`
	Mode         string      `query:"mode" enum:"multiplayer,coop"`
	Genre        string      `query:"genre"`
	ReleaseStage string      `query:"releaseStage" enum:"upcoming,early_access,released"`
}

type listGroupDiscoverOutput struct {
	Body []DiscoverHitBody
}

type trackDiscoverInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	Body    struct {
		IGDBID int64  `json:"igdbId"`
		Status string `json:"status" enum:"watching,backlog"`
	}
}

func (s *Server) listGroupDiscover(ctx context.Context, in *listGroupDiscoverInput) (*listGroupDiscoverOutput, error) {
	if _, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID); err != nil {
		return nil, err
	}
	if s.discover == nil {
		return nil, huma.Error503ServiceUnavailable("IGDB is not configured")
	}
	hits, err := s.discover.Search(ctx, ports.DiscoverQuery{
		Text:         in.Q,
		PlayerCount:  in.PlayerCount,
		Mode:         in.Mode,
		Genre:        in.Genre,
		ReleaseStage: in.ReleaseStage,
	})
	if err != nil {
		return nil, huma.Error502BadGateway("discover search failed")
	}
	owners, err := s.groupOwners(ctx, in.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	statuses, err := s.q.ListGroupGameStatuses(ctx, in.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	statusByGame := map[int64]string{}
	for _, row := range statuses {
		if row.Status.Valid && row.Status.String != "" {
			statusByGame[row.GameID] = row.Status.String
		}
	}
	out := make([]DiscoverHitBody, 0, len(hits))
	for _, hit := range hits {
		item := discoverHitBody(hit)
		game, found, lookupErr := localGameForHit(ctx, s.q, hit)
		if lookupErr != nil {
			return nil, huma.Error500InternalServerError("game lookup failed")
		}
		if found {
			count, poolErr := s.q.GameInGroupPool(ctx, gendb.GameInGroupPoolParams{
				GroupID: in.ID, GameID: game.ID, GroupID_2: in.ID, GameID_2: game.ID,
			})
			if poolErr != nil {
				return nil, huma.Error500InternalServerError("game lookup failed")
			}
			item.InGroup = count > 0
			item.OwnerCount = len(owners[game.ID])
			if status, ok := statusByGame[game.ID]; ok && item.InGroup {
				value := status
				item.GroupStatus = &value
			}
		}
		out = append(out, item)
	}
	return &listGroupDiscoverOutput{Body: out}, nil
}

func (s *Server) trackDiscoverGame(ctx context.Context, in *trackDiscoverInput) (*groupGameDetailOutput, error) {
	if _, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID); err != nil {
		return nil, err
	}
	status := strings.ToLower(strings.TrimSpace(in.Body.Status))
	if status != "watching" && status != "backlog" {
		return nil, huma.Error400BadRequest("invalid group status")
	}
	if s.discover == nil {
		return nil, huma.Error503ServiceUnavailable("IGDB is not configured")
	}
	hit, err := s.discover.Lookup(ctx, in.Body.IGDBID)
	if err != nil {
		if errors.Is(err, ports.ErrDiscoverNotFound) {
			return nil, huma.Error404NotFound("game not found")
		}
		return nil, huma.Error502BadGateway("discover lookup failed")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, huma.Error500InternalServerError("game import failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)
	game, err := importDiscoverHit(ctx, q, hit)
	if err != nil {
		return nil, huma.Error500InternalServerError("game import failed")
	}
	if err := q.UpsertGroupGameStatus(ctx, gendb.UpsertGroupGameStatusParams{
		GroupID:   in.ID,
		GameID:    game.ID,
		Status:    sql.NullString{String: status, Valid: true},
		UpdatedAt: s.now().UTC().Format(time.RFC3339),
	}); err != nil {
		return nil, huma.Error500InternalServerError("group status update failed")
	}
	if err := tx.Commit(); err != nil {
		return nil, huma.Error500InternalServerError("game import failed")
	}
	if err := s.enrichGames(ctx, []gendb.Game{game}, true); err != nil {
		return nil, huma.Error502BadGateway("metadata refresh failed")
	}
	return s.getGroupGame(ctx, &groupGameInput{Session: in.Session, ID: in.ID, GameID: game.ID})
}

func importDiscoverHit(ctx context.Context, q *gendb.Queries, hit ports.DiscoverHit) (gendb.Game, error) {
	game, found, err := localGameForHit(ctx, q, hit)
	if err != nil {
		return gendb.Game{}, err
	}
	if found {
		if err := q.AttachDiscoveredGameIDs(ctx, gendb.AttachDiscoveredGameIDsParams{
			IgdbID:     sql.NullInt64{Int64: hit.IGDBID, Valid: hit.IGDBID > 0},
			SteamAppID: sql.NullInt64{Int64: hit.SteamAppID, Valid: hit.SteamAppID > 0},
			Name:       hit.Name,
			CoverUrl:   hit.CoverURL,
			ID:         game.ID,
		}); err != nil {
			return gendb.Game{}, err
		}
		return q.GetGameMetadata(ctx, game.ID)
	}
	return q.InsertDiscoveredGame(ctx, gendb.InsertDiscoveredGameParams{
		IgdbID:     sql.NullInt64{Int64: hit.IGDBID, Valid: hit.IGDBID > 0},
		SteamAppID: sql.NullInt64{Int64: hit.SteamAppID, Valid: hit.SteamAppID > 0},
		Name:       hit.Name,
		CoverUrl:   hit.CoverURL,
	})
}

func localGameForHit(ctx context.Context, q *gendb.Queries, hit ports.DiscoverHit) (gendb.Game, bool, error) {
	if hit.IGDBID > 0 {
		game, err := q.GetGameByIGDBID(ctx, sql.NullInt64{Int64: hit.IGDBID, Valid: true})
		if err == nil {
			return game, true, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return gendb.Game{}, false, err
		}
	}
	if hit.SteamAppID > 0 {
		game, err := q.GetGameBySteamAppID(ctx, sql.NullInt64{Int64: hit.SteamAppID, Valid: true})
		if err == nil {
			return game, true, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return gendb.Game{}, false, err
		}
	}
	return gendb.Game{}, false, nil
}

func discoverHitBody(hit ports.DiscoverHit) DiscoverHitBody {
	item := DiscoverHitBody{
		IGDBID:       hit.IGDBID,
		Name:         hit.Name,
		CoverURL:     hit.CoverURL,
		ReleaseStage: hit.ReleaseStage,
		Genres:       hit.Genres,
		Themes:       hit.Themes,
		Modes:        hit.Modes,
	}
	if item.Genres == nil {
		item.Genres = []string{}
	}
	if item.Themes == nil {
		item.Themes = []string{}
	}
	if item.Modes == nil {
		item.Modes = []string{}
	}
	if hit.SteamAppID > 0 {
		v := hit.SteamAppID
		item.SteamAppID = &v
	}
	return item
}
