-- name: CreateSyncRun :one
INSERT INTO sync_runs (status)
VALUES (?)
RETURNING id, status, started_at, finished_at, error;

-- name: FinishSyncRun :exec
UPDATE sync_runs
SET status = ?, finished_at = datetime('now'), error = ?
WHERE id = ?;
