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

func TestSteamOpenIDAuthorizationURL(t *testing.T) {
	p := live.NewSteamProvider("steam-api-key", "https://groop.test/api/platform/steam/callback")
	raw, err := p.AuthorizationURL("https://groop.test/api/platform/steam/callback?state=csrf-123", "https://groop.test")
	if err != nil {
		t.Fatalf("auth url: %v", err)
	}
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if u.Scheme+"://"+u.Host+u.Path != "https://steamcommunity.com/openid/login" {
		t.Fatalf("unexpected openid endpoint: %q", raw)
	}
	q := u.Query()
	if q.Get("openid.ns") != "http://specs.openid.net/auth/2.0" {
		t.Fatalf("openid.ns=%q", q.Get("openid.ns"))
	}
	if q.Get("openid.mode") != "checkid_setup" {
		t.Fatalf("openid.mode=%q", q.Get("openid.mode"))
	}
	if q.Get("openid.return_to") != "https://groop.test/api/platform/steam/callback?state=csrf-123" {
		t.Fatalf("openid.return_to=%q", q.Get("openid.return_to"))
	}
	if q.Get("openid.realm") != "https://groop.test" {
		t.Fatalf("openid.realm=%q", q.Get("openid.realm"))
	}
	if q.Get("openid.identity") != "http://specs.openid.net/auth/2.0/identifier_select" {
		t.Fatalf("openid.identity=%q", q.Get("openid.identity"))
	}
	if q.Get("openid.claimed_id") != "http://specs.openid.net/auth/2.0/identifier_select" {
		t.Fatalf("openid.claimed_id=%q", q.Get("openid.claimed_id"))
	}
}

func validSteamCallbackQuery(opEndpoint, returnTo, steamID string) url.Values {
	claimed := "https://steamcommunity.com/openid/id/" + steamID
	q := url.Values{}
	q.Set("state", "csrf-123")
	q.Set("openid.ns", "http://specs.openid.net/auth/2.0")
	q.Set("openid.mode", "id_res")
	q.Set("openid.op_endpoint", opEndpoint)
	q.Set("openid.claimed_id", claimed)
	q.Set("openid.identity", claimed)
	q.Set("openid.return_to", returnTo)
	q.Set("openid.response_nonce", "2026-12-20T02:00:00Znonce")
	q.Set("openid.assoc_handle", "1234567890")
	q.Set("openid.signed", "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle")
	q.Set("openid.sig", "base64sig==")
	return q
}

func TestSteamVerifyOpenIDAgainstStub(t *testing.T) {
	var hits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		if r.Method != http.MethodPost {
			t.Errorf("method=%s, want POST", r.Method)
		}
		if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/x-www-form-urlencoded") {
			t.Errorf("content-type=%q", ct)
		}
		body, _ := io.ReadAll(r.Body)
		form, err := url.ParseQuery(string(body))
		if err != nil {
			t.Errorf("parse form: %v", err)
		}
		if form.Get("openid.mode") != "check_authentication" {
			t.Errorf("openid.mode=%q, want check_authentication", form.Get("openid.mode"))
		}
		if form.Get("openid.sig") != "base64sig==" {
			t.Errorf("openid.sig=%q", form.Get("openid.sig"))
		}
		if form.Get("state") != "" {
			t.Errorf("non-openid param state leaked to check_authentication: %q", form.Get("state"))
		}
		_, _ = io.WriteString(w, "ns:http://specs.openid.net/auth/2.0\nis_valid:true\n")
	}))
	t.Cleanup(srv.Close)

	p := live.NewSteamProvider("steam-api-key", "https://groop.test/api/platform/steam/callback")
	p.OpenIDURL = srv.URL + "/openid/login"

	q := validSteamCallbackQuery(p.OpenIDURL, "https://groop.test/api/platform/steam/callback?state=csrf-123", "76561198012345678")
	steamID, err := p.VerifyOpenID(t.Context(), q)
	if err != nil {
		t.Fatalf("verify: %v", err)
	}
	if steamID != "76561198012345678" {
		t.Fatalf("steamID=%q, want 76561198012345678", steamID)
	}
	if hits != 1 {
		t.Fatalf("hits=%d, want 1", hits)
	}
}

func TestSteamVerifyOpenIDDoesNotRetrySingleUseNonce(t *testing.T) {
	var hits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits++
		w.WriteHeader(http.StatusBadGateway)
	}))
	t.Cleanup(srv.Close)

	returnURL := "https://groop.test/api/platform/steam/callback"
	p := live.NewSteamProvider("steam-api-key", returnURL)
	p.OpenIDURL = srv.URL

	q := validSteamCallbackQuery(p.OpenIDURL, returnURL+"?state=csrf-123", "76561198012345678")
	if _, err := p.VerifyOpenID(t.Context(), q); err == nil {
		t.Fatal("expected check_authentication failure")
	}
	if hits != 1 {
		t.Fatalf("hits=%d, want 1", hits)
	}
}

func TestSteamVerifyOpenIDRejectsTamperedOrInvalidPayloads(t *testing.T) {
	validSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "ns:http://specs.openid.net/auth/2.0\nis_valid:true\n")
	}))
	t.Cleanup(validSrv.Close)

	invalidSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "ns:http://specs.openid.net/auth/2.0\nis_valid:false\n")
	}))
	t.Cleanup(invalidSrv.Close)

	returnURL := "https://groop.test/api/platform/steam/callback"
	p := live.NewSteamProvider("steam-api-key", returnURL)
	p.OpenIDURL = validSrv.URL

	cases := []struct {
		name   string
		mutate func(url.Values)
		opURL  string
	}{
		{
			name:  "is_valid false from Steam",
			opURL: invalidSrv.URL,
		},
		{
			name: "cancel mode",
			mutate: func(q url.Values) {
				q.Set("openid.mode", "cancel")
			},
		},
		{
			name: "mismatched op_endpoint",
			mutate: func(q url.Values) {
				q.Set("openid.op_endpoint", "https://evil.example/openid")
			},
		},
		{
			name: "mismatched return_to host",
			mutate: func(q url.Values) {
				q.Set("openid.return_to", "https://evil.example/api/platform/steam/callback?state=csrf-123")
			},
		},
		{
			name: "mismatched claimed_id and identity",
			mutate: func(q url.Values) {
				q.Set("openid.identity", "https://steamcommunity.com/openid/id/76561198099999999")
			},
		},
		{
			name: "non-numeric steam id",
			mutate: func(q url.Values) {
				q.Set("openid.claimed_id", "https://steamcommunity.com/openid/id/not-a-number")
				q.Set("openid.identity", "https://steamcommunity.com/openid/id/not-a-number")
			},
		},
		{
			name: "unsigned claimed_id",
			mutate: func(q url.Values) {
				q.Set("openid.signed", "signed,op_endpoint,return_to,response_nonce,assoc_handle")
			},
		},
		{
			name: "return_to state does not match callback state",
			mutate: func(q url.Values) {
				q.Set("openid.return_to", returnURL+"?state=other-state")
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			opURL := validSrv.URL
			if tc.opURL != "" {
				opURL = tc.opURL
			}
			prov := live.NewSteamProvider("steam-api-key", returnURL)
			prov.OpenIDURL = opURL
			q := validSteamCallbackQuery(opURL, returnURL+"?state=csrf-123", "76561198012345678")
			if tc.mutate != nil {
				tc.mutate(q)
			}
			if _, err := prov.VerifyOpenID(t.Context(), q); err == nil {
				t.Fatalf("expected %s to fail", tc.name)
			}
		})
	}
}

func TestSteamGetOwnedGamesPublicPrivateAndRetry(t *testing.T) {
	t.Run("public library", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/IPlayerService/GetOwnedGames/v0001/" {
				t.Errorf("path=%q", r.URL.Path)
			}
			q := r.URL.Query()
			if q.Get("key") != "steam-api-key" || q.Get("steamid") != "76561198012345678" {
				t.Errorf("query=%v", q)
			}
			if q.Get("include_appinfo") != "1" || q.Get("include_played_free_games") != "1" {
				t.Errorf("flags=%v", q)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"response": map[string]any{
					"game_count": 2,
					"games": []map[string]any{
						{"appid": 553850, "name": "HELLDIVERS 2", "playtime_forever": 640},
						{"appid": 548430, "name": "Deep Rock Galactic", "playtime_forever": 120},
					},
				},
			})
		}))
		t.Cleanup(srv.Close)

		p := live.NewSteamProvider("steam-api-key", "https://groop.test/api/platform/steam/callback")
		p.APIBaseURL = srv.URL

		lib, err := p.GetOwnedGames(t.Context(), "76561198012345678")
		if err != nil {
			t.Fatalf("GetOwnedGames: %v", err)
		}
		if lib.Private {
			t.Fatal("expected public library")
		}
		if len(lib.Games) != 2 || lib.Games[0].AppID != 553850 || lib.Games[0].Name != "HELLDIVERS 2" || lib.Games[0].PlaytimeMinutes != 640 {
			t.Fatalf("games=%+v", lib.Games)
		}
	})

	t.Run("private library returns empty response object", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `{"response":{}}`)
		}))
		t.Cleanup(srv.Close)

		p := live.NewSteamProvider("steam-api-key", "https://groop.test/api/platform/steam/callback")
		p.APIBaseURL = srv.URL

		lib, err := p.GetOwnedGames(t.Context(), "76561198012345678")
		if err != nil {
			t.Fatalf("GetOwnedGames private: %v", err)
		}
		if !lib.Private || len(lib.Games) != 0 {
			t.Fatalf("expected private library, got %+v", lib)
		}
	})

	t.Run("retries transient 503 then succeeds", func(t *testing.T) {
		var hits int
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			hits++
			if hits == 1 {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			_, _ = io.WriteString(w, `{"response":{"game_count":0,"games":[]}}`)
		}))
		t.Cleanup(srv.Close)

		p := live.NewSteamProvider("steam-api-key", "https://groop.test/api/platform/steam/callback")
		p.APIBaseURL = srv.URL

		lib, err := p.GetOwnedGames(t.Context(), "76561198012345678")
		if err != nil {
			t.Fatalf("GetOwnedGames retry: %v", err)
		}
		if lib.Private || hits != 2 {
			t.Fatalf("private=%v hits=%d", lib.Private, hits)
		}
	})

	t.Run("403 forbidden api key returns error without retry", func(t *testing.T) {
		var hits int
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			hits++
			w.WriteHeader(http.StatusForbidden)
		}))
		t.Cleanup(srv.Close)

		p := live.NewSteamProvider("bad-key", "https://groop.test/api/platform/steam/callback")
		p.APIBaseURL = srv.URL

		if _, err := p.GetOwnedGames(t.Context(), "76561198012345678"); err == nil {
			t.Fatal("expected 403 error")
		}
		if hits != 1 {
			t.Fatalf("hits=%d, want 1", hits)
		}
	})
}
