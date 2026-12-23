# AGENTS.md

Definition of Done: `make check` exits 0.

Generated files: leave `backend/internal/db/gen/**`, `backend/openapi.json`, and `frontend/src/api/gen/**` to `make gen`. After SQL or Huma handler changes, run `make gen`.

HTTP API: Huma handler structs are the contract. OpenAPI comes from `go run ./cmd/server openapi`. Frontend API types come from `frontend/src/api/gen/`.

Frontend: Bun 1.5 for install, check, lint, fmt, test, and build.

Backend builds with `CGO_ENABLED=0`.

External services: interfaces in `backend/internal/ports/`. `DEV_MODE=true` uses mocks; `DEV_MODE=false` uses live clients.

Cloud Run: keep ingestion request-scoped. One instance. Drain and Litestream shutdown must finish inside the 10s SIGTERM window. Production details: `docs/adr/0005-request-based-billing-with-litestream-shutdown-flush.md` and `deploy/README.md`.

UI work: read `docs/design.md`. Reuse `SearchField` in `frontend/src/ui.tsx`.

Setup wizards: if the ticket adds a human-only secret, dashboard, or production mount, ship a wizard. See `docs/agents/wizards.md`.

## Agent skills

### Issue tracker

Issues and specs are tracked as GitHub Issues in `Verdant-Kernel/groop` via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role triage vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

### Pull requests

UI-changing pull requests include hosted before and after screenshots in Evidence. Follow `.agents/skills/pr/SKILL.md`.
