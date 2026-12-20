-- name: GetMetadataCorrection :one
SELECT
    c.game_id, c.online_max, c.online_coop_max, c.lan_max, c.local_max,
    c.free_to_play, c.single_copy_friends_pass, c.multiplayer_via_mod, c.mod_note,
    c.single_player_only, c.updated_by_user_id, c.updated_at, u.display_name AS updated_by_display_name
FROM game_metadata_corrections c
JOIN users u ON u.id = c.updated_by_user_id
WHERE c.game_id = ?;

-- name: ListMetadataCorrections :many
SELECT
    c.game_id, c.online_max, c.online_coop_max, c.lan_max, c.local_max,
    c.free_to_play, c.single_copy_friends_pass, c.multiplayer_via_mod, c.mod_note,
    c.single_player_only, c.updated_by_user_id, c.updated_at, u.display_name AS updated_by_display_name
FROM game_metadata_corrections c
JOIN users u ON u.id = c.updated_by_user_id;

-- name: UpsertMetadataCorrection :exec
INSERT INTO game_metadata_corrections (
    game_id, online_max, online_coop_max, lan_max, local_max,
    free_to_play, single_copy_friends_pass, multiplayer_via_mod, mod_note,
    single_player_only, updated_by_user_id, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (game_id) DO UPDATE SET
    online_max = excluded.online_max,
    online_coop_max = excluded.online_coop_max,
    lan_max = excluded.lan_max,
    local_max = excluded.local_max,
    free_to_play = excluded.free_to_play,
    single_copy_friends_pass = excluded.single_copy_friends_pass,
    multiplayer_via_mod = excluded.multiplayer_via_mod,
    mod_note = excluded.mod_note,
    single_player_only = excluded.single_player_only,
    updated_by_user_id = excluded.updated_by_user_id,
    updated_at = excluded.updated_at;

-- name: DeleteMetadataCorrection :exec
DELETE FROM game_metadata_corrections
WHERE game_id = ?;
