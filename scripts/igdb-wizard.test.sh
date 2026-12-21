#!/usr/bin/env bash
# Self-check for the post-merge IGDB Twitch credentials wizard.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/igdb-wizard.sh"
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

if ! grep -q 'groop-igdb-client-secret' "$SCRIPT"; then
  echo "FAIL wizard does not write groop-igdb-client-secret" >&2
  exit 1
fi
echo "ok wizard targets groop-igdb-client-secret"

stages="$(sed -n '/^# STAGES/,$p' "$SCRIPT")"
if printf '%s\n' "$stages" | grep -q 'set_secret'; then
  echo "FAIL IGDB secret must not be stored as a GitHub secret" >&2
  exit 1
fi
echo "ok wizard does not write GitHub secrets"

if printf '%s\n' "$stages" | grep -q 'OIDC_CLIENT_SECRET'; then
  echo "FAIL IGDB wizard must not touch the Google client secret" >&2
  exit 1
fi
echo "ok wizard leaves the Google client secret alone"

if grep -q -- '-var="enable_igdb=true"' "$SCRIPT"; then
  echo "ok wizard mounts IGDB with enable_igdb=true"
else
  echo "FAIL wizard does not apply enable_igdb=true" >&2
  exit 1
fi

if grep -q -- '-var="enable_discord=${ENABLE_DISCORD}"' "$SCRIPT"; then
  echo "ok wizard keeps Discord Tofu vars while mounting IGDB"
else
  echo "FAIL wizard would unmount Discord by omitting enable_discord" >&2
  exit 1
fi

if grep -q -- '-var="enable_steam=${ENABLE_STEAM}"' "$SCRIPT"; then
  echo "ok wizard keeps Steam Tofu vars while mounting IGDB"
else
  echo "FAIL wizard would unmount Steam by omitting enable_steam" >&2
  exit 1
fi

if grep -q -- '-var="enable_pcgw=${ENABLE_PCGW}"' "$SCRIPT"; then
  echo "ok wizard keeps PCGW Tofu vars while mounting IGDB"
else
  echo "FAIL wizard would unmount PCGW by omitting enable_pcgw" >&2
  exit 1
fi

if grep -q 'write_env PUBLIC_BASE_URL "$CLOUD_RUN_URI"' "$SCRIPT"; then
  echo "FAIL IGDB wizard overwrites PUBLIC_BASE_URL with the Cloud Run URL" >&2
  exit 1
fi
echo "ok wizard keeps the live public origin"
