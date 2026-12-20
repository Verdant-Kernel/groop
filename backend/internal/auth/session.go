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

// LinkClaims binds an explicit provider-linking flow to a signed-in User and OAuth state.
type LinkClaims struct {
	UserID   int64
	Provider string
	State    string
}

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

// SignLink signs an explicit provider-linking intent bound to userID, provider, and OAuth state.
func SignLink(claims LinkClaims, secret string) string {
	return signLink(claims, secret, time.Now())
}

func signLink(claims LinkClaims, secret string, now time.Time) string {
	payload := strconv.FormatInt(claims.UserID, 10) + "." + claims.Provider + "." + claims.State + "." + strconv.FormatInt(now.Add(stateTTL).Unix(), 10)
	return payload + "." + mac(payload, secret)
}

// VerifyLink verifies a signed link cookie and returns its bound LinkClaims.
func VerifyLink(value, secret string) (LinkClaims, error) {
	return verifyLink(value, secret, time.Now())
}

func verifyLink(value, secret string, now time.Time) (LinkClaims, error) {
	parts := strings.Split(value, ".")
	if len(parts) != 5 || parts[0] == "" || parts[1] == "" || parts[2] == "" || parts[3] == "" || parts[4] == "" {
		return LinkClaims{}, fmt.Errorf("malformed link token")
	}
	payload := strings.Join(parts[:4], ".")
	expected := mac(payload, secret)
	if subtle.ConstantTimeCompare([]byte(expected), []byte(parts[4])) != 1 {
		return LinkClaims{}, fmt.Errorf("invalid link token")
	}
	userID, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		return LinkClaims{}, fmt.Errorf("invalid link user: %w", err)
	}
	exp, err := strconv.ParseInt(parts[3], 10, 64)
	if err != nil {
		return LinkClaims{}, fmt.Errorf("invalid link expiry: %w", err)
	}
	if now.Unix() > exp {
		return LinkClaims{}, fmt.Errorf("expired link token")
	}
	return LinkClaims{UserID: userID, Provider: parts[1], State: parts[2]}, nil
}

func mac(payload, secret string) string {
	h := hmac.New(sha256.New, []byte(secret))
	_, _ = h.Write([]byte(payload))
	return hex.EncodeToString(h.Sum(nil))
}

func newCookie(name, value string, secure bool, ttl time.Duration) http.Cookie {
	return http.Cookie{
		Name:     name,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   secure,
		MaxAge:   int(ttl.Seconds()),
	}
}

func expireCookie(c http.Cookie) http.Cookie {
	c.Value = ""
	c.MaxAge = -1
	return c
}

// SessionCookie builds an HttpOnly session cookie.
func SessionCookie(value string, secure bool) http.Cookie {
	return newCookie(CookieName, value, secure, cookieTTL)
}

// ClearSessionCookie expires the session cookie.
func ClearSessionCookie(secure bool) http.Cookie {
	return expireCookie(SessionCookie("", secure))
}

// StateCookie stores the OAuth CSRF state.
func StateCookie(value string, secure bool) http.Cookie {
	return newCookie(StateCookieName, value, secure, stateTTL)
}

// ClearStateCookie expires the OAuth CSRF state cookie.
func ClearStateCookie(secure bool) http.Cookie {
	return expireCookie(StateCookie("", secure))
}

// LinkCookie stores the signed OAuth provider-linking intent.
func LinkCookie(value string, secure bool) http.Cookie {
	return newCookie(LinkCookieName, value, secure, stateTTL)
}

// ClearLinkCookie expires the OAuth provider-linking intent cookie.
func ClearLinkCookie(secure bool) http.Cookie {
	return expireCookie(LinkCookie("", secure))
}
