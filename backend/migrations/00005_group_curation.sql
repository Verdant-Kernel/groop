-- +goose Up
CREATE TABLE group_games (
    group_id INTEGER NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    status TEXT CHECK (status IS NULL OR status IN ('watching', 'backlog', 'playing', 'played', 'dismissed')),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (group_id, game_id)
);

CREATE TABLE group_game_tags (
    group_id INTEGER NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    PRIMARY KEY (group_id, game_id, tag)
);

CREATE TABLE group_member_interests (
    group_id INTEGER NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    interest TEXT NOT NULL CHECK (interest IN ('keen', 'okay', 'pass')),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (group_id, user_id, game_id)
);

CREATE INDEX group_member_interests_member ON group_member_interests (group_id, user_id);

-- +goose Down
DROP INDEX group_member_interests_member;
DROP TABLE group_member_interests;
DROP TABLE group_game_tags;
DROP TABLE group_games;
