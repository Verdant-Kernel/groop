# Groop

Full-stack app: Go API, SQLite, React frontend, offline local development.

## Run locally

Need Go 1.27.5 and Bun 1.5. First time:

```bash
make install
make dev
```

Open [http://localhost:3000](http://localhost:3000). The UI is on port 3000 and proxies `/api` to the Go server on port 8080. `http://127.0.0.1:3000` redirects to `localhost` so OAuth cookies stay on one host. In development mode, sign in with a seeded persona such as Ada. API docs are at [http://localhost:3000/docs](http://localhost:3000/docs). Override the ports with `make dev UI_PORT=3001 PORT=8081`. Live OAuth still needs callback URLs that match the UI origin.

Copy `.env.example` to `.env.local` for mocked local development. `make dev` loads `.env.local`, then legacy `.env`, and leaves already-exported variables unchanged. Defaults match `.env.example` (`DEV_MODE=true`, SQLite at `backend/data/groop.db`).

For a local run against live Google, Discord, and Steam:

```bash
cp .env.live.example .env.live
# fill in credentials, then:
make dev-live
```

Use `http://localhost:3000` callbacks for Google, Discord, and Steam. Steam library import needs a public Game details setting.

## Checks

`make check` needs `sqlc`, `golangci-lint` v2, and OpenTofu 1.12.3 on `PATH`, plus `make install`.

```bash
make check
make docker-build
```

## Contributing

`main` is protected. Land changes through a pull request:

1. Branch from `main`.
2. Run `make check`.
3. Open a pull request against `main`. UI changes include hosted before and after screenshots in the PR Evidence section (`make pr-media` uploads to shared bucket `vk-repo-media`).
4. Merge after the `check` CI job passes.

GitHub Actions runs `make check` and `make docker-build` on every pull request and on pushes to `main`. The job also fails if `make gen` rewrites tracked files. After a successful `main` CI run, production CD waits for `production` Environment approval; a newer successful `main` CI cancels an older CD that has not started applying. See `deploy/README.md`.

## Production

The live Cloud Run HTTPS URL is recorded after the first bootstrap apply as Tofu output `cloud_run_uri` and in `.env.bootstrap`. After the custom-domain wizard, the public origin is `https://groop.verdantkernel.se`. Local `DEV_MODE=true` defaults stay unchanged.

Bootstrap, CD approval, the scale-to-zero **User**-survival check, and digest rollback are in [deploy/README.md](deploy/README.md). First-time setup:

```bash
./scripts/bootstrap-wizard.sh
```

After production is live, map `groop.verdantkernel.se` and switch sign-in to that origin with:

```bash
./scripts/custom-domain-wizard.sh
```

After Discord Tofu is on `main` and the production apply has created `groop-discord-client-secret`, add Discord (and Steam, when that secret exists) with:

```bash
./scripts/credentials-wizard.sh
```

After Steam linking is on `main` and the first production apply has created `groop-steam-web-api-key`, add the Steam Web API key with:

```bash
./scripts/steam-key-wizard.sh
```

After IGDB Tofu is on `main` and the first production apply has created `groop-igdb-client-secret`, add Twitch/IGDB credentials with:

```bash
./scripts/igdb-wizard.sh
```

After PCGamingWiki Tofu is on `main` and the first production apply has created `groop-pcgw-bot-password`, add the PCGamingWiki bot password with:

```bash
./scripts/pcgw-wizard.sh
```

Laptop PCGamingWiki fetch and upload, while Cloud Run cannot reach the wiki:

```bash
./scripts/pcgw-sync-setup-wizard.sh
./scripts/pcgw-sync.sh
```

Keep the production email allowlist in gitignored `.env.allowed-emails`, one address per line, then apply it with:

```bash
./scripts/update-allowed-emails.sh
```

## Layout

- `backend/` — Go API, SQLite, OpenAPI
- `frontend/` — React + Bun
- `deploy/` — OpenTofu, Litestream, and production runbook
- `scripts/bootstrap-wizard.sh` — first production apply and GitHub Environment
- `scripts/custom-domain-wizard.sh` — map `groop.verdantkernel.se` and switch production sign-in to that origin
- `scripts/credentials-wizard.sh` — Discord OAuth2 secret and optional Steam Web API key
- `scripts/steam-key-wizard.sh` — post-merge Steam Web API key and Cloud Run mount
- `scripts/igdb-wizard.sh` — post-merge IGDB Twitch credentials and Cloud Run mount
- `scripts/pcgw-wizard.sh` — post-merge PCGamingWiki bot credentials and Cloud Run mount
- `scripts/pcgw-sync-setup-wizard.sh` — write laptop PCGamingWiki sync keys into gitignored `.env.live`
- `scripts/pcgw-sync.sh` — confirm and drain the production PCGamingWiki queue from a laptop
- `scripts/update-allowed-emails.sh` — production email allowlist from `.env.allowed-emails`
- `AGENTS.md` — coding-agent rules
- `decisions.md` — recorded design choices
