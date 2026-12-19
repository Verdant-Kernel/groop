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
)

// AuthProvider talks to an OIDC identity provider.
type AuthProvider struct {
	Issuer       string
	ClientID     string
	ClientSecret string
	RedirectURL  string
	HTTP         *http.Client
}

// NewAuthProvider constructs a live OIDC client with a bounded HTTP timeout.
func NewAuthProvider(issuer, clientID, clientSecret, redirectURL string) *AuthProvider {
	return &AuthProvider{
		Issuer:       strings.TrimRight(issuer, "/"),
		ClientID:     clientID,
		ClientSecret: clientSecret,
		RedirectURL:  redirectURL,
		HTTP:         &http.Client{Timeout: httpTimeout},
	}
}

// AuthorizationURL builds the IdP authorization redirect.
func (p *AuthProvider) AuthorizationURL(state string) string {
	q := url.Values{}
	q.Set("client_id", p.ClientID)
	q.Set("redirect_uri", p.RedirectURL)
	q.Set("response_type", "code")
	q.Set("scope", "openid email profile")
	q.Set("state", state)
	return p.Issuer + "/authorize?" + q.Encode()
}

type tokenResponse struct {
	AccessToken string `json:"access_token"`
	IDToken     string `json:"id_token"`
}

type userInfo struct {
	Sub   string `json:"sub"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

// Exchange trades an authorization code for a provider identity.
func (p *AuthProvider) Exchange(ctx context.Context, code string) (ports.Identity, error) {
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("code", code)
	form.Set("redirect_uri", p.RedirectURL)
	form.Set("client_id", p.ClientID)
	form.Set("client_secret", p.ClientSecret)

	var tok tokenResponse
	if err := p.doJSON(ctx, http.MethodPost, p.Issuer+"/token", strings.NewReader(form.Encode()), "application/x-www-form-urlencoded", "", &tok); err != nil {
		return ports.Identity{}, err
	}

	var info userInfo
	if err := p.doJSON(ctx, http.MethodGet, p.Issuer+"/userinfo", nil, "", tok.AccessToken, &info); err != nil {
		return ports.Identity{}, err
	}
	name := info.Name
	if name == "" {
		name = info.Email
	}
	return ports.Identity{
		Provider:    "oidc",
		Subject:     info.Sub,
		Email:       info.Email,
		DisplayName: name,
	}, nil
}

func (p *AuthProvider) doJSON(ctx context.Context, method, rawURL string, body io.Reader, contentType, bearer string, dest any) error {
	var lastErr error
	var bodyBytes []byte
	if body != nil {
		b, err := io.ReadAll(body)
		if err != nil {
			return err
		}
		bodyBytes = b
	}

	for attempt := 0; attempt <= maxRetries; attempt++ {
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
			lastErr = fmt.Errorf("oidc %s: status %d", rawURL, resp.StatusCode)
			continue
		}
		if resp.StatusCode >= 300 {
			return fmt.Errorf("oidc %s: status %d", rawURL, resp.StatusCode)
		}
		if err := json.Unmarshal(payload, dest); err != nil {
			return fmt.Errorf("decode oidc response: %w", err)
		}
		return nil
	}
	return fmt.Errorf("oidc request failed: %w", lastErr)
}
