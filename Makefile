.PHONY: install gen check dev docker-build

install:
	cd frontend && bun install

gen:
	cd backend && sqlc generate
	cd backend && go run ./cmd/server openapi > openapi.json
	cd frontend && bunx @hey-api/openapi-ts

check: gen
	cd backend && sqlc vet && golangci-lint run && go test -race ./...
	cd frontend && bun check && bun lint && bun fmt --check && bun test && bun build ./src/main.tsx --outdir ./dist
	bash .github/scripts/production-cd.test.sh
	bash scripts/credentials-wizard.test.sh
	bash scripts/update-allowed-emails.test.sh

dev:
	@set -e; \
	trap 'kill 0' INT TERM EXIT; \
	(cd backend && go run ./cmd/server) & \
	(cd frontend && bun --hot ./dev.ts) & \
	wait

# CI sets DOCKER_BUILD to `docker buildx build` so GitHub Actions cache flags apply.
DOCKER_BUILD ?= docker build
DOCKER_BUILD_ARGS ?=

docker-build:
	$(DOCKER_BUILD) $(DOCKER_BUILD_ARGS) -t groop:local .
