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
	q := url.Values{}
	q.Set("client_id", p.ClientID)
	q.Set("redirect_uri", p.RedirectURL)
	q.Set("response_type", "code")
	q.Set("scope", "openid email profile")
	q.Set("state", state)
	return p.AuthURL + "?" + q.Encode()
}

type tokenResponse struct {
	AccessToken string `json:"access_token"`
}

type userInfo struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified any    `json:"email_verified"`
	Name          string `json:"name"`
}

// Exchange trades an authorization code for a Google identity.
func (p *GoogleAuth) Exchange(ctx context.Context, code string) (ports.Identity, error) {
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("code", code)
	form.Set("redirect_uri", p.RedirectURL)
	form.Set("client_id", p.ClientID)
	form.Set("client_secret", p.ClientSecret)

	var tok tokenResponse
	// Authorization codes are single-use, so a retry can turn a successful exchange into a failure.
	if err := p.doJSON(ctx, http.MethodPost, p.TokenURL, strings.NewReader(form.Encode()), "application/x-www-form-urlencoded", "", 0, &tok); err != nil {
		return ports.Identity{}, err
	}
	if tok.AccessToken == "" {
		return ports.Identity{}, fmt.Errorf("google token response missing access_token")
	}

	var info userInfo
	if err := p.doJSON(ctx, http.MethodGet, p.UserInfoURL, nil, "", tok.AccessToken, maxRetries, &info); err != nil {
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
		Provider:    "google",
		Subject:     info.Sub,
		Email:       info.Email,
		DisplayName: name,
	}, nil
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

func (p *GoogleAuth) doJSON(ctx context.Context, method, rawURL string, body io.Reader, contentType, bearer string, retries int, dest any) error {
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

		resp, err := p.HTTP.Do(req)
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
			lastErr = fmt.Errorf("google %s: status %d", rawURL, resp.StatusCode)
			continue
		}
		if resp.StatusCode >= 300 {
			return fmt.Errorf("google %s: status %d", rawURL, resp.StatusCode)
		}
		if err := json.Unmarshal(payload, dest); err != nil {
			return fmt.Errorf("decode google response: %w", err)
		}
		return nil
	}
	return fmt.Errorf("google request failed: %w", lastErr)
}
