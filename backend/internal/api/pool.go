package api

import (
	"context"
	"sort"
	"strings"

	"github.com/danielgtaylor/huma/v2"

	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/metadata"
)

// groupPoolRow is one curated Game from a Group Game pool read.
// Facts stay beside the list item so Mode caps never travel as hidden payload fields.
type groupPoolRow struct {
	item  GroupGameListItem
	facts metadata.Resolved
}

type groupGamesFilter struct {
	query               string
	includeSinglePlayer bool
	status              string
	interest            string
	tags                []string
	mode                string
	showDismissed       bool
	needsInfo           bool
}

func (s *Server) loadGroupGamePool(ctx context.Context, userID, groupID int64) ([]groupPoolRow, error) {
	rows, err := s.q.ListGroupPoolGames(ctx, gendb.ListGroupPoolGamesParams{GroupID: groupID, GroupID_2: groupID})
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	pending := make([]gendb.Game, 0, enrichBatchSize)
	for _, row := range rows {
		if row.EnrichmentStatus == "pending" {
			pending = append(pending, row)
			if len(pending) == enrichBatchSize {
				break
			}
		}
	}
	if len(pending) > 0 {
		_ = s.enrichGames(ctx, pending, false)
		rows, err = s.q.ListGroupPoolGames(ctx, gendb.ListGroupPoolGamesParams{GroupID: groupID, GroupID_2: groupID})
		if err != nil {
			return nil, huma.Error500InternalServerError("game lookup failed")
		}
	}
	owners, err := s.groupOwners(ctx, groupID)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	manual, steamOwned, err := s.userOwnershipSets(ctx, userID)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}
	corrections, err := s.correctionByGame(ctx)
	if err != nil {
		return nil, huma.Error500InternalServerError("game lookup failed")
	}

	items := make([]GroupGameListItem, 0, len(rows))
	facts := make([]metadata.Resolved, 0, len(rows))
	for _, row := range rows {
		var corr *gendb.GetMetadataCorrectionRow
		if found, ok := corrections[row.ID]; ok {
			value := found
			corr = &value
		}
		resolved := resolveGame(row, corr)
		items = append(items, groupGameListItem(row, resolved, owners[row.ID], steamOwned[row.ID] || manual[row.ID], manual[row.ID]))
		facts = append(facts, resolved)
	}
	if err := s.applyCuration(ctx, userID, groupID, items); err != nil {
		return nil, err
	}

	pool := make([]groupPoolRow, 0, len(items))
	for i := range items {
		pool = append(pool, groupPoolRow{item: items[i], facts: facts[i]})
	}
	return pool, nil
}

func filterGroupGames(rows []groupPoolRow, filter groupGamesFilter) []GroupGameListItem {
	out := make([]GroupGameListItem, 0, len(rows))
	for _, row := range rows {
		item := row.item
		if filter.needsInfo {
			if row.facts.SinglePlayerOnly || row.facts.DisplayCap != nil {
				continue
			}
			if item.GroupStatus != nil && *item.GroupStatus == "dismissed" {
				continue
			}
			out = append(out, item)
			continue
		}
		if !filter.includeSinglePlayer && row.facts.SinglePlayerOnly {
			continue
		}
		if filter.query != "" && !strings.Contains(strings.ToLower(item.Name), filter.query) {
			continue
		}
		if !filter.showDismissed && item.GroupStatus != nil && *item.GroupStatus == "dismissed" {
			continue
		}
		if filter.status != "" && !matchesOptionalFilter(item.GroupStatus, filter.status) {
			continue
		}
		if filter.interest != "" && !matchesOptionalFilter(item.StandingInterest, filter.interest) {
			continue
		}
		if (filter.mode == "coop" || filter.mode == "pvp") && !finderModeOK(row.facts, filter.mode) {
			continue
		}
		if !finderTagsOK(item, filter.tags) {
			continue
		}
		out = append(out, item)
	}
	return out
}

func selectUpcomingGames(rows []groupPoolRow) []GroupGameListItem {
	out := make([]GroupGameListItem, 0, len(rows))
	for _, row := range rows {
		item := row.item
		if item.GroupStatus != nil && *item.GroupStatus == "dismissed" {
			continue
		}
		watching := item.GroupStatus != nil && *item.GroupStatus == "watching"
		tracked := item.GroupStatus != nil
		preRelease := item.ReleaseStage == "upcoming" || item.ReleaseStage == "early_access"
		recentRelease := item.RecentTransition != nil
		if watching || (tracked && (preRelease || recentRelease)) {
			out = append(out, item)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if stageRank(out[i].ReleaseStage) != stageRank(out[j].ReleaseStage) {
			return stageRank(out[i].ReleaseStage) < stageRank(out[j].ReleaseStage)
		}
		leftDate, rightDate := "", ""
		if out[i].ReleaseDate != nil {
			leftDate = *out[i].ReleaseDate
		}
		if out[j].ReleaseDate != nil {
			rightDate = *out[j].ReleaseDate
		}
		if leftDate != rightDate {
			return leftDate < rightDate
		}
		return out[i].Name < out[j].Name
	})
	return out
}

func finderCapOK(facts metadata.Resolved, mode string, playerCount int, includeUnknown bool) bool {
	if mode == "singleplayer" {
		return true
	}
	cap := facts.ModeCap(mode).Value
	if cap == nil {
		return includeUnknown
	}
	return *cap >= playerCount
}

func finderModeCapBody(facts metadata.Resolved, mode string) GameCapBody {
	cap := facts.ModeCap(mode)
	return GameCapBody{Value: cap.Value, Source: cap.Source, Kind: cap.Kind}
}
