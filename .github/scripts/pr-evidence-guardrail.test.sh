#!/usr/bin/env bash
# Self-check for the UI Evidence stills guardrail.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$ROOT/pr-evidence-guardrail.sh"

fail() {
  echo "FAIL $1" >&2
  exit 1
}

ok() {
  echo "ok $1"
}

bash -n "$SCRIPT"

run() {
  local files="$1"
  local body="$2"
  PR_BODY="$body" bash "$SCRIPT" <<<"$files"
}

run "backend/internal/api/api.go" "" || fail "backend-only PRs must pass without stills"
ok "backend-only PRs pass without stills"

run "frontend/src/App.test.tsx" "" || fail "frontend tests must pass without stills"
ok "frontend tests pass without stills"

set +e
out="$(run "frontend/src/App.tsx" $'## Evidence\n\n![Before](...)\n![After](...)\n' 2>&1)"
status=$?
set -e
[[ "$status" -ne 0 ]] || fail "placeholder stills must fail, got: $out"
printf '%s\n' "$out" | grep -q 'free-dev-ports' || fail "error must point at free-dev-ports: $out"
ok "placeholder stills fail and point at free-dev-ports"

set +e
out="$(run "frontend/src/App.css" $'## Evidence\n\nmake check passed\n' 2>&1)"
status=$?
set -e
[[ "$status" -ne 0 ]] || fail "UI CSS change with only test output must fail, got: $out"
ok "UI CSS change with only test output fails"

body=$'## Evidence\n\n![Before](https://storage.googleapis.com/vk-repo-media/groop/x/before.png)\n![After](https://storage.googleapis.com/vk-repo-media/groop/x/after.png)\n'
run "frontend/src/workspaces/SettingsWorkspace.tsx" "$body" || fail "hosted Before and After stills must pass"
ok "hosted bucket stills pass"

body=$'## Evidence\n\n![Before](https://github.com/user-attachments/assets/aaa)\n![After](https://github.com/user-attachments/assets/bbb)\n'
run "frontend/index.html" "$body" || fail "GitHub user-attachments stills must pass"
ok "GitHub user-attachments stills pass"

REPO_ROOT="$(cd "$ROOT/../.." && pwd)"
grep -q 'pr-evidence-guardrail.sh' "$REPO_ROOT/.github/workflows/ci.yml" \
  || fail "CI must run the Evidence stills guardrail on pull requests"
grep -q 'edited' "$REPO_ROOT/.github/workflows/ci.yml" \
  || fail "CI must re-run when a PR body gains Evidence stills"
ok "CI workflow runs the Evidence stills guardrail"
