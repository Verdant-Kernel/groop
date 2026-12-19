# Library-seeded local catalog with live IGDB discovery

SQLite stores only **Games** owned by at least one **User** or explicitly tracked by a **Group**, while searching for brand-new unowned games queries IGDB live on demand with structured filters (player count, mode, genre/theme, **Release Stage**). Tracking a game from discovery immediately imports and enriches it locally so day-to-day browsing, session picking, and backlog views run entirely against SQLite with zero external latency.

## Considered Options

- **Pre-synced curated external catalog**: Bulk-importing thousands of PC multiplayer/strategy titles into SQLite would put unowned discovery in the same local query path, but fights IGDB's 4 req/sec rate limit, bloats the SQLite file replicated via Litestream, and adds heavy scheduled sync load on Cloud Run.

## Consequences

- Discovery filtering is constrained to fields IGDB indexes directly; PCGamingWiki enrichment and **Metadata Corrections** apply once a **Game** enters the local database.
- Initial Steam library syncs and metadata enrichment must run in bounded batches (inline on connect/refresh and periodically via `POST /api/internal/sync`) to stay within Cloud Run request limits.
