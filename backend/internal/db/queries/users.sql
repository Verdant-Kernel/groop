-- name: GetUser :one
SELECT id, email, display_name, created_at
FROM users
WHERE id = ?;

-- name: GetUserByEmail :one
SELECT id, email, display_name, created_at
FROM users
WHERE email = ?;

-- name: CreateUser :one
INSERT INTO users (email, display_name)
VALUES (?, ?)
RETURNING id, email, display_name, created_at;

-- name: GetIdentity :one
SELECT id, user_id, provider, subject, created_at
FROM user_identities
WHERE provider = ? AND subject = ?;

-- name: CreateIdentity :exec
INSERT INTO user_identities (user_id, provider, subject)
VALUES (?, ?, ?);

-- name: ListIdentitiesByUser :many
SELECT provider
FROM user_identities
WHERE user_id = ?
ORDER BY provider;
