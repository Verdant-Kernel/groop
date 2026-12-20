package live

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const (
	pcgwExportURL = "https://www.pcgamingwiki.com/wiki/Special:CargoExport"
	pcgwUserAgent = "Groop/0.1 (https://github.com/Verdant-Kernel/groop)"
)

// PCGamingWikiProvider fetches Game metadata from the PCGamingWiki Cargo export API.
type PCGamingWikiProvider struct {
	ExportURL string
	HTTP      *http.Client
}

// NewPCGamingWiki constructs a live PCGamingWiki client.
func NewPCGamingWiki() *PCGamingWikiProvider {
	return &PCGamingWikiProvider{
		ExportURL: pcgwExportURL,
		HTTP:      &http.Client{Timeout: httpTimeout},
	}
}

type pcgwRow struct {
	Page          string          `json:"Page"`
	SteamAppID    json.RawMessage `json:"Steam AppID"`
	Modes         json.RawMessage `json:"Modes"`
	Online        string          `json:"Online"`
	OnlinePlayers json.RawMessage `json:"Online players"`
	LANPlayers    json.RawMessage `json:"LAN players"`
	LocalPlayers  json.RawMessage `json:"Local players"`
	CoverURL      string          `json:"Cover URL"`
	Genres        json.RawMessage `json:"Genres"`
	Released      json.RawMessage `json:"Released"`
}

// Fetch queries Cargo by Steam AppID for the given Games.
func (p *PCGamingWikiProvider) Fetch(ctx context.Context, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	out := make(map[int64]ports.SourceRecord, len(games))
	clauses := make([]string, 0, len(games))
	byApp := map[int64][]int64{}
	for _, g := range games {
		if g.SteamAppID <= 0 {
			continue
		}
		if _, seen := byApp[g.SteamAppID]; !seen {
			clauses = append(clauses, fmt.Sprintf(`Game.Steam_AppID HOLDS "%d"`, g.SteamAppID))
		}
		byApp[g.SteamAppID] = append(byApp[g.SteamAppID], g.ID)
	}
	if len(clauses) == 0 {
		return out, nil
	}
	where := strings.Join(clauses, " OR ")

	gameRows, err := p.cargo(ctx, url.Values{
		"tables": {"Game"},
		"fields": {"Game._pageName=Page,Game.Steam_AppID,Game.Modes,Game.Cover_URL,Game.Genres,Game.Released"},
		"where":  {where},
		"limit":  {"50"},
		"format": {"json"},
	})
	if err != nil {
		return nil, err
	}
	mpRows, err := p.cargo(ctx, url.Values{
		"tables":  {"Game,Multiplayer"},
		"fields":  {"Game._pageName=Page,Game.Steam_AppID,Game.Modes,Multiplayer.Online,Multiplayer.Online_players,Multiplayer.LAN_players,Multiplayer.Local_players,Game.Cover_URL,Game.Genres,Game.Released"},
		"join_on": {"Game._pageID=Multiplayer._pageID"},
		"where":   {where},
		"limit":   {"50"},
		"format":  {"json"},
	})
	if err != nil {
		return nil, err
	}

	byPage := map[string]ports.SourceRecord{}
	pageApps := map[string][]int64{}
	for _, row := range gameRows {
		byPage[row.Page] = pcgwRecord(row)
		pageApps[row.Page] = parseAppIDs(row.SteamAppID)
	}
	for _, row := range mpRows {
		rec := byPage[row.Page]
		applyPCGWMultiplayer(&rec, row)
		byPage[row.Page] = rec
		if len(pageApps[row.Page]) == 0 {
			pageApps[row.Page] = parseAppIDs(row.SteamAppID)
		}
	}
	for page, rec := range byPage {
		for _, appID := range pageApps[page] {
			for _, localID := range byApp[appID] {
				out[localID] = rec
			}
		}
	}
	return out, nil
}

func (p *PCGamingWikiProvider) cargo(ctx context.Context, q url.Values) ([]pcgwRow, error) {
	endpoint := p.ExportURL + "?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", pcgwUserAgent)
	payload, status, contentType, err := doBytes(ctx, p.HTTP, req, 4<<20)
	if err != nil {
		logPCGWFailure(status, contentType, err, payload)
		return nil, fmt.Errorf("pcgamingwiki cargo: %w", err)
	}
	if status >= 300 {
		err := fmt.Errorf("pcgamingwiki cargo: status %d", status)
		logPCGWFailure(status, contentType, err, payload)
		return nil, err
	}
	var rows []pcgwRow
	if err := json.Unmarshal(payload, &rows); err != nil {
		err := fmt.Errorf("decode pcgamingwiki cargo: %w", err)
		logPCGWFailure(status, contentType, err, payload)
		return nil, err
	}
	return rows, nil
}

func logPCGWFailure(status int, contentType string, err error, body []byte) {
	log.Printf("pcgamingwiki cargo failed: status=%d content_type=%q err=%v body=%q", status, contentType, err, clipLogBody(body))
}

func clipLogBody(body []byte) string {
	const limit = 180
	text := strings.Join(strings.Fields(string(body)), " ")
	if len(text) > limit {
		return text[:limit]
	}
	return text
}

func pcgwRecord(row pcgwRow) ports.SourceRecord {
	rec := ports.SourceRecord{
		CoverURL:    strings.TrimSpace(row.CoverURL),
		Genres:      parseStringList(row.Genres),
		ReleaseDate: firstDate(row.Released),
		Modes:       pcgwModes(row.Modes),
	}
	if rec.CoverURL != "" && strings.HasPrefix(rec.CoverURL, "//") {
		rec.CoverURL = "https:" + rec.CoverURL
	}
	applyPCGWMultiplayer(&rec, row)
	return rec
}

func applyPCGWMultiplayer(rec *ports.SourceRecord, row pcgwRow) {
	if n := parsePlayerCount(row.OnlinePlayers); n != nil {
		rec.OnlineMax = n
	}
	if n := parsePlayerCount(row.LANPlayers); n != nil {
		rec.LanMax = n
	}
	if n := parsePlayerCount(row.LocalPlayers); n != nil {
		rec.LocalMax = n
	}
	if modes := pcgwModes(row.Modes); len(modes) > 0 {
		rec.Modes = modes
	}
	if strings.EqualFold(row.Online, "true") && !containsMode(rec.Modes, "multiplayer") {
		rec.Modes = append(rec.Modes, "multiplayer")
	}
	if confirmedPCGWSinglePlayer(*rec, row.Online) {
		v := true
		rec.SinglePlayerOnly = &v
		if !containsMode(rec.Modes, "singleplayer") {
			rec.Modes = append(rec.Modes, "singleplayer")
		}
	}
}

func pcgwModes(raw json.RawMessage) []string {
	var out []string
	for _, mode := range parseStringList(raw) {
		switch strings.ToLower(strings.TrimSpace(mode)) {
		case "singleplayer", "single-player", "single player":
			out = appendUniqueMode(out, "singleplayer")
		case "multiplayer", "multi-player", "multi player":
			out = appendUniqueMode(out, "multiplayer")
		case "co-op", "coop":
			out = appendUniqueMode(out, "coop")
		}
	}
	return out
}

func confirmedPCGWSinglePlayer(rec ports.SourceRecord, online string) bool {
	if containsMode(rec.Modes, "multiplayer") || containsMode(rec.Modes, "coop") {
		return false
	}
	if len(rec.Modes) == 1 && rec.Modes[0] == "singleplayer" {
		return true
	}
	return strings.EqualFold(online, "false")
}

func containsMode(modes []string, want string) bool {
	for _, mode := range modes {
		if mode == want {
			return true
		}
	}
	return false
}

func appendUniqueMode(modes []string, value string) []string {
	if containsMode(modes, value) {
		return modes
	}
	return append(modes, value)
}

func parseAppIDs(raw json.RawMessage) []int64 {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	var many []any
	if err := json.Unmarshal(raw, &many); err == nil {
		out := make([]int64, 0, len(many))
		for _, item := range many {
			if id := anyToInt64(item); id > 0 {
				out = append(out, id)
			}
		}
		return out
	}
	var one any
	if err := json.Unmarshal(raw, &one); err == nil {
		if id := anyToInt64(one); id > 0 {
			return []int64{id}
		}
	}
	return nil
}

func parsePlayerCount(raw json.RawMessage) *int {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	var n int
	if err := json.Unmarshal(raw, &n); err == nil && n > 0 {
		return &n
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		s = strings.TrimSpace(s)
		if s == "" {
			return nil
		}
		v, err := strconv.Atoi(s)
		if err == nil && v > 0 {
			return &v
		}
	}
	return nil
}

func parseStringList(raw json.RawMessage) []string {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	var many []string
	if err := json.Unmarshal(raw, &many); err == nil {
		out := make([]string, 0, len(many))
		for _, item := range many {
			item = strings.TrimSpace(item)
			if item != "" {
				out = append(out, item)
			}
		}
		return out
	}
	var one string
	if err := json.Unmarshal(raw, &one); err == nil && strings.TrimSpace(one) != "" {
		return []string{strings.TrimSpace(one)}
	}
	return nil
}

func firstDate(raw json.RawMessage) string {
	list := parseStringList(raw)
	if len(list) == 0 {
		return ""
	}
	return list[0]
}

func anyToInt64(v any) int64 {
	switch t := v.(type) {
	case float64:
		return int64(t)
	case string:
		n, _ := strconv.ParseInt(strings.TrimSpace(t), 10, 64)
		return n
	case json.Number:
		n, _ := t.Int64()
		return n
	default:
		return 0
	}
}
