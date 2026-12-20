-- +goose Up
CREATE TABLE game_metadata_corrections (
    game_id INTEGER PRIMARY KEY REFERENCES games (id) ON DELETE CASCADE,
    online_max INTEGER,
    online_coop_max INTEGER,
    lan_max INTEGER,
    local_max INTEGER,
    free_to_play INTEGER,
    single_copy_friends_pass INTEGER,
    multiplayer_via_mod INTEGER,
    mod_note TEXT,
    single_player_only INTEGER,
    updated_by_user_id INTEGER NOT NULL REFERENCES users (id),
    updated_at TEXT NOT NULL
);

-- +goose Down
DROP TABLE game_metadata_corrections;
