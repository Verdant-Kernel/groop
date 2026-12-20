// Package ports defines interfaces for external identity and data providers.
package ports

import "context"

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

// ExternalRecord is a deterministic unit of ingested third-party data.
type ExternalRecord struct {
	ID    string
	Value string
}

// ExternalDataProvider hides third-party data APIs from the rest of the app.
type ExternalDataProvider interface {
	Fetch(ctx context.Context) ([]ExternalRecord, error)
}
