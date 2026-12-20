// Package dev provides deterministic, offline adapters used when DEV_MODE=true.
package dev

import (
	"context"
	"fmt"
	"net/url"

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
		Provider:      "dev",
		Subject:       u.Subject,
		Email:         u.Email,
		EmailVerified: true,
		DisplayName:   u.DisplayName,
	}
}

// OAuthProvider is a deterministic, zero-network login provider used in DEV_MODE=true.
type OAuthProvider struct {
	Provider string
}

// NewOAuthProvider returns a deterministic mock OAuth/OIDC provider for name.
func NewOAuthProvider(provider string) OAuthProvider {
	return OAuthProvider{Provider: provider}
}

// AuthorizationURL redirects straight back to the local provider callback with a deterministic fixture code.
func (p OAuthProvider) AuthorizationURL(state string) string {
	q := url.Values{}
	q.Set("code", "dev-default")
	q.Set("state", state)
	return "/api/auth/" + p.Provider + "/callback?" + q.Encode()
}

// Exchange resolves the deterministic development fixture identity without network calls.
// Sharing dev-oauth@localhost across mock Google and Discord lets local sign-in test verified-email
// auto-linking, while remaining distinct from seeded persona emails (ada@localhost, etc.) for explicit linking.
func (p OAuthProvider) Exchange(_ context.Context, code string) (ports.Identity, error) {
	if code != "dev-default" {
		return ports.Identity{}, fmt.Errorf("invalid dev oauth code")
	}
	return ports.Identity{
		Provider:      p.Provider,
		Subject:       p.Provider + "-dev",
		Email:         "dev-oauth@localhost",
		EmailVerified: true,
		DisplayName:   "Dev OAuth",
	}, nil
}
