package live

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const (
	openIDNS               = "http://specs.openid.net/auth/2.0"
	openIDIdentifierSelect = "http://specs.openid.net/auth/2.0/identifier_select"
	steamOpenIDEndpoint    = "https://steamcommunity.com/openid/login"
	steamClaimedIDPrefix   = "https://steamcommunity.com/openid/id/"
	steamAPIBase           = "https://api.steampowered.com"
)

// SteamProvider talks to Steam OpenID 2.0 and the Steam Web API.
type SteamProvider struct {
	APIKey     string
	ReturnURL  string
	OpenIDURL  string
	APIBaseURL string
	HTTP       *http.Client
}

// NewSteamProvider constructs a live Steam client with bounded HTTP timeouts.
func NewSteamProvider(apiKey, returnURL string) *SteamProvider {
	return &SteamProvider{
		APIKey:     apiKey,
		ReturnURL:  returnURL,
		OpenIDURL:  steamOpenIDEndpoint,
		APIBaseURL: steamAPIBase,
		HTTP:       &http.Client{Timeout: httpTimeout},
	}
}

// AuthorizationURL builds the Steam OpenID 2.0 redirect URL.
func (p *SteamProvider) AuthorizationURL(returnTo, realm string) (string, error) {
	if returnTo == "" || realm == "" {
		return "", fmt.Errorf("steam openid return_to and realm are required")
	}
	q := url.Values{}
	q.Set("openid.ns", openIDNS)
	q.Set("openid.mode", "checkid_setup")
	q.Set("openid.return_to", returnTo)
	q.Set("openid.realm", realm)
	q.Set("openid.identity", openIDIdentifierSelect)
	q.Set("openid.claimed_id", openIDIdentifierSelect)
	return p.OpenIDURL + "?" + q.Encode(), nil
}

// VerifyOpenID verifies a Steam OpenID 2.0 callback via check_authentication and returns the SteamID64.
func (p *SteamProvider) VerifyOpenID(ctx context.Context, query url.Values) (string, error) {
	if query.Get("openid.mode") != "id_res" {
		return "", fmt.Errorf("steam openid mode %q is not id_res", query.Get("openid.mode"))
	}
	if query.Get("openid.op_endpoint") != p.OpenIDURL {
		return "", fmt.Errorf("steam openid op_endpoint mismatch")
	}
	if !returnToMatches(query.Get("openid.return_to"), p.ReturnURL) {
		return "", fmt.Errorf("steam openid return_to mismatch")
	}
	if state := query.Get("state"); state != "" {
		returnTo, parseErr := url.Parse(query.Get("openid.return_to"))
		if parseErr != nil || returnTo.Query().Get("state") != state {
			return "", fmt.Errorf("steam openid return_to state mismatch")
		}
	}
	if !hasSignedFields(query.Get("openid.signed"), "op_endpoint", "claimed_id", "identity", "return_to", "response_nonce", "assoc_handle") {
		return "", fmt.Errorf("steam openid missing required signed fields")
	}

	claimed := query.Get("openid.claimed_id")
	if claimed == "" || claimed != query.Get("openid.identity") {
		return "", fmt.Errorf("steam openid claimed_id/identity mismatch")
	}
	steamID, ok := strings.CutPrefix(claimed, steamClaimedIDPrefix)
	if !ok || steamID == "" {
		return "", fmt.Errorf("steam openid unexpected claimed_id")
	}
	if n, err := strconv.ParseUint(steamID, 10, 64); err != nil || n == 0 {
		return "", fmt.Errorf("steam openid invalid steamid64")
	}

	form := url.Values{}
	for k, vals := range query {
		if strings.HasPrefix(k, "openid.") {
			for _, v := range vals {
				form.Add(k, v)
			}
		}
	}
	form.Set("openid.mode", "check_authentication")

	// OpenID response_nonce is single-use, so do not retry check_authentication.
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.OpenIDURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := p.HTTP.Do(req)
	if err != nil {
		return "", fmt.Errorf("steam check_authentication: %w", err)
	}
	body, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
	_ = resp.Body.Close()
	if readErr != nil {
		return "", fmt.Errorf("steam check_authentication read: %w", readErr)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("steam check_authentication: status %d", resp.StatusCode)
	}
	if !openIDKeyValuesValid(string(body)) {
		return "", fmt.Errorf("steam openid assertion is not valid")
	}
	return steamID, nil
}

type getOwnedGamesResponse struct {
	Response struct {
		GameCount *int `json:"game_count"`
		Games     []struct {
			AppID           int64  `json:"appid"`
			Name            string `json:"name"`
			PlaytimeForever int64  `json:"playtime_forever"`
		} `json:"games"`
	} `json:"response"`
}

// GetOwnedGames fetches owned games for steamID and detects private libraries.
func (p *SteamProvider) GetOwnedGames(ctx context.Context, steamID string) (ports.SteamLibrary, error) {
	if p.APIKey == "" {
		return ports.SteamLibrary{}, fmt.Errorf("steam web api key is required")
	}
	q := url.Values{}
	q.Set("key", p.APIKey)
	q.Set("steamid", steamID)
	q.Set("include_appinfo", "1")
	q.Set("include_played_free_games", "1")
	q.Set("format", "json")
	endpoint := strings.TrimRight(p.APIBaseURL, "/") + "/IPlayerService/GetOwnedGames/v0001/?" + q.Encode()

	var payload getOwnedGamesResponse
	var lastErr error
	for attempt := 0; attempt <= maxRetries; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return ports.SteamLibrary{}, ctx.Err()
			case <-time.After(time.Duration(attempt) * 200 * time.Millisecond):
			}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return ports.SteamLibrary{}, err
		}
		resp, err := p.HTTP.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		raw, readErr := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		_ = resp.Body.Close()
		if readErr != nil {
			lastErr = readErr
			continue
		}
		if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("steam GetOwnedGames: status %d", resp.StatusCode)
			continue
		}
		if resp.StatusCode >= 300 {
			return ports.SteamLibrary{}, fmt.Errorf("steam GetOwnedGames: status %d", resp.StatusCode)
		}
		if err := json.Unmarshal(raw, &payload); err != nil {
			return ports.SteamLibrary{}, fmt.Errorf("decode steam GetOwnedGames: %w", err)
		}
		lastErr = nil
		break
	}
	if lastErr != nil {
		return ports.SteamLibrary{}, fmt.Errorf("steam GetOwnedGames failed: %w", lastErr)
	}

	if len(payload.Response.Games) == 0 && (payload.Response.GameCount == nil || *payload.Response.GameCount > 0) {
		return ports.SteamLibrary{Private: true}, nil
	}

	games := make([]ports.SteamOwnedGame, 0, len(payload.Response.Games))
	for _, g := range payload.Response.Games {
		if g.AppID <= 0 {
			continue
		}
		name := strings.TrimSpace(g.Name)
		if name == "" {
			name = fmt.Sprintf("Steam App %d", g.AppID)
		}
		games = append(games, ports.SteamOwnedGame{
			AppID:           g.AppID,
			Name:            name,
			PlaytimeMinutes: max(g.PlaytimeForever, 0),
		})
	}
	return ports.SteamLibrary{Games: games}, nil
}

func returnToMatches(gotRaw, wantRaw string) bool {
	if gotRaw == "" || wantRaw == "" {
		return false
	}
	got, err1 := url.Parse(gotRaw)
	want, err2 := url.Parse(wantRaw)
	if err1 != nil || err2 != nil {
		return false
	}
	return strings.EqualFold(got.Scheme, want.Scheme) &&
		strings.EqualFold(got.Host, want.Host) &&
		got.Path == want.Path
}

func hasSignedFields(signedCSV string, required ...string) bool {
	present := make(map[string]struct{})
	for part := range strings.SplitSeq(signedCSV, ",") {
		present[strings.TrimSpace(part)] = struct{}{}
	}
	for _, field := range required {
		if _, ok := present[field]; !ok {
			return false
		}
	}
	return true
}

func openIDKeyValuesValid(body string) bool {
	var valid bool
	for line := range strings.SplitSeq(strings.ReplaceAll(body, "\r\n", "\n"), "\n") {
		k, v, ok := strings.Cut(strings.TrimSpace(line), ":")
		if !ok {
			continue
		}
		if k == "ns" && v != openIDNS {
			return false
		}
		if k == "is_valid" && v == "true" {
			valid = true
		}
	}
	return valid
}
