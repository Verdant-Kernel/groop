package config

import "strings"

// CanonicalEmail normalizes an address for User matching and allowlists.
// Gmail and Googlemail ignore dots and plus-tags in the local part.
func CanonicalEmail(email string) string {
	email = strings.ToLower(strings.TrimSpace(email))
	local, domain, ok := strings.Cut(email, "@")
	if !ok || local == "" || domain == "" {
		return email
	}
	if domain == "googlemail.com" {
		domain = "gmail.com"
	}
	if domain == "gmail.com" {
		if i := strings.IndexByte(local, '+'); i >= 0 {
			local = local[:i]
		}
		local = strings.ReplaceAll(local, ".", "")
		if local == "" {
			return email
		}
	}
	return local + "@" + domain
}
