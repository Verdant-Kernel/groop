#!/usr/bin/env bash
# Self-check for the Discord/Steam production credentials wizard.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/credentials-wizard.sh"
TEMPLATE="$ROOT/.agents/skills/wizard/template.sh"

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

if ! grep -q 'groop-discord-client-secret' "$SCRIPT"; then
  echo "FAIL wizard does not write groop-discord-client-secret" >&2
  exit 1
fi
echo "ok wizard targets groop-discord-client-secret"

if ! grep -q 'groop-steam-web-api-key' "$SCRIPT"; then
  echo "FAIL wizard does not mention groop-steam-web-api-key" >&2
  exit 1
fi
echo "ok wizard can collect groop-steam-web-api-key when that secret exists"

stages="$(sed -n '/^# STAGES/,$p' "$SCRIPT")"
if printf '%s\n' "$stages" | grep -q 'set_secret'; then
  echo "FAIL Discord and Steam secrets must not be stored as GitHub secrets" >&2
  exit 1
fi
echo "ok wizard does not write GitHub secrets"

if printf '%s\n' "$stages" | grep -q 'OIDC_CLIENT_SECRET'; then
  echo "FAIL credentials wizard must not touch the Google client secret" >&2
  exit 1
fi
echo "ok wizard leaves the Google client secret alone"

if grep -q -- '-var="enable_discord=true"' "$SCRIPT"; then
  echo "ok wizard mounts Discord with enable_discord=true"
else
  echo "FAIL wizard does not apply enable_discord=true" >&2
  exit 1
fi

if grep -q 'write_env PUBLIC_BASE_URL "$CLOUD_RUN_URI"' "$SCRIPT"; then
  echo "FAIL credentials wizard overwrites PUBLIC_BASE_URL with the Cloud Run URL" >&2
  exit 1
fi
echo "ok wizard keeps the live public origin"

if grep -q 'live_public_base_url' "$SCRIPT"; then
  echo "ok wizard reads public_base_url from live Cloud Run"
else
  echo "FAIL wizard does not read the live public origin" >&2
  exit 1
fi

if grep -q 'no leading or trailing spaces' "$SCRIPT"; then
  echo "ok wizard requires an exact Discord redirect with no extra spaces"
else
  echo "FAIL wizard does not warn about Discord redirect whitespace" >&2
  exit 1
fi
