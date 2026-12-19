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
	cookieTTL       = 24 * time.Hour
	stateTTL        = 10 * time.Minute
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
