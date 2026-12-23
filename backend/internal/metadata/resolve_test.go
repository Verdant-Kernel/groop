package metadata

import (
	"testing"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

func TestDisplayCapPrefersHigherRankedSource(t *testing.T) {
	got := Resolve(
		ports.SourceRecord{OnlineMax: Int(4)},
		ports.SourceRecord{OnlineCoopMax: Int(2)},
		ports.SourceRecord{},
	)
	if got.DisplayCap == nil || *got.DisplayCap != 4 || got.DisplayCapSource != SourcePCGamingWiki {
		t.Fatalf("display cap=%v source=%s kind=%s", got.DisplayCap, got.DisplayCapSource, got.DisplayCapKind)
	}
}

func TestResolvePrefersHigherRankedDeveloperAndPublisher(t *testing.T) {
	got := Resolve(
		ports.SourceRecord{},
		ports.SourceRecord{Developer: "IGDB Studio", Publisher: "IGDB Pub"},
		ports.SourceRecord{Developer: "Steam Studio", Publisher: "Steam Pub"},
	)
	if got.Developer != "IGDB Studio" || got.DeveloperSource != SourceIGDB {
		t.Fatalf("developer=%q source=%s", got.Developer, got.DeveloperSource)
	}
	if got.Publisher != "IGDB Pub" || got.PublisherSource != SourceIGDB {
		t.Fatalf("publisher=%q source=%s", got.Publisher, got.PublisherSource)
	}
}

func TestResolvePrefersHigherRankedDescription(t *testing.T) {
	got := Resolve(
		ports.SourceRecord{},
		ports.SourceRecord{Description: "IGDB summary"},
		ports.SourceRecord{Description: "Steam blurb"},
	)
	if got.Description != "IGDB summary" || got.DescriptionSource != SourceIGDB {
		t.Fatalf("description=%q source=%s", got.Description, got.DescriptionSource)
	}
}

func TestConfirmedSinglePlayerFromModes(t *testing.T) {
	got := Resolve(
		ports.SourceRecord{Modes: []string{"singleplayer"}, SinglePlayerOnly: Bool(true)},
		ports.SourceRecord{},
		ports.SourceRecord{},
	)
	if !got.SinglePlayerOnly {
		t.Fatal("expected confirmed single-player")
	}
}
