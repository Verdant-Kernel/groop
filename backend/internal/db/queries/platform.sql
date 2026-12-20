-- name: GetPlatformAccount :one
SELECT user_id, provider, external_id, display_name, last_synced_at, last_sync_status, privacy_warning
FROM platform_accounts
WHERE user_id = ? AND provider = ?;

-- name: GetPlatformAccountByExternalID :one
SELECT user_id, provider, external_id, display_name, last_synced_at, last_sync_status, privacy_warning
FROM platform_accounts
WHERE provider = ? AND external_id = ?;

-- name: ListPlatformAccountsByUser :many
SELECT
    pa.user_id,
    pa.provider,
    pa.external_id,
    pa.display_name,
    pa.last_synced_at,
    pa.last_sync_status,
    pa.privacy_warning,
    COUNT(ugo.game_id) AS synced_game_count
FROM platform_accounts pa
LEFT JOIN user_game_ownership ugo
    ON ugo.user_id = pa.user_id AND ugo.source = pa.provider
WHERE pa.user_id = ?
GROUP BY pa.user_id, pa.provider
ORDER BY pa.provider;

-- name: UpsertPlatformAccount :one
INSERT INTO platform_accounts (
    user_id,
    provider,
    external_id,
    display_name,
    last_synced_at,
    last_sync_status,
    privacy_warning
)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (user_id, provider) DO UPDATE SET
    external_id = excluded.external_id,
    display_name = excluded.display_name,
    last_synced_at = excluded.last_synced_at,
    last_sync_status = excluded.last_sync_status,
    privacy_warning = excluded.privacy_warning
RETURNING user_id, provider, external_id, display_name, last_synced_at, last_sync_status, privacy_warning;

-- name: UpdatePlatformAccountSyncStatus :exec
UPDATE platform_accounts
SET last_sync_status = ?
WHERE user_id = ? AND provider = ?;

-- name: DeletePlatformAccount :exec
DELETE FROM platform_accounts
WHERE user_id = ? AND provider = ?;

-- name: UpsertSteamGame :one
INSERT INTO games (steam_app_id, name)
VALUES (?, ?)
ON CONFLICT (steam_app_id) DO UPDATE SET
    name = excluded.name
RETURNING id, steam_app_id, igdb_id, name, cover_url, created_at,
    release_stage, release_date, stage_changed_at, is_single_player_only,
    enrichment_status, enriched_at, source_pcgamingwiki, source_igdb, source_steam_store;

-- name: GetGame :one
SELECT id, steam_app_id, igdb_id, name, cover_url, created_at,
    release_stage, release_date, stage_changed_at, is_single_player_only,
    enrichment_status, enriched_at, source_pcgamingwiki, source_igdb, source_steam_store
FROM games
WHERE id = ?;

-- name: UpsertUserGameOwnership :exec
INSERT INTO user_game_ownership (user_id, game_id, source, playtime_minutes, synced_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT (user_id, game_id, source) DO UPDATE SET
    playtime_minutes = excluded.playtime_minutes,
    synced_at = excluded.synced_at;

-- name: DeleteUserGameOwnership :exec
DELETE FROM user_game_ownership
WHERE user_id = ? AND game_id = ? AND source = ?;

-- name: DeleteUserOwnershipBySource :exec
DELETE FROM user_game_ownership
WHERE user_id = ? AND source = ?;

-- name: CountUserOwnershipBySource :one
SELECT COUNT(*)
FROM user_game_ownership
WHERE user_id = ? AND source = ?;

-- name: ListGamesWithUserOwnership :many
SELECT
    g.id,
    g.steam_app_id,
    g.name,
    CASE WHEN s.game_id IS NOT NULL THEN 1 ELSE 0 END AS steam_owned,
    CASE WHEN m.game_id IS NOT NULL THEN 1 ELSE 0 END AS manual_owned,
    COALESCE(s.playtime_minutes, 0) AS playtime_minutes
FROM games g
LEFT JOIN user_game_ownership s
    ON s.game_id = g.id AND s.user_id = ? AND s.source = 'steam'
LEFT JOIN user_game_ownership m
    ON m.game_id = g.id AND m.user_id = ? AND m.source = 'manual'
ORDER BY LOWER(g.name), g.id;

-- name: GetGameWithUserOwnership :one
SELECT
    g.id,
    g.steam_app_id,
    g.name,
    CASE WHEN s.game_id IS NOT NULL THEN 1 ELSE 0 END AS steam_owned,
    CASE WHEN m.game_id IS NOT NULL THEN 1 ELSE 0 END AS manual_owned,
    COALESCE(s.playtime_minutes, 0) AS playtime_minutes
FROM games g
LEFT JOIN user_game_ownership s
    ON s.game_id = g.id AND s.user_id = ? AND s.source = 'steam'
LEFT JOIN user_game_ownership m
    ON m.game_id = g.id AND m.user_id = ? AND m.source = 'manual'
WHERE g.id = ?;
