package live

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const (
	igdbAPIBase     = "https://api.igdb.com/v4"
	twitchTokenURL  = "https://id.twitch.tv/oauth2/token"
	igdbSteamSource = 1
)

// IGDBProvider fetches Game metadata from IGDB with a cached Twitch app token.
type IGDBProvider struct {
	ClientID     string
	ClientSecret string
	APIBaseURL   string
	TokenURL     string
	HTTP         *http.Client

	mu          sync.Mutex
	accessToken string
	tokenExpiry time.Time
}

// NewIGDB constructs a live IGDB client.
func NewIGDB(clientID, clientSecret string) *IGDBProvider {
	return &IGDBProvider{
		ClientID:     clientID,
		ClientSecret: clientSecret,
		APIBaseURL:   igdbAPIBase,
		TokenURL:     twitchTokenURL,
		HTTP:         &http.Client{Timeout: httpTimeout},
	}
}

type twitchTokenResponse struct {
	AccessToken string `json:"access_token"`
	ExpiresIn   int    `json:"expires_in"`
}

type igdbExternalGame struct {
	Game               int64  `json:"game"`
	UID                string `json:"uid"`
	Category           int    `json:"category"`
	ExternalGameSource int    `json:"external_game_source"`
}

type igdbCover struct {
	URL string `json:"url"`
}

type igdbNamed struct {
	Name string `json:"name"`
}

type igdbMultiplayer struct {
	OnlineMax     int `json:"onlinemax"`
	OnlineCoopMax int `json:"onlinecoopmax"`
	OfflineMax    int `json:"offlinemax"`
	LanMax        int `json:"lancoopmax"`
}

type igdbGame struct {
	ID                int64                 `json:"id"`
	Name              string                `json:"name"`
	Summary           string                `json:"summary"`
	Cover             *igdbCover            `json:"cover"`
	Genres            []igdbNamed           `json:"genres"`
	Themes            []igdbNamed           `json:"themes"`
	GameModes         []int                 `json:"game_modes"`
	MultiplayerModes  []igdbMultiplayer     `json:"multiplayer_modes"`
	FirstReleaseDate  int64                 `json:"first_release_date"`
	GameStatus        int                   `json:"game_status"`
	Status            int                   `json:"status"`
	InvolvedCompanies []igdbInvolvedCompany `json:"involved_companies"`
}

type igdbInvolvedCompany struct {
	Developer bool      `json:"developer"`
	Publisher bool      `json:"publisher"`
	Company   igdbNamed `json:"company"`
}

// Fetch looks up the given Games on IGDB via Steam AppID batch queries.
func (p *IGDBProvider) Fetch(ctx context.Context, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	out := make(map[int64]ports.SourceRecord, len(games))
	if len(games) == 0 {
		return out, nil
	}
	token, err := p.token(ctx)
	if err != nil {
		return nil, err
	}

	steamToLocal := map[string][]int64{}
	uids := make([]string, 0, len(games))
	igdbOnly := map[int64][]int64{}
	igdbOnlyIDs := make([]string, 0)
	for _, g := range games {
		if g.SteamAppID > 0 {
			uid := strconv.FormatInt(g.SteamAppID, 10)
			if _, seen := steamToLocal[uid]; !seen {
				uids = append(uids, uid)
			}
			steamToLocal[uid] = append(steamToLocal[uid], g.ID)
			continue
		}
		if g.IGDBID <= 0 {
			continue
		}
		if _, seen := igdbOnly[g.IGDBID]; !seen {
			igdbOnlyIDs = append(igdbOnlyIDs, strconv.FormatInt(g.IGDBID, 10))
		}
		igdbOnly[g.IGDBID] = append(igdbOnly[g.IGDBID], g.ID)
	}
	if len(uids) == 0 && len(igdbOnlyIDs) == 0 {
		return out, nil
	}
	if len(uids) == 0 {
		return p.fetchByIGDBIDs(ctx, token, igdbOnly, igdbOnlyIDs, out)
	}

	quoted := make([]string, 0, len(uids))
	for _, uid := range uids {
		quoted = append(quoted, `"`+uid+`"`)
	}
	extQuery := fmt.Sprintf(
		`fields game,uid,category,external_game_source; where uid = (%s) & (external_game_source = %d | category = %d); limit 500;`,
		strings.Join(quoted, ","), igdbSteamSource, igdbSteamSource,
	)
	var externals []igdbExternalGame
	if err := p.postApicalypse(ctx, token, "/external_games", extQuery, &externals); err != nil {
		return nil, err
	}
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-time.After(250 * time.Millisecond):
	}

	igdbToLocal := map[int64][]int64{}
	igdbIDs := make([]string, 0, len(externals))
	seenIGDB := map[int64]struct{}{}
	for _, ext := range externals {
		if ext.Game <= 0 {
			continue
		}
		locals := steamToLocal[ext.UID]
		igdbToLocal[ext.Game] = append(igdbToLocal[ext.Game], locals...)
		if _, ok := seenIGDB[ext.Game]; !ok {
			seenIGDB[ext.Game] = struct{}{}
			igdbIDs = append(igdbIDs, strconv.FormatInt(ext.Game, 10))
		}
	}
	if len(igdbIDs) == 0 {
		if len(igdbOnlyIDs) == 0 {
			return out, nil
		}
		return p.fetchByIGDBIDs(ctx, token, igdbOnly, igdbOnlyIDs, out)
	}

	gameQuery := fmt.Sprintf(
		`fields name,summary,cover.url,genres.name,themes.name,game_modes,multiplayer_modes.*,first_release_date,game_status,status,involved_companies.developer,involved_companies.publisher,involved_companies.company.name; where id = (%s); limit 500;`,
		strings.Join(igdbIDs, ","),
	)
	var igdbGames []igdbGame
	if err := p.postApicalypse(ctx, token, "/games", gameQuery, &igdbGames); err != nil {
		return nil, err
	}
	for _, game := range igdbGames {
		rec := igdbRecord(game)
		for _, localID := range igdbToLocal[game.ID] {
			out[localID] = rec
		}
	}
	if len(igdbOnlyIDs) == 0 {
		return out, nil
	}
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-time.After(250 * time.Millisecond):
	}
	return p.fetchByIGDBIDs(ctx, token, igdbOnly, igdbOnlyIDs, out)
}

func (p *IGDBProvider) fetchByIGDBIDs(ctx context.Context, token string, igdbToLocal map[int64][]int64, igdbIDs []string, out map[int64]ports.SourceRecord) (map[int64]ports.SourceRecord, error) {
	gameQuery := fmt.Sprintf(
		`fields name,summary,cover.url,genres.name,themes.name,game_modes,multiplayer_modes.*,first_release_date,game_status,status,involved_companies.developer,involved_companies.publisher,involved_companies.company.name; where id = (%s); limit 500;`,
		strings.Join(igdbIDs, ","),
	)
	var igdbGames []igdbGame
	if err := p.postApicalypse(ctx, token, "/games", gameQuery, &igdbGames); err != nil {
		return nil, err
	}
	for _, game := range igdbGames {
		rec := igdbRecord(game)
		for _, localID := range igdbToLocal[game.ID] {
			out[localID] = rec
		}
	}
	return out, nil
}

// Search runs a structured IGDB Discover query and attaches Steam AppIDs when known.
func (p *IGDBProvider) Search(ctx context.Context, q ports.DiscoverQuery) ([]ports.DiscoverHit, error) {
	token, err := p.token(ctx)
	if err != nil {
		return nil, err
	}
	var games []igdbGame
	if err := p.postApicalypse(ctx, token, "/games", discoverSearchQuery(q), &games); err != nil {
		return nil, err
	}
	return p.hitsFromGames(ctx, token, games)
}

// Lookup fetches one IGDB Game by ID for Track import.
func (p *IGDBProvider) Lookup(ctx context.Context, igdbID int64) (ports.DiscoverHit, error) {
	if igdbID <= 0 {
		return ports.DiscoverHit{}, ports.ErrDiscoverNotFound
	}
	token, err := p.token(ctx)
	if err != nil {
		return ports.DiscoverHit{}, err
	}
	query := fmt.Sprintf(
		`fields name,cover.url,genres.name,themes.name,game_modes,multiplayer_modes.*,first_release_date,game_status,status; where id = %d; limit 1;`,
		igdbID,
	)
	var games []igdbGame
	if err := p.postApicalypse(ctx, token, "/games", query, &games); err != nil {
		return ports.DiscoverHit{}, err
	}
	hits, err := p.hitsFromGames(ctx, token, games)
	if err != nil {
		return ports.DiscoverHit{}, err
	}
	if len(hits) == 0 {
		return ports.DiscoverHit{}, ports.ErrDiscoverNotFound
	}
	return hits[0], nil
}

func (p *IGDBProvider) hitsFromGames(ctx context.Context, token string, games []igdbGame) ([]ports.DiscoverHit, error) {
	steamByIGDB, err := p.steamIDsForGames(ctx, token, games)
	if err != nil {
		return nil, err
	}
	hits := make([]ports.DiscoverHit, 0, len(games))
	for _, game := range games {
		rec := igdbRecord(game)
		hit := ports.DiscoverHit{
			IGDBID:       game.ID,
			SteamAppID:   steamByIGDB[game.ID],
			Name:         game.Name,
			CoverURL:     rec.CoverURL,
			ReleaseStage: rec.ReleaseStage,
			Genres:       rec.Genres,
			Themes:       rec.Tags,
			Modes:        rec.Modes,
			PlayerMax:    playerMax(rec),
		}
		if hit.ReleaseStage == "" {
			hit.ReleaseStage = "released"
		}
		hits = append(hits, hit)
	}
	return hits, nil
}

func (p *IGDBProvider) steamIDsForGames(ctx context.Context, token string, games []igdbGame) (map[int64]int64, error) {
	out := map[int64]int64{}
	if len(games) == 0 {
		return out, nil
	}
	ids := make([]string, 0, len(games))
	for _, game := range games {
		ids = append(ids, strconv.FormatInt(game.ID, 10))
	}
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-time.After(250 * time.Millisecond):
	}
	query := fmt.Sprintf(
		`fields game,uid,category,external_game_source; where game = (%s) & (external_game_source = %d | category = %d); limit 500;`,
		strings.Join(ids, ","), igdbSteamSource, igdbSteamSource,
	)
	var externals []igdbExternalGame
	if err := p.postApicalypse(ctx, token, "/external_games", query, &externals); err != nil {
		return nil, err
	}
	for _, ext := range externals {
		appID, err := strconv.ParseInt(ext.UID, 10, 64)
		if err != nil || appID <= 0 || ext.Game <= 0 {
			continue
		}
		if _, exists := out[ext.Game]; !exists {
			out[ext.Game] = appID
		}
	}
	return out, nil
}

func discoverSearchQuery(q ports.DiscoverQuery) string {
	var b strings.Builder
	if text := strings.TrimSpace(q.Text); text != "" {
		b.WriteString(`search "`)
		b.WriteString(escapeApicalypse(text))
		b.WriteString(`";`)
	}
	b.WriteString(`fields name,cover.url,genres.name,themes.name,game_modes,multiplayer_modes.*,first_release_date,game_status,status;`)
	where := discoverWhere(q)
	if where != "" {
		b.WriteString(` where `)
		b.WriteString(where)
		b.WriteString(`;`)
	}
	b.WriteString(` limit 20;`)
	return b.String()
}

func discoverWhere(q ports.DiscoverQuery) string {
	parts := make([]string, 0, 4)
	if q.PlayerCount > 0 {
		n := strconv.Itoa(q.PlayerCount)
		parts = append(parts, `(multiplayer_modes.onlinemax >= `+n+` | multiplayer_modes.onlinecoopmax >= `+n+` | multiplayer_modes.offlinemax >= `+n+` | multiplayer_modes.lancoopmax >= `+n+`)`)
	}
	switch q.Mode {
	case "coop":
		parts = append(parts, `game_modes = 3`)
	case "multiplayer":
		parts = append(parts, `game_modes = (2,3,4,5,6)`)
	}
	if genre := strings.TrimSpace(q.Genre); genre != "" {
		escaped := escapeApicalypse(genre)
		parts = append(parts, `(genres.name ~ *"`+escaped+`"* | themes.name ~ *"`+escaped+`"*)`)
	}
	now := strconv.FormatInt(time.Now().Unix(), 10)
	switch q.ReleaseStage {
	case "early_access":
		parts = append(parts, `(game_status = 4 | status = 4)`)
	case "upcoming":
		parts = append(parts, `(first_release_date > `+now+` & (game_status != 4 | game_status = null) & (status != 4 | status = null))`)
	case "released":
		parts = append(parts, `((game_status != 4 | game_status = null) & (status != 4 | status = null) & (first_release_date = null | first_release_date <= `+now+`))`)
	}
	return strings.Join(parts, " & ")
}

func escapeApicalypse(raw string) string {
	raw = strings.ReplaceAll(raw, `\`, `\\`)
	return strings.ReplaceAll(raw, `"`, `\"`)
}

func playerMax(rec ports.SourceRecord) int {
	max := 0
	for _, n := range []*int{rec.OnlineMax, rec.OnlineCoopMax, rec.LanMax, rec.LocalMax} {
		if n != nil && *n > max {
			max = *n
		}
	}
	return max
}

func (p *IGDBProvider) token(ctx context.Context) (string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.accessToken != "" && time.Now().Before(p.tokenExpiry) {
		return p.accessToken, nil
	}
	form := url.Values{}
	form.Set("client_id", p.ClientID)
	form.Set("client_secret", p.ClientSecret)
	form.Set("grant_type", "client_credentials")
	endpoint := p.TokenURL + "?" + form.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return "", err
	}
	payload, status, _, err := doBytes(ctx, p.HTTP, req, 1<<20)
	if err != nil {
		return "", fmt.Errorf("igdb token: %w", err)
	}
	if status >= 300 {
		return "", fmt.Errorf("igdb token: status %d", status)
	}
	var tok twitchTokenResponse
	if err := json.Unmarshal(payload, &tok); err != nil {
		return "", fmt.Errorf("decode igdb token: %w", err)
	}
	if tok.AccessToken == "" {
		return "", fmt.Errorf("igdb token missing access_token")
	}
	ttl := time.Duration(tok.ExpiresIn) * time.Second
	if ttl <= 0 {
		ttl = 30 * time.Minute
	}
	p.accessToken = tok.AccessToken
	p.tokenExpiry = time.Now().Add(ttl - time.Minute)
	return p.accessToken, nil
}

func (p *IGDBProvider) postApicalypse(ctx context.Context, token, path, query string, dest any) error {
	endpoint := strings.TrimRight(p.APIBaseURL, "/") + path
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader([]byte(query)))
	if err != nil {
		return err
	}
	req.Header.Set("Client-ID", p.ClientID)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")
	req.GetBody = func() (io.ReadCloser, error) {
		return io.NopCloser(bytes.NewReader([]byte(query))), nil
	}
	payload, status, _, err := doBytes(ctx, p.HTTP, req, 4<<20)
	if err != nil {
		return fmt.Errorf("igdb %s: %w", path, err)
	}
	if status >= 300 {
		return fmt.Errorf("igdb %s: status %d", path, status)
	}
	if err := json.Unmarshal(payload, dest); err != nil {
		return fmt.Errorf("decode igdb %s: %w", path, err)
	}
	return nil
}

func igdbRecord(game igdbGame) ports.SourceRecord {
	rec := ports.SourceRecord{
		IGDBID:      game.ID,
		Description: strings.TrimSpace(game.Summary),
	}
	if game.Cover != nil {
		rec.CoverURL = igdbCoverURL(game.Cover.URL)
	}
	for _, g := range game.Genres {
		if g.Name != "" {
			rec.Genres = append(rec.Genres, g.Name)
		}
	}
	for _, t := range game.Themes {
		if t.Name != "" {
			rec.Tags = append(rec.Tags, t.Name)
		}
	}
	modes := map[int]string{1: "singleplayer", 2: "multiplayer", 3: "coop", 4: "multiplayer", 5: "mmo", 6: "pvp"}
	seen := map[string]struct{}{}
	onlySingle := len(game.GameModes) > 0
	for _, id := range game.GameModes {
		name := modes[id]
		if name == "" {
			continue
		}
		if name != "singleplayer" {
			onlySingle = false
		}
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}
		rec.Modes = append(rec.Modes, name)
	}
	if onlySingle {
		v := true
		rec.SinglePlayerOnly = &v
	}
	var online, coop, lan, local int
	for _, mp := range game.MultiplayerModes {
		if mp.OnlineMax > online {
			online = mp.OnlineMax
		}
		if mp.OnlineCoopMax > coop {
			coop = mp.OnlineCoopMax
		}
		if mp.LanMax > lan {
			lan = mp.LanMax
		}
		if mp.OfflineMax > local {
			local = mp.OfflineMax
		}
	}
	if online > 0 {
		rec.OnlineMax = &online
	}
	if coop > 0 {
		rec.OnlineCoopMax = &coop
	}
	if lan > 0 {
		rec.LanMax = &lan
	}
	if local > 0 {
		rec.LocalMax = &local
	}
	status := game.GameStatus
	if status == 0 {
		status = game.Status
	}
	switch status {
	case 4:
		rec.ReleaseStage = "early_access"
	default:
		if game.FirstReleaseDate > time.Now().Unix() {
			rec.ReleaseStage = "upcoming"
		} else if game.FirstReleaseDate > 0 || status == 0 {
			rec.ReleaseStage = "released"
		}
	}
	if game.FirstReleaseDate > 0 {
		rec.ReleaseDate = time.Unix(game.FirstReleaseDate, 0).UTC().Format("2006-01-02")
	}
	var developers, publishers []string
	for _, involved := range game.InvolvedCompanies {
		name := strings.TrimSpace(involved.Company.Name)
		if name == "" {
			continue
		}
		if involved.Developer {
			developers = append(developers, name)
		}
		if involved.Publisher {
			publishers = append(publishers, name)
		}
	}
	rec.Developer = strings.Join(developers, ", ")
	rec.Publisher = strings.Join(publishers, ", ")
	return rec
}

func igdbCoverURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if strings.HasPrefix(raw, "//") {
		raw = "https:" + raw
	}
	return strings.Replace(raw, "t_thumb", "t_cover_big", 1)
}
