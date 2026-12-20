package live

import (
	"context"
	"encoding/json"
	"fmt"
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

	q := url.Values{}
	q.Set("tables", "Game,Multiplayer")
	q.Set("fields", "Game._pageName=Page,Game.Steam_AppID,Multiplayer.Online,Multiplayer.Online_players,Multiplayer.LAN_players,Multiplayer.Local_players,Game.Cover_URL,Game.Genres,Game.Released")
	q.Set("join_on", "Game._pageID=Multiplayer._pageID")
	q.Set("where", strings.Join(clauses, " OR "))
	q.Set("limit", "50")
	q.Set("format", "json")
	endpoint := p.ExportURL + "?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", pcgwUserAgent)
	payload, status, err := doBytes(ctx, p.HTTP, req, 4<<20)
	if err != nil {
		return nil, fmt.Errorf("pcgamingwiki cargo: %w", err)
	}
	if status >= 300 {
		return nil, fmt.Errorf("pcgamingwiki cargo: status %d", status)
	}
	var rows []pcgwRow
	if err := json.Unmarshal(payload, &rows); err != nil {
		return nil, fmt.Errorf("decode pcgamingwiki cargo: %w", err)
	}
	for _, row := range rows {
		rec := pcgwRecord(row)
		for _, appID := range parseAppIDs(row.SteamAppID) {
			for _, localID := range byApp[appID] {
				out[localID] = rec
			}
		}
	}
	return out, nil
}

func pcgwRecord(row pcgwRow) ports.SourceRecord {
	rec := ports.SourceRecord{
		CoverURL:    strings.TrimSpace(row.CoverURL),
		Genres:      parseStringList(row.Genres),
		ReleaseDate: firstDate(row.Released),
	}
	if rec.CoverURL != "" && strings.HasPrefix(rec.CoverURL, "//") {
		rec.CoverURL = "https:" + rec.CoverURL
	}
	online := strings.EqualFold(row.Online, "true")
	if n := parsePlayerCount(row.OnlinePlayers); n != nil {
		rec.OnlineMax = n
	}
	if n := parsePlayerCount(row.LANPlayers); n != nil {
		rec.LanMax = n
	}
	if n := parsePlayerCount(row.LocalPlayers); n != nil {
		rec.LocalMax = n
	}
	if online {
		rec.Modes = []string{"multiplayer"}
	} else if strings.EqualFold(row.Online, "false") {
		v := true
		rec.SinglePlayerOnly = &v
		rec.Modes = []string{"singleplayer"}
	}
	return rec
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
