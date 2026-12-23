// Package metadata resolves effective Game facts from stored source records.
package metadata

import (
	"encoding/json"
	"strings"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const (
	// SourcePCGamingWiki is the PCGamingWiki catalog name used in attribution.
	SourcePCGamingWiki = "PCGamingWiki"
	// SourceIGDB is the IGDB catalog name used in attribution.
	SourceIGDB = "IGDB"
	// SourceSteamStore is the Steam Store catalog name used in attribution.
	SourceSteamStore = "Steam Store"
	// SourceMetadataCorrection is the catalog name used when a User override wins.
	SourceMetadataCorrection = "Metadata Correction"
)

// Resolved is the effective metadata for a Game plus per-field attribution.
type Resolved struct {
	OnlineMax                   *int
	OnlineMaxSource             string
	OnlineCoopMax               *int
	OnlineCoopSource            string
	LanMax                      *int
	LanMaxSource                string
	LocalMax                    *int
	LocalMaxSource              string
	Modes                       []string
	ModesSource                 string
	FreeToPlay                  bool
	FreeToPlaySource            string
	SingleCopyFriendsPass       bool
	SingleCopyFriendsPassSource string
	MultiplayerViaMod           bool
	MultiplayerViaModSource     string
	ModNote                     string
	CoverURL                    string
	CoverSource                 string
	Description                 string
	DescriptionSource           string
	Developer                   string
	DeveloperSource             string
	Publisher                   string
	PublisherSource             string
	Tags                        []string
	TagsSource                  string
	ReleaseStage                string
	ReleaseStageSource          string
	ReleaseDate                 string
	ReleaseDateSource           string
	SinglePlayerOnly            bool
	DisplayCap                  *int
	DisplayCapSource            string
	DisplayCapKind              string
}

// Cap is a player-count fact with provenance and kind.
type Cap struct {
	Value  *int
	Source string
	Kind   string
}

// ModeCap returns the player cap Session Finder uses for coop, pvp, or any-multiplayer.
func (r Resolved) ModeCap(mode string) Cap {
	value := r.modeCapValue(mode)
	if value == nil {
		return Cap{Value: r.DisplayCap, Source: r.DisplayCapSource, Kind: r.DisplayCapKind}
	}
	if r.DisplayCap != nil && *r.DisplayCap == *value {
		return Cap{Value: r.DisplayCap, Source: r.DisplayCapSource, Kind: r.DisplayCapKind}
	}
	if r.OnlineCoopMax != nil && *r.OnlineCoopMax == *value {
		return Cap{Value: r.OnlineCoopMax, Source: r.OnlineCoopSource, Kind: "co-op"}
	}
	if r.OnlineMax != nil && *r.OnlineMax == *value {
		return Cap{Value: r.OnlineMax, Source: r.OnlineMaxSource, Kind: "multiplayer"}
	}
	if r.LanMax != nil && *r.LanMax == *value {
		return Cap{Value: r.LanMax, Source: r.LanMaxSource, Kind: "LAN"}
	}
	if r.LocalMax != nil && *r.LocalMax == *value {
		return Cap{Value: r.LocalMax, Source: r.LocalMaxSource, Kind: "local"}
	}
	return Cap{Value: r.DisplayCap, Source: r.DisplayCapSource, Kind: r.DisplayCapKind}
}

func (r Resolved) modeCapValue(mode string) *int {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "coop":
		if r.OnlineCoopMax != nil {
			return r.OnlineCoopMax
		}
		if r.MultiplayerViaMod || r.HasPlayMode("coop", "co-op") {
			return maxCap(r.OnlineMax, r.LanMax, r.LocalMax, r.DisplayCap)
		}
		return r.DisplayCap
	case "pvp":
		if r.OnlineMax != nil {
			return r.OnlineMax
		}
		return maxCap(r.LanMax, r.LocalMax, r.DisplayCap)
	default:
		return maxCap(r.OnlineCoopMax, r.OnlineMax, r.LanMax, r.LocalMax, r.DisplayCap)
	}
}

func maxCap(values ...*int) *int {
	var best *int
	for _, value := range values {
		if value == nil {
			continue
		}
		if best == nil || *value > *best {
			best = value
		}
	}
	return best
}

// HasPlayMode reports whether Modes includes any of the wanted play modes.
func (r Resolved) HasPlayMode(wants ...string) bool {
	for _, mode := range r.Modes {
		for _, want := range wants {
			if strings.EqualFold(strings.TrimSpace(mode), want) {
				return true
			}
		}
	}
	return false
}

// ParseRecord decodes a stored source JSON blob. Empty input yields a zero record.
func ParseRecord(raw string) ports.SourceRecord {
	if strings.TrimSpace(raw) == "" {
		return ports.SourceRecord{}
	}
	var rec ports.SourceRecord
	_ = json.Unmarshal([]byte(raw), &rec)
	return rec
}

// PCGWTerminal reports whether a stored PCGamingWiki record is a finished laptop lookup.
func PCGWTerminal(rec ports.SourceRecord) bool {
	return rec.Checked || rec.NotFound
}

// RecordHasDescriptionField reports whether stored source JSON already includes description.
func RecordHasDescriptionField(raw string) bool {
	return recordHasField(raw, "description")
}

// RecordHasCompanyFields reports whether stored source JSON already includes developer and publisher.
func RecordHasCompanyFields(raw string) bool {
	return recordHasField(raw, "developer") && recordHasField(raw, "publisher")
}

// RecordNeedsCatalogRefresh reports whether stored source JSON is missing catalog fields added later.
func RecordNeedsCatalogRefresh(raw string) bool {
	return !RecordHasDescriptionField(raw) || !RecordHasCompanyFields(raw)
}

func recordHasField(raw, key string) bool {
	if strings.TrimSpace(raw) == "" {
		return false
	}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		return false
	}
	_, ok := payload[key]
	return ok
}

// EncodeRecord stores a source record as JSON.
func EncodeRecord(rec ports.SourceRecord) string {
	b, err := json.Marshal(rec)
	if err != nil {
		return ""
	}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(b, &payload); err != nil {
		return string(b)
	}
	desc, err := json.Marshal(rec.Description)
	if err != nil {
		return string(b)
	}
	payload["description"] = desc
	developer, err := json.Marshal(rec.Developer)
	if err != nil {
		return string(b)
	}
	payload["developer"] = developer
	publisher, err := json.Marshal(rec.Publisher)
	if err != nil {
		return string(b)
	}
	payload["publisher"] = publisher
	out, err := json.Marshal(payload)
	if err != nil {
		return string(b)
	}
	return string(out)
}

// Facts is the single Game facts resolver: stored source records plus an
// optional Metadata Correction yield effective facts with provenance.
func Facts(pcgw, igdb, steam ports.SourceRecord, corr *Correction) Resolved {
	return applyCorrection(resolve(pcgw, igdb, steam), corr)
}

// resolve applies PCGamingWiki > IGDB > Steam Store precedence.
func resolve(pcgw, igdb, steam ports.SourceRecord) Resolved {
	out := Resolved{ReleaseStage: "released"}
	out.OnlineMax, out.OnlineMaxSource = pickInt(pcgw.OnlineMax, igdb.OnlineMax, steam.OnlineMax)
	out.OnlineCoopMax, out.OnlineCoopSource = pickInt(pcgw.OnlineCoopMax, igdb.OnlineCoopMax, steam.OnlineCoopMax)
	out.LanMax, out.LanMaxSource = pickInt(pcgw.LanMax, igdb.LanMax, steam.LanMax)
	out.LocalMax, out.LocalMaxSource = pickInt(pcgw.LocalMax, igdb.LocalMax, steam.LocalMax)
	out.Modes, out.ModesSource = pickStrings(pcgw.Modes, igdb.Modes, steam.Modes)
	if ftp, src, ok := pickBool(pcgw.FreeToPlay, igdb.FreeToPlay, steam.FreeToPlay); ok {
		out.FreeToPlay = ftp
		out.FreeToPlaySource = src
	}
	out.CoverURL, out.CoverSource = pickString(pcgw.CoverURL, igdb.CoverURL, steam.CoverURL)
	out.Description, out.DescriptionSource = pickString(pcgw.Description, igdb.Description, steam.Description)
	out.Developer, out.DeveloperSource = pickString(pcgw.Developer, igdb.Developer, steam.Developer)
	out.Publisher, out.PublisherSource = pickString(pcgw.Publisher, igdb.Publisher, steam.Publisher)
	out.Tags, out.TagsSource = pickStrings(mergeTags(pcgw), mergeTags(igdb), mergeTags(steam))
	if stage, src := pickString(pcgw.ReleaseStage, igdb.ReleaseStage, steam.ReleaseStage); stage != "" {
		out.ReleaseStage = stage
		out.ReleaseStageSource = src
	}
	out.ReleaseDate, out.ReleaseDateSource = pickString(pcgw.ReleaseDate, igdb.ReleaseDate, steam.ReleaseDate)
	out.SinglePlayerOnly = confirmedSinglePlayer(out, pcgw, igdb, steam)
	out.DisplayCap, out.DisplayCapSource, out.DisplayCapKind = displayCap(out)
	return out
}

func mergeTags(rec ports.SourceRecord) []string {
	if len(rec.Tags) == 0 {
		return rec.Genres
	}
	if len(rec.Genres) == 0 {
		return rec.Tags
	}
	seen := map[string]struct{}{}
	out := make([]string, 0, len(rec.Tags)+len(rec.Genres))
	for _, item := range append(append([]string{}, rec.Tags...), rec.Genres...) {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		key := strings.ToLower(item)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, item)
	}
	return out
}

func pickInt(pcgw, igdb, steam *int) (*int, string) {
	if capPresent(pcgw) {
		return pcgw, SourcePCGamingWiki
	}
	if capPresent(igdb) {
		return igdb, SourceIGDB
	}
	if capPresent(steam) {
		return steam, SourceSteamStore
	}
	return nil, ""
}

func capPresent(v *int) bool {
	return v != nil && *v > 0
}

func pickBool(pcgw, igdb, steam *bool) (bool, string, bool) {
	if pcgw != nil {
		return *pcgw, SourcePCGamingWiki, true
	}
	if igdb != nil {
		return *igdb, SourceIGDB, true
	}
	if steam != nil {
		return *steam, SourceSteamStore, true
	}
	return false, "", false
}

func pickString(pcgw, igdb, steam string) (string, string) {
	if strings.TrimSpace(pcgw) != "" {
		return pcgw, SourcePCGamingWiki
	}
	if strings.TrimSpace(igdb) != "" {
		return igdb, SourceIGDB
	}
	if strings.TrimSpace(steam) != "" {
		return steam, SourceSteamStore
	}
	return "", ""
}

func pickStrings(pcgw, igdb, steam []string) ([]string, string) {
	if len(pcgw) > 0 {
		return pcgw, SourcePCGamingWiki
	}
	if len(igdb) > 0 {
		return igdb, SourceIGDB
	}
	if len(steam) > 0 {
		return steam, SourceSteamStore
	}
	return []string{}, ""
}

func confirmedSinglePlayer(res Resolved, pcgw, igdb, steam ports.SourceRecord) bool {
	if capGreaterThanOne(res.OnlineMax) || capGreaterThanOne(res.OnlineCoopMax) || capGreaterThanOne(res.LanMax) || capGreaterThanOne(res.LocalMax) {
		return false
	}
	if hasMultiplayerMode(res.Modes) {
		return false
	}
	if flaggedSingle(pcgw) || flaggedSingle(igdb) || flaggedSingle(steam) {
		return true
	}
	return false
}

func flaggedSingle(rec ports.SourceRecord) bool {
	if rec.SinglePlayerOnly != nil && *rec.SinglePlayerOnly {
		return true
	}
	if len(rec.Modes) == 1 && strings.EqualFold(rec.Modes[0], "singleplayer") {
		return true
	}
	return false
}

func hasMultiplayerMode(modes []string) bool {
	for _, mode := range modes {
		switch strings.ToLower(strings.TrimSpace(mode)) {
		case "coop", "co-op", "pvp", "multiplayer", "mmo":
			return true
		}
	}
	return false
}

func capGreaterThanOne(v *int) bool {
	return v != nil && *v > 1
}

func displayCap(res Resolved) (*int, string, string) {
	type cand struct {
		v    *int
		src  string
		kind string
	}
	var best cand
	for _, c := range []cand{
		{res.OnlineCoopMax, res.OnlineCoopSource, "co-op"},
		{res.OnlineMax, res.OnlineMaxSource, "multiplayer"},
		{res.LanMax, res.LanMaxSource, "LAN"},
		{res.LocalMax, res.LocalMaxSource, "local"},
	} {
		if c.v == nil {
			continue
		}
		if best.v == nil || sourceRank(c.src) > sourceRank(best.src) {
			best = c
		}
	}
	return best.v, best.src, best.kind
}

func sourceRank(src string) int {
	switch src {
	case SourceMetadataCorrection:
		return 4
	case SourcePCGamingWiki:
		return 3
	case SourceIGDB:
		return 2
	case SourceSteamStore:
		return 1
	default:
		return 0
	}
}

// Correction is a global User override. Nil fields keep the resolved source value.
type Correction struct {
	OnlineMax             *int
	OnlineCoopMax         *int
	LanMax                *int
	LocalMax              *int
	FreeToPlay            *bool
	SingleCopyFriendsPass *bool
	MultiplayerViaMod     *bool
	ModNote               string
	SinglePlayerOnly      *bool
}

func applyCorrection(res Resolved, corr *Correction) Resolved {
	if corr == nil {
		return res
	}
	if capPresent(corr.OnlineMax) {
		res.OnlineMax, res.OnlineMaxSource = corr.OnlineMax, SourceMetadataCorrection
	}
	if capPresent(corr.OnlineCoopMax) {
		res.OnlineCoopMax, res.OnlineCoopSource = corr.OnlineCoopMax, SourceMetadataCorrection
	}
	if capPresent(corr.LanMax) {
		res.LanMax, res.LanMaxSource = corr.LanMax, SourceMetadataCorrection
	}
	if capPresent(corr.LocalMax) {
		res.LocalMax, res.LocalMaxSource = corr.LocalMax, SourceMetadataCorrection
	}
	if corr.FreeToPlay != nil {
		res.FreeToPlay = *corr.FreeToPlay
		res.FreeToPlaySource = SourceMetadataCorrection
	}
	if corr.SingleCopyFriendsPass != nil {
		res.SingleCopyFriendsPass = *corr.SingleCopyFriendsPass
		res.SingleCopyFriendsPassSource = SourceMetadataCorrection
	}
	if corr.MultiplayerViaMod != nil {
		res.MultiplayerViaMod = *corr.MultiplayerViaMod
		res.MultiplayerViaModSource = SourceMetadataCorrection
	}
	res.ModNote = strings.TrimSpace(corr.ModNote)
	if corr.SinglePlayerOnly != nil {
		res.SinglePlayerOnly = *corr.SinglePlayerOnly
	}
	if res.MultiplayerViaMod && (capGreaterThanOne(res.OnlineMax) || capGreaterThanOne(res.OnlineCoopMax) || capGreaterThanOne(res.LanMax) || capGreaterThanOne(res.LocalMax)) {
		res.SinglePlayerOnly = false
	}
	res.DisplayCap, res.DisplayCapSource, res.DisplayCapKind = displayCap(res)
	return res
}

// Int is a helper for fixture and adapter literals.
func Int(v int) *int { return &v }

// Bool is a helper for fixture and adapter literals.
func Bool(v bool) *bool { return &v }
