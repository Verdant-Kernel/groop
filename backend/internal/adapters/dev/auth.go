// Package dev provides deterministic, offline adapters used when DEV_MODE=true.
package dev

import (
	"context"
	"fmt"
	"net/url"
	"strings"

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

// Exchange resolves deterministic development codes without network calls.
func (p OAuthProvider) Exchange(_ context.Context, code string) (ports.Identity, error) {
	switch {
	case code == "dev-default":
		return ports.Identity{
			Provider:      p.Provider,
			Subject:       p.Provider + "-dev",
			Email:         "dev+" + p.Provider + "@localhost",
			EmailVerified: true,
			DisplayName:   "Dev " + p.Provider,
		}, nil
	case code == "dev-unverified":
		return ports.Identity{
			Provider:      p.Provider,
			Subject:       p.Provider + "-unverified",
			Email:         Users[0].Email,
			EmailVerified: false,
			DisplayName:   "Unverified",
		}, nil
	case strings.HasPrefix(code, "dev-alt-"):
		slug := strings.TrimPrefix(code, "dev-alt-")
		if slug == "" {
			return ports.Identity{}, fmt.Errorf("invalid dev oauth code")
		}
		return ports.Identity{
			Provider:      p.Provider,
			Subject:       p.Provider + "-alt-" + slug,
			Email:         slug + "+" + p.Provider + "@localhost",
			EmailVerified: true,
			DisplayName:   slug,
		}, nil
	case strings.HasPrefix(code, "dev-"):
		persona, ok := LookupUser(strings.TrimPrefix(code, "dev-"))
		if !ok {
			return ports.Identity{}, fmt.Errorf("unknown dev oauth persona")
		}
		return ports.Identity{
			Provider:      p.Provider,
			Subject:       p.Provider + "-" + persona.Subject,
			Email:         persona.Email,
			EmailVerified: true,
			DisplayName:   persona.DisplayName,
		}, nil
	default:
		return ports.Identity{}, fmt.Errorf("invalid dev oauth code")
	}
}
