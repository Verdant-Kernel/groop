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

dev:
	@set -e; \
	trap 'kill 0' INT TERM EXIT; \
	(cd backend && DEV_MODE=true go run ./cmd/server) & \
	(cd frontend && bun --hot ./dev.ts) & \
	wait

# Extra flags for CI (Buildx GitHub Actions cache). Empty locally.
DOCKER_BUILD_ARGS ?=

docker-build:
	docker build $(DOCKER_BUILD_ARGS) -t groop:local .
