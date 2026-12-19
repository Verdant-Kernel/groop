# Multi-source game metadata with global corrections and group tags

Groop enriches each **Game** from three external sources—PCGamingWiki, IGDB, and Steam Store—and resolves effective multiplayer facts using the precedence **Metadata Correction > PCGamingWiki > IGDB > Steam Store**, preserving raw source values for attribution and reset. Because player counts, free-to-play/Friend's Pass status, and modded-multiplayer support are objective facts about a **Game**, **Metadata Corrections** are global across all **Groups** (editable by any signed-in **User** with audit attribution), whereas **Custom Tags**, **Group Status**, and **Standing Interest** remain **Group**-scoped.

## Considered Options

- **IGDB + Steam only (no PCGamingWiki)**: Simpler adapter surface, but IGDB frequently leaves `onlinecoopmax` as `0` on PC indie and Early Access titles where PCGamingWiki has exact caps.
- **Group-scoped player-count overrides**: Isolates groups from each other's edits, but duplicates manual backfill work across groups on the same deployment.

## Consequences

- Confirmed single-player-only games are hidden by default from session picks and **Needs Info**, but any **User** can opt-in view them and add a global `multiplayer_via_mod` **Metadata Correction** to bring modded-multiplayer titles into the pool.
- External syncs overwrite only the raw source columns and never clobber an active **Metadata Correction**.
