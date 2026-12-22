#!/usr/bin/env bash
# Reject image/video binaries outside the static-asset allowlist.
set -euo pipefail

offenders=()

while IFS= read -r -d '' path || [[ -n "${path:-}" ]]; do
  [[ -n "$path" ]] || continue
  case "${path,,}" in
    *.png|*.jpg|*.jpeg|*.webp|*.gif|*.mp4|*.mov|*.webm)
      if [[ "$path" != frontend/public/* ]]; then
        offenders+=("$path")
      fi
      ;;
  esac
done

if ((${#offenders[@]} > 0)); then
  echo "PR adds or modifies image/video binaries that must not be committed:" >&2
  printf '  %s\n' "${offenders[@]}" >&2
  echo "Host PR screenshots and recordings with make pr-media and embed the printed URLs." >&2
  echo "See .github/pull_request_template.md for Evidence instructions." >&2
  exit 1
fi
