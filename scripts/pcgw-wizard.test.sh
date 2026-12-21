#!/usr/bin/env bash
# Self-check for the post-merge PCGamingWiki bot credentials wizard.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/pcgw-wizard.sh"
TEMPLATE="$ROOT/.claude/skills/wizard/template.sh"

bash -n "$SCRIPT"

if ! diff -q <(sed -n '1,211p' "$TEMPLATE") <(sed -n '1,211p' "$SCRIPT") >/dev/null; then
  echo "FAIL wizard library drifted from template.sh" >&2
  exit 1
fi
echo "ok wizard library matches template"

total="$(sed -n 's/^TOTAL_STAGES=//p' "$SCRIPT" | tail -n1)"
stages="$(grep -c '^stage "' "$SCRIPT")"
if [[ "$total" != "$stages" ]]; then
  echo "FAIL TOTAL_STAGES=$total but found $stages stage calls" >&2
  exit 1
fi
echo "ok TOTAL_STAGES matches stage count"

if ! grep -q 'groop-pcgw-bot-password' "$SCRIPT"; then
  echo "FAIL wizard does not write groop-pcgw-bot-password" >&2
  exit 1
fi
echo "ok wizard targets groop-pcgw-bot-password"

stages="$(sed -n '/^# STAGES/,$p' "$SCRIPT")"
if printf '%s\n' "$stages" | grep -q 'set_secret'; then
  echo "FAIL PCGW secret must not be stored as a GitHub secret" >&2
  exit 1
fi
echo "ok wizard does not write GitHub secrets"

if printf '%s\n' "$stages" | grep -q 'OIDC_CLIENT_SECRET'; then
  echo "FAIL PCGW wizard must not touch the Google client secret" >&2
  exit 1
fi
echo "ok wizard leaves the Google client secret alone"

if grep -q -- '-var="enable_pcgw=true"' "$SCRIPT"; then
  echo "ok wizard mounts PCGW with enable_pcgw=true"
else
  echo "FAIL wizard does not apply enable_pcgw=true" >&2
  exit 1
fi

if grep -q -- '-var="enable_discord=${ENABLE_DISCORD}"' "$SCRIPT"; then
  echo "ok wizard keeps Discord Tofu vars while mounting PCGW"
else
  echo "FAIL wizard would unmount Discord by omitting enable_discord" >&2
  exit 1
fi

if grep -q -- '-var="enable_steam=${ENABLE_STEAM}"' "$SCRIPT"; then
  echo "ok wizard keeps Steam Tofu vars while mounting PCGW"
else
  echo "FAIL wizard would unmount Steam by omitting enable_steam" >&2
  exit 1
fi

if grep -q -- '-var="enable_igdb=${ENABLE_IGDB}"' "$SCRIPT"; then
  echo "ok wizard keeps IGDB Tofu vars while mounting PCGW"
else
  echo "FAIL wizard would unmount IGDB by omitting enable_igdb" >&2
  exit 1
fi

if grep -q 'write_env PUBLIC_BASE_URL "$CLOUD_RUN_URI"' "$SCRIPT"; then
  echo "FAIL PCGW wizard overwrites PUBLIC_BASE_URL with the Cloud Run URL" >&2
  exit 1
fi
echo "ok wizard keeps the live public origin"
