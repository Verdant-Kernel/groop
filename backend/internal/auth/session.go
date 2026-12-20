// Package auth signs and verifies HttpOnly session cookies.
package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	// CookieName is the session cookie name.
	CookieName = "groop_session"
	// StateCookieName is the OAuth CSRF state cookie name.
	StateCookieName = "groop_oauth_state"
	// LinkCookieName binds an active OAuth flow to an authenticated User linking a provider.
	LinkCookieName = "groop_oauth_link"
	cookieTTL      = 24 * time.Hour
	stateTTL       = 10 * time.Minute
)

// Sign returns a cookie value binding userID and expiry to the HMAC secret.
func Sign(userID int64, secret string) string {
	return sign(userID, secret, time.Now())
}

func sign(userID int64, secret string, now time.Time) string {
	payload := strconv.FormatInt(userID, 10) + "." + strconv.FormatInt(now.Add(cookieTTL).Unix(), 10)
	return payload + "." + mac(payload, secret)
}

// Verify parses a signed cookie and returns the user ID.
func Verify(value, secret string) (int64, error) {
	return verify(value, secret, time.Now())
}

func verify(value, secret string, now time.Time) (int64, error) {
	userPart, rest, ok := strings.Cut(value, ".")
	if !ok {
		return 0, fmt.Errorf("malformed session")
	}
	expPart, sig, ok := strings.Cut(rest, ".")
	if !ok || userPart == "" || expPart == "" || sig == "" {
		return 0, fmt.Errorf("malformed session")
	}
	payload := userPart + "." + expPart
	expected := mac(payload, secret)
	if subtle.ConstantTimeCompare([]byte(expected), []byte(sig)) != 1 {
		return 0, fmt.Errorf("invalid session")
	}
	id, err := strconv.ParseInt(userPart, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("invalid session user: %w", err)
	}
	exp, err := strconv.ParseInt(expPart, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("invalid session expiry: %w", err)
	}
	if now.Unix() > exp {
		return 0, fmt.Errorf("expired session")
	}
	return id, nil
}

func mac(payload, secret string) string {
	h := hmac.New(sha256.New, []byte(secret))
	_, _ = h.Write([]byte(payload))
	return hex.EncodeToString(h.Sum(nil))
}

// SessionCookie builds an HttpOnly session cookie.
func SessionCookie(value string, secure bool) http.Cookie {
	return http.Cookie{
		Name:     CookieName,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   secure,
		MaxAge:   int(cookieTTL.Seconds()),
	}
}

// ClearSessionCookie expires the session cookie.
func ClearSessionCookie(secure bool) http.Cookie {
	c := SessionCookie("", secure)
	c.MaxAge = -1
	return c
}

// StateCookie stores the OAuth CSRF state.
func StateCookie(value string, secure bool) http.Cookie {
	return http.Cookie{
		Name:     StateCookieName,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   secure,
		MaxAge:   int(stateTTL.Seconds()),
	}
}

// ClearStateCookie expires the OAuth CSRF state cookie.
func ClearStateCookie(secure bool) http.Cookie {
	c := StateCookie("", secure)
	c.MaxAge = -1
	return c
}

// SignLink signs an explicit provider-linking intent bound to userID, provider, and OAuth state.
func SignLink(userID int64, provider, state, secret string) string {
	return signLink(userID, provider, state, secret, time.Now())
}

func signLink(userID int64, provider, state, secret string, now time.Time) string {
	payload := strconv.FormatInt(userID, 10) + "." + provider + "." + state + "." + strconv.FormatInt(now.Add(stateTTL).Unix(), 10)
	return payload + "." + mac(payload, secret)
}

// VerifyLink verifies a signed link cookie and returns (userID, provider, state).
func VerifyLink(value, secret string) (int64, string, string, error) {
	return verifyLink(value, secret, time.Now())
}

func verifyLink(value, secret string, now time.Time) (int64, string, string, error) {
	parts := strings.Split(value, ".")
	if len(parts) != 5 || parts[0] == "" || parts[1] == "" || parts[2] == "" || parts[3] == "" || parts[4] == "" {
		return 0, "", "", fmt.Errorf("malformed link token")
	}
	payload := strings.Join(parts[:4], ".")
	expected := mac(payload, secret)
	if subtle.ConstantTimeCompare([]byte(expected), []byte(parts[4])) != 1 {
		return 0, "", "", fmt.Errorf("invalid link token")
	}
	userID, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		return 0, "", "", fmt.Errorf("invalid link user: %w", err)
	}
	exp, err := strconv.ParseInt(parts[3], 10, 64)
	if err != nil {
		return 0, "", "", fmt.Errorf("invalid link expiry: %w", err)
	}
	if now.Unix() > exp {
		return 0, "", "", fmt.Errorf("expired link token")
	}
	return userID, parts[1], parts[2], nil
}

// LinkCookie stores the signed OAuth provider-linking intent.
func LinkCookie(value string, secure bool) http.Cookie {
	return http.Cookie{
		Name:     LinkCookieName,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   secure,
		MaxAge:   int(stateTTL.Seconds()),
	}
}

// ClearLinkCookie expires the OAuth provider-linking intent cookie.
func ClearLinkCookie(secure bool) http.Cookie {
	c := LinkCookie("", secure)
	c.MaxAge = -1
	return c
}
