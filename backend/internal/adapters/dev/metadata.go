package dev

import (
	"context"
	"strings"

	"github.com/Verdant-Kernel/groop/backend/internal/metadata"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const upcomingFixtureAppID int64 = 9000001

type fixtureSet struct {
	PCGW  ports.SourceRecord
	IGDB  ports.SourceRecord
	Steam ports.SourceRecord
}

func fixtures() map[int64]fixtureSet {
	return map[int64]fixtureSet{
		553850: { // HELLDIVERS 2 — PCGW wins a missing IGDB co-op cap
			PCGW: ports.SourceRecord{
				OnlineCoopMax: metadata.Int(4), OnlineMax: metadata.Int(4),
				Modes: []string{"coop", "multiplayer"}, CoverURL: "https://cdn.cloudflare.steamstatic.com/steam/apps/553850/header.jpg",
				Genres: []string{"TPS"}, ReleaseStage: "released", ReleaseDate: "2024-02-08",
				Developer: "Arrowhead Game Studios", Publisher: "Sony Interactive Entertainment",
			},
			IGDB: ports.SourceRecord{
				IGDBID: 119133, OnlineCoopMax: metadata.Int(0),
				Modes: []string{"coop"}, CoverURL: "https://images.igdb.com/hell",
				Genres: []string{"Shooter"}, ReleaseStage: "released",
				Developer: "Arrowhead Game Studios", Publisher: "Sony Interactive Entertainment",
			},
			Steam: ports.SourceRecord{
				Modes: []string{"coop", "multiplayer"}, CoverURL: "https://cdn.steam/hell",
				Genres: []string{"Action"}, ReleaseStage: "released", FreeToPlay: metadata.Bool(false),
				Description: "The Galaxy is at war. Dive, fight, and extract with up to four friends.",
				Developer:   "Arrowhead Game Studios", Publisher: "Sony Interactive Entertainment",
			},
		},
		548430: { // Deep Rock Galactic
			PCGW: ports.SourceRecord{
				OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"},
				Genres: []string{"FPS"}, ReleaseStage: "released", CoverURL: "https://images.pcgamingwiki.com/drg",
			},
			IGDB: ports.SourceRecord{IGDBID: 11137, OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{
				Modes: []string{"coop"}, Genres: []string{"Action"}, ReleaseStage: "released",
				Description: "Work together as space dwarves to mine, fight, and survive.",
			},
		},
		1086940: { // Baldur's Gate 3
			PCGW: ports.SourceRecord{
				OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"},
				Genres: []string{"RPG"}, ReleaseStage: "released",
			},
			IGDB: ports.SourceRecord{IGDBID: 119171, OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{
				Modes: []string{"coop"}, ReleaseStage: "released",
				Description: "Gather your party and return to the Forgotten Realms.",
			},
		},
		281990: { // Stellaris — optional-PvP strategy, missing cap
			PCGW: ports.SourceRecord{
				Modes: []string{"multiplayer", "pvp"}, Genres: []string{"Grand Strategy"},
				ReleaseStage: "released", CoverURL: "https://images.pcgamingwiki.com/stellaris",
			},
			IGDB: ports.SourceRecord{IGDBID: 7334, Modes: []string{"multiplayer"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{
				Modes: []string{"multiplayer", "pvp"}, Genres: []string{"Strategy"}, ReleaseStage: "released",
				Description: "Explore a galaxy, expand your empire, and outlast rival civilizations.",
			},
		},
		289070: { // Civilization VI — optional-PvP strategy
			PCGW: ports.SourceRecord{
				OnlineMax: metadata.Int(8), Modes: []string{"multiplayer", "pvp"},
				Genres: []string{"Turn-based strategy"}, ReleaseStage: "released",
			},
			IGDB: ports.SourceRecord{IGDBID: 11770, OnlineMax: metadata.Int(12), Modes: []string{"multiplayer"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{
				Modes: []string{"multiplayer"}, ReleaseStage: "released",
				Description: "Build a civilization from the ancient era through the information age.",
			},
		},
		427520: { // Factorio
			PCGW: ports.SourceRecord{
				OnlineMax: metadata.Int(8), Modes: []string{"coop", "multiplayer"},
				Genres: []string{"Automation"}, ReleaseStage: "released",
			},
			IGDB: ports.SourceRecord{IGDBID: 427, OnlineMax: metadata.Int(8), Modes: []string{"coop"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{
				Modes: []string{"coop"}, ReleaseStage: "released",
				Description: "Build and automate a factory on an alien planet, alone or with friends.",
			},
		},
		892970: { // Valheim — Early Access fixture
			PCGW: ports.SourceRecord{
				OnlineCoopMax: metadata.Int(10), Modes: []string{"coop"},
				Genres: []string{"Survival"}, ReleaseStage: "early_access", ReleaseDate: "2021-02-02",
			},
			IGDB: ports.SourceRecord{IGDBID: 136625, OnlineCoopMax: metadata.Int(10), Modes: []string{"coop"}, ReleaseStage: "early_access"},
			Steam: ports.SourceRecord{
				Modes: []string{"coop"}, ReleaseStage: "early_access",
				Description: "Survive the tenth world with friends by exploring, building, and fighting.",
			},
		},
		264710: { // Subnautica — confirmed single-player
			PCGW: ports.SourceRecord{
				SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"},
				Genres: []string{"Survival"}, ReleaseStage: "released", CoverURL: "https://images.pcgamingwiki.com/subnautica",
			},
			IGDB: ports.SourceRecord{IGDBID: 7346, SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{
				SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"}, ReleaseStage: "released",
				Description: "Dive into an underwater alien world and uncover its secrets.",
			},
		},
		upcomingFixtureAppID: {
			PCGW: ports.SourceRecord{
				OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"},
				Genres: []string{"Adventure"}, ReleaseStage: "upcoming", ReleaseDate: "2027-06-01",
			},
			IGDB: ports.SourceRecord{IGDBID: 9001, Modes: []string{"coop"}, ReleaseStage: "upcoming", ReleaseDate: "2027-06-01"},
			Steam: ports.SourceRecord{
				Modes: []string{"coop"}, ReleaseStage: "upcoming", ReleaseDate: "1 Jun, 2027",
				Description: "Mine asteroids with a small crew in a coming co-op adventure.",
			},
		},
		945360: { // Among Us — Discover Track import fixture
			PCGW: ports.SourceRecord{
				OnlineMax: metadata.Int(15), Modes: []string{"multiplayer"},
				Genres: []string{"Party"}, ReleaseStage: "released", CoverURL: "https://images.pcgamingwiki.com/among-us",
			},
			IGDB: ports.SourceRecord{
				IGDBID: 1942, OnlineMax: metadata.Int(15), Modes: []string{"multiplayer"},
				Genres: []string{"Indie"}, Tags: []string{"Party"}, ReleaseStage: "released",
			},
			Steam: ports.SourceRecord{
				Modes: []string{"multiplayer"}, Genres: []string{"Casual"}, ReleaseStage: "released",
				Description: "Work with your crew to complete tasks, or sabotage them as the impostor.",
			},
		},
	}
}

func lookupFixture(games []ports.GameRef, pick func(fixtureSet) ports.SourceRecord) map[int64]ports.SourceRecord {
	out := make(map[int64]ports.SourceRecord, len(games))
	all := fixtures()
	for _, g := range games {
		fix, ok := all[g.SteamAppID]
		if !ok && g.IGDBID > 0 {
			for _, candidate := range all {
				if candidate.IGDB.IGDBID == g.IGDBID {
					fix, ok = candidate, true
					break
				}
			}
		}
		if !ok {
			continue
		}
		out[g.ID] = pick(fix)
	}
	return out
}

// PCGWProvider returns deterministic PCGamingWiki fixtures.
type PCGWProvider struct{}

// Fetch returns fixture PCGamingWiki records.
func (PCGWProvider) Fetch(_ context.Context, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	return lookupFixture(games, func(f fixtureSet) ports.SourceRecord { return f.PCGW }), nil
}

// IGDBProvider returns deterministic IGDB fixtures.
type IGDBProvider struct{}

// Fetch returns fixture IGDB records.
func (IGDBProvider) Fetch(_ context.Context, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	return lookupFixture(games, func(f fixtureSet) ports.SourceRecord { return f.IGDB }), nil
}

func discoverFixtures() []ports.DiscoverHit {
	return []ports.DiscoverHit{
		{IGDBID: 119133, SteamAppID: 553850, Name: "HELLDIVERS 2", ReleaseStage: "released", Genres: []string{"Shooter"}, Modes: []string{"coop"}, PlayerMax: 4},
		{IGDBID: 11137, SteamAppID: 548430, Name: "Deep Rock Galactic", ReleaseStage: "released", Genres: []string{"FPS"}, Modes: []string{"coop"}, PlayerMax: 4},
		{IGDBID: 119171, SteamAppID: 1086940, Name: "Baldur's Gate 3", ReleaseStage: "released", Genres: []string{"RPG"}, Modes: []string{"coop"}, PlayerMax: 4},
		{IGDBID: 7334, SteamAppID: 281990, Name: "Stellaris", ReleaseStage: "released", Genres: []string{"Strategy"}, Themes: []string{"Science fiction"}, Modes: []string{"multiplayer"}, PlayerMax: 0},
		{IGDBID: 11770, SteamAppID: 289070, Name: "Sid Meier's Civilization VI", ReleaseStage: "released", Genres: []string{"Strategy"}, Modes: []string{"multiplayer"}, PlayerMax: 12},
		{IGDBID: 427, SteamAppID: 427520, Name: "Factorio", ReleaseStage: "released", Genres: []string{"Automation"}, Modes: []string{"coop"}, PlayerMax: 8},
		{IGDBID: 136625, SteamAppID: 892970, Name: "Valheim", ReleaseStage: "early_access", Genres: []string{"Survival"}, Modes: []string{"coop"}, PlayerMax: 10},
		{IGDBID: 7346, SteamAppID: 264710, Name: "Subnautica", ReleaseStage: "released", Genres: []string{"Survival"}, Modes: []string{"singleplayer"}, PlayerMax: 1},
		{IGDBID: 9001, SteamAppID: 9000001, Name: "Starminer", ReleaseStage: "upcoming", Genres: []string{"Adventure"}, Modes: []string{"coop"}, PlayerMax: 4},
		{IGDBID: 1942, SteamAppID: 945360, Name: "Among Us", ReleaseStage: "released", Genres: []string{"Indie"}, Themes: []string{"Party"}, Modes: []string{"multiplayer"}, PlayerMax: 15},
	}
}

// Search filters deterministic Discover fixtures.
func (IGDBProvider) Search(_ context.Context, q ports.DiscoverQuery) ([]ports.DiscoverHit, error) {
	text := strings.ToLower(strings.TrimSpace(q.Text))
	genre := strings.ToLower(strings.TrimSpace(q.Genre))
	out := make([]ports.DiscoverHit, 0)
	for _, hit := range discoverFixtures() {
		if text != "" && !strings.Contains(strings.ToLower(hit.Name), text) {
			continue
		}
		if q.PlayerCount > 0 && hit.PlayerMax < q.PlayerCount {
			continue
		}
		if q.Mode == "coop" && !hasMode(hit.Modes, "coop") {
			continue
		}
		if q.Mode == "multiplayer" && !hasMode(hit.Modes, "multiplayer") && !hasMode(hit.Modes, "coop") {
			continue
		}
		if genre != "" && !hitHasGenre(hit, genre) {
			continue
		}
		if q.ReleaseStage != "" && hit.ReleaseStage != q.ReleaseStage {
			continue
		}
		out = append(out, hit)
	}
	return out, nil
}

// Lookup returns one Discover fixture by IGDB ID.
func (p IGDBProvider) Lookup(ctx context.Context, igdbID int64) (ports.DiscoverHit, error) {
	hits, err := p.Search(ctx, ports.DiscoverQuery{})
	if err != nil {
		return ports.DiscoverHit{}, err
	}
	for _, hit := range hits {
		if hit.IGDBID == igdbID {
			return hit, nil
		}
	}
	return ports.DiscoverHit{}, ports.ErrDiscoverNotFound
}

func hasMode(modes []string, want string) bool {
	for _, mode := range modes {
		if mode == want {
			return true
		}
	}
	return false
}

func hitHasGenre(hit ports.DiscoverHit, genre string) bool {
	for _, item := range append(append([]string{}, hit.Genres...), hit.Themes...) {
		if strings.Contains(strings.ToLower(item), genre) {
			return true
		}
	}
	return false
}

// SteamStoreProvider returns deterministic Steam Store fixtures.
type SteamStoreProvider struct{}

// Fetch returns fixture Steam Store records.
func (SteamStoreProvider) Fetch(_ context.Context, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	return lookupFixture(games, func(f fixtureSet) ports.SourceRecord { return f.Steam }), nil
}
