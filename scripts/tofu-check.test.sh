#!/usr/bin/env bash
# Self-check that make check runs Tofu fmt and validate.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MAKEFILE="$ROOT/Makefile"
CI="$ROOT/.github/workflows/ci.yml"

fail() {
  echo "FAIL $1" >&2
  exit 1
}

ok() {
  echo "ok $1"
}

grep -F 'tofu fmt -check -recursive deploy/tofu' "$MAKEFILE" >/dev/null \
  || fail "Makefile check must run tofu fmt -check"
grep -F 'tofu validate' "$MAKEFILE" >/dev/null \
  || fail "Makefile check must run tofu validate"
grep -F 'tofu init -backend=false' "$MAKEFILE" >/dev/null \
  || fail "Makefile check must init Tofu without the remote backend"
ok "Makefile check runs Tofu fmt, init, and validate"

grep -F 'opentofu/setup-opentofu@v2' "$CI" >/dev/null \
  || fail "CI must install OpenTofu before make check"
grep -F 'TOFU_VERSION: "1.12.3"' "$CI" >/dev/null \
  || fail "CI must pin OpenTofu 1.12.3"
grep -F 'tofu_version: ${{ env.TOFU_VERSION }}' "$CI" >/dev/null \
  || fail "CI must pass the pinned OpenTofu version to setup-opentofu"
ok "CI installs the same OpenTofu version as CD"
