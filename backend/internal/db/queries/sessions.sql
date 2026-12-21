-- name: GetActiveGroupSession :one
SELECT id, group_id, created_by_user_id, status, proposed_game_id, proposed_by_user_id, decided_game_id, expires_at, created_at, closed_at
FROM group_sessions
WHERE group_id = ? AND status = 'active';

-- name: InsertGroupSession :one
INSERT INTO group_sessions (group_id, created_by_user_id, status, expires_at, created_at)
VALUES (?, ?, 'active', ?, ?)
RETURNING id, group_id, created_by_user_id, status, proposed_game_id, proposed_by_user_id, decided_game_id, expires_at, created_at, closed_at;

-- name: CloseGroupSession :exec
UPDATE group_sessions
SET status = 'closed', closed_at = ?
WHERE id = ? AND status = 'active';

-- name: DecideGroupSession :execrows
UPDATE group_sessions
SET status = 'decided', decided_game_id = ?, closed_at = ?
WHERE id = ? AND status = 'active';

-- name: SetGroupSessionProposal :exec
UPDATE group_sessions
SET proposed_game_id = ?, proposed_by_user_id = ?
WHERE id = ? AND status = 'active';

-- name: ClearGroupSessionProposal :exec
UPDATE group_sessions
SET proposed_game_id = NULL, proposed_by_user_id = NULL
WHERE id = ? AND status = 'active';

-- name: InsertGroupSessionRosterMember :exec
INSERT OR IGNORE INTO group_session_roster (session_id, user_id)
VALUES (?, ?);

-- name: DeleteGroupSessionRoster :exec
DELETE FROM group_session_roster
WHERE session_id = ?;

-- name: DeleteGroupSessionRosterMember :exec
DELETE FROM group_session_roster
WHERE session_id = ? AND user_id = ?;

-- name: ListGroupSessionRoster :many
SELECT user_id
FROM group_session_roster
WHERE session_id = ?
ORDER BY user_id;

-- name: UpsertGroupSessionSignal :exec
INSERT INTO group_session_signals (session_id, user_id, game_id, signal, updated_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT (session_id, user_id, game_id) DO UPDATE SET
    signal = excluded.signal,
    updated_at = excluded.updated_at;

-- name: DeleteGroupSessionSignal :exec
DELETE FROM group_session_signals
WHERE session_id = ? AND user_id = ? AND game_id = ?;

-- name: DeleteGroupSessionSignalsForMember :exec
DELETE FROM group_session_signals
WHERE session_id = ? AND user_id = ?;

-- name: DeleteGroupSessionSignalsNotOnRoster :exec
DELETE FROM group_session_signals
WHERE group_session_signals.session_id = sqlc.arg(session_id)
  AND group_session_signals.user_id NOT IN (
    SELECT group_session_roster.user_id
    FROM group_session_roster
    WHERE group_session_roster.session_id = sqlc.arg(roster_session_id)
  );

-- name: ListGroupSessionSignals :many
SELECT user_id, game_id, signal
FROM group_session_signals
WHERE session_id = ?
ORDER BY game_id, user_id;

-- name: InsertPlayLog :one
INSERT INTO group_play_logs (group_id, game_id, session_id, played_at)
VALUES (?, ?, ?, ?)
RETURNING id, group_id, game_id, session_id, played_at;

-- name: InsertPlayLogMember :exec
INSERT INTO group_play_log_members (play_log_id, user_id)
VALUES (?, ?);

-- name: ListPlayLogsForGroup :many
SELECT pl.id, pl.game_id, g.name, pl.played_at
FROM group_play_logs pl
JOIN games g ON g.id = pl.game_id
WHERE pl.group_id = ?
ORDER BY pl.played_at DESC, pl.id DESC
LIMIT 20;

-- name: ListPlayLogMembers :many
SELECT group_play_log_members.play_log_id, group_play_log_members.user_id, users.display_name
FROM group_play_log_members
JOIN users ON users.id = group_play_log_members.user_id
WHERE play_log_id IN (SELECT id FROM group_play_logs WHERE group_id = ?)
ORDER BY play_log_id, user_id;

-- name: ListLastPlayedForGroup :many
SELECT game_id, CAST(MAX(played_at) AS TEXT) AS last_played_at
FROM group_play_logs
WHERE group_id = ?
GROUP BY game_id;
