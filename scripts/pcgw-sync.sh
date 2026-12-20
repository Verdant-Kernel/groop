#!/usr/bin/env bash
# Drain production PCGamingWiki lookups from this laptop.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env.live}"
DRY_RUN=0

die() {
  echo "$1" >&2
  exit 1
}

usage() {
  die "Usage: $0 [--dry-run]"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help) usage ;;
    *) usage ;;
  esac
  shift
done

env_value() {
  local key="$1" line value
  [[ -f "$ENV_FILE" ]] || return 1
  line="$(grep -E "^${key}=" "$ENV_FILE" | tail -n1)" || return 1
  value="${line#*=}"
  if [[ "$value" == \'*\' ]]; then
    value="${value:1:${#value}-2}"
    value="${value//\'\\\'\'/\'}"
  elif [[ "$value" == \"*\" ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s' "$value"
}

need_key() {
  local key="$1" value
  value="$(env_value "$key" || true)"
  if [[ -z "$value" ]]; then
    die "Missing ${key} in ${ENV_FILE}. Run ./scripts/pcgw-sync-setup-wizard.sh first."
  fi
  printf '%s' "$value"
}

confirm() {
  local reply=""
  printf '%s [y/N] ' "$1"
  read -r reply || true
  [[ "$reply" =~ ^[Yy] ]]
}

run_sync() {
  if [[ -n "${GROOP_PCGW_SYNC_CMD:-}" ]]; then
    # Test override. Production uses the server binary subcommand.
    # shellcheck disable=SC2086
    ${GROOP_PCGW_SYNC_CMD} "$@"
    return
  fi
  (
    cd "$ROOT/backend"
    go run ./cmd/server pcgw-sync "$@"
  )
}

TARGET="$(need_key GROOP_PCGW_SYNC_TARGET)"
TOKEN="$(need_key GROOP_PCGW_SYNC_TOKEN)"
export GROOP_PCGW_SYNC_TOKEN="$TOKEN"
export GROOP_PCGW_SYNC_TARGET="$TARGET"
if bot_user="$(env_value PCGW_BOT_USER || true)"; then
  export PCGW_BOT_USER="$bot_user"
fi
if bot_password="$(env_value PCGW_BOT_PASSWORD || true)"; then
  export PCGW_BOT_PASSWORD="$bot_password"
fi

echo "Dry-running the production PCGamingWiki queue at ${TARGET}"
queue_out="$(run_sync --target "$TARGET" --dry-run)"
printf '%s\n' "$queue_out"

if [[ "$DRY_RUN" -eq 1 ]]; then
  exit 0
fi

if printf '%s\n' "$queue_out" | grep -qx 'queue empty'; then
  echo "Nothing to upload."
  exit 0
fi

first_line="$(printf '%s\n' "$queue_out" | awk 'NF && $1 ~ /^[0-9]+$/ { print; exit }')"
if [[ -z "$first_line" ]]; then
  die "Dry-run listed no Games and did not report an empty queue."
fi
first_id="$(printf '%s\n' "$first_line" | awk '{ print $1 }')"
first_name="$(printf '%s\n' "$first_line" | cut -f3-)"

if ! confirm "Upload the first queued Game (${first_name})?"; then
  echo "Stopped before writing."
  exit 0
fi

run_sync --target "$TARGET" --limit 1

echo "Open that Game in Groop and use Refresh metadata, then confirm the PCGamingWiki source fields."
echo "Game id: ${first_id}"

if ! confirm "Drain the rest of the queue?"; then
  echo "Stopped after the first Game."
  exit 0
fi

run_sync --target "$TARGET"
echo "Queue drain finished."
