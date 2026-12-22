#!/usr/bin/env bash
# Upload PR evidence files to GCS and print Markdown snippets.
set -euo pipefail

die() {
  echo "$1" >&2
  exit 1
}

PR_MEDIA_BUCKET="${PR_MEDIA_BUCKET:-verdantkernel-groop-pr-media}"
FILES="${FILES:-}"
PREFIX="${PREFIX:-}"

[[ -n "${FILES// }" ]] || die "FILES is empty"

# Spec uses FILES="..."; split on whitespace.
read -r -a files <<<"$FILES"
[[ ${#files[@]} -gt 0 ]] || die "FILES is empty"

seen_basenames=()
for file in "${files[@]}"; do
  [[ -f "$file" ]] || die "file does not exist: $file"
  basename="${file##*/}"
  for seen in "${seen_basenames[@]}"; do
    [[ "$seen" != "$basename" ]] || die "duplicate file name: $basename"
  done
  seen_basenames+=("$basename")
  ext="${basename##*.}"
  ext="$(printf '%s' "$ext" | tr '[:upper:]' '[:lower:]')"
  case "$ext" in
    png|jpg|jpeg|webp|gif|mp4|mov|webm) ;;
    *) die "unsupported file type: $basename" ;;
  esac
done

if [[ -z "$PREFIX" ]]; then
  PREFIX="$(git rev-parse --abbrev-ref HEAD)"
  [[ "$PREFIX" != "HEAD" ]] || die "detached HEAD: set PREFIX"
fi

# Keep a single GCS prefix segment (issue-38/...), including when the git branch contains /.
PREFIX="${PREFIX//[!A-Za-z0-9._-]/-}"
while [[ "$PREFIX" == *--* ]]; do
  PREFIX="${PREFIX//--/-}"
done
PREFIX="${PREFIX#-}"
PREFIX="${PREFIX%-}"
[[ -n "$PREFIX" ]] || die "PREFIX is empty after sanitizing"

TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"

for file in "${files[@]}"; do
  basename="${file##*/}"
  ext="${basename##*.}"
  ext="$(printf '%s' "$ext" | tr '[:upper:]' '[:lower:]')"
  label="${basename%.*}"
  key="${PREFIX}/${TIMESTAMP}-${basename}"

  gcloud storage cp "$file" "gs://${PR_MEDIA_BUCKET}/${key}"

  url="https://storage.googleapis.com/${PR_MEDIA_BUCKET}/${key}"
  case "$ext" in
    png|jpg|jpeg|webp|gif)
      printf '![%s](%s)\n' "$label" "$url"
      ;;
    *)
      printf '[%s](%s)\n' "$label" "$url"
      ;;
  esac
done
