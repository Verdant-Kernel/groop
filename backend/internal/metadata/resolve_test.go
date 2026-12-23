package metadata

import (
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

func TestFactsPrefersPCGamingWikiCapOverIGDB(t *testing.T) {
	got := Facts(
		ports.SourceRecord{OnlineCoopMax: Int(4)},
		ports.SourceRecord{OnlineCoopMax: Int(2)},
		ports.SourceRecord{OnlineCoopMax: Int(3)},
		nil,
	)
	if got.OnlineCoopMax == nil || *got.OnlineCoopMax != 4 || got.OnlineCoopSource != SourcePCGamingWiki {
		t.Fatalf("coop cap=%v source=%s", got.OnlineCoopMax, got.OnlineCoopSource)
	}
}

func TestFactsMetadataCorrectionOutranksSources(t *testing.T) {
	got := Facts(
		ports.SourceRecord{OnlineMax: Int(4), FreeToPlay: Bool(false)},
		ports.SourceRecord{OnlineMax: Int(3)},
		ports.SourceRecord{OnlineMax: Int(2)},
		&Correction{OnlineMax: Int(8), FreeToPlay: Bool(true), SingleCopyFriendsPass: Bool(true)},
	)
	if got.OnlineMax == nil || *got.OnlineMax != 8 || got.OnlineMaxSource != SourceMetadataCorrection {
		t.Fatalf("corrected cap=%v source=%s", got.OnlineMax, got.OnlineMaxSource)
	}
	if !got.FreeToPlay || got.FreeToPlaySource != SourceMetadataCorrection {
		t.Fatalf("free-to-play=%v source=%s", got.FreeToPlay, got.FreeToPlaySource)
	}
	if !got.SingleCopyFriendsPass {
		t.Fatal("Friend's Pass correction should overlay")
	}
}

func TestFactsDisplayCapUsesCorrectionRank(t *testing.T) {
	got := Facts(
		ports.SourceRecord{OnlineCoopMax: Int(4), OnlineMax: Int(4)},
		ports.SourceRecord{},
		ports.SourceRecord{},
		&Correction{OnlineMax: Int(2)},
	)
	if got.DisplayCap == nil || *got.DisplayCap != 2 || got.DisplayCapSource != SourceMetadataCorrection || got.DisplayCapKind != "multiplayer" {
		t.Fatalf("display cap=%v source=%s kind=%s", got.DisplayCap, got.DisplayCapSource, got.DisplayCapKind)
	}
}

func TestFactsSinglePlayerConfirmationAfterCorrection(t *testing.T) {
	src := ports.SourceRecord{SinglePlayerOnly: Bool(true), Modes: []string{"singleplayer"}}
	before := Facts(src, ports.SourceRecord{}, ports.SourceRecord{}, nil)
	if !before.SinglePlayerOnly {
		t.Fatal("source records should confirm single-player")
	}

	capOnly := Facts(src, ports.SourceRecord{}, ports.SourceRecord{}, &Correction{OnlineCoopMax: Int(4)})
	if !capOnly.SinglePlayerOnly {
		t.Fatal("a cap-only correction should leave source single-player confirmation")
	}

	promoted := Facts(src, ports.SourceRecord{}, ports.SourceRecord{}, &Correction{
		MultiplayerViaMod: Bool(true),
		OnlineCoopMax:     Int(4),
		ModNote:           "Nitrox",
	})
	if promoted.SinglePlayerOnly {
		t.Fatal("modded multiplayer with a cap should clear single-player confirmation")
	}
	if !promoted.MultiplayerViaMod || promoted.ModNote != "Nitrox" {
		t.Fatalf("mod fields=%v note=%q", promoted.MultiplayerViaMod, promoted.ModNote)
	}

	marked := Facts(
		ports.SourceRecord{Modes: []string{"multiplayer", "pvp"}},
		ports.SourceRecord{},
		ports.SourceRecord{},
		&Correction{SinglePlayerOnly: Bool(true)},
	)
	if !marked.SinglePlayerOnly {
		t.Fatal("single-player correction should confirm single-player")
	}
}

func TestFactsModeCapSelectsCoopPvpAndAny(t *testing.T) {
	got := Facts(
		ports.SourceRecord{
			OnlineCoopMax: Int(2),
			OnlineMax:     Int(8),
			Modes:         []string{"coop", "pvp", "multiplayer"},
		},
		ports.SourceRecord{},
		ports.SourceRecord{},
		nil,
	)
	coop := got.ModeCap("coop")
	if coop.Value == nil || *coop.Value != 2 || coop.Source != SourcePCGamingWiki || coop.Kind != "co-op" {
		t.Fatalf("coop mode cap=%+v", coop)
	}
	pvp := got.ModeCap("pvp")
	if pvp.Value == nil || *pvp.Value != 8 || pvp.Source != SourcePCGamingWiki || pvp.Kind != "multiplayer" {
		t.Fatalf("pvp mode cap=%+v", pvp)
	}
	any := got.ModeCap("any")
	if any.Value == nil || *any.Value != 8 || any.Kind != "multiplayer" {
		t.Fatalf("any mode cap=%+v", any)
	}
}

func TestFactsCoopModeCapFallsBackForModdedMultiplayer(t *testing.T) {
	got := Facts(
		ports.SourceRecord{
			OnlineMax:        Int(4),
			SinglePlayerOnly: Bool(true),
			Modes:            []string{"singleplayer"},
		},
		ports.SourceRecord{},
		ports.SourceRecord{},
		&Correction{MultiplayerViaMod: Bool(true)},
	)
	coop := got.ModeCap("coop")
	if coop.Value == nil || *coop.Value != 4 || coop.Kind != "multiplayer" {
		t.Fatalf("modded coop fallback cap=%+v", coop)
	}
}

func TestFactsDisplayCapPrefersHigherRankedSource(t *testing.T) {
	got := Facts(
		ports.SourceRecord{OnlineMax: Int(4)},
		ports.SourceRecord{OnlineCoopMax: Int(2)},
		ports.SourceRecord{},
		nil,
	)
	if got.DisplayCap == nil || *got.DisplayCap != 4 || got.DisplayCapSource != SourcePCGamingWiki {
		t.Fatalf("display cap=%v source=%s kind=%s", got.DisplayCap, got.DisplayCapSource, got.DisplayCapKind)
	}
}

func TestFactsPrefersHigherRankedDeveloperAndPublisher(t *testing.T) {
	got := Facts(
		ports.SourceRecord{},
		ports.SourceRecord{Developer: "IGDB Studio", Publisher: "IGDB Pub"},
		ports.SourceRecord{Developer: "Steam Studio", Publisher: "Steam Pub"},
		nil,
	)
	if got.Developer != "IGDB Studio" || got.DeveloperSource != SourceIGDB {
		t.Fatalf("developer=%q source=%s", got.Developer, got.DeveloperSource)
	}
	if got.Publisher != "IGDB Pub" || got.PublisherSource != SourceIGDB {
		t.Fatalf("publisher=%q source=%s", got.Publisher, got.PublisherSource)
	}
}

func TestFactsPrefersHigherRankedDescription(t *testing.T) {
	got := Facts(
		ports.SourceRecord{},
		ports.SourceRecord{Description: "IGDB summary"},
		ports.SourceRecord{Description: "Steam blurb"},
		nil,
	)
	if got.Description != "IGDB summary" || got.DescriptionSource != SourceIGDB {
		t.Fatalf("description=%q source=%s", got.Description, got.DescriptionSource)
	}
}

func TestFactsCorrectionSetsFriendsPassAndModProvenance(t *testing.T) {
	got := Facts(
		ports.SourceRecord{Modes: []string{"coop"}},
		ports.SourceRecord{},
		ports.SourceRecord{},
		&Correction{SingleCopyFriendsPass: Bool(false), MultiplayerViaMod: Bool(true)},
	)
	if got.SingleCopyFriendsPass {
		t.Fatal("Friend's Pass false correction should overlay")
	}
	if got.SingleCopyFriendsPassSource != SourceMetadataCorrection {
		t.Fatalf("Friend's Pass source=%s", got.SingleCopyFriendsPassSource)
	}
	if !got.MultiplayerViaMod || got.MultiplayerViaModSource != SourceMetadataCorrection {
		t.Fatalf("mod=%v source=%s", got.MultiplayerViaMod, got.MultiplayerViaModSource)
	}
}
