#!/usr/bin/env bash
# Self-check for canceling superseded CD runs.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$ROOT/cancel-stale-cd.sh"
REPO_ROOT="$(cd "$ROOT/../.." && pwd)"
WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

fail() {
  echo "FAIL $1" >&2
  exit 1
}

ok() {
  echo "ok $1"
}

bash -n "$SCRIPT"

mkdir -p "$WORKDIR/bin"
cat > "$WORKDIR/bin/gh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${GH_LOG:?}"
jq_filter=""
prev=""
for arg in "$@"; do
  if [[ "$prev" == "--jq" ]]; then
    jq_filter="$arg"
  fi
  prev="$arg"
done
emit() {
  if [[ -n "$jq_filter" ]]; then
    jq -r "$jq_filter"
  else
    cat
  fi
}
if [[ "${1:-}" == "run" && "${2:-}" == "list" ]]; then
  emit < "${GH_RUNS:?}"
  exit 0
fi
if [[ "${1:-}" == "api" ]]; then
  run_id=""
  for arg in "$@"; do
    if [[ "$arg" =~ /actions/runs/([0-9]+)/jobs ]]; then
      run_id="${BASH_REMATCH[1]}"
    fi
  done
  [ -n "$run_id" ] || { echo "missing run id in $*" >&2; exit 1; }
  if [[ "${GH_FLIP_APPLY_ID:-}" == "$run_id" ]]; then
    count_file="${GH_JOBS_DIR:?}/${run_id}.calls"
    n=0
    [[ -f "$count_file" ]] && n="$(cat "$count_file")"
    n=$((n + 1))
    printf '%s\n' "$n" > "$count_file"
    if [[ "$n" -gt 1 ]]; then
      echo '{"jobs":[{"name":"plan","status":"completed"},{"name":"apply","status":"in_progress"}]}' \
        | emit
      exit 0
    fi
  fi
  emit < "${GH_JOBS_DIR:?}/${run_id}.json"
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "cancel" ]]; then
  force=0
  run_id=""
  for arg in "$@"; do
    [[ "$arg" == "--force" ]] && force=1
    [[ "$arg" =~ ^[0-9]+$ ]] && run_id="$arg"
  done
  [[ "$force" -eq 1 ]] || { echo "cancel must use --force" >&2; exit 1; }
  [ -n "$run_id" ] || { echo "missing run id in $*" >&2; exit 1; }
  if [[ "${GH_CANCEL_FAIL_ID:-}" == "$run_id" ]]; then
    echo "Cannot cancel a workflow run that is completed" >&2
    exit 1
  fi
  printf '%s\n' "$run_id" >> "${GH_CANCELS:?}"
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "view" ]]; then
  emit <<<"{\"status\":\"${GH_VIEW_STATUS:-completed}\"}"
  exit 0
fi
echo "unexpected gh $*" >&2
exit 1
EOF
chmod +x "$WORKDIR/bin/gh"

run_cancel() {
  : > "$WORKDIR/gh.log"
  : > "$WORKDIR/cancels"
  PATH="$WORKDIR/bin:$PATH" \
    GH_LOG="$WORKDIR/gh.log" \
    GH_RUNS="$WORKDIR/runs.json" \
    GH_JOBS_DIR="$WORKDIR/jobs" \
    GH_CANCELS="$WORKDIR/cancels" \
    GITHUB_REPOSITORY="Verdant-Kernel/groop" \
    GITHUB_RUN_ID="100" \
    bash "$SCRIPT"
}

mkdir -p "$WORKDIR/jobs"

# Current run plus a planning run, a waiting apply, a live apply, and a queued apply.
cat > "$WORKDIR/runs.json" <<'EOF'
[
  {"databaseId":100,"status":"in_progress"},
  {"databaseId":110,"status":"in_progress"},
  {"databaseId":90,"status":"in_progress"},
  {"databaseId":91,"status":"waiting"},
  {"databaseId":92,"status":"in_progress"},
  {"databaseId":93,"status":"queued"},
  {"databaseId":80,"status":"completed"}
]
EOF
echo '{"jobs":[{"name":"plan","status":"in_progress"}]}' > "$WORKDIR/jobs/100.json"
echo '{"jobs":[{"name":"plan","status":"in_progress"}]}' > "$WORKDIR/jobs/110.json"
echo '{"jobs":[{"name":"plan","status":"in_progress"}]}' > "$WORKDIR/jobs/90.json"
echo '{"jobs":[{"name":"plan","status":"completed"},{"name":"apply","status":"waiting"}]}' > "$WORKDIR/jobs/91.json"
echo '{"jobs":[{"name":"plan","status":"completed"},{"name":"apply","status":"in_progress"}]}' > "$WORKDIR/jobs/92.json"
echo '{"jobs":[{"name":"plan","status":"completed"},{"name":"apply","status":"queued"}]}' > "$WORKDIR/jobs/93.json"

run_cancel || fail "cancel script should succeed"
mapfile -t canceled < "$WORKDIR/cancels"
[[ "${canceled[*]}" == "90 91" ]] || fail "expected to cancel planning and waiting runs, got: ${canceled[*]:-none}"
ok "cancels planning and approval-wait CD, leaves live apply, the current run, and a newer run"

# Pending apply is waiting on the production lock, not draining yet.
cat > "$WORKDIR/runs.json" <<'EOF'
[{"databaseId":94,"status":"pending"}]
EOF
echo '{"jobs":[{"name":"plan","status":"completed"},{"name":"apply","status":"pending"}]}' > "$WORKDIR/jobs/94.json"
run_cancel || fail "cancel of pending apply should succeed"
mapfile -t canceled < "$WORKDIR/cancels"
[[ "${canceled[*]}" == "94" ]] || fail "pending apply should be canceled, got: ${canceled[*]:-none}"
ok "cancels a pending apply that has not started draining"

# Apply can start after the first live check.
cat > "$WORKDIR/runs.json" <<'EOF'
[{"databaseId":95,"status":"waiting"}]
EOF
echo '{"jobs":[{"name":"plan","status":"completed"},{"name":"apply","status":"waiting"}]}' > "$WORKDIR/jobs/95.json"
rm -f "$WORKDIR/jobs/95.calls"
GH_FLIP_APPLY_ID=95 run_cancel || fail "re-check should leave a newly started apply"
[[ ! -s "$WORKDIR/cancels" ]] || fail "started apply must not be canceled"
ok "leaves apply that starts between the live check and cancel"

# A run that finishes before cancel must not fail the newer CD.
cat > "$WORKDIR/runs.json" <<'EOF'
[{"databaseId":96,"status":"in_progress"}]
EOF
echo '{"jobs":[{"name":"plan","status":"in_progress"}]}' > "$WORKDIR/jobs/96.json"
GH_CANCEL_FAIL_ID=96 GH_VIEW_STATUS=completed run_cancel \
  || fail "completed run cancel error should be ignored"
ok "ignores cancel when the old CD already finished"

if ! grep -q 'cancel-stale-cd.sh' "$REPO_ROOT/.github/workflows/cd.yml"; then
  fail "cd.yml does not cancel superseded CD"
fi
ok "cd.yml cancels superseded CD"

if grep -A2 '^concurrency:' "$REPO_ROOT/.github/workflows/cd.yml" | grep -q 'group: production'; then
  fail "workflow-level production lock would keep a newer CD from starting"
fi
ok "cd.yml does not hold the production lock during plan"

if ! grep -A20 '^  apply:' "$REPO_ROOT/.github/workflows/cd.yml" | grep -q 'group: production'; then
  fail "apply job must share the production lock with rollback"
fi
ok "apply still serializes with rollback"

if ! grep -q 'lock-timeout=10m' "$REPO_ROOT/.github/workflows/cd.yml" \
  || ! grep -q 'lock-timeout=10m' "$REPO_ROOT/.github/scripts/apply-drained-plan.sh"; then
  fail "CD Tofu commands must wait for the state lock"
fi
ok "CD Tofu plan and apply wait for the state lock"
