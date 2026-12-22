#!/usr/bin/env bash
# Cancel CD runs that have not started applying so a newer main deploy can proceed.
set -euo pipefail

repo="${GITHUB_REPOSITORY:-}"
current_run="${GITHUB_RUN_ID:-}"
if [ -z "$repo" ] || [ -z "$current_run" ]; then
  echo "GITHUB_REPOSITORY and GITHUB_RUN_ID must be set." >&2
  exit 1
fi

apply_is_live() {
  local run_id="$1" status
  status="$(
    gh api "repos/${repo}/actions/runs/${run_id}/jobs" --paginate \
      --jq '[.jobs[] | select(.name == "apply") | .status] | first // empty'
  )"
  case "$status" in
    queued|in_progress) return 0 ;;
    *) return 1 ;;
  esac
}

run_status() {
  gh run view "$1" --json status --jq .status
}

while IFS= read -r run_id; do
  [ -n "$run_id" ] || continue
  # Run IDs increase, so an older plan cannot cancel a newer CD that started later.
  if [ "$run_id" -ge "$current_run" ]; then
    continue
  fi
  if apply_is_live "$run_id"; then
    echo "Leaving CD run ${run_id}; apply is already running"
    continue
  fi
  # Approval can land between the first check and cancel.
  if apply_is_live "$run_id"; then
    echo "Leaving CD run ${run_id}; apply started before cancel"
    continue
  fi
  echo "Canceling superseded CD run ${run_id}"
  # Waiting approval has no runner, so a normal cancel can leave the run stuck.
  if ! gh run cancel --force "$run_id"; then
    status="$(run_status "$run_id" || true)"
    if [ "$status" = "completed" ]; then
      echo "CD run ${run_id} already finished"
      continue
    fi
    echo "Could not cancel CD run ${run_id} (status ${status:-unknown})" >&2
    exit 1
  fi
done < <(
  gh run list --workflow=cd.yml --limit 50 --json databaseId,status \
    --jq '.[] | select(.status != "completed") | .databaseId'
)
