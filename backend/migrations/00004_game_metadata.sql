-- +goose Up
ALTER TABLE games ADD COLUMN release_stage TEXT NOT NULL DEFAULT 'released'
    CHECK (release_stage IN ('upcoming', 'early_access', 'released'));
ALTER TABLE games ADD COLUMN release_date TEXT;
ALTER TABLE games ADD COLUMN stage_changed_at TEXT;
ALTER TABLE games ADD COLUMN is_single_player_only INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN enrichment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (enrichment_status IN ('pending', 'ok', 'error'));
ALTER TABLE games ADD COLUMN enriched_at TEXT;
ALTER TABLE games ADD COLUMN source_pcgamingwiki TEXT;
ALTER TABLE games ADD COLUMN source_igdb TEXT;
ALTER TABLE games ADD COLUMN source_steam_store TEXT;

CREATE TABLE game_stage_transitions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    from_stage TEXT NOT NULL,
    to_stage TEXT NOT NULL,
    changed_at TEXT NOT NULL
);

CREATE INDEX game_stage_transitions_game_id ON game_stage_transitions (game_id);

-- +goose Down
DROP INDEX game_stage_transitions_game_id;
DROP TABLE game_stage_transitions;
