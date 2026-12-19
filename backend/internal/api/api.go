// Package api wires the Huma v2 HTTP API, auth handlers, and health checks.
package api

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/dev"
	"github.com/Verdant-Kernel/groop/backend/internal/auth"
	"github.com/Verdant-Kernel/groop/backend/internal/config"
	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
	"github.com/Verdant-Kernel/groop/backend/internal/web"
)

// Server holds dependencies for HTTP handlers.
type Server struct {
	cfg    config.Config
	db     *sql.DB
	q      *gendb.Queries
	auth   ports.AuthProvider
	data   ports.ExternalDataProvider
	secure bool
}

// New builds the chi router and Huma API. db may be nil only for OpenAPI export.
func New(cfg config.Config, sqlDB *sql.DB, authProvider ports.AuthProvider, dataProvider ports.ExternalDataProvider) (http.Handler, huma.API) {
	var q *gendb.Queries
	if sqlDB != nil {
		q = gendb.New(sqlDB)
	}
	s := &Server{
		cfg:    cfg,
		db:     sqlDB,
		q:      q,
		auth:   authProvider,
		data:   dataProvider,
		secure: !cfg.DevMode,
	}

	router := chi.NewMux()
	router.Use(middleware.RequestID)
	router.Use(middleware.Recoverer)

	humaCfg := huma.DefaultConfig("Groop", "0.1.0")
	humaCfg.OpenAPIPath = "/openapi"
	humaCfg.DocsPath = "/docs"
	api := humachi.New(router, humaCfg)

	s.register(api)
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
	ID          int64  `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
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

// DevLoginOutput sets the session cookie and returns the user.
type DevLoginOutput struct {
	SetCookie http.Cookie `header:"Set-Cookie"`
	Body      UserBody
}

func (s *Server) devLogin(ctx context.Context, _ *struct{}) (*DevLoginOutput, error) {
	if !s.cfg.DevMode {
		return nil, huma.Error404NotFound("not found")
	}
	ident, err := dev.AuthProvider{}.Exchange(ctx, "")
	if err != nil {
		return nil, huma.Error500InternalServerError("login failed")
	}
	user, err := s.ensureIdentity(ctx, ident)
	if err != nil {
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
		ID     int64  `json:"id"`
		Status string `json:"status"`
		Count  int    `json:"count"`
	}
}

func (s *Server) internalSync(ctx context.Context, in *InternalSyncInput) (*InternalSyncOutput, error) {
	if !tokenOK(in.Token, s.cfg.InternalSyncToken) {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	if s.q == nil || s.data == nil {
		return nil, huma.Error503ServiceUnavailable("sync unavailable")
	}

	run, err := s.q.CreateSyncRun(ctx, "running")
	if err != nil {
		return nil, huma.Error500InternalServerError("sync start failed")
	}

	records, fetchErr := s.data.Fetch(ctx)
	status := "ok"
	var errText sql.NullString
	if fetchErr != nil {
		status = "error"
		errText = sql.NullString{String: fetchErr.Error(), Valid: true}
	}
	if err := s.q.FinishSyncRun(ctx, gendb.FinishSyncRunParams{
		Status: status,
		Error:  errText,
		ID:     run.ID,
	}); err != nil {
		return nil, huma.Error500InternalServerError("sync finish failed")
	}
	if fetchErr != nil {
		return nil, huma.Error502BadGateway("sync failed")
	}

	out := &InternalSyncOutput{}
	out.Body.ID = run.ID
	out.Body.Status = status
	out.Body.Count = len(records)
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
	return UserBody{ID: row.ID, Email: row.Email, DisplayName: row.DisplayName}, nil
}

func (s *Server) ensureIdentity(ctx context.Context, ident ports.Identity) (UserBody, error) {
	existing, err := s.q.GetIdentity(ctx, gendb.GetIdentityParams{
		Provider: ident.Provider,
		Subject:  ident.Subject,
	})
	if err == nil {
		row, getErr := s.q.GetUser(ctx, existing.UserID)
		if getErr != nil {
			return UserBody{}, getErr
		}
		return UserBody{ID: row.ID, Email: row.Email, DisplayName: row.DisplayName}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return UserBody{}, err
	}

	user, err := s.q.GetUserByEmail(ctx, ident.Email)
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			return UserBody{}, err
		}
		user, err = s.q.CreateUser(ctx, gendb.CreateUserParams{
			Email:       ident.Email,
			DisplayName: ident.DisplayName,
		})
		if err != nil {
			return UserBody{}, err
		}
	}
	if err := s.q.CreateIdentity(ctx, gendb.CreateIdentityParams{
		UserID:   user.ID,
		Provider: ident.Provider,
		Subject:  ident.Subject,
	}); err != nil {
		return UserBody{}, err
	}
	return UserBody{ID: user.ID, Email: user.Email, DisplayName: user.DisplayName}, nil
}

func tokenOK(got, want string) bool {
	if want == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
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
