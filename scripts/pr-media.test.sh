#!/usr/bin/env bash
# Self-check for the PR media upload helper.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/pr-media.sh"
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

mkdir -p "$WORKDIR/bin"
cat > "$WORKDIR/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${GCLOUD_LOG:?}"
if [[ "${GCLOUD_FAIL:-}" == "1" ]]; then
  echo "gcloud storage cp failed" >&2
  exit 1
fi
exit 0
EOF
chmod +x "$WORKDIR/bin/gcloud"

: > "$WORKDIR/gcloud.log"
if PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
  FILES="" bash "$SCRIPT" >/dev/null 2>"$WORKDIR/err"; then
  fail "empty FILES must fail"
fi
[[ ! -s "$WORKDIR/gcloud.log" ]] || fail "empty FILES must not call gcloud: $(cat "$WORKDIR/gcloud.log")"
ok "empty FILES is rejected"

: > "$WORKDIR/gcloud.log"
if PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
  FILES="$WORKDIR/missing.png" PREFIX="issue-76" bash "$SCRIPT" >/dev/null 2>"$WORKDIR/err"; then
  fail "missing file must fail"
fi
[[ ! -s "$WORKDIR/gcloud.log" ]] || fail "missing file must not call gcloud: $(cat "$WORKDIR/gcloud.log")"
grep -q "$WORKDIR/missing.png" "$WORKDIR/err" || fail "missing file error should name the path: $(cat "$WORKDIR/err")"
ok "missing file is rejected before upload"

REAL_DATE="$(command -v date)"
cat > "$WORKDIR/bin/date" <<EOF
#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "-u" && "\${2:-}" == "+%Y%m%d-%H%M%S" ]]; then
  echo "20261222-143012"
  exit 0
fi
exec "$REAL_DATE" "\$@"
EOF
chmod +x "$WORKDIR/bin/date"

printf 'png-bytes' > "$WORKDIR/after.png"
: > "$WORKDIR/gcloud.log"
png_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    PR_MEDIA_BUCKET="verdantkernel-groop-pr-media" PREFIX="issue-76" \
    FILES="$WORKDIR/after.png" bash "$SCRIPT"
)"
grep -qx "storage cp $WORKDIR/after.png gs://verdantkernel-groop-pr-media/issue-76/20261222-143012-after.png" \
  "$WORKDIR/gcloud.log" \
  || fail "png upload used the wrong gcloud args: $(cat "$WORKDIR/gcloud.log")"
[[ "$png_out" == '![after](https://storage.googleapis.com/verdantkernel-groop-pr-media/issue-76/20261222-143012-after.png)' ]] \
  || fail "png markdown mismatch: $png_out"
ok "png upload prints image markdown"

printf 'mp4-bytes' > "$WORKDIR/clip.mp4"
: > "$WORKDIR/gcloud.log"
mp4_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    PR_MEDIA_BUCKET="verdantkernel-groop-pr-media" PREFIX="issue-76" \
    FILES="$WORKDIR/clip.mp4" bash "$SCRIPT"
)"
grep -qx "storage cp $WORKDIR/clip.mp4 gs://verdantkernel-groop-pr-media/issue-76/20261222-143012-clip.mp4" \
  "$WORKDIR/gcloud.log" \
  || fail "mp4 upload used the wrong gcloud args: $(cat "$WORKDIR/gcloud.log")"
[[ "$mp4_out" == '[clip](https://storage.googleapis.com/verdantkernel-groop-pr-media/issue-76/20261222-143012-clip.mp4)' ]] \
  || fail "mp4 markdown mismatch: $mp4_out"
ok "mp4 upload prints a markdown link"

git init -b 't3/implement-issue-76-spec' "$WORKDIR/repo" >/dev/null
git -C "$WORKDIR/repo" -c user.email=test@example.com -c user.name=test commit --allow-empty -m init >/dev/null
: > "$WORKDIR/gcloud.log"
prefix_out="$(
  cd "$WORKDIR/repo"
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    PR_MEDIA_BUCKET="verdantkernel-groop-pr-media" \
    FILES="$WORKDIR/after.png" bash "$SCRIPT"
)"
grep -qx "storage cp $WORKDIR/after.png gs://verdantkernel-groop-pr-media/t3-implement-issue-76-spec/20261222-143012-after.png" \
  "$WORKDIR/gcloud.log" \
  || fail "default PREFIX did not sanitize the git branch: $(cat "$WORKDIR/gcloud.log")"
[[ "$prefix_out" == '![after](https://storage.googleapis.com/verdantkernel-groop-pr-media/t3-implement-issue-76-spec/20261222-143012-after.png)' ]] \
  || fail "sanitized PREFIX markdown mismatch: $prefix_out"
ok "default PREFIX sanitizes the current git branch"

: > "$WORKDIR/gcloud.log"
if PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" GCLOUD_FAIL=1 \
  PREFIX="issue-76" FILES="$WORKDIR/after.png" bash "$SCRIPT" >/dev/null 2>"$WORKDIR/err"; then
  fail "gcloud failure must surface"
fi
ok "gcloud failure exits non-zero"

: > "$WORKDIR/gcloud.log"
unsafe_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    PREFIX="issue 38/foo" FILES="$WORKDIR/after.png" bash "$SCRIPT"
)"
grep -qx "storage cp $WORKDIR/after.png gs://verdantkernel-groop-pr-media/issue-38-foo/20261222-143012-after.png" \
  "$WORKDIR/gcloud.log" \
  || fail "explicit PREFIX was not sanitized to one segment: $(cat "$WORKDIR/gcloud.log")"
[[ "$unsafe_out" == '![after](https://storage.googleapis.com/verdantkernel-groop-pr-media/issue-38-foo/20261222-143012-after.png)' ]] \
  || fail "sanitized explicit PREFIX markdown mismatch: $unsafe_out"
ok "explicit PREFIX is sanitized to one segment"

unset PR_MEDIA_BUCKET || true
: > "$WORKDIR/gcloud.log"
default_bucket_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    PREFIX="issue-76" FILES="$WORKDIR/after.png" bash "$SCRIPT"
)"
grep -qx "storage cp $WORKDIR/after.png gs://verdantkernel-groop-pr-media/issue-76/20261222-143012-after.png" \
  "$WORKDIR/gcloud.log" \
  || fail "default bucket was not used: $(cat "$WORKDIR/gcloud.log")"
[[ "$default_bucket_out" == '![after](https://storage.googleapis.com/verdantkernel-groop-pr-media/issue-76/20261222-143012-after.png)' ]] \
  || fail "default bucket markdown mismatch: $default_bucket_out"
ok "default bucket is verdantkernel-groop-pr-media"

printf 'nope' > "$WORKDIR/notes.txt"
: > "$WORKDIR/gcloud.log"
if PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
  PREFIX="issue-76" FILES="$WORKDIR/notes.txt" bash "$SCRIPT" >/dev/null 2>"$WORKDIR/err"; then
  fail "unsupported type must fail"
fi
[[ ! -s "$WORKDIR/gcloud.log" ]] || fail "unsupported type must not call gcloud: $(cat "$WORKDIR/gcloud.log")"
ok "unsupported type is rejected before upload"

for image in jpg jpeg webp gif PNG; do
  printf 'img' > "$WORKDIR/shot.$image"
  : > "$WORKDIR/gcloud.log"
  image_out="$(
    PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
      PREFIX="issue-76" FILES="$WORKDIR/shot.$image" bash "$SCRIPT"
  )"
  grep -qx "storage cp $WORKDIR/shot.$image gs://verdantkernel-groop-pr-media/issue-76/20261222-143012-shot.$image" \
    "$WORKDIR/gcloud.log" \
    || fail "$image upload used the wrong gcloud args: $(cat "$WORKDIR/gcloud.log")"
  [[ "$image_out" == "![shot](https://storage.googleapis.com/verdantkernel-groop-pr-media/issue-76/20261222-143012-shot.$image)" ]] \
    || fail "$image markdown mismatch: $image_out"
done
ok "remaining image types print image markdown"

for video in mov webm; do
  printf 'vid' > "$WORKDIR/clip.$video"
  : > "$WORKDIR/gcloud.log"
  video_out="$(
    PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
      PREFIX="issue-76" FILES="$WORKDIR/clip.$video" bash "$SCRIPT"
  )"
  grep -qx "storage cp $WORKDIR/clip.$video gs://verdantkernel-groop-pr-media/issue-76/20261222-143012-clip.$video" \
    "$WORKDIR/gcloud.log" \
    || fail "$video upload used the wrong gcloud args: $(cat "$WORKDIR/gcloud.log")"
  [[ "$video_out" == "[clip](https://storage.googleapis.com/verdantkernel-groop-pr-media/issue-76/20261222-143012-clip.$video)" ]] \
    || fail "$video markdown mismatch: $video_out"
done
ok "remaining video types print markdown links"

: > "$WORKDIR/gcloud.log"
make_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    make --no-print-directory -C "$ROOT" pr-media PREFIX="issue-76" FILES="$WORKDIR/after.png $WORKDIR/clip.mp4"
)"
grep -qx "storage cp $WORKDIR/after.png gs://verdantkernel-groop-pr-media/issue-76/20261222-143012-after.png" \
  "$WORKDIR/gcloud.log" \
  || fail "make pr-media did not upload the png: $(cat "$WORKDIR/gcloud.log")"
grep -qx "storage cp $WORKDIR/clip.mp4 gs://verdantkernel-groop-pr-media/issue-76/20261222-143012-clip.mp4" \
  "$WORKDIR/gcloud.log" \
  || fail "make pr-media did not upload the mp4: $(cat "$WORKDIR/gcloud.log")"
printf '%s\n' "$make_out" | grep -Fqx '![after](https://storage.googleapis.com/verdantkernel-groop-pr-media/issue-76/20261222-143012-after.png)' \
  || fail "make pr-media png markdown missing: $make_out"
printf '%s\n' "$make_out" | grep -Fqx '[clip](https://storage.googleapis.com/verdantkernel-groop-pr-media/issue-76/20261222-143012-clip.mp4)' \
  || fail "make pr-media mp4 markdown missing: $make_out"
ok "make pr-media uploads FILES and prints markdown"

mkdir -p "$WORKDIR/desktop" "$WORKDIR/mobile"
printf 'desktop-bytes' > "$WORKDIR/desktop/after.png"
printf 'mobile-bytes' > "$WORKDIR/mobile/after.png"
: > "$WORKDIR/gcloud.log"
if PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
  PREFIX="issue-76" FILES="$WORKDIR/desktop/after.png $WORKDIR/mobile/after.png" \
  bash "$SCRIPT" >/dev/null 2>"$WORKDIR/err"; then
  fail "duplicate file names must fail"
fi
[[ ! -s "$WORKDIR/gcloud.log" ]] || fail "duplicate file names must not call gcloud: $(cat "$WORKDIR/gcloud.log")"
grep -qx 'duplicate file name: after.png' "$WORKDIR/err" \
  || fail "duplicate file names must report the basename: $(cat "$WORKDIR/err")"
ok "duplicate basenames are rejected before upload"
