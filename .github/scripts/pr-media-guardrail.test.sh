#!/usr/bin/env bash
# Self-check for the PR media binary guardrail.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$ROOT/pr-media-guardrail.sh"

fail() {
  echo "FAIL $1" >&2
  exit 1
}

ok() {
  echo "ok $1"
}

bash -n "$SCRIPT"

run_guardrail() {
  if (($# == 0)); then
    : | bash "$SCRIPT"
    return
  fi
  printf '%s\0' "$@" | bash "$SCRIPT"
}

set +e
out="$(run_guardrail ".github/pr-screenshots/issue-76/after.png" 2>&1)"
status=$?
set -e
[[ "$status" -ne 0 ]] || fail "committed PR screenshot must fail, got status $status: $out"
printf '%s\n' "$out" | grep -q 'make pr-media' || fail "error must point at make pr-media, got: $out"
printf '%s\n' "$out" | grep -qi 'pr template\|pull request template\|.github/pull_request_template.md' \
  || fail "error must point at the PR template, got: $out"
ok "unallowlisted png fails and points at make pr-media and the PR template"

run_guardrail "frontend/public/icon-192.png" "frontend/public/og-image.jpg" \
  || fail "frontend/public static assets must pass"
ok "allowlisted frontend/public media passes"

run_guardrail "frontend/src/App.tsx" "README.md" "frontend/public/favicon.svg" \
  || fail "non-media and non-banned extensions must pass"
ok "paths without banned media extensions pass"

set +e
out="$(run_guardrail "Docs/Screenshot.PNG" 2>&1)"
status=$?
set -e
[[ "$status" -ne 0 ]] || fail "case-insensitive .PNG must fail, got status $status: $out"
ok "uppercase media extension outside the allowlist fails"

set +e
out="$(run_guardrail "docs/architecture.png" 2>&1)"
status=$?
set -e
[[ "$status" -ne 0 ]] || fail "docs/ media must not be allowlisted, got status $status: $out"
ok "docs media is not allowlisted"

for path in \
  "evidence/before.jpg" \
  "evidence/before.jpeg" \
  "evidence/before.webp" \
  "evidence/before.gif" \
  "evidence/clip.mp4" \
  "evidence/clip.mov" \
  "evidence/clip.webm" \
  "evidence/CLIP.WEBM"
do
  set +e
  out="$(run_guardrail "$path" 2>&1)"
  status=$?
  set -e
  [[ "$status" -ne 0 ]] || fail "$path must fail, got status $status: $out"
done
ok "jpg jpeg webp gif mp4 mov webm outside the allowlist fail"

run_guardrail || fail "empty path list must pass"
printf '\0' | bash "$SCRIPT" || fail "blank stdin must pass"
ok "clean PR path lists pass"

run_guardrail "frontend/public/icons/mark.webp" \
  || fail "nested frontend/public media must pass"
ok "nested allowlisted static assets pass"

set +e
out="$(run_guardrail "frontend/publicity/logo.png" 2>&1)"
status=$?
set -e
[[ "$status" -ne 0 ]] || fail "frontend/publicity must not match the allowlist prefix, got: $out"
ok "allowlist prefix is frontend/public/ only"

set +e
out="$(run_guardrail $'evidence/after\tshot.png' 2>&1)"
status=$?
set -e
[[ "$status" -ne 0 ]] || fail "tab in png name must fail, got status $status: $out"
ok "tab in a png name fails"

set +e
out="$(run_guardrail "evidence/after.png" "README.md" 2>&1)"
status=$?
set -e
[[ "$status" -ne 0 ]] || fail "NUL-delimited png before a text path must fail, got status $status: $out"
ok "NUL-delimited png before a later text path fails"
