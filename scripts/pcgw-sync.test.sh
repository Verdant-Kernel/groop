#!/usr/bin/env bash
# Self-check for the production PCGamingWiki laptop wrapper.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/pcgw-sync.sh"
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

if ENV_FILE="$WORKDIR/missing.env" bash "$SCRIPT" --dry-run >/dev/null 2>"$WORKDIR/err"; then
  fail "missing keys should fail"
fi
grep -q 'pcgw-sync-setup-wizard.sh' "$WORKDIR/err" || fail "missing keys should point at the wizard"
ok "missing keys tell the operator to run the wizard"

cat > "$WORKDIR/.env.live" <<'EOF'
GROOP_PCGW_SYNC_TARGET='https://groop.example.run.app'
GROOP_PCGW_SYNC_TOKEN='secret-token-value'
PCGW_BOT_USER='Horv@Groop'
PCGW_BOT_PASSWORD='bot-pass'
EOF

cat > "$WORKDIR/fake-sync" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${FAKE_SYNC_LOG}"
if [[ " $* " == *" --dry-run "* ]]; then
  if [[ "${FAKE_SYNC_EMPTY:-}" == "1" ]]; then
    echo "queue empty"
    exit 0
  fi
  printf '7\t553850\tHELLDIVERS 2\n'
  printf '8\t548430\tDeep Rock Galactic\n'
  exit 0
fi
if [[ " $* " == *" --limit 1 "* ]]; then
  echo "uploaded 1"
  exit 0
fi
echo "uploaded rest"
EOF
chmod +x "$WORKDIR/fake-sync"

export FAKE_SYNC_LOG="$WORKDIR/log"
: > "$FAKE_SYNC_LOG"
dry_out="$(ENV_FILE="$WORKDIR/.env.live" GROOP_PCGW_SYNC_CMD="$WORKDIR/fake-sync" bash "$SCRIPT" --dry-run)"
printf '%s\n' "$dry_out" | grep -q 'HELLDIVERS 2' || fail "dry-run should print the queue"
grep -q -- '--dry-run' "$FAKE_SYNC_LOG" || fail "wrapper dry-run should call pcgw-sync --dry-run"
if grep -q -- '--limit 1' "$FAKE_SYNC_LOG"; then
  fail "wrapper --dry-run must not upload"
fi
if printf '%s\n' "$dry_out" | grep -q 'secret-token-value'; then
  fail "wrapper printed the sync token"
fi
ok "wrapper --dry-run lists the queue without writing"

: > "$FAKE_SYNC_LOG"
empty_out="$(FAKE_SYNC_EMPTY=1 ENV_FILE="$WORKDIR/.env.live" GROOP_PCGW_SYNC_CMD="$WORKDIR/fake-sync" bash "$SCRIPT")"
printf '%s\n' "$empty_out" | grep -q 'Nothing to upload' || fail "empty queue should stop"
if grep -q -- '--limit 1' "$FAKE_SYNC_LOG"; then
  fail "empty queue must not upload"
fi
ok "empty queue stops before confirm"

: > "$FAKE_SYNC_LOG"
if ! printf 'n\n' | ENV_FILE="$WORKDIR/.env.live" GROOP_PCGW_SYNC_CMD="$WORKDIR/fake-sync" bash "$SCRIPT" >"$WORKDIR/decline.out"; then
  fail "declining the first upload should exit 0"
fi
grep -q 'Stopped before writing' "$WORKDIR/decline.out" || fail "decline should stop before writing"
if grep -q -- '--limit 1' "$FAKE_SYNC_LOG"; then
  fail "declined confirm must not upload"
fi
ok "wrapper confirms before the first upload"

: > "$FAKE_SYNC_LOG"
printf 'y\nn\n' | ENV_FILE="$WORKDIR/.env.live" GROOP_PCGW_SYNC_CMD="$WORKDIR/fake-sync" bash "$SCRIPT" >"$WORKDIR/first.out"
grep -q -- '--limit 1' "$FAKE_SYNC_LOG" || fail "first confirm should upload --limit 1"
grep -q 'Refresh metadata' "$WORKDIR/first.out" || fail "wrapper should tell the operator to Refresh metadata"
grep -q 'Stopped after the first Game' "$WORKDIR/first.out" || fail "second decline should stop"
ok "wrapper uploads one Game, asks for Refresh metadata, then confirms the rest"

: > "$FAKE_SYNC_LOG"
printf 'y\ny\n' | ENV_FILE="$WORKDIR/.env.live" GROOP_PCGW_SYNC_CMD="$WORKDIR/fake-sync" bash "$SCRIPT" >"$WORKDIR/full.out"
calls="$(grep -c . "$FAKE_SYNC_LOG")"
[[ "$calls" -eq 3 ]] || fail "full drain should dry-run, limit 1, then drain; got $calls calls"
tail -n1 "$FAKE_SYNC_LOG" | grep -vq -- '--limit' || fail "final drain should not pass --limit 1"
ok "wrapper drains the rest after the second confirm"
