// Package dev provides deterministic, offline adapters used when DEV_MODE=true.
package dev

import "github.com/Verdant-Kernel/groop/backend/internal/ports"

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
