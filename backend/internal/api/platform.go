package api

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/url"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/dev"
	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const (
	providerSteam        = "steam"
	sourceSteam          = "steam"
	sourceManual         = "manual"
	steamStateCookieName = "groop_steam_state"
	steamStateTTL        = 10 * time.Minute
	steamSyncCooldown    = 10 * time.Minute
)

func (s *Server) registerPlatform(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "getPlatformStatus",
		Method:      http.MethodGet,
		Path:        "/api/platform",
		Summary:     "List connected Platform Accounts for the current User",
		Tags:        []string{"platform"},
	}, s.getPlatformStatus)

	huma.Register(api, huma.Operation{
		OperationID:   "steamConnectStart",
		Method:        http.MethodGet,
		Path:          "/api/platform/steam/start",
		Summary:       "Start connecting a Steam Platform Account via OpenID 2.0",
		Tags:          []string{"platform"},
		DefaultStatus: http.StatusFound,
	}, s.steamConnectStart)

	huma.Register(api, huma.Operation{
		OperationID:   "steamConnectCallback",
		Method:        http.MethodGet,
		Path:          "/api/platform/steam/callback",
		Summary:       "Finish connecting a Steam Platform Account via OpenID 2.0",
		Tags:          []string{"platform"},
		DefaultStatus: http.StatusFound,
	}, s.steamConnectCallback)

	huma.Register(api, huma.Operation{
		OperationID: "devConnectSteam",
		Method:      http.MethodPost,
		Path:        "/api/dev/steam/connect",
		Summary:     "Connect deterministic mock Steam Platform Account in DEV_MODE",
		Tags:        []string{"platform"},
	}, s.devConnectSteam)

	huma.Register(api, huma.Operation{
		OperationID: "syncSteam",
		Method:      http.MethodPost,
		Path:        "/api/platform/steam/sync",
		Summary:     "Sync owned Steam Games on demand with cooldown",
		Tags:        []string{"platform"},
	}, s.syncSteam)

	huma.Register(api, huma.Operation{
		OperationID:   "unlinkPlatformAccount",
		Method:        http.MethodDelete,
		Path:          "/api/platform/{provider}",
		Summary:       "Unlink a Platform Account while preserving manual Ownership",
		Tags:          []string{"platform"},
		DefaultStatus: http.StatusNoContent,
	}, s.unlinkPlatformAccount)

	huma.Register(api, huma.Operation{
		OperationID: "listUserOwnership",
		Method:      http.MethodGet,
		Path:        "/api/me/ownership",
		Summary:     "List known Games with the current User's Ownership sources",
		Tags:        []string{"ownership"},
	}, s.listUserOwnership)

	huma.Register(api, huma.Operation{
		OperationID: "addManualOwnership",
		Method:      http.MethodPut,
		Path:        "/api/me/ownership/{gameId}",
		Summary:     "Mark manual Ownership on a known Game",
		Tags:        []string{"ownership"},
	}, s.addManualOwnership)

	huma.Register(api, huma.Operation{
		OperationID:   "removeManualOwnership",
		Method:        http.MethodDelete,
		Path:          "/api/me/ownership/{gameId}",
		Summary:       "Remove manual Ownership from a known Game",
		Tags:          []string{"ownership"},
		DefaultStatus: http.StatusNoContent,
	}, s.removeManualOwnership)
}

// PlatformAccountBody is a connected Platform Account and its sync state.
type PlatformAccountBody struct {
	Provider        string  `json:"provider"`
	ExternalID      string  `json:"externalId"`
	DisplayName     string  `json:"displayName"`
	LastSyncedAt    *string `json:"lastSyncedAt,omitempty"`
	LastSyncStatus  string  `json:"lastSyncStatus"`
	PrivacyWarning  bool    `json:"privacyWarning"`
	SyncedGameCount int64   `json:"syncedGameCount"`
	NextSyncAt      *string `json:"nextSyncAt,omitempty"`
}

// PlatformStatusBody reports connected Platform Accounts and Steam availability.
type PlatformStatusBody struct {
	SteamConfigured bool                  `json:"steamConfigured"`
	Accounts        []PlatformAccountBody `json:"accounts"`
}

type platformStatusOutput struct {
	Body PlatformStatusBody
}

type platformAccountOutput struct {
	Body PlatformAccountBody
}

// UserGameOwnershipItem is a known Game and the current User's Ownership sources.
type UserGameOwnershipItem struct {
	GameID          int64    `json:"gameId"`
	SteamAppID      *int64   `json:"steamAppId,omitempty"`
	Name            string   `json:"name"`
	Sources         []string `json:"sources"`
	PlaytimeMinutes int64    `json:"playtimeMinutes"`
}

type listOwnershipOutput struct {
	Body []UserGameOwnershipItem
}

type ownershipItemOutput struct {
	Body UserGameOwnershipItem
}

// SteamCallbackInput captures the OpenID 2.0 callback query and CSRF cookie.
type SteamCallbackInput struct {
	Session     http.Cookie `cookie:"groop_session"`
	StateCookie http.Cookie `cookie:"groop_steam_state"`
	State       string      `query:"state"`
	rawQuery    url.Values
}

// Resolve captures all OpenID 2.0 query parameters for check_authentication.
func (in *SteamCallbackInput) Resolve(ctx huma.Context) []error {
	u := ctx.URL()
	in.rawQuery = u.Query()
	return nil
}

type platformProviderInput struct {
	Session  http.Cookie `cookie:"groop_session"`
	Provider string      `path:"provider"`
}

type ownershipGameInput struct {
	Session http.Cookie `cookie:"groop_session"`
	GameID  int64       `path:"gameId"`
}

func (s *Server) steamConfigured() bool {
	if s.steam == nil {
		return false
	}
	return s.cfg.DevMode || s.cfg.SteamReturnURL != ""
}

func (s *Server) getPlatformStatus(ctx context.Context, in *sessionInput) (*platformStatusOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	rows, err := s.q.ListPlatformAccountsByUser(ctx, user.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("platform lookup failed")
	}
	accounts := make([]PlatformAccountBody, 0, len(rows))
	for _, row := range rows {
		accounts = append(accounts, platformAccountFromListRow(row))
	}
	return &platformStatusOutput{Body: PlatformStatusBody{
		SteamConfigured: s.steamConfigured(),
		Accounts:        accounts,
	}}, nil
}

func (s *Server) steamConnectStart(ctx context.Context, in *sessionInput) (*RedirectOutput, error) {
	if _, err := s.userFromCookie(ctx, in.Session.Value); err != nil {
		return nil, err
	}
	if !s.steamConfigured() {
		return nil, huma.Error503ServiceUnavailable("Steam integration is not configured")
	}
	state, err := randomState()
	if err != nil {
		return nil, huma.Error500InternalServerError("Steam connect failed")
	}
	returnBase := s.cfg.SteamReturnURL
	if returnBase == "" {
		returnBase = "http://localhost:3000/api/platform/steam/callback"
	}
	returnURL, err := url.Parse(returnBase)
	if err != nil || returnURL.Scheme == "" || returnURL.Host == "" {
		return nil, huma.Error500InternalServerError("invalid STEAM_RETURN_URL")
	}
	q := returnURL.Query()
	q.Set("state", state)
	returnURL.RawQuery = q.Encode()
	realm := returnURL.Scheme + "://" + returnURL.Host

	dest, err := s.steam.AuthorizationURL(returnURL.String(), realm)
	if err != nil {
		return nil, huma.Error500InternalServerError("Steam connect failed")
	}
	return &RedirectOutput{
		Location:  dest,
		SetCookie: []http.Cookie{steamStateCookie(state, s.secure)},
	}, nil
}

func (s *Server) steamConnectCallback(ctx context.Context, in *SteamCallbackInput) (*RedirectOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	if !s.steamConfigured() {
		return nil, huma.Error503ServiceUnavailable("Steam integration is not configured")
	}
	if !stateOK(in.State, in.StateCookie.Value) {
		return nil, huma.Error400BadRequest("invalid steam state")
	}
	if !steamReturnToStateOK(in.rawQuery.Get("openid.return_to"), in.State, s.cfg.DevMode) {
		return nil, huma.Error400BadRequest("invalid steam state")
	}
	if in.rawQuery.Get("openid.mode") != "id_res" {
		return nil, huma.Error400BadRequest("Steam linking cancelled")
	}
	steamID, err := s.steam.VerifyOpenID(ctx, in.rawQuery)
	if err != nil {
		return nil, huma.Error502BadGateway("Steam verification failed")
	}
	displayName := steamID
	if s.cfg.DevMode && steamID == dev.DevSteamSessionSentinel {
		steamID, displayName = dev.SteamAccountForEmail(user.Email)
	}
	if _, err := s.connectAndSyncSteam(ctx, user.ID, steamID, displayName, true); err != nil {
		return nil, err
	}
	return &RedirectOutput{
		Location:  "/?view=settings",
		SetCookie: []http.Cookie{clearSteamStateCookie(s.secure)},
	}, nil
}

func (s *Server) devConnectSteam(ctx context.Context, in *sessionInput) (*platformAccountOutput, error) {
	if !s.cfg.DevMode {
		return nil, huma.Error404NotFound("not found")
	}
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	if s.steam == nil {
		return nil, huma.Error503ServiceUnavailable("Steam integration is not configured")
	}
	steamID, displayName := dev.SteamAccountForEmail(user.Email)
	acct, err := s.connectAndSyncSteam(ctx, user.ID, steamID, displayName, false)
	if err != nil {
		return nil, err
	}
	return &platformAccountOutput{Body: acct}, nil
}

func (s *Server) syncSteam(ctx context.Context, in *sessionInput) (*platformAccountOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	if s.steam == nil {
		return nil, huma.Error503ServiceUnavailable("Steam integration is not configured")
	}
	acct, err := s.q.GetPlatformAccount(ctx, gendb.GetPlatformAccountParams{
		UserID:   user.ID,
		Provider: providerSteam,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error404NotFound("Steam Platform Account is not connected")
		}
		return nil, huma.Error500InternalServerError("platform lookup failed")
	}

	now := s.now().UTC()
	if nextAt := nextSteamSyncAt(acct.LastSyncedAt, acct.LastSyncStatus); nextAt != nil && now.Before(*nextAt) {
		return nil, huma.Error429TooManyRequests("Steam sync is on a 10-minute cooldown")
	}

	if _, loaded := s.steamSyncing.LoadOrStore(user.ID, struct{}{}); loaded {
		return nil, huma.Error429TooManyRequests("Steam sync is already in progress")
	}
	defer s.steamSyncing.Delete(user.ID)

	lib, syncErr := s.steam.GetOwnedGames(ctx, acct.ExternalID)
	if syncErr != nil {
		_ = s.q.UpdatePlatformAccountSyncStatus(ctx, gendb.UpdatePlatformAccountSyncStatusParams{
			LastSyncStatus: "error",
			UserID:         user.ID,
			Provider:       providerSteam,
		})
		return nil, huma.Error502BadGateway("Steam library sync failed")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, huma.Error500InternalServerError("Steam sync failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	cur, err := q.GetPlatformAccount(ctx, gendb.GetPlatformAccountParams{
		UserID:   user.ID,
		Provider: providerSteam,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error404NotFound("Steam Platform Account is not connected")
		}
		return nil, huma.Error500InternalServerError("Steam sync failed")
	}
	if cur.ExternalID != acct.ExternalID {
		return nil, huma.Error409Conflict("Steam Platform Account changed during sync")
	}

	nowStr := s.now().UTC().Format(time.RFC3339)
	body, err := persistSteamSyncTx(ctx, q, user.ID, cur.ExternalID, cur.DisplayName, nowStr, lib)
	if err != nil {
		return nil, huma.Error500InternalServerError("Steam sync failed")
	}
	if err := tx.Commit(); err != nil {
		return nil, huma.Error500InternalServerError("Steam sync failed")
	}
	s.enrichOwnedBatch(ctx, user.ID)
	return &platformAccountOutput{Body: body}, nil
}

func (s *Server) connectAndSyncSteam(ctx context.Context, userID int64, steamID, displayName string, keepLinkOnSyncErr bool) (PlatformAccountBody, error) {
	existingByExt, err := s.q.GetPlatformAccountByExternalID(ctx, gendb.GetPlatformAccountByExternalIDParams{
		Provider:   providerSteam,
		ExternalID: steamID,
	})
	if err == nil && existingByExt.UserID != userID {
		return PlatformAccountBody{}, huma.Error409Conflict("Steam Platform Account is already linked to another User")
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return PlatformAccountBody{}, huma.Error500InternalServerError("Steam link failed")
	}

	if _, loaded := s.steamSyncing.LoadOrStore(userID, struct{}{}); loaded {
		return PlatformAccountBody{}, huma.Error429TooManyRequests("Steam sync is already in progress")
	}
	defer s.steamSyncing.Delete(userID)

	lib, syncErr := s.steam.GetOwnedGames(ctx, steamID)
	if syncErr != nil && !keepLinkOnSyncErr {
		return PlatformAccountBody{}, huma.Error502BadGateway("Steam library sync failed")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return PlatformAccountBody{}, huma.Error500InternalServerError("Steam link failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	byExt, err := q.GetPlatformAccountByExternalID(ctx, gendb.GetPlatformAccountByExternalIDParams{
		Provider:   providerSteam,
		ExternalID: steamID,
	})
	if err == nil && byExt.UserID != userID {
		return PlatformAccountBody{}, huma.Error409Conflict("Steam Platform Account is already linked to another User")
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return PlatformAccountBody{}, huma.Error500InternalServerError("Steam link failed")
	}

	prev, prevErr := q.GetPlatformAccount(ctx, gendb.GetPlatformAccountParams{
		UserID:   userID,
		Provider: providerSteam,
	})
	if prevErr != nil && !errors.Is(prevErr, sql.ErrNoRows) {
		return PlatformAccountBody{}, huma.Error500InternalServerError("Steam link failed")
	}
	if prevErr == nil && prev.ExternalID != steamID {
		if delErr := q.DeleteUserOwnershipBySource(ctx, gendb.DeleteUserOwnershipBySourceParams{
			UserID: userID,
			Source: sourceSteam,
		}); delErr != nil {
			return PlatformAccountBody{}, huma.Error500InternalServerError("Steam link failed")
		}
	}

	if syncErr != nil {
		saved, upsertErr := q.UpsertPlatformAccount(ctx, gendb.UpsertPlatformAccountParams{
			UserID:         userID,
			Provider:       providerSteam,
			ExternalID:     steamID,
			DisplayName:    displayName,
			LastSyncStatus: "error",
		})
		if upsertErr != nil {
			return PlatformAccountBody{}, huma.Error500InternalServerError("Steam link failed")
		}
		count, countErr := q.CountUserOwnershipBySource(ctx, gendb.CountUserOwnershipBySourceParams{
			UserID: userID,
			Source: sourceSteam,
		})
		if countErr != nil {
			return PlatformAccountBody{}, huma.Error500InternalServerError("Steam link failed")
		}
		if err := tx.Commit(); err != nil {
			return PlatformAccountBody{}, huma.Error500InternalServerError("Steam link failed")
		}
		return platformAccountBodyFrom(saved, count), nil
	}

	nowStr := s.now().UTC().Format(time.RFC3339)
	body, err := persistSteamSyncTx(ctx, q, userID, steamID, displayName, nowStr, lib)
	if err != nil {
		return PlatformAccountBody{}, huma.Error500InternalServerError("Steam link failed")
	}
	if err := tx.Commit(); err != nil {
		return PlatformAccountBody{}, huma.Error500InternalServerError("Steam link failed")
	}
	s.enrichOwnedBatch(ctx, userID)
	return body, nil
}

func persistSteamSyncTx(ctx context.Context, q *gendb.Queries, userID int64, steamID, displayName, nowStr string, lib ports.SteamLibrary) (PlatformAccountBody, error) {
	status := "ok"
	var privacyFlag int64
	if lib.Private {
		status = "private"
		privacyFlag = 1
	} else {
		if err := q.DeleteUserOwnershipBySource(ctx, gendb.DeleteUserOwnershipBySourceParams{
			UserID: userID,
			Source: sourceSteam,
		}); err != nil {
			return PlatformAccountBody{}, err
		}
		for _, g := range lib.Games {
			game, err := q.UpsertSteamGame(ctx, gendb.UpsertSteamGameParams{
				SteamAppID: sql.NullInt64{Int64: g.AppID, Valid: true},
				Name:       g.Name,
			})
			if err != nil {
				return PlatformAccountBody{}, err
			}
			if err := q.UpsertUserGameOwnership(ctx, gendb.UpsertUserGameOwnershipParams{
				UserID:          userID,
				GameID:          game.ID,
				Source:          sourceSteam,
				PlaytimeMinutes: g.PlaytimeMinutes,
				SyncedAt:        nowStr,
			}); err != nil {
				return PlatformAccountBody{}, err
			}
		}
	}

	saved, err := q.UpsertPlatformAccount(ctx, gendb.UpsertPlatformAccountParams{
		UserID:         userID,
		Provider:       providerSteam,
		ExternalID:     steamID,
		DisplayName:    displayName,
		LastSyncedAt:   sql.NullString{String: nowStr, Valid: true},
		LastSyncStatus: status,
		PrivacyWarning: privacyFlag,
	})
	if err != nil {
		return PlatformAccountBody{}, err
	}
	count, err := q.CountUserOwnershipBySource(ctx, gendb.CountUserOwnershipBySourceParams{
		UserID: userID,
		Source: sourceSteam,
	})
	if err != nil {
		return PlatformAccountBody{}, err
	}
	return platformAccountBodyFrom(saved, count), nil
}

func (s *Server) unlinkPlatformAccount(ctx context.Context, in *platformProviderInput) (*emptyOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	if in.Provider != providerSteam {
		return nil, huma.Error404NotFound("unknown platform provider")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, huma.Error500InternalServerError("unlink failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	if err := q.DeleteUserOwnershipBySource(ctx, gendb.DeleteUserOwnershipBySourceParams{
		UserID: user.ID,
		Source: in.Provider,
	}); err != nil {
		return nil, huma.Error500InternalServerError("unlink failed")
	}
	if err := q.DeletePlatformAccount(ctx, gendb.DeletePlatformAccountParams{
		UserID:   user.ID,
		Provider: in.Provider,
	}); err != nil {
		return nil, huma.Error500InternalServerError("unlink failed")
	}
	if err := tx.Commit(); err != nil {
		return nil, huma.Error500InternalServerError("unlink failed")
	}
	return &emptyOutput{}, nil
}

func (s *Server) listUserOwnership(ctx context.Context, in *sessionInput) (*listOwnershipOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	rows, err := s.q.ListGamesWithUserOwnership(ctx, gendb.ListGamesWithUserOwnershipParams{
		UserID:   user.ID,
		UserID_2: user.ID,
	})
	if err != nil {
		return nil, huma.Error500InternalServerError("ownership lookup failed")
	}
	out := make([]UserGameOwnershipItem, 0, len(rows))
	for _, row := range rows {
		out = append(out, ownershipItemFrom(row.ID, row.SteamAppID, row.Name, row.SteamOwned != 0, row.ManualOwned != 0, row.PlaytimeMinutes))
	}
	return &listOwnershipOutput{Body: out}, nil
}

func (s *Server) addManualOwnership(ctx context.Context, in *ownershipGameInput) (*ownershipItemOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	if _, err := s.q.GetGame(ctx, in.GameID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error404NotFound("game not found")
		}
		return nil, huma.Error500InternalServerError("ownership update failed")
	}
	nowStr := s.now().UTC().Format(time.RFC3339)
	if err := s.q.UpsertUserGameOwnership(ctx, gendb.UpsertUserGameOwnershipParams{
		UserID:          user.ID,
		GameID:          in.GameID,
		Source:          sourceManual,
		PlaytimeMinutes: 0,
		SyncedAt:        nowStr,
	}); err != nil {
		return nil, huma.Error500InternalServerError("ownership update failed")
	}
	row, err := s.q.GetGameWithUserOwnership(ctx, gendb.GetGameWithUserOwnershipParams{
		UserID:   user.ID,
		UserID_2: user.ID,
		ID:       in.GameID,
	})
	if err != nil {
		return nil, huma.Error500InternalServerError("ownership update failed")
	}
	return &ownershipItemOutput{
		Body: ownershipItemFrom(row.ID, row.SteamAppID, row.Name, row.SteamOwned != 0, row.ManualOwned != 0, row.PlaytimeMinutes),
	}, nil
}

func (s *Server) removeManualOwnership(ctx context.Context, in *ownershipGameInput) (*emptyOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	if _, err := s.q.GetGame(ctx, in.GameID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error404NotFound("game not found")
		}
		return nil, huma.Error500InternalServerError("ownership update failed")
	}
	if err := s.q.DeleteUserGameOwnership(ctx, gendb.DeleteUserGameOwnershipParams{
		UserID: user.ID,
		GameID: in.GameID,
		Source: sourceManual,
	}); err != nil {
		return nil, huma.Error500InternalServerError("ownership update failed")
	}
	return &emptyOutput{}, nil
}

func platformAccountFromListRow(row gendb.ListPlatformAccountsByUserRow) PlatformAccountBody {
	return platformAccountBodyFrom(gendb.PlatformAccount{
		UserID:         row.UserID,
		Provider:       row.Provider,
		ExternalID:     row.ExternalID,
		DisplayName:    row.DisplayName,
		LastSyncedAt:   row.LastSyncedAt,
		LastSyncStatus: row.LastSyncStatus,
		PrivacyWarning: row.PrivacyWarning,
	}, row.SyncedGameCount)
}

func platformAccountBodyFrom(acct gendb.PlatformAccount, syncedCount int64) PlatformAccountBody {
	var lastSynced *string
	if acct.LastSyncedAt.Valid && acct.LastSyncedAt.String != "" {
		v := acct.LastSyncedAt.String
		lastSynced = &v
	}
	var nextSync *string
	if t := nextSteamSyncAt(acct.LastSyncedAt, acct.LastSyncStatus); t != nil {
		v := t.Format(time.RFC3339)
		nextSync = &v
	}
	return PlatformAccountBody{
		Provider:        acct.Provider,
		ExternalID:      acct.ExternalID,
		DisplayName:     acct.DisplayName,
		LastSyncedAt:    lastSynced,
		LastSyncStatus:  acct.LastSyncStatus,
		PrivacyWarning:  acct.PrivacyWarning != 0,
		SyncedGameCount: syncedCount,
		NextSyncAt:      nextSync,
	}
}

func nextSteamSyncAt(lastSynced sql.NullString, status string) *time.Time {
	if !lastSynced.Valid || lastSynced.String == "" || status == "error" {
		return nil
	}
	t, err := time.Parse(time.RFC3339, lastSynced.String)
	if err != nil {
		return nil
	}
	next := t.Add(steamSyncCooldown).UTC()
	return &next
}

func ownershipItemFrom(id int64, steamAppID sql.NullInt64, name string, steamOwned, manualOwned bool, playtime int64) UserGameOwnershipItem {
	var appID *int64
	if steamAppID.Valid {
		v := steamAppID.Int64
		appID = &v
	}
	sources := make([]string, 0, 2)
	if steamOwned {
		sources = append(sources, sourceSteam)
	}
	if manualOwned {
		sources = append(sources, sourceManual)
	}
	return UserGameOwnershipItem{
		GameID:          id,
		SteamAppID:      appID,
		Name:            name,
		Sources:         sources,
		PlaytimeMinutes: playtime,
	}
}

func steamReturnToStateOK(rawReturnTo, wantState string, devMode bool) bool {
	if rawReturnTo == "" {
		return devMode
	}
	parsed, err := url.Parse(rawReturnTo)
	if err != nil {
		return false
	}
	return stateOK(parsed.Query().Get("state"), wantState)
}

func steamStateCookie(value string, secure bool) http.Cookie {
	return http.Cookie{
		Name:     steamStateCookieName,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   secure,
		MaxAge:   int(steamStateTTL.Seconds()),
	}
}

func clearSteamStateCookie(secure bool) http.Cookie {
	c := steamStateCookie("", secure)
	c.MaxAge = -1
	return c
}
