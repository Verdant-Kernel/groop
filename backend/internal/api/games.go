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
	"github.com/Verdant-Kernel/groop/backend/internal/metadata"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const (
	enrichBatchSize   = 8
	steamRefreshBatch = 2
	stageRefreshBatch = 8
	steamRefreshAge   = 7 * 24 * time.Hour
)

var errSourceDisabled = errors.New("metadata source disabled")

func (s *Server) registerGames(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "listGroupGames",
		Method:      http.MethodGet,
		Path:        "/api/groups/{id}/games",
		Summary:     "List Games owned by Members of a Group",
		Tags:        []string{"games"},
	}, s.listGroupGames)

	huma.Register(api, huma.Operation{
		OperationID: "getGroupGame",
		Method:      http.MethodGet,
		Path:        "/api/groups/{id}/games/{gameId}",
		Summary:     "Get a Group Game with source provenance",
		Tags:        []string{"games"},
	}, s.getGroupGame)

	huma.Register(api, huma.Operation{
		OperationID: "refreshGameMetadata",
		Method:      http.MethodPost,
		Path:        "/api/games/{gameId}/refresh-metadata",
		Summary:     "Refresh metadata for one Game from external sources",
		Tags:        []string{"games"},
	}, s.refreshGameMetadata)

	s.registerCuration(api)
	s.registerCorrections(api)
	s.registerSessionFinder(api)
	s.registerSessions(api)
}

// GameOwnerBody is a Member who owns a Game.
type GameOwnerBody struct {
	UserID      int64  `json:"userId"`
	DisplayName string `json:"displayName"`
}

// GameCapBody is an effective player cap with source attribution.
type GameCapBody struct {
	Value  *int   `json:"value,omitempty"`
	Source string `json:"source,omitempty"`
	Kind   string `json:"kind,omitempty"`
}

// GroupGameListItem is a Game in the active Group pool.
type GroupGameListItem struct {
	ID                    int64                `json:"id"`
	SteamAppID            *int64               `json:"steamAppId,omitempty"`
	Name                  string               `json:"name"`
	CoverURL              string               `json:"coverUrl"`
	ReleaseStage          string               `json:"releaseStage"`
	ReleaseDate           *string              `json:"releaseDate,omitempty"`
	Tags                  []string             `json:"tags"`
	Owners                []GameOwnerBody      `json:"owners"`
	OwnerCount            int                  `json:"ownerCount"`
	SinglePlayerOnly      bool                 `json:"singlePlayerOnly"`
	FreeToPlay            bool                 `json:"freeToPlay"`
	SingleCopyFriendsPass bool                 `json:"singleCopyFriendsPass"`
	MultiplayerViaMod     bool                 `json:"multiplayerViaMod"`
	ModNote               string               `json:"modNote,omitempty"`
	Cap                   GameCapBody          `json:"cap"`
	Modes                 []string             `json:"modes"`
	ModesSource           string               `json:"modesSource,omitempty"`
	EnrichmentStatus      string               `json:"enrichmentStatus"`
	OwnedByMe             bool                 `json:"ownedByMe"`
	ManualOwnedByMe       bool                 `json:"manualOwnedByMe"`
	GroupStatus           *string              `json:"groupStatus,omitempty"`
	StandingInterest      *string              `json:"standingInterest,omitempty"`
	CustomTags            []string             `json:"customTags"`
	RecentTransition      *StageTransitionBody `json:"recentTransition,omitempty"`
	coopCap               *int
	onlineCap             *int
	lanCap                *int
	localCap              *int
	coopCapSource         string
	onlineCapSource       string
	lanCapSource          string
	localCapSource        string
}

// StageTransitionBody is the latest automatic Release Stage change for a Game.
type StageTransitionBody struct {
	FromStage string `json:"fromStage"`
	ToStage   string `json:"toStage"`
	ChangedAt string `json:"changedAt"`
}

// SourceBreakdownBody is raw metadata from one external source.
type SourceBreakdownBody struct {
	Source string             `json:"source"`
	Record ports.SourceRecord `json:"record"`
}

// GroupGameDetailBody is a Game with per-source provenance.
type GroupGameDetailBody struct {
	GroupGameListItem
	Description string                  `json:"description,omitempty"`
	Developer   string                  `json:"developer,omitempty"`
	Publisher   string                  `json:"publisher,omitempty"`
	Sources     []SourceBreakdownBody   `json:"sources"`
	Attribution map[string]string       `json:"attribution"`
	Correction  *MetadataCorrectionBody `json:"correction,omitempty"`
}

type listGroupGamesInput struct {
	Session             http.Cookie `cookie:"groop_session"`
	ID                  int64       `path:"id"`
	Q                   string      `query:"q"`
	IncludeSinglePlayer bool        `query:"includeSinglePlayer"`
	Status              string      `query:"status"`
	Interest            string      `query:"interest"`
	Tag                 string      `query:"tag"`
	Tags                string      `query:"tags"`
	Mode                string      `query:"mode"`
	ShowDismissed       bool        `query:"showDismissed"`
	NeedsInfo           bool        `query:"needsInfo"`
}

type listGroupGamesOutput struct {
	Body []GroupGameListItem
}

type groupGameInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	GameID  int64       `path:"gameId"`
}

type groupGameDetailOutput struct {
	Body GroupGameDetailBody
}

type refreshGameInput struct {
	Session http.Cookie `cookie:"groop_session"`
	GameID  int64       `path:"gameId"`
}

func (s *Server) listGroupGames(ctx context.Context, in *listGroupGamesInput) (*listGroupGamesOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	items, err := s.groupGameItems(ctx, user.ID, in.ID)
	if err != nil {
		return nil, err
	}
	query := strings.ToLower(strings.TrimSpace(in.Q))
	status := strings.ToLower(strings.TrimSpace(in.Status))
	interest := strings.ToLower(strings.TrimSpace(in.Interest))
	tags := gamesListTags(in.Tags, in.Tag)
	mode := strings.ToLower(strings.TrimSpace(in.Mode))
	showDismissed := in.ShowDismissed || status == "dismissed"
	out := make([]GroupGameListItem, 0, len(items))
	for _, item := range items {
		if in.NeedsInfo {
			if item.SinglePlayerOnly || item.Cap.Value != nil {
				continue
			}
			if item.GroupStatus != nil && *item.GroupStatus == "dismissed" {
				continue
			}
			out = append(out, item)
			continue
		}
		if !in.IncludeSinglePlayer && item.SinglePlayerOnly {
			continue
		}
		if query != "" && !strings.Contains(strings.ToLower(item.Name), query) {
			continue
		}
		if !showDismissed && item.GroupStatus != nil && *item.GroupStatus == "dismissed" {
			continue
		}
		if status != "" && !matchesOptionalFilter(item.GroupStatus, status) {
			continue
		}
		if interest != "" && !matchesOptionalFilter(item.StandingInterest, interest) {
			continue
		}
		if (mode == "coop" || mode == "pvp") && !finderModeOK(item, mode) {
			continue
		}
		if !finderTagsOK(item, tags) {
			continue
		}
		out = append(out, item)
	}
	return &listGroupGamesOutput{Body: out}, nil
}

func gamesListTags(tagsCSV, alias string) []string {
	tags := splitCSV(tagsCSV)
	alias = strings.ToLower(strings.TrimSpace(alias))
	if alias == "" || containsCSV(tags, alias) {
		return tags
	}
	return append(tags, alias)
}

func (s *Server) getGroupGame(ctx context.Context, in *groupGameInput) (*groupGameDetailOutput, error) {
	user, _, _, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.requirePoolGame(ctx, in.ID, in.GameID); err != nil {
		return nil, err
	}
	row, err := s.q.GetGameMetadata(ctx, in.GameID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error404NotFound("game not found")
		}
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	if (s.igdb != nil || s.steamStore != nil) &&
		((!metadata.RecordHasDescriptionField(nullString(row.SourceIgdb)) &&
			!metadata.RecordHasDescriptionField(nullString(row.SourceSteamStore))) ||
			(!metadata.RecordHasCompanyFields(nullString(row.SourceIgdb)) &&
				!metadata.RecordHasCompanyFields(nullString(row.SourceSteamStore)))) {
		if enrichErr := s.enrichGames(ctx, []gendb.Game{row}, true); enrichErr == nil {
			if updated, getErr := s.q.GetGameMetadata(ctx, in.GameID); getErr == nil {
				row = updated
			}
		}
	}
	owners, err := s.groupOwners(ctx, in.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	manual, steamOwned, err := s.userOwnershipSets(ctx, user.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	corr, err := s.correctionForGame(ctx, in.GameID)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	detail := groupGameDetail(row, corr, owners[row.ID], steamOwned[row.ID] || manual[row.ID], manual[row.ID])
	items := []GroupGameListItem{detail.GroupGameListItem}
	if err := s.applyCuration(ctx, user.ID, in.ID, items); err != nil {
		return nil, err
	}
	detail.GroupGameListItem = items[0]
	return &groupGameDetailOutput{Body: detail}, nil
}

func (s *Server) refreshGameMetadata(ctx context.Context, in *refreshGameInput) (*groupGameDetailOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	groupID, err := s.q.FirstGroupSharingGame(ctx, gendb.FirstGroupSharingGameParams{UserID: user.ID, GameID: in.GameID, GameID_2: in.GameID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error404NotFound("game not found")
		}
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	row, err := s.q.GetGameMetadata(ctx, in.GameID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error404NotFound("game not found")
		}
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	if err := s.enrichGames(ctx, []gendb.Game{row}, true); err != nil {
		return nil, huma.Error502BadGateway("metadata refresh failed")
	}
	return s.getGroupGame(ctx, &groupGameInput{Session: in.Session, ID: groupID, GameID: in.GameID})
}

func (s *Server) enrichOwnedBatch(ctx context.Context, userID int64) {
	games, err := s.q.ListUnenrichedGamesOwnedByUser(ctx, gendb.ListUnenrichedGamesOwnedByUserParams{
		UserID: userID,
		Limit:  enrichBatchSize,
	})
	if err != nil {
		return
	}
	_ = s.enrichGames(ctx, games, false)
}

func (s *Server) enrichUnenrichedBatch(ctx context.Context) (int, error) {
	games, err := s.q.ListUnenrichedGames(ctx, enrichBatchSize)
	if err != nil {
		return 0, err
	}
	if err := s.enrichGames(ctx, games, false); err != nil {
		return 0, err
	}
	return len(games), nil
}

func (s *Server) refreshPreReleaseBatch(ctx context.Context) (int, int, error) {
	games, err := s.q.ListPreReleaseGames(ctx, stageRefreshBatch)
	if err != nil {
		return 0, 0, err
	}
	before := map[int64]string{}
	for _, g := range games {
		before[g.ID] = g.ReleaseStage
	}
	if err := s.enrichGames(ctx, games, true); err != nil {
		return 0, 0, err
	}
	transitions := 0
	for _, g := range games {
		updated, getErr := s.q.GetGameMetadata(ctx, g.ID)
		if getErr != nil {
			return 0, 0, getErr
		}
		if before[g.ID] != "" && updated.ReleaseStage != before[g.ID] {
			transitions++
		}
	}
	return len(games), transitions, nil
}

func (s *Server) enrichGames(ctx context.Context, games []gendb.Game, force bool) error {
	if len(games) == 0 {
		return nil
	}
	refs := make([]ports.GameRef, 0, len(games))
	for _, g := range games {
		if !force && g.EnrichmentStatus == "ok" {
			continue
		}
		ref := ports.GameRef{ID: g.ID, Name: g.Name}
		if g.SteamAppID.Valid {
			ref.SteamAppID = g.SteamAppID.Int64
		}
		if g.IgdbID.Valid {
			ref.IGDBID = g.IgdbID.Int64
		}
		refs = append(refs, ref)
	}
	if len(refs) == 0 {
		return nil
	}

	pcgw, pcgwErr := fetchSource(ctx, s.pcgw, refs)
	igdb, igdbErr := fetchSource(ctx, s.igdb, refs)
	steam, steamErr := fetchSource(ctx, s.steamStore, refs)
	if allEnabledSourcesFailed(s.igdb, igdbErr, s.steamStore, steamErr) {
		for _, ref := range refs {
			_ = s.q.MarkGameEnrichmentError(ctx, ref.ID)
		}
		if igdbErr != nil && s.igdb != nil {
			return igdbErr
		}
		return steamErr
	}

	nowStr := s.now().UTC().Format(time.RFC3339)
	byID := map[int64]gendb.Game{}
	for _, g := range games {
		byID[g.ID] = g
	}
	for _, ref := range refs {
		prev := byID[ref.ID]
		pcgwRaw := prev.SourcePcgamingwiki
		pcgwRec := metadata.ParseRecord(nullString(prev.SourcePcgamingwiki))
		if s.pcgw != nil && pcgwErr == nil {
			pcgwRec = pcgw[ref.ID]
			pcgwRaw = sql.NullString{String: metadata.EncodeRecord(pcgwRec), Valid: true}
		}
		igdbRec := igdb[ref.ID]
		steamRec := steam[ref.ID]
		if igdbErr != nil {
			igdbRec = metadata.ParseRecord(nullString(prev.SourceIgdb))
		}
		if steamErr != nil {
			steamRec = metadata.ParseRecord(nullString(prev.SourceSteamStore))
		}
		resolved := metadata.Resolve(pcgwRec, igdbRec, steamRec)
		stage := resolved.ReleaseStage
		if stage == "" {
			stage = "released"
		}
		stageChanged := prev.StageChangedAt
		if prev.ReleaseStage != "" && prev.EnrichmentStatus == "ok" && prev.ReleaseStage != stage {
			stageChanged = sql.NullString{String: nowStr, Valid: true}
			if err := s.q.InsertStageTransition(ctx, gendb.InsertStageTransitionParams{
				GameID:    ref.ID,
				FromStage: prev.ReleaseStage,
				ToStage:   stage,
				ChangedAt: nowStr,
			}); err != nil {
				return err
			}
		} else if !stageChanged.Valid {
			stageChanged = sql.NullString{String: nowStr, Valid: true}
		}
		var igdbID sql.NullInt64
		if igdbRec.IGDBID > 0 {
			igdbID = sql.NullInt64{Int64: igdbRec.IGDBID, Valid: true}
		} else {
			igdbID = prev.IgdbID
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
		}
		status := "ok"
		if sourceFailed(s.igdb, igdbErr) || sourceFailed(s.steamStore, steamErr) {
			status = "error"
		}
		if err := s.q.SaveGameEnrichment(ctx, gendb.SaveGameEnrichmentParams{
			IgdbID:             igdbID,
			CoverUrl:           cover,
			ReleaseStage:       stage,
			ReleaseDate:        releaseDate,
			StageChangedAt:     stageChanged,
			IsSinglePlayerOnly: single,
			EnrichmentStatus:   status,
			EnrichedAt:         sql.NullString{String: nowStr, Valid: true},
			SourcePcgamingwiki: pcgwRaw,
			SourceIgdb:         sql.NullString{String: metadata.EncodeRecord(igdbRec), Valid: true},
			SourceSteamStore:   sql.NullString{String: metadata.EncodeRecord(steamRec), Valid: true},
			ID:                 ref.ID,
		}); err != nil {
			return err
		}
	}
	return nil
}

func allEnabledSourcesFailed(igdb ports.MetadataSource, igdbErr error, steam ports.MetadataSource, steamErr error) bool {
	enabled := 0
	failed := 0
	for _, item := range []struct {
		src ports.MetadataSource
		err error
	}{{igdb, igdbErr}, {steam, steamErr}} {
		if item.src == nil {
			continue
		}
		enabled++
		if item.err != nil {
			failed++
		}
	}
	return enabled > 0 && failed == enabled
}

func sourceFailed(src ports.MetadataSource, err error) bool {
	return src != nil && err != nil
}

func fetchSource(ctx context.Context, src ports.MetadataSource, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	if src == nil {
		return nil, errSourceDisabled
	}
	got, err := src.Fetch(ctx, games)
	if err != nil {
		return map[int64]ports.SourceRecord{}, err
	}
	if got == nil {
		return map[int64]ports.SourceRecord{}, nil
	}
	return got, nil
}

func (s *Server) refreshDueSteamAccounts(ctx context.Context) (int, error) {
	if s.steam == nil {
		return 0, nil
	}
	cutoff := s.now().UTC().Add(-steamRefreshAge).Format(time.RFC3339)
	rows, err := s.q.ListSteamAccountsDueForRefresh(ctx, gendb.ListSteamAccountsDueForRefreshParams{
		LastSyncedAt: sql.NullString{String: cutoff, Valid: true},
		Limit:        steamRefreshBatch,
	})
	if err != nil {
		return 0, err
	}
	refreshed := 0
	for _, acct := range rows {
		lib, syncErr := s.steam.GetOwnedGames(ctx, acct.ExternalID)
		if syncErr != nil {
			_ = s.q.UpdatePlatformAccountSyncStatus(ctx, gendb.UpdatePlatformAccountSyncStatusParams{
				LastSyncStatus: "error",
				UserID:         acct.UserID,
				Provider:       providerSteam,
			})
			continue
		}
		tx, txErr := s.db.BeginTx(ctx, nil)
		if txErr != nil {
			return refreshed, txErr
		}
		q := s.q.WithTx(tx)
		nowStr := s.now().UTC().Format(time.RFC3339)
		if _, persistErr := persistSteamSyncTx(ctx, q, acct.UserID, acct.ExternalID, acct.DisplayName, nowStr, lib); persistErr != nil {
			_ = tx.Rollback()
			return refreshed, persistErr
		}
		if err := tx.Commit(); err != nil {
			return refreshed, err
		}
		s.enrichOwnedBatch(ctx, acct.UserID)
		refreshed++
	}
	return refreshed, nil
}

func (s *Server) groupOwners(ctx context.Context, groupID int64) (map[int64][]GameOwnerBody, error) {
	rows, err := s.q.ListGroupGameOwners(ctx, groupID)
	if err != nil {
		return nil, err
	}
	out := map[int64][]GameOwnerBody{}
	for _, row := range rows {
		out[row.GameID] = append(out[row.GameID], GameOwnerBody{UserID: row.UserID, DisplayName: row.DisplayName})
	}
	return out, nil
}

func (s *Server) userOwnershipSets(ctx context.Context, userID int64) (map[int64]bool, map[int64]bool, error) {
	rows, err := s.q.ListGamesWithUserOwnership(ctx, gendb.ListGamesWithUserOwnershipParams{UserID: userID, UserID_2: userID})
	if err != nil {
		return nil, nil, err
	}
	manual := map[int64]bool{}
	steamOwned := map[int64]bool{}
	for _, row := range rows {
		if row.ManualOwned != 0 {
			manual[row.ID] = true
		}
		if row.SteamOwned != 0 {
			steamOwned[row.ID] = true
		}
	}
	return manual, steamOwned, nil
}

func groupGameDetail(row gendb.Game, corr *gendb.GetMetadataCorrectionRow, owners []GameOwnerBody, ownedByMe, manual bool) GroupGameDetailBody {
	resolved := resolveGame(row, corr)
	return GroupGameDetailBody{
		GroupGameListItem: groupGameFromRow(row, corr, owners, ownedByMe, manual),
		Description:       resolved.Description,
		Developer:         resolved.Developer,
		Publisher:         resolved.Publisher,
		Sources: []SourceBreakdownBody{
			{Source: metadata.SourcePCGamingWiki, Record: metadata.ParseRecord(nullString(row.SourcePcgamingwiki))},
			{Source: metadata.SourceIGDB, Record: metadata.ParseRecord(nullString(row.SourceIgdb))},
			{Source: metadata.SourceSteamStore, Record: metadata.ParseRecord(nullString(row.SourceSteamStore))},
		},
		Attribution: map[string]string{
			"cap":                   resolved.DisplayCapSource,
			"modes":                 resolved.ModesSource,
			"coverUrl":              resolved.CoverSource,
			"description":           resolved.DescriptionSource,
			"developer":             resolved.DeveloperSource,
			"publisher":             resolved.PublisherSource,
			"tags":                  resolved.TagsSource,
			"releaseStage":          resolved.ReleaseStageSource,
			"releaseDate":           resolved.ReleaseDateSource,
			"freeToPlay":            resolved.FreeToPlaySource,
			"singleCopyFriendsPass": friendsPassSource(corr),
			"multiplayerViaMod":     modSource(corr),
		},
		Correction: correctionBodyFromRow(corr),
	}
}

func groupGameFromRow(row gendb.Game, corr *gendb.GetMetadataCorrectionRow, owners []GameOwnerBody, ownedByMe, manual bool) GroupGameListItem {
	if owners == nil {
		owners = []GameOwnerBody{}
	}
	resolved := resolveGame(row, corr)
	item := GroupGameListItem{
		ID:                    row.ID,
		Name:                  row.Name,
		CoverURL:              resolved.CoverURL,
		ReleaseStage:          resolved.ReleaseStage,
		Tags:                  resolved.Tags,
		Owners:                owners,
		OwnerCount:            len(owners),
		SinglePlayerOnly:      resolved.SinglePlayerOnly,
		FreeToPlay:            resolved.FreeToPlay,
		SingleCopyFriendsPass: resolved.SingleCopyFriendsPass,
		MultiplayerViaMod:     resolved.MultiplayerViaMod,
		ModNote:               resolved.ModNote,
		Cap: GameCapBody{
			Value:  resolved.DisplayCap,
			Source: resolved.DisplayCapSource,
			Kind:   resolved.DisplayCapKind,
		},
		Modes:            resolved.Modes,
		ModesSource:      resolved.ModesSource,
		EnrichmentStatus: row.EnrichmentStatus,
		OwnedByMe:        ownedByMe,
		ManualOwnedByMe:  manual,
		coopCap:          resolved.OnlineCoopMax,
		onlineCap:        resolved.OnlineMax,
		lanCap:           resolved.LanMax,
		localCap:         resolved.LocalMax,
		coopCapSource:    resolved.OnlineCoopSource,
		onlineCapSource:  resolved.OnlineMaxSource,
		lanCapSource:     resolved.LanMaxSource,
		localCapSource:   resolved.LocalMaxSource,
	}
	if item.CoverURL == "" {
		item.CoverURL = row.CoverUrl
	}
	if item.ReleaseStage == "" {
		item.ReleaseStage = row.ReleaseStage
	}
	if item.Tags == nil {
		item.Tags = []string{}
	}
	if item.Modes == nil {
		item.Modes = []string{}
	}
	if item.CustomTags == nil {
		item.CustomTags = []string{}
	}
	if row.SteamAppID.Valid {
		v := row.SteamAppID.Int64
		item.SteamAppID = &v
	}
	if row.ReleaseDate.Valid && row.ReleaseDate.String != "" {
		v := row.ReleaseDate.String
		item.ReleaseDate = &v
	} else if resolved.ReleaseDate != "" {
		v := resolved.ReleaseDate
		item.ReleaseDate = &v
	}
	return item
}

func resolveGame(row gendb.Game, corr *gendb.GetMetadataCorrectionRow) metadata.Resolved {
	return metadata.ApplyCorrection(metadata.Resolve(
		metadata.ParseRecord(nullString(row.SourcePcgamingwiki)),
		metadata.ParseRecord(nullString(row.SourceIgdb)),
		metadata.ParseRecord(nullString(row.SourceSteamStore)),
	), correctionFromRow(corr))
}

func nullString(v sql.NullString) string {
	if v.Valid {
		return v.String
	}
	return ""
}

func friendsPassSource(corr *gendb.GetMetadataCorrectionRow) string {
	if corr != nil && corr.SingleCopyFriendsPass.Valid {
		return metadata.SourceMetadataCorrection
	}
	return ""
}

func modSource(corr *gendb.GetMetadataCorrectionRow) string {
	if corr != nil && corr.MultiplayerViaMod.Valid {
		return metadata.SourceMetadataCorrection
	}
	return ""
}
