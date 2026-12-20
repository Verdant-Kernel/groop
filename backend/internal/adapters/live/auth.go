// Package live provides real HTTP/OIDC clients used when DEV_MODE=false.
package live

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const (
	httpTimeout = 10 * time.Second
	maxRetries  = 2

	googleAuthURL     = "https://accounts.google.com/o/oauth2/v2/auth"
	googleTokenURL    = "https://oauth2.googleapis.com/token"
	googleUserInfoURL = "https://openidconnect.googleapis.com/v1/userinfo"

	discordAuthURL     = "https://discord.com/oauth2/authorize"
	discordTokenURL    = "https://discord.com/api/oauth2/token"
	discordUserInfoURL = "https://discord.com/api/users/@me"
)

// GoogleAuth talks to Google OIDC.
type GoogleAuth struct {
	ClientID     string
	ClientSecret string
	RedirectURL  string
	AuthURL      string
	TokenURL     string
	UserInfoURL  string
	HTTP         *http.Client
}

// NewGoogleAuth constructs a live Google OIDC client with a bounded HTTP timeout.
func NewGoogleAuth(clientID, clientSecret, redirectURL string) *GoogleAuth {
	return &GoogleAuth{
		ClientID:     clientID,
		ClientSecret: clientSecret,
		RedirectURL:  redirectURL,
		AuthURL:      googleAuthURL,
		TokenURL:     googleTokenURL,
		UserInfoURL:  googleUserInfoURL,
		HTTP:         &http.Client{Timeout: httpTimeout},
	}
}

// AuthorizationURL builds the Google authorization redirect.
func (p *GoogleAuth) AuthorizationURL(state string) string {
	return buildAuthURL(p.AuthURL, p.ClientID, p.RedirectURL, "openid email profile", state)
}

type tokenResponse struct {
	AccessToken string `json:"access_token"`
}

type googleUserInfo struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified any    `json:"email_verified"`
	Name          string `json:"name"`
}

// Exchange trades an authorization code for a Google identity.
func (p *GoogleAuth) Exchange(ctx context.Context, code string) (ports.Identity, error) {
	accessToken, err := exchangeToken(ctx, p.HTTP, "google", p.TokenURL, p.ClientID, p.ClientSecret, p.RedirectURL, code)
	if err != nil {
		return ports.Identity{}, err
	}

	var info googleUserInfo
	if err := doJSON(ctx, p.HTTP, "google", http.MethodGet, p.UserInfoURL, nil, "", accessToken, maxRetries, &info); err != nil {
		return ports.Identity{}, err
	}
	if info.Sub == "" || info.Email == "" {
		return ports.Identity{}, fmt.Errorf("google userinfo missing subject or email")
	}
	if !emailVerified(info.EmailVerified) {
		return ports.Identity{}, fmt.Errorf("google email is not verified")
	}
	name := info.Name
	if name == "" {
		name = info.Email
	}
	return ports.Identity{
		Provider:      "google",
		Subject:       info.Sub,
		Email:         info.Email,
		EmailVerified: true,
		DisplayName:   name,
	}, nil
}

// DiscordAuth talks to Discord OAuth2.
type DiscordAuth struct {
	ClientID     string
	ClientSecret string
	RedirectURL  string
	AuthURL      string
	TokenURL     string
	UserInfoURL  string
	HTTP         *http.Client
}

// NewDiscordAuth constructs a live Discord OAuth2 client with a bounded HTTP timeout.
func NewDiscordAuth(clientID, clientSecret, redirectURL string) *DiscordAuth {
	return &DiscordAuth{
		ClientID:     clientID,
		ClientSecret: clientSecret,
		RedirectURL:  redirectURL,
		AuthURL:      discordAuthURL,
		TokenURL:     discordTokenURL,
		UserInfoURL:  discordUserInfoURL,
		HTTP:         &http.Client{Timeout: httpTimeout},
	}
}

// AuthorizationURL builds the Discord authorization redirect.
func (p *DiscordAuth) AuthorizationURL(state string) string {
	return buildAuthURL(p.AuthURL, p.ClientID, p.RedirectURL, "identify email", state)
}

type discordUserInfo struct {
	ID         string `json:"id"`
	Username   string `json:"username"`
	GlobalName string `json:"global_name"`
	Email      string `json:"email"`
	Verified   bool   `json:"verified"`
}

// Exchange trades an authorization code for a Discord identity.
func (p *DiscordAuth) Exchange(ctx context.Context, code string) (ports.Identity, error) {
	accessToken, err := exchangeToken(ctx, p.HTTP, "discord", p.TokenURL, p.ClientID, p.ClientSecret, p.RedirectURL, code)
	if err != nil {
		return ports.Identity{}, err
	}

	var info discordUserInfo
	if err := doJSON(ctx, p.HTTP, "discord", http.MethodGet, p.UserInfoURL, nil, "", accessToken, maxRetries, &info); err != nil {
		return ports.Identity{}, err
	}
	if strings.TrimSpace(info.ID) == "" {
		return ports.Identity{}, fmt.Errorf("discord user missing id")
	}
	email := strings.TrimSpace(info.Email)
	name := strings.TrimSpace(info.GlobalName)
	if name == "" {
		name = strings.TrimSpace(info.Username)
	}
	if name == "" {
		name = email
	}
	if name == "" {
		name = info.ID
	}
	return ports.Identity{
		Provider:      "discord",
		Subject:       info.ID,
		Email:         email,
		EmailVerified: info.Verified && email != "",
		DisplayName:   name,
	}, nil
}

func buildAuthURL(baseURL, clientID, redirectURL, scope, state string) string {
	q := url.Values{}
	q.Set("client_id", clientID)
	q.Set("redirect_uri", redirectURL)
	q.Set("response_type", "code")
	q.Set("scope", scope)
	q.Set("state", state)
	return baseURL + "?" + q.Encode()
}

func exchangeToken(ctx context.Context, client *http.Client, provider, tokenURL, clientID, clientSecret, redirectURL, code string) (string, error) {
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("code", code)
	form.Set("redirect_uri", redirectURL)
	form.Set("client_id", clientID)
	form.Set("client_secret", clientSecret)

	var tok tokenResponse
	// Authorization codes are single-use, so a retry can turn a successful exchange into a failure.
	if err := doJSON(ctx, client, provider, http.MethodPost, tokenURL, strings.NewReader(form.Encode()), "application/x-www-form-urlencoded", "", 0, &tok); err != nil {
		return "", err
	}
	if tok.AccessToken == "" {
		return "", fmt.Errorf("%s token response missing access_token", provider)
	}
	return tok.AccessToken, nil
}

func emailVerified(v any) bool {
	switch t := v.(type) {
	case bool:
		return t
	case string:
		return strings.EqualFold(t, "true")
	default:
		return false
	}
}

func doJSON(ctx context.Context, client *http.Client, provider, method, rawURL string, body io.Reader, contentType, bearer string, retries int, dest any) error {
	var lastErr error
	var bodyBytes []byte
	if body != nil {
		b, err := io.ReadAll(body)
		if err != nil {
			return err
		}
		bodyBytes = b
	}

	for attempt := 0; attempt <= retries; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(time.Duration(attempt) * 200 * time.Millisecond):
			}
		}

		var rdr io.Reader
		if bodyBytes != nil {
			rdr = strings.NewReader(string(bodyBytes))
		}
		req, err := http.NewRequestWithContext(ctx, method, rawURL, rdr)
		if err != nil {
			return err
		}
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}

		resp, err := client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		payload, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		_ = resp.Body.Close()
		if readErr != nil {
			lastErr = readErr
			continue
		}
		if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("%s %s: status %d", provider, rawURL, resp.StatusCode)
			continue
		}
		if resp.StatusCode >= 300 {
			return fmt.Errorf("%s %s: status %d", provider, rawURL, resp.StatusCode)
		}
		if err := json.Unmarshal(payload, dest); err != nil {
			return fmt.Errorf("decode %s response: %w", provider, err)
		}
		return nil
	}
	return fmt.Errorf("%s request failed: %w", provider, lastErr)
}
