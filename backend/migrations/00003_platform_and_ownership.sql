-- +goose Up
CREATE TABLE platform_accounts (
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    external_id TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    last_synced_at TEXT,
    last_sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (last_sync_status IN ('pending', 'ok', 'private', 'error')),
    privacy_warning INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, provider),
    UNIQUE (provider, external_id)
);

CREATE TABLE games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    steam_app_id INTEGER UNIQUE,
    igdb_id INTEGER UNIQUE,
    name TEXT NOT NULL,
    cover_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (steam_app_id IS NOT NULL OR igdb_id IS NOT NULL)
);

CREATE TABLE user_game_ownership (
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('steam', 'manual')),
    playtime_minutes INTEGER NOT NULL DEFAULT 0,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (user_id, game_id, source)
);

CREATE INDEX user_game_ownership_game_id ON user_game_ownership (game_id);

-- +goose Down
DROP INDEX user_game_ownership_game_id;
DROP TABLE user_game_ownership;
DROP TABLE games;
DROP TABLE platform_accounts;
