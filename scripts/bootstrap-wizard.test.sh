#!/usr/bin/env bash
# Self-check for the production bootstrap wizard.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/bootstrap-wizard.sh"
TEMPLATE="$ROOT/.claude/skills/wizard/template.sh"

bash -n "$SCRIPT"

fail() {
  echo "FAIL $1" >&2
  exit 1
}

ok() {
  echo "ok $1"
}

if ! diff -q <(sed -n '1,211p' "$TEMPLATE") <(sed -n '1,211p' "$SCRIPT") >/dev/null; then
  fail "wizard library drifted from template.sh"
fi
ok "wizard library matches template"

total="$(sed -n 's/^TOTAL_STAGES=//p' "$SCRIPT" | tail -n1)"
stages="$(grep -c '^stage "' "$SCRIPT")"
if [[ "$total" != "$stages" ]]; then
  fail "TOTAL_STAGES=$total but found $stages stage calls"
fi
ok "TOTAL_STAGES matches stage count"

if grep -q 'is_run_app_url' "$SCRIPT" && grep -q 'custom-domain-wizard.sh' "$SCRIPT"; then
  ok "bootstrap keeps a live custom origin instead of resetting to run.app"
else
  fail "bootstrap can still overwrite a custom public origin with the Cloud Run URL"
fi
