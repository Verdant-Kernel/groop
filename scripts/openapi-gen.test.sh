#!/usr/bin/env bash
# Self-check that make gen uses the pinned local OpenAPI generator.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MAKEFILE="$ROOT/Makefile"
BIN="$ROOT/frontend/node_modules/.bin/openapi-ts"
HIDDEN="$BIN.retro-hidden"

fail() {
  echo "FAIL $1" >&2
  exit 1
}

ok() {
  echo "ok $1"
}

grep -F './node_modules/.bin/openapi-ts' "$MAKEFILE" >/dev/null \
  || fail "Makefile gen must run the local openapi-ts binary"
if grep -F 'bunx @hey-api/openapi-ts' "$MAKEFILE" >/dev/null; then
  fail "Makefile gen must not bunx @hey-api/openapi-ts"
fi
ok "Makefile gen uses the local binary"

[[ -x "$BIN" ]] || fail "pinned openapi-ts is missing; run make install"

restore() {
  if [[ -e "$HIDDEN" && ! -e "$BIN" ]]; then
    mv "$HIDDEN" "$BIN"
  fi
}
trap restore EXIT

mv "$BIN" "$HIDDEN"
if output="$(cd "$ROOT" && make gen 2>&1)"; then
  fail "make gen succeeded without the pinned binary: $output"
fi
printf '%s\n' "$output" | grep -F 'Run make install.' >/dev/null \
  || fail "missing binary must tell the agent to run make install: $output"
ok "make gen fails closed without the pinned binary"

restore
trap - EXIT
