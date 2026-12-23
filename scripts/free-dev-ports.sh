#!/usr/bin/env bash
# Print UI_PORT and PORT assignments for make dev, preferring 3000/8080.
set -euo pipefail

python3 - <<'PY'
import os
import socket
import sys

def taken(port: int) -> bool:
    sock = socket.socket()
    try:
        sock.bind(("127.0.0.1", port))
        return False
    except OSError:
        return True
    finally:
        sock.close()

def next_free(start: int, skip: set[int]) -> int:
    port = start
    while port <= 65535:
        if port not in skip and not taken(port):
            return port
        port += 1
    raise SystemExit("no free TCP port")

def preferred(name: str, fallback: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return fallback
    try:
        port = int(raw)
    except ValueError as exc:
        raise SystemExit(f"{name} must be an integer: {raw}") from exc
    if port < 1 or port > 65535:
        raise SystemExit(f"{name} out of range: {raw}")
    return port

ui_start = preferred("UI_PORT", preferred("UI_PORT_START", 3000))
api_start = preferred("PORT", preferred("API_PORT_START", 8080))
ui = ui_start if not taken(ui_start) else next_free(ui_start + 1, set())
api = api_start if api_start != ui and not taken(api_start) else next_free(api_start if api_start != ui else api_start + 1, {ui})
print(f"UI_PORT={ui}")
print(f"PORT={api}")
print(f"UI http://localhost:{ui}", file=sys.stderr)
print(f"API http://127.0.0.1:{api}", file=sys.stderr)
PY
