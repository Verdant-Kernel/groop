-- name: GetGameByIGDBID :one
SELECT
    id, steam_app_id, igdb_id, name, cover_url, created_at,
    release_stage, release_date, stage_changed_at, is_single_player_only,
    enrichment_status, enriched_at, source_pcgamingwiki, source_igdb, source_steam_store
FROM games
WHERE igdb_id = ?;

-- name: GetGameBySteamAppID :one
SELECT
    id, steam_app_id, igdb_id, name, cover_url, created_at,
    release_stage, release_date, stage_changed_at, is_single_player_only,
    enrichment_status, enriched_at, source_pcgamingwiki, source_igdb, source_steam_store
FROM games
WHERE steam_app_id = ?;

-- name: InsertDiscoveredGame :one
INSERT INTO games (igdb_id, steam_app_id, name, cover_url)
VALUES (?, ?, ?, ?)
RETURNING id, steam_app_id, igdb_id, name, cover_url, created_at,
    release_stage, release_date, stage_changed_at, is_single_player_only,
    enrichment_status, enriched_at, source_pcgamingwiki, source_igdb, source_steam_store;

-- name: AttachDiscoveredGameIDs :exec
UPDATE games
SET
    igdb_id = COALESCE(igdb_id, ?),
    steam_app_id = COALESCE(steam_app_id, ?),
    name = CASE WHEN name = '' THEN ? ELSE name END,
    cover_url = CASE WHEN cover_url = '' THEN ? ELSE cover_url END
WHERE id = ?;

-- name: GetGameMetadata :one
SELECT
    id, steam_app_id, igdb_id, name, cover_url, created_at,
    release_stage, release_date, stage_changed_at, is_single_player_only,
    enrichment_status, enriched_at, source_pcgamingwiki, source_igdb, source_steam_store
FROM games
WHERE id = ?;

-- name: UpdateGameSteamAppAndName :exec
UPDATE games
SET name = ?
WHERE id = ?;

-- name: SaveGameEnrichment :exec
UPDATE games
SET
    igdb_id = ?,
    cover_url = ?,
    release_stage = ?,
    release_date = ?,
    stage_changed_at = ?,
    is_single_player_only = ?,
    enrichment_status = ?,
    enriched_at = ?,
    source_pcgamingwiki = ?,
    source_igdb = ?,
    source_steam_store = ?
WHERE id = ?;

-- name: MarkGameEnrichmentError :exec
UPDATE games
SET enrichment_status = 'error'
WHERE id = ?;

-- name: ListUnenrichedGames :many
SELECT
    id, steam_app_id, igdb_id, name, cover_url, created_at,
    release_stage, release_date, stage_changed_at, is_single_player_only,
    enrichment_status, enriched_at, source_pcgamingwiki, source_igdb, source_steam_store
FROM games
WHERE enrichment_status IN ('pending', 'error')
ORDER BY id
LIMIT ?;

-- name: ListUnenrichedGamesOwnedByUser :many
SELECT DISTINCT
    g.id, g.steam_app_id, g.igdb_id, g.name, g.cover_url, g.created_at,
    g.release_stage, g.release_date, g.stage_changed_at, g.is_single_player_only,
    g.enrichment_status, g.enriched_at, g.source_pcgamingwiki, g.source_igdb, g.source_steam_store
FROM games g
JOIN user_game_ownership ugo ON ugo.game_id = g.id
WHERE ugo.user_id = ? AND g.enrichment_status IN ('pending', 'error')
ORDER BY g.id
LIMIT ?;

-- name: ListPreReleaseGames :many
SELECT
    id, steam_app_id, igdb_id, name, cover_url, created_at,
    release_stage, release_date, stage_changed_at, is_single_player_only,
    enrichment_status, enriched_at, source_pcgamingwiki, source_igdb, source_steam_store
FROM games
WHERE release_stage IN ('upcoming', 'early_access')
ORDER BY enriched_at, id
LIMIT ?;

-- name: ListGamesWithSteamAppID :many
SELECT
    id, steam_app_id, igdb_id, name, cover_url, created_at,
    release_stage, release_date, stage_changed_at, is_single_player_only,
    enrichment_status, enriched_at, source_pcgamingwiki, source_igdb, source_steam_store
FROM games
WHERE steam_app_id IS NOT NULL
ORDER BY id;

-- name: SaveGamePCGWUpload :exec
UPDATE games
SET
    cover_url = ?,
    release_stage = ?,
    release_date = ?,
    stage_changed_at = ?,
    is_single_player_only = ?,
    source_pcgamingwiki = ?
WHERE id = ?;

-- name: InsertStageTransition :exec
INSERT INTO game_stage_transitions (game_id, from_stage, to_stage, changed_at)
VALUES (?, ?, ?, ?);

-- name: ListSteamAccountsDueForRefresh :many
SELECT user_id, provider, external_id, display_name, last_synced_at, last_sync_status, privacy_warning
FROM platform_accounts
WHERE provider = 'steam'
  AND last_sync_status != 'pending'
  AND (last_synced_at IS NULL OR last_synced_at < ?)
ORDER BY last_synced_at, user_id
LIMIT ?;

-- name: ListGroupPoolGames :many
SELECT DISTINCT
    g.id, g.steam_app_id, g.igdb_id, g.name, g.cover_url, g.created_at,
    g.release_stage, g.release_date, g.stage_changed_at, g.is_single_player_only,
    g.enrichment_status, g.enriched_at, g.source_pcgamingwiki, g.source_igdb, g.source_steam_store
FROM games g
WHERE g.id IN (
    SELECT ugo.game_id
    FROM user_game_ownership ugo
    JOIN group_members gm ON gm.user_id = ugo.user_id
    WHERE gm.group_id = ?
    UNION
    SELECT group_games.game_id FROM group_games WHERE group_games.group_id = ?
)
ORDER BY LOWER(g.name), g.id;

-- name: ListGroupGameOwners :many
SELECT ugo.game_id, u.id AS user_id, u.display_name
FROM user_game_ownership ugo
JOIN users u ON u.id = ugo.user_id
JOIN group_members gm ON gm.user_id = ugo.user_id
WHERE gm.group_id = ?
GROUP BY ugo.game_id, u.id
ORDER BY ugo.game_id, u.display_name, u.id;

-- name: GameInGroupPool :one
SELECT COUNT(*)
FROM (
    SELECT 1
    FROM user_game_ownership ugo
    JOIN group_members gm ON gm.user_id = ugo.user_id
    WHERE gm.group_id = ? AND ugo.game_id = ?
    UNION
    SELECT 1 FROM group_games WHERE group_games.group_id = ? AND group_games.game_id = ?
);

-- name: FirstGroupSharingGame :one
SELECT viewer.group_id
FROM group_members viewer
WHERE viewer.user_id = ?
  AND (
    EXISTS (
        SELECT 1
        FROM group_members owner
        JOIN user_game_ownership ugo ON ugo.user_id = owner.user_id
        WHERE owner.group_id = viewer.group_id AND ugo.game_id = ?
    )
    OR EXISTS (
        SELECT 1 FROM group_games gg
        WHERE gg.group_id = viewer.group_id AND gg.game_id = ?
    )
  )
ORDER BY viewer.group_id
LIMIT 1;
