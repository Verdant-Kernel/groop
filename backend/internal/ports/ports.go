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

// ExternalRecord is a deterministic unit of ingested third-party data.
type ExternalRecord struct {
	ID    string
	Value string
}

// ExternalDataProvider hides third-party data APIs from the rest of the app.
type ExternalDataProvider interface {
	Fetch(ctx context.Context) ([]ExternalRecord, error)
}
