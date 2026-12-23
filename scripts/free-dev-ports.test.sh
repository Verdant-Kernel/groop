#!/usr/bin/env bash
# Self-check that free-dev-ports skips occupied local ports.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/free-dev-ports.sh"

fail() {
  echo "FAIL $1" >&2
  exit 1
}

ok() {
  echo "ok $1"
}

bash -n "$SCRIPT"

out="$(UI_PORT=39000 PORT=39001 bash "$SCRIPT")"
printf '%s\n' "$out" | grep -qx 'UI_PORT=39000' || fail "free preferred UI port must stay 39000: $out"
printf '%s\n' "$out" | grep -qx 'PORT=39001' || fail "free preferred API port must stay 39001: $out"
ok "free preferred ports are kept"

pick="$(UI_PORT=39100 PORT=39101 bash "$SCRIPT")"
ui_busy="$(printf '%s\n' "$pick" | sed -n 's/^UI_PORT=//p')"
api_busy="$(printf '%s\n' "$pick" | sed -n 's/^PORT=//p')"

python3 - "$ui_busy" "$api_busy" <<'PY' &
import socket, sys, time
socks = []
for port in (int(sys.argv[1]), int(sys.argv[2])):
    sock = socket.socket()
    sock.bind(("127.0.0.1", port))
    sock.listen(1)
    socks.append(sock)
print("ready", flush=True)
time.sleep(30)
PY
holder=$!
cleanup() {
  kill "$holder" >/dev/null 2>&1 || true
  wait "$holder" >/dev/null 2>&1 || true
}
trap cleanup EXIT

occupied=0
for _ in $(seq 1 50); do
  if python3 - "$ui_busy" "$api_busy" <<'PY'
import socket, sys
for port in (int(sys.argv[1]), int(sys.argv[2])):
    sock = socket.socket()
    try:
        sock.bind(("127.0.0.1", port))
    except OSError:
        continue
    raise SystemExit(1)
raise SystemExit(0)
PY
  then
    occupied=1
    break
  fi
  sleep 0.1
done
[[ "$occupied" -eq 1 ]] || fail "holder never occupied $ui_busy and $api_busy"

out="$(UI_PORT="$ui_busy" PORT="$api_busy" bash "$SCRIPT")"
ui="$(printf '%s\n' "$out" | sed -n 's/^UI_PORT=//p')"
api="$(printf '%s\n' "$out" | sed -n 's/^PORT=//p')"
[[ "$ui" != "$ui_busy" && "$ui" -gt "$ui_busy" ]] || fail "occupied UI port must advance, got $out"
[[ "$api" != "$api_busy" && "$api" != "$ui" && "$api" -gt "$api_busy" ]] || fail "occupied API port must advance, got $out"
ok "occupied preferred ports advance independently"
