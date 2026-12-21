#!/usr/bin/env bash
# Self-check for the custom-domain production wizard.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/custom-domain-wizard.sh"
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

if ! grep -q 'groop.verdantkernel.se' "$SCRIPT"; then
  fail "wizard does not target groop.verdantkernel.se"
fi
ok "wizard targets groop.verdantkernel.se"

if ! grep -q 'verdantkernel.se' "$SCRIPT"; then
  fail "wizard does not verify verdantkernel.se"
fi
ok "wizard verifies verdantkernel.se"

stages="$(sed -n '/^# STAGES/,$p' "$SCRIPT")"
if printf '%s\n' "$stages" | grep -q 'set_secret'; then
  fail "custom-domain wizard must not write GitHub secrets"
fi
ok "wizard does not write GitHub secrets"

if printf '%s\n' "$stages" | grep -q 'OIDC_CLIENT_SECRET'; then
  fail "custom-domain wizard must not touch the Google client secret"
fi
ok "wizard leaves the Google client secret alone"

if grep -q -- '-var="public_base_url=${CUSTOM_BASE_URL}"' "$SCRIPT"; then
  ok "wizard applies public_base_url for the custom origin"
else
  fail "wizard does not apply public_base_url for the custom origin"
fi

if grep -q -- '-var="enable_discord=${ENABLE_DISCORD}"' "$SCRIPT"; then
  ok "wizard keeps Discord Tofu vars while switching origin"
else
  fail "wizard would unmount Discord by omitting enable_discord"
fi

if grep -q -- '-var="enable_steam=${ENABLE_STEAM}"' "$SCRIPT"; then
  ok "wizard keeps Steam Tofu vars while switching origin"
else
  fail "wizard would unmount Steam by omitting enable_steam"
fi

if grep -q -- '-var="enable_igdb=${ENABLE_IGDB}"' "$SCRIPT"; then
  ok "wizard keeps IGDB Tofu vars while switching origin"
else
  fail "wizard would unmount IGDB by omitting enable_igdb"
fi

if grep -q -- '-var="enable_pcgw=${ENABLE_PCGW}"' "$SCRIPT"; then
  ok "wizard keeps PCGW Tofu vars while switching origin"
else
  fail "wizard would unmount PCGW by omitting enable_pcgw"
fi

if grep -q 'Keep the default run.app URL enabled' "$SCRIPT"; then
  ok "wizard keeps the default Cloud Run URL for Scheduler"
else
  fail "wizard does not keep the default run.app URL"
fi

if grep -q 'no leading or trailing spaces' "$SCRIPT" && grep -q 'Discord redirect is exactly' "$SCRIPT"; then
  ok "wizard requires an exact Discord callback with no extra spaces"
else
  fail "wizard does not require an exact Discord callback"
fi
