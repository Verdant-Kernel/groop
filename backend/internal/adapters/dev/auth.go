// Package dev provides deterministic, offline adapters used when DEV_MODE=true.
package dev

import (
	"context"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

// User is a seeded development persona.
type User struct {
	Subject     string
	Email       string
	DisplayName string
}

// Users is the deterministic multi-User switcher roster.
var Users = []User{
	{Subject: "ada", Email: "ada@localhost", DisplayName: "Ada"},
	{Subject: "blake", Email: "blake@localhost", DisplayName: "Blake"},
	{Subject: "casey", Email: "casey@localhost", DisplayName: "Casey"},
	{Subject: "drew", Email: "drew@localhost", DisplayName: "Drew"},
}

// LookupUser returns a seeded persona by subject.
func LookupUser(subject string) (User, bool) {
	for _, u := range Users {
		if u.Subject == subject {
			return u, true
		}
	}
	return User{}, false
}

// Identity converts a seeded persona into a provider identity.
func (u User) Identity() ports.Identity {
	return ports.Identity{
		Provider:    "dev",
		Subject:     u.Subject,
		Email:       u.Email,
		DisplayName: u.DisplayName,
	}
}

// AuthProvider is a no-network identity provider for local development.
type AuthProvider struct{}

// AuthorizationURL returns a local path; development login does not redirect to an IdP.
func (AuthProvider) AuthorizationURL(state string) string {
	return "/api/dev/login?state=" + state
}

// Exchange returns the first seeded development identity.
func (AuthProvider) Exchange(_ context.Context, _ string) (ports.Identity, error) {
	return Users[0].Identity(), nil
}
