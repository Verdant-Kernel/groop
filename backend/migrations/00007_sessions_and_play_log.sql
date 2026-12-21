-- +goose Up
CREATE TABLE group_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    created_by_user_id INTEGER NOT NULL REFERENCES users (id),
    status TEXT NOT NULL CHECK (status IN ('active', 'decided', 'closed')),
    proposed_game_id INTEGER REFERENCES games (id),
    proposed_by_user_id INTEGER REFERENCES users (id),
    decided_game_id INTEGER REFERENCES games (id),
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    closed_at TEXT
);

CREATE UNIQUE INDEX group_sessions_one_active ON group_sessions (group_id) WHERE status = 'active';

CREATE TABLE group_session_roster (
    session_id INTEGER NOT NULL REFERENCES group_sessions (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    PRIMARY KEY (session_id, user_id)
);

CREATE TABLE group_session_signals (
    session_id INTEGER NOT NULL REFERENCES group_sessions (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    signal TEXT NOT NULL CHECK (signal IN ('boost', 'veto')),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (session_id, user_id, game_id)
);

CREATE TABLE group_play_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    session_id INTEGER NOT NULL REFERENCES group_sessions (id),
    played_at TEXT NOT NULL
);

CREATE TABLE group_play_log_members (
    play_log_id INTEGER NOT NULL REFERENCES group_play_logs (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    PRIMARY KEY (play_log_id, user_id)
);

CREATE INDEX group_play_logs_group ON group_play_logs (group_id, played_at DESC);

-- +goose Down
DROP INDEX group_play_logs_group;
DROP TABLE group_play_log_members;
DROP TABLE group_play_logs;
DROP TABLE group_session_signals;
DROP TABLE group_session_roster;
DROP INDEX group_sessions_one_active;
DROP TABLE group_sessions;
