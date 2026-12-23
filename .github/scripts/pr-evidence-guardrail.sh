#!/usr/bin/env bash
# Fail UI-changing PRs whose Evidence section lacks hosted Before/After stills.
set -euo pipefail

ui=0
while IFS= read -r path || [[ -n "${path:-}" ]]; do
  [[ -n "$path" ]] || continue
  case "$path" in
    frontend/src/*.test.ts|frontend/src/*.test.tsx|frontend/*.test.ts|frontend/*.test.tsx|frontend/src/api/gen/*|frontend/src/test/*|frontend/src/css.d.ts)
      ;;
    frontend/src/*|frontend/index.html|frontend/public/*)
      ui=1
      ;;
  esac
done

if ((ui == 0)); then
  exit 0
fi

body="${PR_BODY-}"
if [[ -z "$body" ]]; then
  echo "UI-changing PRs need a body with hosted Before and After stills." >&2
  echo "Run make dev, capture viewport stills, upload with make pr-media, and paste the URLs into ## Evidence." >&2
  echo "If ports 3000 or 8080 are busy, start with: eval \"\$(bash scripts/free-dev-ports.sh)\" && make dev UI_PORT=\"\$UI_PORT\" PORT=\"\$PORT\"" >&2
  exit 1
fi

images="$(printf '%s\n' "$body" | grep -Eo '!\[[^]]*\]\([^)]+\)' || true)"
hosted="$(printf '%s\n' "$images" | grep -E 'https://(storage\.googleapis\.com/vk-repo-media/|github\.com/user-attachments/)' || true)"
count="$(printf '%s\n' "$hosted" | grep -c . || true)"

if [[ "$count" -lt 2 ]]; then
  echo "UI-changing PRs need hosted Before and After stills in ## Evidence." >&2
  echo "Placeholders and test output are not enough. Upload with make pr-media and paste the printed Markdown." >&2
  echo "If ports 3000 or 8080 are busy, start with: eval \"\$(bash scripts/free-dev-ports.sh)\" && make dev UI_PORT=\"\$UI_PORT\" PORT=\"\$PORT\"" >&2
  exit 1
fi
