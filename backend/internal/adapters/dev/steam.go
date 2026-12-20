package dev

import (
	"context"
	"fmt"
	"hash/fnv"
	"net/url"
	"strings"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

// DevSteamSessionSentinel signals the dev callback handler to resolve the signed-in User's SteamID.
const DevSteamSessionSentinel = "dev-session"

// Games is the deterministic catalog of known Games seeded in DEV_MODE=true.
var Games = []ports.SteamOwnedGame{
	{AppID: 553850, Name: "HELLDIVERS 2"},
	{AppID: 548430, Name: "Deep Rock Galactic"},
	{AppID: 1086940, Name: "Baldur's Gate 3"},
	{AppID: 281990, Name: "Stellaris"},
	{AppID: 289070, Name: "Sid Meier's Civilization VI"},
	{AppID: 427520, Name: "Factorio"},
	{AppID: 892970, Name: "Valheim"},
	{AppID: 264710, Name: "Subnautica"},
	{AppID: 9000001, Name: "Starminer"},
}

// SteamAccountForEmail returns a deterministic mock SteamID64 and display name for a dev User.
// Casey's Steam account ("76561198000000003") simulates a private Steam "Game details" library.
func SteamAccountForEmail(email string) (string, string) {
	switch strings.ToLower(strings.TrimSpace(email)) {
	case "ada@localhost":
		return "76561198000000001", "Ada"
	case "blake@localhost":
		return "76561198000000002", "Blake"
	case "casey@localhost":
		return "76561198000000003", "Casey"
	case "drew@localhost":
		return "76561198000000004", "Drew"
	default:
		h := fnv.New32a()
		_, _ = h.Write([]byte(strings.ToLower(strings.TrimSpace(email))))
		id := fmt.Sprintf("76561199%09d", h.Sum32()%1_000_000_000)
		return id, id
	}
}

// SteamProvider is an offline, deterministic Steam OpenID and library adapter for DEV_MODE=true.
type SteamProvider struct{}

// AuthorizationURL bounces directly to the local callback with zero external network calls.
func (SteamProvider) AuthorizationURL(returnTo, _ string) (string, error) {
	u, err := url.Parse(returnTo)
	if err != nil {
		return "", err
	}
	q := u.Query()
	q.Set("openid.mode", "id_res")
	u.RawQuery = q.Encode()
	return u.String(), nil
}

// VerifyOpenID validates the local mock callback without contacting Steam.
func (SteamProvider) VerifyOpenID(_ context.Context, query url.Values) (string, error) {
	if query.Get("openid.mode") != "id_res" {
		return "", fmt.Errorf("dev steam openid cancelled")
	}
	if claimed := strings.TrimPrefix(query.Get("openid.claimed_id"), "https://steamcommunity.com/openid/id/"); claimed != "" {
		return claimed, nil
	}
	return DevSteamSessionSentinel, nil
}

// GetOwnedGames returns deterministic seeded libraries per dev User, including Casey's private library.
func (SteamProvider) GetOwnedGames(_ context.Context, steamID string) (ports.SteamLibrary, error) {
	switch steamID {
	case "76561198000000001": // Ada
		return ports.SteamLibrary{Games: []ports.SteamOwnedGame{
			{AppID: 553850, Name: "HELLDIVERS 2", PlaytimeMinutes: 840},
			{AppID: 548430, Name: "Deep Rock Galactic", PlaytimeMinutes: 420},
			{AppID: 1086940, Name: "Baldur's Gate 3", PlaytimeMinutes: 1900},
			{AppID: 281990, Name: "Stellaris", PlaytimeMinutes: 3200},
			{AppID: 264710, Name: "Subnautica", PlaytimeMinutes: 610},
		}}, nil
	case "76561198000000002": // Blake
		return ports.SteamLibrary{Games: []ports.SteamOwnedGame{
			{AppID: 553850, Name: "HELLDIVERS 2", PlaytimeMinutes: 510},
			{AppID: 548430, Name: "Deep Rock Galactic", PlaytimeMinutes: 390},
			{AppID: 289070, Name: "Sid Meier's Civilization VI", PlaytimeMinutes: 1450},
			{AppID: 427520, Name: "Factorio", PlaytimeMinutes: 2100},
			{AppID: 9000001, Name: "Starminer", PlaytimeMinutes: 0},
		}}, nil
	case "76561198000000003": // Casey — private Steam "Game details" setting
		return ports.SteamLibrary{Private: true}, nil
	case "76561198000000004": // Drew
		return ports.SteamLibrary{Games: []ports.SteamOwnedGame{
			{AppID: 553850, Name: "HELLDIVERS 2", PlaytimeMinutes: 220},
			{AppID: 892970, Name: "Valheim", PlaytimeMinutes: 980},
			{AppID: 1086940, Name: "Baldur's Gate 3", PlaytimeMinutes: 740},
		}}, nil
	default:
		return ports.SteamLibrary{Games: []ports.SteamOwnedGame{
			{AppID: 553850, Name: "HELLDIVERS 2", PlaytimeMinutes: 120},
			{AppID: 548430, Name: "Deep Rock Galactic", PlaytimeMinutes: 90},
		}}, nil
	}
}
