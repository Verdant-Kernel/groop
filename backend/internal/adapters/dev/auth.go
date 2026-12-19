// Package dev provides deterministic, offline adapters used when DEV_MODE=true.
package dev

import (
	"context"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const (
	// DevEmail is the seeded local development user email.
	DevEmail = "dev@localhost"
	// DevDisplayName is the seeded local development user display name.
	DevDisplayName = "Dev User"
	// DevSubject is the seeded local development identity subject.
	DevSubject = "dev-user"
)

// AuthProvider is a no-network identity provider for local development.
type AuthProvider struct{}

// AuthorizationURL returns a local path; development login does not redirect to an IdP.
func (AuthProvider) AuthorizationURL(state string) string {
	return "/api/dev/login?state=" + state
}

// Exchange returns the seeded development identity.
func (AuthProvider) Exchange(_ context.Context, _ string) (ports.Identity, error) {
	return ports.Identity{
		Provider:    "dev",
		Subject:     DevSubject,
		Email:       DevEmail,
		DisplayName: DevDisplayName,
	}, nil
}
