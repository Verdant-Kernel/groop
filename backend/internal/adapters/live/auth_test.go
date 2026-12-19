package live_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/live"
)

func TestGoogleAuthorizationURL(t *testing.T) {
	p := live.NewGoogleAuth("client-id", "client-secret", "https://groop.test/api/auth/google/callback")
	raw := p.AuthorizationURL("csrf-state")
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if u.Scheme+"://"+u.Host+u.Path != "https://accounts.google.com/o/oauth2/v2/auth" {
		t.Fatalf("auth url %q", raw)
	}
	q := u.Query()
	if q.Get("client_id") != "client-id" {
		t.Fatalf("client_id=%q", q.Get("client_id"))
	}
	if q.Get("redirect_uri") != "https://groop.test/api/auth/google/callback" {
		t.Fatalf("redirect_uri=%q", q.Get("redirect_uri"))
	}
	if q.Get("response_type") != "code" {
		t.Fatalf("response_type=%q", q.Get("response_type"))
	}
	if q.Get("state") != "csrf-state" {
		t.Fatalf("state=%q", q.Get("state"))
	}
	if !strings.Contains(q.Get("scope"), "openid") || !strings.Contains(q.Get("scope"), "email") {
		t.Fatalf("scope=%q", q.Get("scope"))
	}
}

func TestGoogleExchangeAgainstStub(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("token method %s", r.Method)
		}
		if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/x-www-form-urlencoded") {
			t.Errorf("token content-type %q", ct)
		}
		body, _ := io.ReadAll(r.Body)
		form, err := url.ParseQuery(string(body))
		if err != nil {
			t.Errorf("token form: %v", err)
		}
		if form.Get("grant_type") != "authorization_code" || form.Get("code") != "auth-code" {
			t.Errorf("token form %v", form)
		}
		if form.Get("client_id") != "client-id" || form.Get("client_secret") != "client-secret" {
			t.Errorf("token client %v", form)
		}
		if form.Get("redirect_uri") != "https://groop.test/callback" {
			t.Errorf("redirect_uri %q", form.Get("redirect_uri"))
		}
		_ = json.NewEncoder(w).Encode(map[string]string{
			"access_token": "access-1",
			"id_token":     "id-1",
			"token_type":   "Bearer",
		})
	})
	mux.HandleFunc("/userinfo", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer access-1" {
			t.Errorf("userinfo auth %q", r.Header.Get("Authorization"))
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"sub":            "sub-123",
			"email":          "pat@example.com",
			"email_verified": true,
			"name":           "Pat",
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	p := live.NewGoogleAuth("client-id", "client-secret", "https://groop.test/callback")
	p.TokenURL = srv.URL + "/token"
	p.UserInfoURL = srv.URL + "/userinfo"

	ident, err := p.Exchange(t.Context(), "auth-code")
	if err != nil {
		t.Fatalf("exchange: %v", err)
	}
	if ident.Provider != "google" || ident.Subject != "sub-123" || ident.Email != "pat@example.com" || ident.DisplayName != "Pat" {
		t.Fatalf("identity %+v", ident)
	}
}

func TestGoogleExchangeRejectsUnverifiedEmail(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "access-1"})
	})
	mux.HandleFunc("/userinfo", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"sub":            "sub-123",
			"email":          "pat@example.com",
			"email_verified": false,
			"name":           "Pat",
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	p := live.NewGoogleAuth("client-id", "client-secret", "https://groop.test/callback")
	p.TokenURL = srv.URL + "/token"
	p.UserInfoURL = srv.URL + "/userinfo"

	if _, err := p.Exchange(t.Context(), "auth-code"); err == nil {
		t.Fatal("expected unverified email to fail")
	}
}

func TestGoogleExchangeDoesNotRetryTokenEndpoint(t *testing.T) {
	var hits int
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, _ *http.Request) {
		hits++
		w.WriteHeader(http.StatusBadGateway)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	p := live.NewGoogleAuth("client-id", "client-secret", "https://groop.test/callback")
	p.TokenURL = srv.URL + "/token"
	p.UserInfoURL = srv.URL + "/userinfo"

	if _, err := p.Exchange(t.Context(), "auth-code"); err == nil {
		t.Fatal("expected token failure")
	}
	if hits != 1 {
		t.Fatalf("token hits=%d, want 1", hits)
	}
}

func TestGoogleExchangeRetriesUserInfoOnServerError(t *testing.T) {
	var hits int
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "access-1"})
	})
	mux.HandleFunc("/userinfo", func(w http.ResponseWriter, _ *http.Request) {
		hits++
		if hits == 1 {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"sub":            "sub-123",
			"email":          "pat@example.com",
			"email_verified": true,
			"name":           "Pat",
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	p := live.NewGoogleAuth("client-id", "client-secret", "https://groop.test/callback")
	p.TokenURL = srv.URL + "/token"
	p.UserInfoURL = srv.URL + "/userinfo"

	if _, err := p.Exchange(t.Context(), "auth-code"); err != nil {
		t.Fatalf("exchange after retry: %v", err)
	}
	if hits < 2 {
		t.Fatalf("userinfo hits=%d, want retry", hits)
	}
}
