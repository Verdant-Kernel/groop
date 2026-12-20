#!/usr/bin/env bash
# Self-check for the laptop PCGamingWiki sync setup wizard.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/pcgw-sync-setup-wizard.sh"
TEMPLATE="$ROOT/.claude/skills/wizard/template.sh"
WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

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

stages="$(sed -n '/^# STAGES/,$p' "$SCRIPT")"
if printf '%s\n' "$stages" | grep -q 'set_secret'; then
  fail "sync wizard must not write GitHub secrets"
fi
ok "wizard does not write GitHub secrets"

if printf '%s\n' "$stages" | grep -q 'write_env INTERNAL_SYNC_TOKEN\|upsert_live_key INTERNAL_SYNC_TOKEN'; then
  fail "sync wizard must not write INTERNAL_SYNC_TOKEN"
fi
ok "wizard leaves INTERNAL_SYNC_TOKEN alone"

if ! grep -q 'GROOP_PCGW_SYNC_TARGET' "$SCRIPT" || ! grep -q 'GROOP_PCGW_SYNC_TOKEN' "$SCRIPT"; then
  fail "wizard does not write laptop sync keys"
fi
ok "wizard writes laptop sync keys"

mkdir -p "$WORKDIR/bin"
cat > "$WORKDIR/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "auth" && "${2:-}" == "list" ]]; then
  echo "operator@example.com"
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "services" && "${3:-}" == "describe" ]]; then
  if [[ "$*" == *"--format=json"* ]]; then
    cat <<'JSON'
{"template":{"containers":[{"env":[{"name":"PCGW_BOT_USER","value":"Horv@Groop"}]}]}}
JSON
    exit 0
  fi
  echo "https://groop.example.run.app"
  exit 0
fi
if [[ "${1:-}" == "secrets" && "${2:-}" == "versions" && "${3:-}" == "access" ]]; then
  echo "prod-sync-token-value"
  exit 0
fi
echo "unexpected gcloud $*" >&2
exit 1
EOF
chmod +x "$WORKDIR/bin/gcloud"

ENV_FILE="$WORKDIR/.env.live"
cat > "$ENV_FILE" <<'EOF'
DEV_MODE=false
INTERNAL_SYNC_TOKEN=keep-local-token
SESSION_SECRET=keep-session
PCGW_BOT_PASSWORD=already-filled
EOF

# Four pauses plus the banner pause.
printf '\n\n\n\n\n' | PATH="$WORKDIR/bin:$PATH" ENV_FILE="$ENV_FILE" bash "$SCRIPT" >/dev/null

grep -qx "INTERNAL_SYNC_TOKEN=keep-local-token" "$ENV_FILE" || fail "wizard changed INTERNAL_SYNC_TOKEN"
grep -qx "SESSION_SECRET=keep-session" "$ENV_FILE" || fail "wizard changed SESSION_SECRET"
grep -q "GROOP_PCGW_SYNC_TARGET='https://groop.example.run.app'" "$ENV_FILE" || fail "wizard did not write target"
grep -q "GROOP_PCGW_SYNC_TOKEN='prod-sync-token-value'" "$ENV_FILE" || fail "wizard did not write token"
grep -q "PCGW_BOT_USER='Horv@Groop'" "$ENV_FILE" || fail "wizard did not copy Cloud Run PCGW_BOT_USER"
grep -qx "PCGW_BOT_PASSWORD=already-filled" "$ENV_FILE" || fail "wizard overwrote existing bot password"
ok "wizard writes only operator keys into .env.live"
