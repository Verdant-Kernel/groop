# syntax=docker/dockerfile:1

FROM oven/bun:1.5.0 AS frontend
WORKDIR /src/frontend
COPY frontend/package.json frontend/bun.lock ./
RUN bun install --frozen-lockfile
COPY frontend/ ./
COPY backend/openapi.json /src/backend/openapi.json
RUN bun build ./index.html --outdir ./dist --public-path=/ && cp -a public/. dist/

FROM golang:1.27.5-bookworm AS backend
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
COPY --from=frontend /src/frontend/dist ./internal/web/dist
RUN CGO_ENABLED=0 GOOS=linux go build -tags embed_frontend -o /out/server ./cmd/server

ARG LITESTREAM_VERSION=0.5.21
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && curl -fsSL -o /tmp/litestream.tar.gz \
      "https://github.com/benbjohnson/litestream/releases/download/v${LITESTREAM_VERSION}/litestream-${LITESTREAM_VERSION}-linux-x86_64.tar.gz" \
    && tar -C /usr/local/bin -xzf /tmp/litestream.tar.gz litestream \
    && rm -rf /var/lib/apt/lists/* /tmp/litestream.tar.gz

FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=backend /out/server /app/server
COPY --from=backend /usr/local/bin/litestream /usr/local/bin/litestream
COPY deploy/litestream.yml /etc/litestream.yml
USER nonroot:nonroot
ENV PORT=8080
ENV DB_PATH=/tmp/groop.db
ENV DEV_MODE=false
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/litestream", "replicate", "-exec", "/app/server", "-config", "/etc/litestream.yml"]
