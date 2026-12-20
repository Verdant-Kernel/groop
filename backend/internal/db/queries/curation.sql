-- name: UpsertGroupGameStatus :exec
INSERT INTO group_games (group_id, game_id, status, updated_at)
VALUES (?, ?, ?, ?)
ON CONFLICT (group_id, game_id) DO UPDATE SET
    status = excluded.status,
    updated_at = excluded.updated_at;

-- name: ListGroupGameStatuses :many
SELECT game_id, status
FROM group_games
WHERE group_id = ?;

-- name: AddGroupGameTag :exec
INSERT OR IGNORE INTO group_game_tags (group_id, game_id, tag)
VALUES (?, ?, ?);

-- name: RemoveGroupGameTag :exec
DELETE FROM group_game_tags
WHERE group_id = ? AND game_id = ? AND tag = ?;

-- name: ListGroupGameTags :many
SELECT game_id, tag
FROM group_game_tags
WHERE group_id = ?
ORDER BY game_id, tag;

-- name: UpsertStandingInterest :exec
INSERT INTO group_member_interests (group_id, user_id, game_id, interest, updated_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT (group_id, user_id, game_id) DO UPDATE SET
    interest = excluded.interest,
    updated_at = excluded.updated_at;

-- name: DeleteStandingInterest :exec
DELETE FROM group_member_interests
WHERE group_id = ? AND user_id = ? AND game_id = ?;

-- name: DeleteStandingInterestsForMember :exec
DELETE FROM group_member_interests
WHERE group_id = ? AND user_id = ?;

-- name: ListStandingInterestsForMember :many
SELECT game_id, interest
FROM group_member_interests
WHERE group_id = ? AND user_id = ?;

-- name: ListStandingInterestsForGroup :many
SELECT user_id, game_id, interest
FROM group_member_interests
WHERE group_id = ?;

-- name: ListLatestStageTransitions :many
SELECT t.game_id, t.from_stage, t.to_stage, t.changed_at
FROM game_stage_transitions t
JOIN (
    SELECT game_id, MAX(id) AS id
    FROM game_stage_transitions
    GROUP BY game_id
) latest ON latest.id = t.id;
