// Package api wires the Huma v2 HTTP API, auth handlers, and health checks.
package api

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/dev"
	"github.com/Verdant-Kernel/groop/backend/internal/adapters/live"
	"github.com/Verdant-Kernel/groop/backend/internal/auth"
	"github.com/Verdant-Kernel/groop/backend/internal/config"
	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
	"github.com/Verdant-Kernel/groop/backend/internal/steamaccount"
	"github.com/Verdant-Kernel/groop/backend/internal/web"
)

// Server holds dependencies for HTTP handlers.
type Server struct {
	cfg        config.Config
	db         *sql.DB
	q          *gendb.Queries
	login      map[string]ports.AuthProvider
	steam      ports.SteamProvider
	pcgw       ports.MetadataSource
	igdb       ports.MetadataSource
	discover   ports.GameDiscoverer
	steamStore ports.MetadataSource
	now        func() time.Time
	steamLib   *steamaccount.Module
	secure     bool
}

// Option configures optional Server dependencies.
type Option func(*Server)

// WithSteam sets the Steam OpenID and library provider.
func WithSteam(steam ports.SteamProvider) Option {
	return func(s *Server) {
		s.steam = steam
	}
}

// WithClock overrides the Server clock for deterministic tests.
func WithClock(now func() time.Time) Option {
	return func(s *Server) {
		if now != nil {
			s.now = now
		}
	}
}

// WithMetadata sets the PCGamingWiki, IGDB, and Steam Store metadata sources.
func WithMetadata(pcgw, igdb, steamStore ports.MetadataSource) Option {
	return func(s *Server) {
		s.pcgw = pcgw
		s.igdb = igdb
		s.steamStore = steamStore
	}
}

func newServer(cfg config.Config, sqlDB *sql.DB, login map[string]ports.AuthProvider, opts ...Option) *Server {
	var q *gendb.Queries
	if sqlDB != nil {
		q = gendb.New(sqlDB)
	}
	if login == nil {
		login = map[string]ports.AuthProvider{}
	}
	s := &Server{
		cfg:    cfg,
		db:     sqlDB,
		q:      q,
		login:  login,
		now:    time.Now,
		secure: !cfg.DevMode,
	}
	if cfg.DevMode {
		s.steam = dev.SteamProvider{}
		s.pcgw = dev.PCGWProvider{}
		igdb := dev.IGDBProvider{}
		s.igdb = igdb
		s.discover = igdb
		s.steamStore = dev.SteamStoreProvider{}
	} else {
		s.steamStore = live.NewSteamStore()
		if cfg.IGDBClientID != "" && cfg.IGDBClientSecret != "" {
			igdb := live.NewIGDB(cfg.IGDBClientID, cfg.IGDBClientSecret)
			s.igdb = igdb
			s.discover = igdb
		}
	}
	for _, opt := range opts {
		if opt != nil {
			opt(s)
		}
	}
	if sqlDB != nil {
		s.steamLib = steamaccount.New(sqlDB, s.steam, func(ctx context.Context, userID int64) error {
			s.enrichOwnedBatch(ctx, userID)
			return nil
		}, s.now, cfg.DevMode)
	}
	return s
}

// New builds the chi router and Huma API. db may be nil only for OpenAPI export.
func New(cfg config.Config, sqlDB *sql.DB, login map[string]ports.AuthProvider, opts ...Option) (http.Handler, huma.API) {
	s := newServer(cfg, sqlDB, login, opts...)

	router := chi.NewMux()
	router.Use(middleware.RequestID)
	router.Use(middleware.Recoverer)

	humaCfg := huma.DefaultConfig("Groop", "0.1.0")
	humaCfg.OpenAPIPath = "/openapi"
	humaCfg.DocsPath = "/docs"
	api := humachi.New(router, humaCfg)

	s.register(api)
	s.registerGroups(api)
	s.registerPlatform(api)
	s.registerGames(api)
	s.registerDiscover(api)
	s.registerPCGW(api)
	if cfg.DevMode && sqlDB != nil {
		if err := s.seedDevGroups(context.Background()); err != nil {
			panic(err)
		}
	}
	web.Mount(router)
	return router, api
}

func (s *Server) register(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "getHealth",
		Method:      http.MethodGet,
		Path:        "/api/health",
		Summary:     "Health check",
		Tags:        []string{"system"},
	}, s.health)

	huma.Register(api, huma.Operation{
		OperationID: "getMe",
		Method:      http.MethodGet,
		Path:        "/api/me",
		Summary:     "Current user",
		Tags:        []string{"auth"},
	}, s.me)

	huma.Register(api, huma.Operation{
		OperationID: "listLoginProviders",
		Method:      http.MethodGet,
		Path:        "/api/auth/providers",
		Summary:     "List configured login providers",
		Tags:        []string{"auth"},
	}, s.listLoginProviders)

	huma.Register(api, huma.Operation{
		OperationID:   "authStart",
		Method:        http.MethodGet,
		Path:          "/api/auth/{provider}/start",
		Summary:       "Start login with a named provider",
		Tags:          []string{"auth"},
		DefaultStatus: http.StatusFound,
	}, s.authStart)

	huma.Register(api, huma.Operation{
		OperationID:   "authLinkStart",
		Method:        http.MethodGet,
		Path:          "/api/auth/{provider}/link",
		Summary:       "Start linking an additional login provider to the current User",
		Tags:          []string{"auth"},
		DefaultStatus: http.StatusFound,
	}, s.authLinkStart)

	huma.Register(api, huma.Operation{
		OperationID:   "authCallback",
		Method:        http.MethodGet,
		Path:          "/api/auth/{provider}/callback",
		Summary:       "Finish login or provider linking with a named provider",
		Tags:          []string{"auth"},
		DefaultStatus: http.StatusFound,
	}, s.authCallback)

	huma.Register(api, huma.Operation{
		OperationID:   "logout",
		Method:        http.MethodPost,
		Path:          "/api/auth/logout",
		Summary:       "Sign out",
		Tags:          []string{"auth"},
		DefaultStatus: http.StatusNoContent,
	}, s.logout)

	huma.Register(api, huma.Operation{
		OperationID: "listDevUsers",
		Method:      http.MethodGet,
		Path:        "/api/dev/users",
		Summary:     "List development Users",
		Tags:        []string{"auth"},
	}, s.listDevUsers)

	huma.Register(api, huma.Operation{
		OperationID: "devLogin",
		Method:      http.MethodPost,
		Path:        "/api/dev/login",
		Summary:     "Development login",
		Tags:        []string{"auth"},
	}, s.devLogin)

	huma.Register(api, huma.Operation{
		OperationID: "internalSync",
		Method:      http.MethodPost,
		Path:        "/api/internal/sync",
		Summary:     "Run a bounded data sync",
		Tags:        []string{"internal"},
	}, s.internalSync)
}

// HealthOutput is the health-check response.
type HealthOutput struct {
	Body struct {
		Status string `json:"status" example:"ok" doc:"Service status"`
		DB     string `json:"db" example:"ok" doc:"SQLite connectivity"`
	}
}

func (s *Server) health(ctx context.Context, _ *struct{}) (*HealthOutput, error) {
	if s.q == nil {
		return nil, huma.Error503ServiceUnavailable("database unavailable")
	}
	if _, err := s.q.Ping(ctx); err != nil {
		return nil, huma.Error503ServiceUnavailable("database ping failed")
	}
	out := &HealthOutput{}
	out.Body.Status = "ok"
	out.Body.DB = "ok"
	return out, nil
}

// MeInput reads the session cookie.
type MeInput struct {
	Session http.Cookie `cookie:"groop_session"`
}

// UserBody is the public user representation.
type UserBody struct {
	ID          int64    `json:"id"`
	Email       string   `json:"email"`
	DisplayName string   `json:"displayName"`
	Providers   []string `json:"providers"`
}

// MeOutput is the current-user response.
type MeOutput struct {
	Body UserBody
}

func (s *Server) me(ctx context.Context, in *MeInput) (*MeOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	return &MeOutput{Body: user}, nil
}

// AuthStartInput selects a login provider.
type AuthStartInput struct {
	Provider string `path:"provider"`
}

// RedirectOutput is a browser redirect with cookies.
type RedirectOutput struct {
	Location  string        `header:"Location"`
	SetCookie []http.Cookie `header:"Set-Cookie"`
}

// LoginProvidersOutput lists named login providers that can start a session.
type LoginProvidersOutput struct {
	Body struct {
		Providers []string `json:"providers"`
	}
}

func (s *Server) listLoginProviders(_ context.Context, _ *struct{}) (*LoginProvidersOutput, error) {
	out := &LoginProvidersOutput{}
	out.Body.Providers = make([]string, 0, len(s.login))
	for name := range s.login {
		out.Body.Providers = append(out.Body.Providers, name)
	}
	sort.Strings(out.Body.Providers)
	return out, nil
}

func (s *Server) authStart(_ context.Context, in *AuthStartInput) (*RedirectOutput, error) {
	provider, ok := s.login[in.Provider]
	if !ok {
		return nil, huma.Error404NotFound("not found")
	}
	state, err := randomState()
	if err != nil {
		return nil, huma.Error500InternalServerError("login failed")
	}
	return &RedirectOutput{
		Location: provider.AuthorizationURL(state),
		SetCookie: []http.Cookie{
			auth.StateCookie(state, s.secure),
			auth.ClearLinkCookie(s.secure),
		},
	}, nil
}

// AuthLinkStartInput starts linking a provider onto the signed-in User.
type AuthLinkStartInput struct {
	Provider string      `path:"provider"`
	Session  http.Cookie `cookie:"groop_session"`
}

func (s *Server) authLinkStart(ctx context.Context, in *AuthLinkStartInput) (*RedirectOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	provider, ok := s.login[in.Provider]
	if !ok {
		return nil, huma.Error404NotFound("not found")
	}
	state, err := randomState()
	if err != nil {
		return nil, huma.Error500InternalServerError("link failed")
	}
	linkToken := auth.SignLink(auth.LinkClaims{
		UserID:   user.ID,
		Provider: in.Provider,
		State:    state,
	}, s.cfg.SessionSecret)
	return &RedirectOutput{
		Location: provider.AuthorizationURL(state),
		SetCookie: []http.Cookie{
			auth.StateCookie(state, s.secure),
			auth.LinkCookie(linkToken, s.secure),
		},
	}, nil
}

// AuthCallbackInput completes a provider login or explicit link.
type AuthCallbackInput struct {
	Provider    string      `path:"provider"`
	Code        string      `query:"code"`
	State       string      `query:"state"`
	Error       string      `query:"error"`
	StateCookie http.Cookie `cookie:"groop_oauth_state"`
	LinkCookie  http.Cookie `cookie:"groop_oauth_link"`
	Session     http.Cookie `cookie:"groop_session"`
}

func (s *Server) authCallback(ctx context.Context, in *AuthCallbackInput) (*RedirectOutput, error) {
	provider, ok := s.login[in.Provider]
	if !ok {
		return nil, huma.Error404NotFound("not found")
	}
	if in.LinkCookie.Value != "" {
		return s.completeLinkCallback(ctx, provider, in)
	}
	if in.Error != "" {
		return nil, huma.Error400BadRequest("login failed")
	}
	if in.Code == "" || !stateOK(in.State, in.StateCookie.Value) {
		return nil, huma.Error400BadRequest("invalid oauth state")
	}
	ident, err := provider.Exchange(ctx, in.Code)
	if err != nil {
		return nil, huma.Error502BadGateway("login failed")
	}
	ident.Provider = in.Provider
	user, err := s.ensureIdentity(ctx, ident)
	if err != nil {
		if errors.Is(err, errUnverifiedEmail) {
			return nil, huma.Error403Forbidden("verified email required")
		}
		if errors.Is(err, errForbidden) {
			return nil, huma.Error403Forbidden("email not allowed")
		}
		if errors.Is(err, errIdentityConflict) {
			return nil, huma.Error409Conflict("identity conflict")
		}
		return nil, huma.Error500InternalServerError("login failed")
	}
	return &RedirectOutput{
		Location: "/",
		SetCookie: []http.Cookie{
			auth.SessionCookie(auth.Sign(user.ID, s.cfg.SessionSecret), s.secure),
			auth.ClearStateCookie(s.secure),
			auth.ClearLinkCookie(s.secure),
		},
	}, nil
}

func (s *Server) completeLinkCallback(ctx context.Context, provider ports.AuthProvider, in *AuthCallbackInput) (*RedirectOutput, error) {
	if !stateOK(in.State, in.StateCookie.Value) {
		return nil, huma.Error400BadRequest("invalid oauth state")
	}
	claims, err := auth.VerifyLink(in.LinkCookie.Value, s.cfg.SessionSecret)
	if err != nil || claims.Provider != in.Provider || !stateOK(in.State, claims.State) {
		return nil, huma.Error400BadRequest("invalid oauth link state")
	}
	currentUser, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	if currentUser.ID != claims.UserID {
		return nil, huma.Error400BadRequest("session mismatch during provider link")
	}

	clearCookies := []http.Cookie{
		auth.ClearStateCookie(s.secure),
		auth.ClearLinkCookie(s.secure),
	}
	if in.Error != "" {
		return &RedirectOutput{
			Location:  "/?view=settings&link_error=cancelled&provider=" + url.QueryEscape(in.Provider),
			SetCookie: clearCookies,
		}, nil
	}
	if in.Code == "" {
		return nil, huma.Error400BadRequest("invalid oauth state")
	}
	ident, err := provider.Exchange(ctx, in.Code)
	if err != nil {
		return &RedirectOutput{
			Location:  "/?view=settings&link_error=exchange_failed&provider=" + url.QueryEscape(in.Provider),
			SetCookie: clearCookies,
		}, nil
	}
	ident.Provider = in.Provider

	if err := s.linkIdentity(ctx, currentUser.ID, ident); err != nil {
		if errors.Is(err, errIdentityConflict) {
			return &RedirectOutput{
				Location:  "/?view=settings&link_error=conflict&provider=" + url.QueryEscape(in.Provider),
				SetCookie: clearCookies,
			}, nil
		}
		if errors.Is(err, errProviderAlreadyLinked) {
			return &RedirectOutput{
				Location:  "/?view=settings&link_error=already_linked&provider=" + url.QueryEscape(in.Provider),
				SetCookie: clearCookies,
			}, nil
		}
		return nil, huma.Error500InternalServerError("provider link failed")
	}
	return &RedirectOutput{
		Location:  "/?view=settings&linked=" + url.QueryEscape(in.Provider),
		SetCookie: clearCookies,
	}, nil
}

// LogoutOutput clears the session cookie.
type LogoutOutput struct {
	SetCookie http.Cookie `header:"Set-Cookie"`
}

func (s *Server) logout(_ context.Context, _ *struct{}) (*LogoutOutput, error) {
	return &LogoutOutput{SetCookie: auth.ClearSessionCookie(s.secure)}, nil
}

// DevUserBody is a seeded development persona.
type DevUserBody struct {
	Subject     string `json:"subject"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
}

// DevUsersOutput lists development Users.
type DevUsersOutput struct {
	Body []DevUserBody
}

func (s *Server) listDevUsers(_ context.Context, _ *struct{}) (*DevUsersOutput, error) {
	if !s.cfg.DevMode {
		return nil, huma.Error404NotFound("not found")
	}
	out := make([]DevUserBody, 0, len(dev.Users))
	for _, u := range dev.Users {
		out = append(out, DevUserBody{Subject: u.Subject, Email: u.Email, DisplayName: u.DisplayName})
	}
	return &DevUsersOutput{Body: out}, nil
}

// DevLoginInput selects a seeded persona.
type DevLoginInput struct {
	Body struct {
		Subject string `json:"subject"`
	}
}

// DevLoginOutput sets the session cookie and returns the user.
type DevLoginOutput struct {
	SetCookie http.Cookie `header:"Set-Cookie"`
	Body      UserBody
}

func (s *Server) devLogin(ctx context.Context, in *DevLoginInput) (*DevLoginOutput, error) {
	if !s.cfg.DevMode {
		return nil, huma.Error404NotFound("not found")
	}
	persona, ok := dev.LookupUser(strings.TrimSpace(in.Body.Subject))
	if !ok {
		return nil, huma.Error400BadRequest("unknown development user")
	}
	user, err := s.ensureIdentity(ctx, persona.Identity())
	if err != nil {
		if errors.Is(err, errForbidden) {
			return nil, huma.Error403Forbidden("email not allowed")
		}
		return nil, huma.Error500InternalServerError("login failed")
	}
	return &DevLoginOutput{
		SetCookie: auth.SessionCookie(auth.Sign(user.ID, s.cfg.SessionSecret), s.secure),
		Body:      user,
	}, nil
}

// InternalSyncInput authenticates Cloud Scheduler.
type InternalSyncInput struct {
	Token string `header:"X-Internal-Token"`
}

// InternalSyncOutput reports the finished sync run.
type InternalSyncOutput struct {
	Body struct {
		ID                     int64  `json:"id"`
		Status                 string `json:"status"`
		Count                  int    `json:"count"`
		SteamAccountsRefreshed int    `json:"steamAccountsRefreshed"`
		GamesEnriched          int    `json:"gamesEnriched"`
		StagesRefreshed        int    `json:"stagesRefreshed"`
		StageTransitions       int    `json:"stageTransitions"`
	}
}

func (s *Server) internalSync(ctx context.Context, in *InternalSyncInput) (*InternalSyncOutput, error) {
	if !tokenOK(in.Token, s.cfg.InternalSyncToken) {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	if s.q == nil {
		return nil, huma.Error503ServiceUnavailable("sync unavailable")
	}

	run, err := s.q.CreateSyncRun(ctx, "running")
	if err != nil {
		return nil, huma.Error500InternalServerError("sync start failed")
	}

	steamN, steamErr := s.steamLib.RefreshDue(ctx)
	enriched, enrichErr := s.enrichUnenrichedBatch(ctx)
	stages, transitions, stageErr := s.refreshPreReleaseBatch(ctx)
	status := "ok"
	var errText sql.NullString
	var syncErr error
	switch {
	case steamErr != nil:
		syncErr = steamErr
	case enrichErr != nil:
		syncErr = enrichErr
	case stageErr != nil:
		syncErr = stageErr
	}
	if syncErr != nil {
		status = "error"
		errText = sql.NullString{String: syncErr.Error(), Valid: true}
	}
	if err := s.q.FinishSyncRun(ctx, gendb.FinishSyncRunParams{
		Status: status,
		Error:  errText,
		ID:     run.ID,
	}); err != nil {
		return nil, huma.Error500InternalServerError("sync finish failed")
	}
	if syncErr != nil {
		return nil, huma.Error502BadGateway("sync failed")
	}

	out := &InternalSyncOutput{}
	out.Body.ID = run.ID
	out.Body.Status = status
	out.Body.SteamAccountsRefreshed = steamN
	out.Body.GamesEnriched = enriched
	out.Body.StagesRefreshed = stages
	out.Body.StageTransitions = transitions
	out.Body.Count = steamN + enriched + stages
	return out, nil
}

func (s *Server) userFromCookie(ctx context.Context, value string) (UserBody, error) {
	if value == "" {
		return UserBody{}, huma.Error401Unauthorized("unauthenticated")
	}
	id, err := auth.Verify(value, s.cfg.SessionSecret)
	if err != nil {
		return UserBody{}, huma.Error401Unauthorized("unauthenticated")
	}
	row, err := s.q.GetUser(ctx, id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return UserBody{}, huma.Error401Unauthorized("unauthenticated")
		}
		return UserBody{}, huma.Error500InternalServerError("user lookup failed")
	}
	return s.userBody(ctx, row)
}

func (s *Server) userBody(ctx context.Context, row gendb.User) (UserBody, error) {
	body, err := userBodyFrom(ctx, s.q, row)
	if err != nil {
		return UserBody{}, huma.Error500InternalServerError("user lookup failed")
	}
	return body, nil
}

func userBodyFrom(ctx context.Context, q *gendb.Queries, row gendb.User) (UserBody, error) {
	providers, err := q.ListIdentitiesByUser(ctx, row.ID)
	if err != nil {
		return UserBody{}, err
	}
	if providers == nil {
		providers = []string{}
	}
	return UserBody{ID: row.ID, Email: row.Email, DisplayName: row.DisplayName, Providers: providers}, nil
}

var (
	errForbidden             = errors.New("email not allowed")
	errUnverifiedEmail       = errors.New("verified email required")
	errIdentityConflict      = errors.New("identity already linked to another user")
	errProviderAlreadyLinked = errors.New("provider already linked to user")
)

func (s *Server) ensureIdentity(ctx context.Context, ident ports.Identity) (UserBody, error) {
	ident.Email = config.CanonicalEmail(ident.Email)
	if ident.Subject == "" || ident.Provider == "" {
		return UserBody{}, fmt.Errorf("incomplete identity")
	}
	if s.db == nil {
		return UserBody{}, fmt.Errorf("database unavailable")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return UserBody{}, err
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	existing, err := q.GetIdentity(ctx, gendb.GetIdentityParams{
		Provider: ident.Provider,
		Subject:  ident.Subject,
	})
	if err == nil {
		row, getErr := q.GetUser(ctx, existing.UserID)
		if getErr != nil {
			return UserBody{}, getErr
		}
		if !s.cfg.EmailAllowed(row.Email) {
			return UserBody{}, errForbidden
		}
		body, bodyErr := userBodyFrom(ctx, q, row)
		if bodyErr != nil {
			return UserBody{}, bodyErr
		}
		if err := tx.Commit(); err != nil {
			return UserBody{}, err
		}
		return body, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return UserBody{}, err
	}

	if !ident.EmailVerified || ident.Email == "" {
		return UserBody{}, errUnverifiedEmail
	}
	if !s.cfg.EmailAllowed(ident.Email) {
		return UserBody{}, errForbidden
	}

	user, err := q.GetUserByEmail(ctx, ident.Email)
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			return UserBody{}, err
		}
		displayName := strings.TrimSpace(ident.DisplayName)
		if displayName == "" {
			displayName = ident.Email
		}
		user, err = q.CreateUser(ctx, gendb.CreateUserParams{
			Email:       ident.Email,
			DisplayName: displayName,
		})
		if err != nil {
			return UserBody{}, err
		}
	} else {
		providers, listErr := q.ListIdentitiesByUser(ctx, user.ID)
		if listErr != nil {
			return UserBody{}, listErr
		}
		if slices.Contains(providers, ident.Provider) {
			return UserBody{}, errIdentityConflict
		}
	}
	if err := q.CreateIdentity(ctx, gendb.CreateIdentityParams{
		UserID:   user.ID,
		Provider: ident.Provider,
		Subject:  ident.Subject,
	}); err != nil {
		return UserBody{}, err
	}
	body, err := userBodyFrom(ctx, q, user)
	if err != nil {
		return UserBody{}, err
	}
	if err := tx.Commit(); err != nil {
		return UserBody{}, err
	}
	return body, nil
}

func (s *Server) linkIdentity(ctx context.Context, userID int64, ident ports.Identity) error {
	if ident.Subject == "" || ident.Provider == "" {
		return fmt.Errorf("incomplete identity")
	}
	if s.db == nil {
		return fmt.Errorf("database unavailable")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	if _, err := q.GetUser(ctx, userID); err != nil {
		return err
	}
	existing, err := q.GetIdentity(ctx, gendb.GetIdentityParams{
		Provider: ident.Provider,
		Subject:  ident.Subject,
	})
	if err == nil {
		if existing.UserID != userID {
			return errIdentityConflict
		}
		return tx.Commit()
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}

	providers, err := q.ListIdentitiesByUser(ctx, userID)
	if err != nil {
		return err
	}
	if slices.Contains(providers, ident.Provider) {
		return errProviderAlreadyLinked
	}
	if err := q.CreateIdentity(ctx, gendb.CreateIdentityParams{
		UserID:   userID,
		Provider: ident.Provider,
		Subject:  ident.Subject,
	}); err != nil {
		return err
	}
	return tx.Commit()
}

func tokenOK(got, want string) bool {
	if want == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

func stateOK(got, want string) bool {
	if got == "" || want == "" || len(got) != len(want) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

func randomState() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}

// ListenAddr formats the bind address for the configured port.
func ListenAddr(port int) string {
	return fmt.Sprintf(":%d", port)
}

// OpenAPIJSON returns the OpenAPI 3.1 document for the API.
func OpenAPIJSON(api huma.API) ([]byte, error) {
	b, err := api.OpenAPI().MarshalJSON()
	if err != nil {
		return nil, err
	}
	return append(b, '\n'), nil
}
