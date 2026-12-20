package dev

import (
	"context"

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
				Modes: []string{"coop", "multiplayer"}, CoverURL: "https://images.pcgamingwiki.com/hell",
				Genres: []string{"TPS"}, ReleaseStage: "released", ReleaseDate: "2024-02-08",
			},
			IGDB: ports.SourceRecord{
				IGDBID: 119133, OnlineCoopMax: metadata.Int(0),
				Modes: []string{"coop"}, CoverURL: "https://images.igdb.com/hell",
				Genres: []string{"Shooter"}, ReleaseStage: "released",
			},
			Steam: ports.SourceRecord{
				Modes: []string{"coop", "multiplayer"}, CoverURL: "https://cdn.steam/hell",
				Genres: []string{"Action"}, ReleaseStage: "released", FreeToPlay: metadata.Bool(false),
			},
		},
		548430: { // Deep Rock Galactic
			PCGW: ports.SourceRecord{
				OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"},
				Genres: []string{"FPS"}, ReleaseStage: "released", CoverURL: "https://images.pcgamingwiki.com/drg",
			},
			IGDB:  ports.SourceRecord{IGDBID: 11137, OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{Modes: []string{"coop"}, Genres: []string{"Action"}, ReleaseStage: "released"},
		},
		1086940: { // Baldur's Gate 3
			PCGW: ports.SourceRecord{
				OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"},
				Genres: []string{"RPG"}, ReleaseStage: "released",
			},
			IGDB:  ports.SourceRecord{IGDBID: 119171, OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{Modes: []string{"coop"}, ReleaseStage: "released"},
		},
		281990: { // Stellaris — optional-PvP strategy, missing cap
			PCGW: ports.SourceRecord{
				Modes: []string{"multiplayer", "pvp"}, Genres: []string{"Grand Strategy"},
				ReleaseStage: "released", CoverURL: "https://images.pcgamingwiki.com/stellaris",
			},
			IGDB:  ports.SourceRecord{IGDBID: 7334, Modes: []string{"multiplayer"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{Modes: []string{"multiplayer", "pvp"}, Genres: []string{"Strategy"}, ReleaseStage: "released"},
		},
		289070: { // Civilization VI — optional-PvP strategy
			PCGW: ports.SourceRecord{
				OnlineMax: metadata.Int(8), Modes: []string{"multiplayer", "pvp"},
				Genres: []string{"Turn-based strategy"}, ReleaseStage: "released",
			},
			IGDB:  ports.SourceRecord{IGDBID: 11770, OnlineMax: metadata.Int(12), Modes: []string{"multiplayer"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{Modes: []string{"multiplayer"}, ReleaseStage: "released"},
		},
		427520: { // Factorio
			PCGW: ports.SourceRecord{
				OnlineMax: metadata.Int(8), Modes: []string{"coop", "multiplayer"},
				Genres: []string{"Automation"}, ReleaseStage: "released",
			},
			IGDB:  ports.SourceRecord{IGDBID: 427, OnlineMax: metadata.Int(8), Modes: []string{"coop"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{Modes: []string{"coop"}, ReleaseStage: "released"},
		},
		892970: { // Valheim — Early Access fixture
			PCGW: ports.SourceRecord{
				OnlineCoopMax: metadata.Int(10), Modes: []string{"coop"},
				Genres: []string{"Survival"}, ReleaseStage: "early_access", ReleaseDate: "2021-02-02",
			},
			IGDB:  ports.SourceRecord{IGDBID: 136625, OnlineCoopMax: metadata.Int(10), Modes: []string{"coop"}, ReleaseStage: "early_access"},
			Steam: ports.SourceRecord{Modes: []string{"coop"}, ReleaseStage: "early_access"},
		},
		264710: { // Subnautica — confirmed single-player
			PCGW: ports.SourceRecord{
				SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"},
				Genres: []string{"Survival"}, ReleaseStage: "released", CoverURL: "https://images.pcgamingwiki.com/subnautica",
			},
			IGDB:  ports.SourceRecord{IGDBID: 7346, SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"}, ReleaseStage: "released"},
			Steam: ports.SourceRecord{SinglePlayerOnly: metadata.Bool(true), Modes: []string{"singleplayer"}, ReleaseStage: "released"},
		},
		upcomingFixtureAppID: {
			PCGW: ports.SourceRecord{
				OnlineCoopMax: metadata.Int(4), Modes: []string{"coop"},
				Genres: []string{"Adventure"}, ReleaseStage: "upcoming", ReleaseDate: "2027-06-01",
			},
			IGDB:  ports.SourceRecord{IGDBID: 9001, Modes: []string{"coop"}, ReleaseStage: "upcoming", ReleaseDate: "2027-06-01"},
			Steam: ports.SourceRecord{Modes: []string{"coop"}, ReleaseStage: "upcoming", ReleaseDate: "1 Jun, 2027"},
		},
	}
}

func lookupFixture(games []ports.GameRef, pick func(fixtureSet) ports.SourceRecord) map[int64]ports.SourceRecord {
	out := make(map[int64]ports.SourceRecord, len(games))
	all := fixtures()
	for _, g := range games {
		fix, ok := all[g.SteamAppID]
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

// SteamStoreProvider returns deterministic Steam Store fixtures.
type SteamStoreProvider struct{}

// Fetch returns fixture Steam Store records.
func (SteamStoreProvider) Fetch(_ context.Context, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	return lookupFixture(games, func(f fixtureSet) ports.SourceRecord { return f.Steam }), nil
}
