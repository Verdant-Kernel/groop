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

REPO_ROOT="$(cd "$ROOT/../.." && pwd)"
grep -q 'git diff --name-only -z --diff-filter=AMR' "$REPO_ROOT/.github/workflows/ci.yml" \
  || fail "CI must feed NUL-delimited git diff paths to the guardrail"
ok "CI workflow uses git diff --name-only -z"

FIXTURE="$(mktemp -d)"
trap 'rm -rf "$FIXTURE"' EXIT
git -C "$FIXTURE" init -q
git -C "$FIXTURE" config user.email "guardrail@example.test"
git -C "$FIXTURE" config user.name "Guardrail Test"
printf 'base\n' > "$FIXTURE/README.md"
git -C "$FIXTURE" add README.md
git -C "$FIXTURE" commit -q -m "base"
mkdir -p "$FIXTURE/evidence"
printf 'png-bytes' > "$FIXTURE/evidence/after.png"
git -C "$FIXTURE" add evidence/after.png
git -C "$FIXTURE" commit -q -m "add screenshot"
set +e
out="$(git -C "$FIXTURE" diff --name-only -z --diff-filter=AMR HEAD~1...HEAD | bash "$SCRIPT" 2>&1)"
status=$?
set -e
[[ "$status" -ne 0 ]] || fail "CI git diff -z pipeline must fail for a committed png, got status $status: $out"
ok "CI git diff -z pipeline fails a committed png"
