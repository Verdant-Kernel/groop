#!/usr/bin/env bash
# Self-check for production CD digest verification.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$ROOT/production-cd.sh"
WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

INDEX="sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
CHILD="sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
OTHER="sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
ATTEST="sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
PLAIN="sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

mkdir -p "$WORKDIR/bin" "$WORKDIR/manifests"
cat > "$WORKDIR/manifests/$INDEX" <<EOF
{
  "mediaType": "application/vnd.oci.image.index.v1+json",
  "manifests": [
    {
      "digest": "$CHILD",
      "platform": {"architecture": "amd64", "os": "linux"}
    },
    {
      "digest": "$ATTEST",
      "platform": {"architecture": "unknown", "os": "unknown"}
    }
  ]
}
EOF
cat > "$WORKDIR/manifests/$PLAIN" <<EOF
{
  "mediaType": "application/vnd.docker.distribution.manifest.v2+json",
  "config": {"digest": "$OTHER"}
}
EOF

cat > "$WORKDIR/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${GCLOUD_LOG:?}"
if [[ "${1:-}" == "auth" && "${2:-}" == "print-access-token" ]]; then
  echo "test-token"
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "services" && "${3:-}" == "describe" ]]; then
  if [[ "$*" == *"--format=json"* ]]; then
    discord_env=""
    if [[ "${DISCORD_CLIENT_ID_PRESENT:-}" == "1" ]]; then
      discord_env=',{"name":"DISCORD_CLIENT_ID","value":"discord-prod-client"}'
    fi
    cat <<JSON
{"template":{"containers":[{"env":[{"name":"OIDC_CLIENT_ID","value":"prod-client"},{"name":"OIDC_REDIRECT_URL","value":"https://groop.example/api/auth/google/callback"}${discord_env}]}]},"status":{"traffic":[{"percent":100,"revisionName":"groop-00005-trb"}]}}
JSON
    exit 0
  fi
  cat <<JSON
{"status":{"traffic":[{"percent":100,"revisionName":"groop-00005-trb"}]}}
JSON
  exit 0
fi
if [[ "${1:-}" == "secrets" && "${2:-}" == "versions" && "${3:-}" == "access" ]]; then
  if [[ "${STEAM_SECRET_PRESENT:-}" == "1" && "$*" == *"steam-web-api-key"* ]]; then
    echo "steam-web-api-key"
    exit 0
  fi
  if [[ "${DISCORD_SECRET_PRESENT:-}" == "1" && "$*" == *"discord-client-secret"* ]]; then
    echo "discord-client-secret"
    exit 0
  fi
  echo "NOT_FOUND" >&2
  exit 1
fi
if [[ "${1:-}" == "run" && "${2:-}" == "revisions" && "${3:-}" == "describe" ]]; then
  printf 'europe-north1-docker.pkg.dev/vk-groop/groop/groop@%s\n' "${SERVING_DIGEST:?}"
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "services" && "${3:-}" == "update" ]]; then
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "services" && "${3:-}" == "update-traffic" ]]; then
  exit 0
fi
echo "unexpected gcloud invocation: $*" >&2
exit 1
EOF

cat > "$WORKDIR/bin/curl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
url="${!#}"
digest="${url##*/}"
file="${MANIFEST_DIR:?}/$digest"
if [[ ! -f "$file" ]]; then
  echo "missing manifest $digest" >&2
  exit 22
fi
cat "$file"
EOF
chmod +x "$WORKDIR/bin/gcloud" "$WORKDIR/bin/curl"

run_verify() {
  SERVING_DIGEST="$1" MANIFEST_DIR="$WORKDIR/manifests" PATH="$WORKDIR/bin:$PATH" \
    GCLOUD_LOG="$WORKDIR/gcloud.log" \
    bash "$SCRIPT" verify-serving-digest "$2"
}

run_deploy() {
  : > "$WORKDIR/gcloud.log"
  SERVING_DIGEST="$1" MANIFEST_DIR="$WORKDIR/manifests" PATH="$WORKDIR/bin:$PATH" \
    GCLOUD_LOG="$WORKDIR/gcloud.log" \
    bash "$SCRIPT" deploy-digest "$2"
}

expect_ok() {
  local name="$1"
  shift
  if ! output="$("$@" 2>&1)"; then
    echo "FAIL $name: expected success, got: $output" >&2
    exit 1
  fi
  echo "ok $name"
}

expect_fail() {
  local name="$1"
  shift
  if output="$("$@" 2>&1)"; then
    echo "FAIL $name: expected failure, got: $output" >&2
    exit 1
  fi
  echo "ok $name"
}

expect_ok "equal digests" run_verify "$PLAIN" "$PLAIN"
expect_ok "index accepts linux/amd64 child" run_verify "$CHILD" "$INDEX"
expect_fail "index rejects unrelated digest" run_verify "$OTHER" "$INDEX"
expect_fail "index rejects attestation digest" run_verify "$ATTEST" "$INDEX"
expect_fail "single manifest rejects mismatch" run_verify "$OTHER" "$PLAIN"
expect_ok "deploy routes traffic to latest" run_deploy "$CHILD" "$INDEX"
if [ "$(grep -c -- '--to-latest' "$WORKDIR/gcloud.log")" -ne 1 ]; then
  echo "FAIL deploy should send traffic to latest once" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
fi
if ! grep -q -- 'services update groop' "$WORKDIR/gcloud.log"; then
  echo "FAIL deploy did not update the Cloud Run image" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
fi
if grep -q -- '--to-revisions=' "$WORKDIR/gcloud.log"; then
  echo "FAIL deploy pinned traffic to a named revision" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
fi
echo "ok deploy updates the image once and leaves traffic on latest"

expect_ok "missing Discord env leaves Discord off" bash -c '
  out="$(DISCORD_CLIENT_ID_PRESENT= PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_enable_discord=false"
' "$WORKDIR" "$SCRIPT"
expect_ok "present Discord client ID enables Discord" bash -c '
  out="$(DISCORD_CLIENT_ID_PRESENT=1 PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_enable_discord=true"
  printf "%s\n" "$out" | grep -qx "TF_VAR_discord_client_id=discord-prod-client"
' "$WORKDIR" "$SCRIPT"
expect_ok "missing Steam secret leaves Steam off" bash -c '
  out="$(STEAM_SECRET_PRESENT= PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_enable_steam=false"
' "$WORKDIR" "$SCRIPT"
expect_ok "present Steam secret enables Steam" bash -c '
  out="$(STEAM_SECRET_PRESENT=1 PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_enable_steam=true"
' "$WORKDIR" "$SCRIPT"
