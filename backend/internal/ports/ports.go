// Package ports defines interfaces for external identity and data providers.
package ports

import (
	"context"
	"net/url"
)

// Identity is a provider-authenticated user identity.
type Identity struct {
	Provider      string
	Subject       string
	Email         string
	EmailVerified bool
	DisplayName   string
}

// AuthProvider hides SSO / identity-provider details from the rest of the app.
type AuthProvider interface {
	AuthorizationURL(state string) string
	Exchange(ctx context.Context, code string) (Identity, error)
}

// SteamOwnedGame is an owned Steam app returned by GetOwnedGames.
type SteamOwnedGame struct {
	AppID           int64
	Name            string
	PlaytimeMinutes int64
}

// SteamLibrary is the result of fetching a User's owned Steam games.
type SteamLibrary struct {
	Private bool
	Games   []SteamOwnedGame
}

// SteamProvider hides Steam OpenID 2.0 and Steam Web API calls.
type SteamProvider interface {
	AuthorizationURL(returnTo, realm string) (string, error)
	VerifyOpenID(ctx context.Context, query url.Values) (string, error)
	GetOwnedGames(ctx context.Context, steamID string) (SteamLibrary, error)
}

// GameRef identifies a local Game for metadata lookup.
type GameRef struct {
	ID         int64
	SteamAppID int64
	IGDBID     int64
	Name       string
}

// SourceRecord is structured metadata from one external source.
type SourceRecord struct {
	IGDBID           int64    `json:"igdbId,omitempty"`
	OnlineMax        *int     `json:"onlineMax,omitempty"`
	OnlineCoopMax    *int     `json:"onlineCoopMax,omitempty"`
	LanMax           *int     `json:"lanMax,omitempty"`
	LocalMax         *int     `json:"localMax,omitempty"`
	Modes            []string `json:"modes,omitempty"`
	FreeToPlay       *bool    `json:"freeToPlay,omitempty"`
	CoverURL         string   `json:"coverUrl,omitempty"`
	Tags             []string `json:"tags,omitempty"`
	Genres           []string `json:"genres,omitempty"`
	ReleaseStage     string   `json:"releaseStage,omitempty"`
	ReleaseDate      string   `json:"releaseDate,omitempty"`
	SinglePlayerOnly *bool    `json:"singlePlayerOnly,omitempty"`
	Checked          bool     `json:"checked,omitempty"`
	NotFound         bool     `json:"notFound,omitempty"`
}

// MetadataSource looks up Game metadata from one external catalog.
type MetadataSource interface {
	Fetch(ctx context.Context, games []GameRef) (map[int64]SourceRecord, error)
}
