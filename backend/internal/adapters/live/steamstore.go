package live

import (
	"context"
	"encoding/json"
	"fmt"
	"html"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const steamStoreBase = "https://store.steampowered.com"

// SteamStoreProvider fetches Game metadata from the Steam Store appdetails API.
type SteamStoreProvider struct {
	BaseURL string
	HTTP    *http.Client
}

// NewSteamStore constructs a live Steam Store client.
func NewSteamStore() *SteamStoreProvider {
	return &SteamStoreProvider{
		BaseURL: steamStoreBase,
		HTTP:    &http.Client{Timeout: httpTimeout},
	}
}

type steamAppDetails struct {
	Success bool `json:"success"`
	Data    *struct {
		Name             string   `json:"name"`
		IsFree           bool     `json:"is_free"`
		HeaderImage      string   `json:"header_image"`
		ShortDescription string   `json:"short_description"`
		Developers       []string `json:"developers"`
		Publishers       []string `json:"publishers"`
		Categories       []struct {
			Description string `json:"description"`
		} `json:"categories"`
		Genres []struct {
			ID          string `json:"id"`
			Description string `json:"description"`
		} `json:"genres"`
		ReleaseDate struct {
			ComingSoon bool   `json:"coming_soon"`
			Date       string `json:"date"`
		} `json:"release_date"`
	} `json:"data"`
}

// Fetch retrieves Steam Store details for each Game with a Steam AppID.
func (p *SteamStoreProvider) Fetch(ctx context.Context, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	out := make(map[int64]ports.SourceRecord, len(games))
	for i, g := range games {
		if g.SteamAppID <= 0 {
			continue
		}
		if i > 0 {
			select {
			case <-ctx.Done():
				return out, ctx.Err()
			case <-time.After(150 * time.Millisecond):
			}
		}
		rec, ok, err := p.fetchOne(ctx, g.SteamAppID)
		if err != nil {
			return out, err
		}
		if ok {
			out[g.ID] = rec
		}
	}
	return out, nil
}

func (p *SteamStoreProvider) fetchOne(ctx context.Context, appID int64) (ports.SourceRecord, bool, error) {
	endpoint := fmt.Sprintf("%s/api/appdetails?appids=%d&cc=us&l=english", strings.TrimRight(p.BaseURL, "/"), appID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return ports.SourceRecord{}, false, err
	}
	payload, status, _, err := doBytes(ctx, p.HTTP, req, 4<<20)
	if err != nil {
		return ports.SourceRecord{}, false, fmt.Errorf("steam store: %w", err)
	}
	if status >= 300 {
		return ports.SourceRecord{}, false, fmt.Errorf("steam store: status %d", status)
	}
	var decoded map[string]steamAppDetails
	if err := json.Unmarshal(payload, &decoded); err != nil {
		return ports.SourceRecord{}, false, fmt.Errorf("decode steam store: %w", err)
	}
	item, ok := decoded[strconv.FormatInt(appID, 10)]
	if !ok || !item.Success || item.Data == nil {
		return ports.SourceRecord{}, false, nil
	}
	data := item.Data
	rec := ports.SourceRecord{
		CoverURL:    data.HeaderImage,
		Description: html.UnescapeString(strings.TrimSpace(data.ShortDescription)),
		Developer:   joinNames(data.Developers),
		Publisher:   joinNames(data.Publishers),
		FreeToPlay: func() *bool {
			v := data.IsFree
			return &v
		}(),
	}
	hasMulti := false
	hasSingle := false
	for _, cat := range data.Categories {
		desc := strings.ToLower(cat.Description)
		switch {
		case strings.Contains(desc, "co-op") || strings.Contains(desc, "coop"):
			rec.Modes = appendUnique(rec.Modes, "coop")
			hasMulti = true
		case strings.Contains(desc, "pvp"):
			rec.Modes = appendUnique(rec.Modes, "pvp")
			hasMulti = true
		case strings.Contains(desc, "multi-player") || strings.Contains(desc, "multiplayer"):
			rec.Modes = appendUnique(rec.Modes, "multiplayer")
			hasMulti = true
		case strings.Contains(desc, "single-player") || strings.Contains(desc, "singleplayer"):
			hasSingle = true
		}
	}
	if hasSingle && !hasMulti {
		v := true
		rec.SinglePlayerOnly = &v
		rec.Modes = appendUnique(rec.Modes, "singleplayer")
	}
	early := false
	for _, genre := range data.Genres {
		if genre.Description != "" {
			rec.Genres = append(rec.Genres, genre.Description)
		}
		if genre.ID == "70" || strings.EqualFold(genre.Description, "Early Access") {
			early = true
		}
	}
	switch {
	case data.ReleaseDate.ComingSoon:
		rec.ReleaseStage = "upcoming"
	case early:
		rec.ReleaseStage = "early_access"
	default:
		rec.ReleaseStage = "released"
	}
	rec.ReleaseDate = data.ReleaseDate.Date
	return rec, true, nil
}

func joinNames(items []string) string {
	out := make([]string, 0, len(items))
	for _, item := range items {
		item = strings.TrimSpace(item)
		if item != "" {
			out = append(out, item)
		}
	}
	return strings.Join(out, ", ")
}

func appendUnique(items []string, value string) []string {
	for _, item := range items {
		if item == value {
			return items
		}
	}
	return append(items, value)
}
