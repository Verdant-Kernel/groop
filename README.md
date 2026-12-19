# Groop

Full-stack app: Go API, SQLite, React frontend, offline local development.

## Run locally

Need Go 1.27.5 and Bun 1.5. First time:

```bash
make install
make dev
```

Open [http://localhost:3000](http://localhost:3000). The UI is on port 3000 and proxies `/api` to the Go server on port 8080. In development mode, sign in with a seeded persona such as Ada. API docs are at [http://localhost:3000/docs](http://localhost:3000/docs).

Local defaults match `.env.example` (`DEV_MODE=true`, SQLite at `backend/data/groop.db`). The process reads environment variables; it does not load a `.env` file.

## Checks

`make check` needs `sqlc` and `golangci-lint` v2 on `PATH`, plus `make install`.

```bash
make check
make docker-build
```

## Contributing

`main` is protected. Land changes through a pull request:

1. Branch from `main`.
2. Run `make check`.
3. Open a pull request against `main`.
4. Merge after the `check` CI job passes.

GitHub Actions runs `make check` and `make docker-build` on every pull request and on pushes to `main`. The job also fails if `make gen` rewrites tracked files.

## Layout

- `backend/` — Go API, SQLite, OpenAPI
- `frontend/` — React + Bun
- `deploy/` — OpenTofu and Litestream
- `AGENTS.md` — architecture and coding rules
- `decisions.md` — recorded design choices
