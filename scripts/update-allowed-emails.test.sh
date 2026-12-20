#!/usr/bin/env bash
# Self-check for the production allowlist update script.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/update-allowed-emails.sh"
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

cat > "$WORKDIR/emails" <<'EOF'
# keep the admin
Dr.Horv@gmail.com

friend@example.com, other@example.com
drhorv+invite@googlemail.com
EOF

got="$(bash "$SCRIPT" format "$WORKDIR/emails")"
[[ "$got" == "drhorv@gmail.com,friend@example.com,other@example.com" ]] \
  || fail "format canonicalizes Gmail aliases and keeps file order, got: $got"
ok "format canonicalizes and deduplicates"

set +e
diff_out="$(bash "$SCRIPT" diff "$WORKDIR/emails" "dr.horv@gmail.com,gone@example.com")"
diff_status=$?
set -e
[[ "$diff_status" -eq 0 ]] || fail "diff should report membership changes, status $diff_status"
printf '%s\n' "$diff_out" | grep -q '^  + friend@example.com$' || fail "diff missing added friend"
printf '%s\n' "$diff_out" | grep -q '^  + other@example.com$' || fail "diff missing added other"
printf '%s\n' "$diff_out" | grep -q '^  - gone@example.com$' || fail "diff missing removed gone"
printf '%s\n' "$diff_out" | grep -q '^+ drhorv@gmail.com$' && fail "Gmail alias rewrite must not count as added"
ok "diff lists added and removed addresses"

set +e
same_out="$(bash "$SCRIPT" diff "$WORKDIR/emails" "drhorv@gmail.com,friend@example.com,other@example.com")"
same_status=$?
set -e
[[ "$same_status" -eq 2 ]] || fail "identical canonical membership should exit 2, status $same_status"
printf '%s\n' "$same_out" | grep -q 'No membership changes.' || fail "identical membership should say so"
ok "Gmail alias-only rewrite is not a membership change"

printf '%s\n' '# empty' > "$WORKDIR/empty"
if bash "$SCRIPT" format "$WORKDIR/empty" >/dev/null 2>&1; then
  fail "empty allowlist must be rejected"
fi
ok "empty allowlist is rejected"

printf '%s\n' 'not-an-email' > "$WORKDIR/bad"
if bash "$SCRIPT" format "$WORKDIR/bad" >/dev/null 2>&1; then
  fail "invalid address must be rejected"
fi
ok "invalid address is rejected"

mkdir -p "$WORKDIR/bin"
DIGEST="sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
cat > "$WORKDIR/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "auth" && "${2:-}" == "application-default" && "${3:-}" == "print-access-token" ]]; then
  echo "test-token"
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "services" && "${3:-}" == "describe" ]]; then
  if [[ "${GCLOUD_JSON_FAIL:-}" == "1" && "$*" == *"--format=json"* ]]; then
    echo "describe json failed" >&2
    exit 1
  fi
  if [[ "$*" == *"--format=json"* ]]; then
    cat <<JSON
{"template":{"containers":[{"env":[{"name":"OIDC_CLIENT_ID","value":"prod-client"},{"name":"OIDC_REDIRECT_URL","value":"https://groop.example/api/auth/google/callback"},{"name":"EMAIL_ALLOWLIST","value":"ada@example.com,friend@example.com"}]}]},"status":{"traffic":[{"percent":100,"revisionName":"groop-00005-trb"}]}}
JSON
    exit 0
  fi
  cat <<JSON
{"status":{"traffic":[{"percent":100,"revisionName":"groop-00005-trb"}]}}
JSON
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "revisions" && "${3:-}" == "describe" ]]; then
  printf 'europe-north1-docker.pkg.dev/vk-groop/groop/groop@%s\n' "${SERVING_DIGEST:?}"
  exit 0
fi
if [[ "${1:-}" == "secrets" && "${2:-}" == "versions" && "${3:-}" == "access" ]]; then
  echo "NOT_FOUND" >&2
  exit 1
fi
echo "unexpected gcloud invocation: $*" >&2
exit 1
EOF
cat > "$WORKDIR/bin/tofu" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$@" > "${TOFU_ARGS:?}"
exit 1
EOF
chmod +x "$WORKDIR/bin/gcloud" "$WORKDIR/bin/tofu"

bootstrap_vars="$(
  SERVING_DIGEST="$DIGEST" PATH="$WORKDIR/bin:$PATH" bash -c '
    set -euo pipefail
    source "$1"
    IMAGE="europe-north1-docker.pkg.dev/vk-groop/groop/groop@$2"
    OIDC_CLIENT_ID="prod-client"
    PUBLIC_BASE_URL="https://groop.example"
    tofu_var_args
    printf "%s\n" "${TOFU_VARS[@]}"
  ' bash "$ROOT/scripts/bootstrap-wizard.sh" "$DIGEST"
)"
printf '%s\n' "$bootstrap_vars" | grep -qx -- '-var=email_allowlist=ada@example.com,friend@example.com' \
  || fail "bootstrap re-run dropped the live allowlist: $bootstrap_vars"
ok "bootstrap keeps the live allowlist in Tofu args"

: > "$WORKDIR/tofu.args"
if SERVING_DIGEST="$DIGEST" TOFU_ARGS="$WORKDIR/tofu.args" PATH="$WORKDIR/bin:$PATH" bash -c '
  set -euo pipefail
  source "$1"
  DISCORD_CLIENT_ID="discord-prod-client"
  load_tofu_vars
  plan_and_apply "apply" "cancel"
' bash "$ROOT/scripts/credentials-wizard.sh"; then
  fail "credentials plan should stop on the fake tofu"
fi
grep -qx -- '-var=email_allowlist=ada@example.com,friend@example.com' "$WORKDIR/tofu.args" \
  || fail "credentials wizard dropped the live allowlist: $(cat "$WORKDIR/tofu.args")"
ok "credentials wizard keeps the live allowlist in Tofu args"

if GCLOUD_JSON_FAIL=1 SERVING_DIGEST="$DIGEST" PATH="$WORKDIR/bin:$PATH" bash -c '
  set -euo pipefail
  source "$1"
  IMAGE="europe-north1-docker.pkg.dev/vk-groop/groop/groop@$2"
  OIDC_CLIENT_ID="prod-client"
  PUBLIC_BASE_URL="https://groop.example"
  tofu_var_args
' bash "$ROOT/scripts/bootstrap-wizard.sh" "$DIGEST" >/dev/null 2>&1; then
  fail "bootstrap must stop when the live Cloud Run JSON read fails"
fi
ok "bootstrap stops when the live Cloud Run read fails"

if GCLOUD_JSON_FAIL=1 SERVING_DIGEST="$DIGEST" TOFU_ARGS="$WORKDIR/tofu.args" PATH="$WORKDIR/bin:$PATH" bash -c '
  set -euo pipefail
  source "$1"
  load_tofu_vars
' bash "$ROOT/scripts/credentials-wizard.sh" >/dev/null 2>&1; then
  fail "credentials wizard must stop when the live Cloud Run JSON read fails"
fi
ok "credentials wizard stops when the live Cloud Run read fails"

: > "$WORKDIR/tofu.args"
if SERVING_DIGEST="$DIGEST" TOFU_ARGS="$WORKDIR/tofu.args" PATH="$WORKDIR/bin:$PATH" bash -c '
  set -euo pipefail
  source "$1"
  load_tofu_vars
  plan_and_apply "apply" "cancel"
' bash "$ROOT/scripts/steam-key-wizard.sh"; then
  fail "steam plan should stop on the fake tofu"
fi
grep -qx -- '-var=email_allowlist=ada@example.com,friend@example.com' "$WORKDIR/tofu.args" \
  || fail "steam wizard dropped the live allowlist: $(cat "$WORKDIR/tofu.args")"
ok "steam wizard keeps the live allowlist in Tofu args"

if GCLOUD_JSON_FAIL=1 SERVING_DIGEST="$DIGEST" TOFU_ARGS="$WORKDIR/tofu.args" PATH="$WORKDIR/bin:$PATH" bash -c '
  set -euo pipefail
  source "$1"
  load_tofu_vars
' bash "$ROOT/scripts/steam-key-wizard.sh" >/dev/null 2>&1; then
  fail "steam wizard must stop when the live Cloud Run JSON read fails"
fi
ok "steam wizard stops when the live Cloud Run read fails"

cat > "$WORKDIR/bin/tofu" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
args=("$@")
cmd=""
for arg in "${args[@]}"; do
  case "$arg" in
    init|plan|apply|show) cmd="$arg" ;;
  esac
done
if [[ "$cmd" == "plan" ]]; then
  printf '%s\n' "$@" > "${TOFU_ARGS:?}"
fi
exit 0
EOF
chmod +x "$WORKDIR/bin/tofu"

printf '%s\n' 'ada@example.com' 'friend@example.com' 'newbie@example.com' > "$WORKDIR/desired"
: > "$WORKDIR/tofu.args"
set +e
apply_out="$(
  ALLOWLIST_FILE="$WORKDIR/desired" SERVING_DIGEST="$DIGEST" TOFU_ARGS="$WORKDIR/tofu.args" \
    PATH="$WORKDIR/bin:$PATH" bash "$SCRIPT" apply <<< n 2>&1
)"
apply_status=$?
set -e
[[ "$apply_status" -ne 0 ]] || fail "cancelled apply should stop before writing Cloud Run"
printf '%s\n' "$apply_out" | grep -q 'Allowlist update cancelled.' \
  || fail "cancelled apply did not say so: $apply_out"
printf '%s\n' "$apply_out" | grep -q '^  + newbie@example.com$' \
  || fail "apply did not print the added address: $apply_out"
grep -qx -- "-var=image=europe-north1-docker.pkg.dev/vk-groop/groop/groop@${DIGEST}" "$WORKDIR/tofu.args" \
  || fail "apply plan dropped the serving image: $(cat "$WORKDIR/tofu.args")"
grep -qx -- '-var=email_allowlist=ada@example.com,friend@example.com,newbie@example.com' "$WORKDIR/tofu.args" \
  || fail "apply plan dropped the desired allowlist: $(cat "$WORKDIR/tofu.args")"
ok "apply plans the serving image and desired allowlist"
