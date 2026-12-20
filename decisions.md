# Decisions

## TypeScript 7 with a pinned Hey API generator

The frontend typechecks with Bun 1.5's `bun check`, which is a TypeScript 7.1-era checker and does not need the `typescript` package. `@hey-api/openapi-ts@0.99.0` still imports the TypeScript 6 compiler API (`ts.SyntaxKind`), and TypeScript 7.1.2 does not export that API, so a plain bump of `typescript` breaks `make gen`.

We pin `@hey-api/openapi-ts` to `0.0.0-next-20260930190945` (the current `next` snapshot, which generates without depending on `typescript`) and pin `typescript` to `7.1.2` for editor language-service use. `latest` on npm is still `0.99.0`, so the generator must stay on that exact nightly until a stable release drops the TypeScript 6 compiler API. Do not switch the Makefile to `tsc`; `bun check` remains the typechecker.

Considered and rejected: keep `openapi-ts@0.99.0` and alias `typescript` to `@typescript/typescript6`. That keeps generation working and leaves the project on the TypeScript 6 package.

## PCGamingWiki bot cargoquery after Cloud Run CargoExport 403

Live PCGamingWiki enrichment from Cloud Run currently gets Cloudflare 403 HTML from anonymous `Special:CargoExport`, while the same User-Agent still receives JSON from a laptop. A cheaper User-Agent-only retry did not change that.

When `PCGW_BOT_USER` and `PCGW_BOT_PASSWORD` are set, the live adapter logs in with the MediaWiki bot password and reads the same Cargo tables through `action=cargoquery`. `cargoquery` returns string fields, so the adapter splits comma- and semicolon-separated lists. Without those credentials, lookups keep CargoExport so local live runs from a laptop still work. Production mounts the credentials only after the PCGamingWiki wizard writes Secret Manager `groop-pcgw-bot-password` and applies `enable_pcgw=true`. Failure logs from the Cargo fetch stay in place.

Considered and rejected: drop CargoExport entirely. Laptop live runs would then require the bot password even though anonymous CargoExport still works there. Also rejected: treat missing production credentials as a disabled source. That would mark Games `ok` with empty PCGamingWiki records before the wizard, so later retries would skip them.
