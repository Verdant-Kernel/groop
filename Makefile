.PHONY: install gen check dev dev-live docker-build pr-media

PR_MEDIA_BUCKET ?= vk-repo-media
UI_PORT ?= 3000
PORT ?= 8080

install:
	cd frontend && bun install

gen:
	@test -x frontend/node_modules/.bin/openapi-ts || { echo "Pinned @hey-api/openapi-ts is missing. Run make install."; exit 1; }
	cd backend && sqlc generate
	cd backend && go run ./cmd/server openapi > openapi.json
	cd frontend && ./node_modules/.bin/openapi-ts

check: gen
	@command -v tofu >/dev/null || { echo "tofu is missing. Install OpenTofu 1.12.3."; exit 1; }
	tofu fmt -check -recursive deploy/tofu
	cd deploy/tofu && tofu init -backend=false -input=false && tofu validate
	cd backend && sqlc vet && golangci-lint run && go test -race ./...
	cd frontend && bun check && bun lint && bun fmt --check && bun test && bun build ./index.html --outdir ./dist --public-path=/ && cp -a public/. dist/
	bash .github/scripts/production-cd.test.sh
	bash .github/scripts/cancel-stale-cd.test.sh
	bash .github/scripts/pr-media-guardrail.test.sh
	bash .github/scripts/pr-evidence-guardrail.test.sh
	bash scripts/bootstrap-wizard.test.sh
	bash scripts/custom-domain-wizard.test.sh
	bash scripts/credentials-wizard.test.sh
	bash scripts/steam-key-wizard.test.sh
	bash scripts/igdb-wizard.test.sh
	bash scripts/pcgw-wizard.test.sh
	bash scripts/pcgw-sync-setup-wizard.test.sh
	bash scripts/pcgw-sync.test.sh
	bash scripts/update-allowed-emails.test.sh
	bash scripts/pr-media.test.sh
	bash scripts/openapi-gen.test.sh
	bash scripts/free-dev-ports.test.sh
	bash scripts/tofu-check.test.sh

pr-media:
	@PR_MEDIA_BUCKET="$(PR_MEDIA_BUCKET)" bash scripts/pr-media.sh

# Mocked local defaults: .env.local, then legacy .env.
DEV_FILE ?= $(shell if [ -f .env.local ]; then echo .env.local; elif [ -f .env ]; then echo .env; fi)

dev:
	@echo "UI http://localhost:$(UI_PORT)  API http://127.0.0.1:$(PORT)"
	@set -e; \
	trap 'kill 0' INT TERM EXIT; \
	(cd backend && PORT=$(PORT) $(if $(DEV_FILE),GROOP_ENV_FILE=$(DEV_FILE) )go run ./cmd/server) & \
	(cd frontend && UI_PORT=$(UI_PORT) API_PORT=$(PORT) bun --hot ./dev.ts) & \
	wait

dev-live:
	@test -f .env.live || { echo "Copy .env.live.example to .env.live and fill in live credentials."; exit 1; }
	@$(MAKE) dev DEV_FILE=.env.live

# CI sets DOCKER_BUILD to `docker buildx build` so GitHub Actions cache flags apply.
DOCKER_BUILD ?= docker build
DOCKER_BUILD_ARGS ?=

docker-build:
	$(DOCKER_BUILD) $(DOCKER_BUILD_ARGS) -t groop:local .
