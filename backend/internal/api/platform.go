package api

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/url"
	"time"

	"github.com/danielgtaylor/huma/v2"

	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/steamaccount"
)

const (
	providerSteam        = "steam"
	sourceSteam          = "steam"
	sourceManual         = "manual"
	steamStateCookieName = "groop_steam_state"
	steamStateTTL        = 10 * time.Minute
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
	returnBase := s.cfg.SteamReturnURL
	if returnBase == "" {
		returnBase = "http://localhost:3000/api/platform/steam/callback"
	}
	returnURL, err := url.Parse(returnBase)
	if err != nil || returnURL.Scheme == "" || returnURL.Host == "" {
		return nil, huma.Error500InternalServerError("invalid STEAM_RETURN_URL")
	}
	started, err := s.steamLib.StartOpenID(returnURL.String())
	if err != nil {
		return nil, mapSteamError(err, "Steam connect failed")
	}
	return &RedirectOutput{
		Location:  started.RedirectURL,
		SetCookie: []http.Cookie{steamStateCookie(started.State, s.secure)},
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
	if _, err := s.steamLib.FinishOpenID(ctx, user.ID, user.Email, in.State, in.StateCookie.Value, in.rawQuery); err != nil {
		return nil, mapSteamError(err, "Steam link failed")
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
	acct, err := s.steamLib.ConnectDEV(ctx, user.ID, user.Email)
	if err != nil {
		return nil, mapSteamError(err, "Steam link failed")
	}
	return &platformAccountOutput{Body: platformAccountFromModule(acct)}, nil
}

func (s *Server) syncSteam(ctx context.Context, in *sessionInput) (*platformAccountOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	if s.steam == nil {
		return nil, huma.Error503ServiceUnavailable("Steam integration is not configured")
	}
	acct, err := s.steamLib.Sync(ctx, user.ID)
	if err != nil {
		return nil, mapSteamError(err, "Steam sync failed")
	}
	return &platformAccountOutput{Body: platformAccountFromModule(acct)}, nil
}

func (s *Server) unlinkPlatformAccount(ctx context.Context, in *platformProviderInput) (*emptyOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	if in.Provider != providerSteam {
		return nil, huma.Error404NotFound("unknown platform provider")
	}
	if err := s.steamLib.Unlink(ctx, user.ID); err != nil {
		if errors.Is(err, steamaccount.ErrInProgress) {
			return nil, huma.Error429TooManyRequests("Steam sync is already in progress")
		}
		return nil, mapSteamError(err, "unlink failed")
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
	if t := steamaccount.NextSyncAt(acct.LastSyncedAt, acct.LastSyncStatus); t != nil {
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

func platformAccountFromModule(acct steamaccount.Account) PlatformAccountBody {
	return PlatformAccountBody{
		Provider:        acct.Provider,
		ExternalID:      acct.ExternalID,
		DisplayName:     acct.DisplayName,
		LastSyncedAt:    acct.LastSyncedAt,
		LastSyncStatus:  acct.LastSyncStatus,
		PrivacyWarning:  acct.PrivacyWarning,
		SyncedGameCount: acct.SyncedGameCount,
		NextSyncAt:      acct.NextSyncAt,
	}
}

func mapSteamError(err error, persistMsg string) error {
	switch {
	case errors.Is(err, steamaccount.ErrNotConfigured):
		return huma.Error503ServiceUnavailable("Steam integration is not configured")
	case errors.Is(err, steamaccount.ErrInvalidState):
		return huma.Error400BadRequest("invalid steam state")
	case errors.Is(err, steamaccount.ErrCancelled):
		return huma.Error400BadRequest("Steam linking cancelled")
	case errors.Is(err, steamaccount.ErrOpenID):
		return huma.Error502BadGateway("Steam verification failed")
	case errors.Is(err, steamaccount.ErrAlreadyLinked):
		return huma.Error409Conflict("Steam Platform Account is already linked to another User")
	case errors.Is(err, steamaccount.ErrNotConnected):
		return huma.Error404NotFound("Steam Platform Account is not connected")
	case errors.Is(err, steamaccount.ErrCooldown):
		return huma.Error429TooManyRequests("Steam sync is on a 10-minute cooldown")
	case errors.Is(err, steamaccount.ErrInProgress):
		return huma.Error429TooManyRequests("Steam sync is already in progress")
	case errors.Is(err, steamaccount.ErrLibraryFetch):
		return huma.Error502BadGateway("Steam library sync failed")
	case errors.Is(err, steamaccount.ErrAccountChanged):
		return huma.Error409Conflict("Steam Platform Account changed during sync")
	case errors.Is(err, steamaccount.ErrPersist):
		return huma.Error500InternalServerError(persistMsg)
	default:
		return huma.Error500InternalServerError(persistMsg)
	}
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
