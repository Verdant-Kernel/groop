# AGENTS.md — Architecture & Guardrails

This repository is a single-repo full-stack web application designed for autonomous, agentic development with strict deterministic guardrails, 100% offline local execution, and low-cost/free-tier Google Cloud deployment in `europe-north1`.

---

## 1. Core Tech Stack & Architectural Invariants

1. **Monorepo Layout**:
   - `/backend` — Go HTTP server, SQLite data layer, OpenAPI schema generator, external integration adapters.
   - `/frontend` — React + TypeScript single-page application built exclusively with Bun 1.5.
   - `/deploy` — OpenTofu (`tofu`) infrastructure definitions for GCP (`europe-north1`) and Litestream config.
   - `/Makefile` — Single source of truth for code generation, linting, type-checking, testing, and building.
   - `/Dockerfile` — Multi-stage build producing a single container image with embedded frontend assets.

2. **Backend (Go)**:
   - **Router & API Framework**: `net/http` + `go-chi/chi/v5` wrapped with `danielgtaylor/huma/v2` (`humachi`).
   - **Contract Source of Truth**: Go request/response structs in Huma handlers are the single source of truth for the HTTP API. The binary must expose a CLI subcommand (`go run ./cmd/server openapi > backend/openapi.json`) that prints the OpenAPI 3.1 JSON spec without starting the network listener.
   - **Database**: Embedded SQLite using the pure-Go driver `modernc.org/sqlite` (`CGO_ENABLED=0`). Enable WAL mode (`PRAGMA journal_mode=WAL;`), foreign keys (`PRAGMA foreign_keys=ON;`), and a busy timeout (`PRAGMA busy_timeout=5000;`) on connection open.
   - **SQL & Migrations**:
     - Schema migrations managed via `pressly/goose/v3` using `//go:embed` SQL files in `backend/migrations/`, executed automatically on server startup before accepting HTTP traffic.
     - Queries written in SQL in `backend/internal/db/queries/` and compiled via `sqlc` into `backend/internal/db/gen/`.

3. **Frontend (React + TypeScript + Bun 1.5 Only)**:
   - Use **Bun 1.5** for everything on the frontend: `bun install`, `bun check` (type-checking), `bun lint` (linting), `bun fmt` / `bun fmt --check` (formatting), `bun test` (unit/component tests), and `bun build` (production bundling).
   - **Do NOT install** Vite, Webpack, ESLint, Prettier, Biome, Jest, Vitest, or standalone `tsc`.
   - **API Client**: Generated into `frontend/src/api/gen/` from `backend/openapi.json` using `@hey-api/openapi-ts` (Fetch client). Do not hand-write `fetch` wrappers or duplicate API DTO interfaces.

4. **Single Binary & Static Asset Embedding**:
   - In production builds (`-tags embed_frontend`), Go embeds `frontend/dist` via `//go:embed` and serves static assets plus an SPA fallback (`index.html`) for non-`/api` routes.
   - In local development without `embed_frontend`, Go serves `/api/*` and `/docs` cleanly while allowing frontend dev workflows.

5. **Offline-First & Deterministic External Integrations (`DEV_MODE`)**:
   - All external dependencies (SSO identity providers, third-party data APIs) MUST be hidden behind Go interfaces defined in `backend/internal/ports/`.
   - Provide two implementations for every external port:
     1. `mock` / `dev` implementation (active when `DEV_MODE=true`, which is the default in `.env.example` and tests): deterministic, zero network calls, instant local dev login endpoint/button, and seeded fixture responses.
     2. `live` implementation (active when `DEV_MODE=false`): real HTTP/OIDC clients with strict `context.Context` timeouts, bounded retries, and rate-limit awareness.
   - **High-Level Ingestion Pattern**: Because production runs on Cloud Run (where CPU is throttled outside active HTTP requests), never spawn detached background polling goroutines. Expose data ingestion and refresh workflows via bounded, request-scoped service methods and authenticated internal trigger endpoints (e.g., `POST /api/internal/sync`) that Cloud Scheduler can invoke periodically.

6. **Production Hosting & Persistence (`europe-north1`)**:
   - Region: `europe-north1` (Cloud Run Tier-1 Always Free eligible; GCS bucket co-located in `europe-north1` for low-latency backups).
   - Cloud Run configured with `max_instance_count = 1` so only one writer ever accesses the SQLite file. Production deploys drain the current instance before starting a new revision, because Cloud Run otherwise overlaps writers.
   - Production container entrypoint runs Litestream (`litestream replicate -exec "/app/server" -config /etc/litestream.yml`) with `sync-interval: 1s` and `shutdown-sync-timeout: 8s`. The Go server handles `SIGTERM` by shutting down HTTP and closing SQLite before Litestream’s final sync, which must finish inside Cloud Run’s 10-second `SIGTERM` window. Cloud Run stays on request-based billing (`cpu_idle = true`, `min_instance_count = 0`).

---

## 2. Strict Rules for Coding Agents

- **NEVER manually edit generated files**:
  - `backend/internal/db/gen/**` (owned by `sqlc`)
  - `backend/openapi.json` (owned by `Huma v2`)
  - `frontend/src/api/gen/**` (owned by `@hey-api/openapi-ts`)
  - Whenever you change SQL queries or Go API handlers/schemas, run `make gen` immediately.
- **Definition of Done**: No task is complete until `make check` exits with code `0`.
- **UI work**: Read `docs/design.md` and reuse `frontend/src/ui.tsx` (`SearchField` and shared chips) before adding a control.
- **Setup wizards**: If the ticket adds a human-only secret, dashboard, or production mount, the same PR commits a `/wizard` script. See `docs/agents/wizards.md`.
- **Keep Domain Scope Minimal During Bootstrap**: Do not invent complex domain tables or business logic during initial scaffolding. Stick to core infrastructure tables (`users`, `user_identities`, `sync_runs`) and health/auth/example endpoints until domain requirements are specified.

---

## 3. Repository Structure

```text
.
├── AGENTS.md
├── Makefile
├── Dockerfile
├── lefthook.yml
├── .env.example
├── .github/
│   └── workflows/
│       └── ci.yml
├── backend/
│   ├── go.mod
│   ├── sqlc.yaml
│   ├── .golangci.yml
│   ├── openapi.json                 # GENERATED — do not edit manually
│   ├── cmd/
│   │   └── server/
│   │       └── main.go              # Supports `serve` (default) and `openapi` subcommands
│   ├── migrations/
│   │   └── 00001_init.sql           # Goose SQL migrations
│   └── internal/
│       ├── config/                  # Env config loader (DEV_MODE, DB_PATH, PORT, etc.)
│       ├── db/
│       │   ├── sqlite.go            # Connection setup (WAL, busy_timeout) + goose runner
│       │   ├── queries/             # Hand-written SQL queries for sqlc
│       │   └── gen/                 # GENERATED by sqlc — do not edit manually
│       ├── ports/                   # Interfaces for AuthProvider, ExternalDataProvider
│       ├── adapters/
│       │   └── dev/                 # Offline deterministic mocks & fixtures
│       ├── api/                     # Huma v2 router, middleware, health & dev-auth handlers
│       └── web/                     # Static SPA handler (dev stub + prod //go:embed)
├── frontend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── bunfig.toml                  # Bun 1.5 [fmt] and linter rules
│   ├── openapi-ts.config.ts
│   ├── index.html
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── App.test.tsx
│       └── api/
│           └── gen/                 # GENERATED by @hey-api/openapi-ts — do not edit manually
└── deploy/
    ├── litestream.yml               # Litestream v0.5+ GCS replication config
    └── tofu/
        ├── main.tf                  # Cloud Run (max_instances=1), GCS, Artifact Registry, Secret Manager, Scheduler
        ├── variables.tf
        └── outputs.tf
```

---

## 4. Mandatory `Makefile` Contract

Create a root `Makefile` implementing these exact targets:

- `make install`:
  - `cd frontend && bun install`
- `make gen`:
  1. `cd backend && sqlc generate`
  2. `cd backend && go run ./cmd/server openapi > openapi.json`
  3. `cd frontend && ./node_modules/.bin/openapi-ts` (requires `make install`; `make gen` fails if the pinned binary is missing)
- `make check`:
  1. Runs `make gen`
  2. Backend checks: `cd backend && sqlc vet && golangci-lint run && go test -race ./...`
  3. Frontend checks: `cd frontend && bun check && bun lint && bun fmt --check && bun test && bun build ./index.html --outdir ./dist --public-path=/ && cp -a public/. dist/`
- `make dev`:
  - Starts the backend and frontend watch/build loop locally. `make dev` loads `.env.local`, then legacy `.env`. `make dev-live` loads `.env.live`. Otherwise `DEV_MODE` defaults to true for offline development.
- `make docker-build`:
  - Builds the multi-stage production Docker image (`CGO_ENABLED=0` Go binary with `-tags embed_frontend` + Litestream binary).

---

## Agent skills

### Issue tracker

Issues and specs are tracked as GitHub Issues in `Verdant-Kernel/groop` via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role triage vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

### Pull requests

UI-changing pull requests include hosted before and after screenshots in Evidence. Follow `.agents/skills/pr/SKILL.md`.

### Setup wizards

Human-only credential and production-setup steps ship as committed wizards. See `docs/agents/wizards.md`.

