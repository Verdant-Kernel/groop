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
  if [[ "${GCLOUD_DESCRIBE_FAIL:-}" == "1" ]]; then
    echo "describe failed" >&2
    exit 1
  fi
  if [[ "$*" == *"--format=json"* ]]; then
    discord_env=""
    if [[ "${DISCORD_CLIENT_ID_PRESENT:-}" == "1" ]]; then
      discord_env=',{"name":"DISCORD_CLIENT_ID","value":"discord-prod-client"}'
    fi
    igdb_env=""
    if [[ "${IGDB_CLIENT_ID_PRESENT:-}" == "1" ]]; then
      igdb_env=',{"name":"IGDB_CLIENT_ID","value":"igdb-prod-client"}'
    fi
    pcgw_env=""
    if [[ "${PCGW_BOT_USER_PRESENT:-}" == "1" ]]; then
      pcgw_env=',{"name":"PCGW_BOT_USER","value":"Horv@Groop"}'
    fi
    allowlist_env=""
    if [[ -n "${EMAIL_ALLOWLIST_VALUE+x}" ]]; then
      allowlist_env=',{"name":"EMAIL_ALLOWLIST","value":"'"${EMAIL_ALLOWLIST_VALUE}"'"}'
    fi
    cat <<JSON
{"template":{"containers":[{"env":[{"name":"OIDC_CLIENT_ID","value":"prod-client"},{"name":"OIDC_REDIRECT_URL","value":"https://groop.example/api/auth/google/callback"}${discord_env}${igdb_env}${pcgw_env}${allowlist_env}]}]},"status":{"traffic":[{"percent":100,"revisionName":"groop-00005-trb"}]}}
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
  if [[ "${IGDB_SECRET_PRESENT:-}" == "1" && "$*" == *"igdb-client-secret"* ]]; then
    echo "igdb-client-secret"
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
if [[ "${1:-}" == "auth" && "${2:-}" == "print-access-token" ]]; then
  echo "fake-token"
  exit 0
fi
if [[ "${1:-}" == "iam" && "${2:-}" == "roles" && "${3:-}" == "describe" ]]; then
  echo "logging.logEntries.list;logging.views.access;monitoring.timeSeries.list"
  exit 0
fi
if [[ "${1:-}" == "logging" && "${2:-}" == "read" ]]; then
  if [[ "$*" == *"litestream shut down"* ]]; then
    printf '[{"timestamp":"2099-01-01T00:00:01Z"}]\n'
    exit 0
  fi
  printf '[]\n'
  exit 0
fi
echo "unexpected gcloud invocation: $*" >&2
exit 1
EOF

cat > "$WORKDIR/bin/curl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *"monitoring.googleapis.com"* ]]; then
  printf '{"timeSeries":[{"points":[{"value":{"int64Value":"0"}}]}]}\n'
  exit 0
fi
url="${!#}"
digest="${url##*/}"
file="${MANIFEST_DIR:?}/$digest"
if [[ ! -f "$file" ]]; then
  echo "missing manifest $digest" >&2
  exit 22
fi
cat "$file"
EOF
cat > "$WORKDIR/bin/tofu" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "show" && "${2:-}" == "-json" ]]; then
  cat "${PLANNED_TOFU_JSON:?}"
  exit 0
fi
echo "unexpected tofu invocation: $*" >&2
exit 1
EOF
chmod +x "$WORKDIR/bin/gcloud" "$WORKDIR/bin/curl" "$WORKDIR/bin/tofu"

run_verify() {
  SERVING_DIGEST="$1" MANIFEST_DIR="$WORKDIR/manifests" PATH="$WORKDIR/bin:$PATH" \
    GCLOUD_LOG="$WORKDIR/gcloud.log" \
    bash "$SCRIPT" verify-serving-digest "$2"
}

run_deploy() {
  : > "$WORKDIR/gcloud.log"
  SERVING_DIGEST="$1" MANIFEST_DIR="$WORKDIR/manifests" PATH="$WORKDIR/bin:$PATH" \
    GCLOUD_LOG="$WORKDIR/gcloud.log" \
    DRAIN_WAIT_SECONDS=2 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 DRAIN_IAM_WAIT_SECONDS=0 \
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
python3 - "$WORKDIR/gcloud.log" <<'PY'
import sys
log = open(sys.argv[1], encoding="utf-8").read().splitlines()
scale0 = next(i for i, line in enumerate(log) if "--scaling=0" in line)
latest = next(i for i, line in enumerate(log) if "--to-latest" in line)
image = next(i for i, line in enumerate(log) if "--image=" in line)
scale_auto = next(i for i, line in enumerate(log) if "--scaling=auto" in line)
if not (scale0 < latest < image < scale_auto):
    raise SystemExit(f"deploy order was drain/route/apply/restore, got {log}")
PY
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
expect_ok "missing allowlist leaves Tofu default" bash -c '
  out="$(DISCORD_CLIENT_ID_PRESENT= PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  ! printf "%s\n" "$out" | grep -q "^TF_VAR_email_allowlist="
' "$WORKDIR" "$SCRIPT"
expect_ok "present allowlist is preserved" bash -c '
  out="$(EMAIL_ALLOWLIST_VALUE="ada@example.com,bob@example.com" DISCORD_CLIENT_ID_PRESENT= PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_email_allowlist=ada@example.com,bob@example.com"
' "$WORKDIR" "$SCRIPT"
expect_ok "missing Steam secret leaves Steam off" bash -c '
  out="$(STEAM_SECRET_PRESENT= PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_enable_steam=false"
' "$WORKDIR" "$SCRIPT"
expect_ok "present Steam secret enables Steam" bash -c '
  out="$(STEAM_SECRET_PRESENT=1 PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_enable_steam=true"
' "$WORKDIR" "$SCRIPT"
expect_ok "missing IGDB env leaves IGDB off" bash -c '
  out="$(IGDB_CLIENT_ID_PRESENT= PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_enable_igdb=false"
' "$WORKDIR" "$SCRIPT"
expect_ok "present IGDB client ID enables IGDB" bash -c '
  out="$(IGDB_CLIENT_ID_PRESENT=1 PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_enable_igdb=true"
  printf "%s\n" "$out" | grep -qx "TF_VAR_igdb_client_id=igdb-prod-client"
' "$WORKDIR" "$SCRIPT"
expect_ok "missing PCGW env leaves PCGW off" bash -c '
  out="$(PCGW_BOT_USER_PRESENT= PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_enable_pcgw=false"
' "$WORKDIR" "$SCRIPT"
expect_ok "present PCGW bot user enables PCGW" bash -c '
  out="$(PCGW_BOT_USER_PRESENT=1 PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" discover-tofu-vars)"
  printf "%s\n" "$out" | grep -qx "TF_VAR_enable_pcgw=true"
  printf "%s\n" "$out" | grep -qx "TF_VAR_pcgw_bot_user=Horv@Groop"
' "$WORKDIR" "$SCRIPT"

write_planned_allowlist() {
  local value="$1"
  cat > "$WORKDIR/planned.json" <<EOF
{"planned_values":{"root_module":{"resources":[{"type":"google_cloud_run_v2_service","name":"app","values":{"template":[{"containers":[{"env":[{"name":"EMAIL_ALLOWLIST","value":"$value"}]}]}]}}]}}}
EOF
}

write_planned_allowlist "ada@example.com,bob@example.com"
: > "$WORKDIR/tfplan"
expect_ok "matching planned allowlist is accepted" bash -c '
  EMAIL_ALLOWLIST_VALUE="ada@example.com,bob@example.com" PLANNED_TOFU_JSON="$0/planned.json" PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" assert-plan-allowlist "$0/tfplan"
' "$WORKDIR" "$SCRIPT"
expect_fail "stale planned allowlist is rejected" bash -c '
  EMAIL_ALLOWLIST_VALUE="ada@example.com,friend@example.com" PLANNED_TOFU_JSON="$0/planned.json" PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" assert-plan-allowlist "$0/tfplan"
' "$WORKDIR" "$SCRIPT"
write_planned_allowlist "dr.horv@gmail.com"
expect_fail "failed Cloud Run read does not assume the default allowlist" bash -c '
  GCLOUD_DESCRIBE_FAIL=1 PLANNED_TOFU_JSON="$0/planned.json" PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" bash "$1" assert-plan-allowlist "$0/tfplan"
' "$WORKDIR" "$SCRIPT"

OLD_IMAGE="europe-north1-docker.pkg.dev/vk-groop/groop/groop@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
NEW_IMAGE="europe-north1-docker.pkg.dev/vk-groop/groop/groop@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

write_plan_changes() {
  cat > "$WORKDIR/planned.json"
}

expect_summary() {
  local name="$1" want="$2"
  local out
  : > "$WORKDIR/tfplan"
  if ! out="$(PLANNED_TOFU_JSON="$WORKDIR/planned.json" PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" bash "$SCRIPT" summarize-plan "$WORKDIR/tfplan")"; then
    echo "FAIL $name: summarize-plan failed: $out" >&2
    exit 1
  fi
  if ! printf '%s\n' "$out" | grep -Fq -- "$want"; then
    echo "FAIL $name: expected summary to contain $want, got: $out" >&2
    exit 1
  fi
  echo "ok $name"
}

write_plan_changes <<EOF
{"resource_changes":[
  {"address":"google_storage_bucket.litestream","change":{"actions":["no-op"],"before":{"name":"vk-groop-litestream"},"after":{"name":"vk-groop-litestream"}}},
  {"address":"google_cloud_run_v2_service.app","change":{"actions":["update"],
    "before":{"scaling":[{"manual_instance_count":0,"min_instance_count":0,"scaling_mode":""}],"template":[{"containers":[{"image":"$OLD_IMAGE","env":[{"name":"SESSION_SECRET","value":"super-secret"}]}]}]},
    "after":{"scaling":[],"template":[{"containers":[{"image":"$NEW_IMAGE","env":[{"name":"SESSION_SECRET","value":"super-secret"}]}]}]},
    "after_unknown":{}}}
]}
EOF
expect_summary "image and scaling drift is image-only" "**Image-only deploy.**"
expect_summary "image-only summary names leftover metadata" "leftover Cloud Run metadata"
if PLANNED_TOFU_JSON="$WORKDIR/planned.json" PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" bash "$SCRIPT" summarize-plan "$WORKDIR/tfplan" | grep -Fq "super-secret"; then
  echo "FAIL image-only summary leaked a secret value" >&2
  exit 1
fi
echo "ok image-only summary does not print secret values"

write_plan_changes <<EOF
{"resource_changes":[
  {"address":"google_cloud_run_v2_service.app","change":{"actions":["update"],
    "before":{"template":[{"containers":[{"image":"$OLD_IMAGE"}]}]},
    "after":{"template":[{"containers":[{"image":"$NEW_IMAGE"}]}]},
    "after_unknown":{}}}
]}
EOF
expect_summary "image change without drift is image-only" "**Image-only deploy.**"

write_plan_changes <<EOF
{"resource_changes":[
  {"address":"google_cloud_run_v2_service.app","change":{"actions":["update"],
    "before":{"client":"gcloud","client_version":"596.0.1","scaling":[{"manual_instance_count":0,"min_instance_count":0,"scaling_mode":""}],"template":[{"revision":"groop-steam125438","containers":[{"image":"$OLD_IMAGE"}]}]},
    "after":{"client":null,"client_version":null,"scaling":[],"template":[{"revision":null,"containers":[{"image":"$NEW_IMAGE"}]}]},
    "after_unknown":{}}}
]}
EOF
expect_summary "cleared client metadata and revision is image-only" "**Image-only deploy.**"

write_plan_changes <<EOF
{"resource_changes":[
  {"address":"google_cloud_run_v2_service.app","change":{"actions":["update"],
    "before":{"client":"cloud-console","template":[{"containers":[{"image":"$OLD_IMAGE"}]}]},
    "after":{"client":null,"template":[{"containers":[{"image":"$NEW_IMAGE"}]}]},
    "after_unknown":{}}}
]}
EOF
expect_summary "cleared console client is image-only" "**Image-only deploy.**"

write_plan_changes <<EOF
{"resource_changes":[
  {"address":"google_cloud_run_v2_service.app","change":{"actions":["update"],
    "before":{"template":[{"revision":"groop-old","containers":[{"image":"$OLD_IMAGE"}]}]},
    "after":{"template":[{"revision":"groop-pinned","containers":[{"image":"$NEW_IMAGE"}]}]},
    "after_unknown":{}}}
]}
EOF
expect_summary "pinning a revision name is not image-only" "**Review the full plan.**"

write_plan_changes <<EOF
{"resource_changes":[
  {"address":"google_cloud_run_v2_service.app","change":{"actions":["update"],
    "before":{"template":[{"containers":[{"image":"$OLD_IMAGE","env":[{"name":"EMAIL_ALLOWLIST","value":"ada@example.com"}]}]}]},
    "after":{"template":[{"containers":[{"image":"$NEW_IMAGE","env":[{"name":"EMAIL_ALLOWLIST","value":"ada@example.com,bob@example.com"}]}]}]},
    "after_unknown":{}}}
]}
EOF
expect_summary "allowlist change is not image-only" "**Review the full plan.**"

write_plan_changes <<EOF
{"resource_changes":[
  {"address":"google_cloud_run_v2_service.app","change":{"actions":["update"],
    "before":{"template":[{"containers":[{"image":"$OLD_IMAGE"}],"scaling":[{"max_instance_count":1}]}]},
    "after":{"template":[{"containers":[{"image":"$NEW_IMAGE"}],"scaling":[{"max_instance_count":2}]}]},
    "after_unknown":{}}}
]}
EOF
expect_summary "max instances change is not image-only" "**Review the full plan.**"

write_plan_changes <<EOF
{"resource_changes":[
  {"address":"google_cloud_run_v2_service.app","change":{"actions":["update"],
    "before":{"scaling":[{"manual_instance_count":2,"min_instance_count":0,"scaling_mode":"MANUAL"}],"template":[{"containers":[{"image":"$OLD_IMAGE"}]}]},
    "after":{"scaling":[],"template":[{"containers":[{"image":"$NEW_IMAGE"}]}]},
    "after_unknown":{}}}
]}
EOF
expect_summary "removing manual scaling is not image-only" "**Review the full plan.**"

write_plan_changes <<EOF
{"resource_changes":[
  {"address":"google_cloud_run_v2_service.app","change":{"actions":["update"],
    "before":{"template":[{"containers":[{"image":"$OLD_IMAGE"}]}]},
    "after":{"template":[{"containers":[{"image":"$OLD_IMAGE"}]}]},
    "after_unknown":{}}},
  {"address":"google_cloud_scheduler_job.sync","change":{"actions":["update"],
    "before":{"schedule":"0 0 * * *"},
    "after":{"schedule":"0 1 * * *"},
    "after_unknown":{}}}
]}
EOF
expect_summary "another resource change is not image-only" "**Review the full plan.**"

write_plan_changes <<EOF
{"resource_changes":[
  {"address":"google_cloud_run_v2_service.app","change":{"actions":["no-op"],
    "before":{"template":[{"containers":[{"image":"$OLD_IMAGE"}]}]},
    "after":{"template":[{"containers":[{"image":"$OLD_IMAGE"}]}]},
    "after_unknown":{}}}
]}
EOF
expect_summary "empty plan is no changes" "**No changes.**"

# Drain helper: fake Cloud Run + logging + Monitoring so apply order can be asserted.
cat > "$WORKDIR/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${GCLOUD_LOG:?}"
if [[ "${1:-}" == "auth" && "${2:-}" == "print-access-token" ]]; then
  echo "fake-token"
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "services" && "${3:-}" == "describe" ]]; then
  if [[ "${GCLOUD_SERVICE_MISSING:-}" == "1" ]]; then
    echo "Cannot find service" >&2
    exit 1
  fi
  if [[ "${GCLOUD_DESCRIBE_FAIL:-}" == "1" ]]; then
    echo "Permission denied" >&2
    exit 1
  fi
  echo '{"status":{"traffic":[{"percent":100,"revisionName":"groop-00005-trb"}]}}'
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "services" && "${3:-}" == "update" ]]; then
  if [[ "$*" == *"--scaling=auto"* ]]; then
    fail_times="${GCLOUD_RESTORE_FAIL_TIMES:-0}"
    seen="$(grep -c -- '--scaling=auto' "${GCLOUD_LOG}" || true)"
    if [[ "$seen" -le "$fail_times" ]]; then
      echo "restore scaling failed" >&2
      exit 1
    fi
  fi
  exit 0
fi
if [[ "${1:-}" == "iam" && "${2:-}" == "roles" && "${3:-}" == "describe" ]]; then
  if [[ "${GCLOUD_ROLE_HAS_LOGS:-1}" == "1" ]]; then
    echo "logging.logEntries.list;logging.views.access;monitoring.timeSeries.list"
  else
    echo "run.services.get"
  fi
  exit 0
fi
if [[ "${1:-}" == "iam" && "${2:-}" == "roles" && "${3:-}" == "update" ]]; then
  exit 0
fi
if [[ "${1:-}" == "logging" && "${2:-}" == "read" ]]; then
  if [[ "${GCLOUD_LOGS_MODE:-idle}" == "error" ]]; then
    echo "logging read denied" >&2
    exit 1
  fi
  if [[ "${GCLOUD_LOGS_MODE:-idle}" == "running" ]]; then
    if [[ "$*" == *"litestream shut down"* ]]; then
      exit 0
    fi
    if [[ "$*" == *"Starting new instance"* ]]; then
      printf '[{"timestamp":"2099-01-01T00:00:00Z"}]\n'
      exit 0
    fi
  fi
  if [[ "${GCLOUD_LOGS_MODE:-idle}" == "shutdown" ]]; then
    if [[ "$*" == *"litestream shut down"* ]]; then
      printf '[{"timestamp":"2099-01-01T00:00:01Z"}]\n'
      exit 0
    fi
    if [[ "$*" == *"Starting new instance"* ]]; then
      printf '[{"timestamp":"2099-01-01T00:00:00Z"}]\n'
      exit 0
    fi
  fi
  printf '[]\n'
  exit 0
fi
echo "unexpected gcloud invocation: $*" >&2
exit 1
EOF
chmod +x "$WORKDIR/bin/gcloud"
cat > "$WORKDIR/bin/curl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "curl $*" >> "${GCLOUD_LOG:?}"
if [[ "${GCLOUD_METRIC_MODE:-count}" == "error" ]]; then
  echo "monitoring read denied" >&2
  exit 22
fi
if [[ "${GCLOUD_METRIC_MODE:-count}" == "empty" ]]; then
  printf '{}\n'
  exit 0
fi
count="${GCLOUD_INSTANCE_COUNT:-0}"
if [[ -n "${GCLOUD_INSTANCE_COUNT_FILE:-}" && -f "${GCLOUD_INSTANCE_COUNT_FILE}" ]]; then
  count="$(head -n 1 "${GCLOUD_INSTANCE_COUNT_FILE}")"
  rest="$(tail -n +2 "${GCLOUD_INSTANCE_COUNT_FILE}" || true)"
  if [[ -n "$rest" ]]; then
    printf '%s\n' "$rest" > "${GCLOUD_INSTANCE_COUNT_FILE}"
  else
    # Stick on the last sample so a short wait still sees stable zeros.
    printf '%s\n' "$count" > "${GCLOUD_INSTANCE_COUNT_FILE}"
  fi
fi
printf '{"timeSeries":[{"points":[{"value":{"int64Value":"%s"}}]}]}\n' "$count"
EOF
chmod +x "$WORKDIR/bin/curl"
export DRAIN_IAM_WAIT_SECONDS=0
export DRAIN_RESTORE_RETRY_SECONDS=0
export DRAIN_ZERO_POLLS=3
export GCLOUD_INSTANCE_COUNT=0
export GCLOUD_METRIC_MODE=count

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
if ! PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
  DRAIN_WAIT_SECONDS=2 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 \
  GCLOUD_LOGS_MODE=shutdown GCLOUD_INSTANCE_COUNT=0 GCLOUD_METRIC_MODE=count \
  bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\""; then
  echo "FAIL drain-before-apply helper failed" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
fi
python3 - "$WORKDIR/gcloud.log" "$WORKDIR/apply.log" <<'PY'
import sys
log = open(sys.argv[1], encoding="utf-8").read().splitlines()
applied = open(sys.argv[2], encoding="utf-8").read()
scale0 = next(i for i, line in enumerate(log) if "--scaling=0" in line)
scale_auto = next(i for i, line in enumerate(log) if "--scaling=auto" in line)
if "applied" not in applied:
    raise SystemExit("apply command did not run")
if not (scale0 < scale_auto):
    raise SystemExit("restore ran before drain")
PY
echo "ok drain happens before apply and restores auto"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
set +e
timeout_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" DRAIN_WAIT_SECONDS=1 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 \
    GCLOUD_LOGS_MODE=running GCLOUD_INSTANCE_COUNT=1 GCLOUD_METRIC_MODE=count \
    bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\"" 2>&1
)"
timeout_status=$?
set -e
if [[ "$timeout_status" -eq 0 ]]; then
  echo "FAIL wait timeout should abort apply, got: $timeout_out" >&2
  exit 1
fi
if grep -q applied "$WORKDIR/apply.log"; then
  echo "FAIL apply ran after wait timeout" >&2
  exit 1
fi
if ! grep -q -- "--scaling=auto" "$WORKDIR/gcloud.log"; then
  echo "FAIL wait timeout did not restore --scaling=auto" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
fi
if ! printf '%s\n' "$timeout_out" | grep -qi 'timed out'; then
  echo "FAIL wait timeout did not say it timed out: $timeout_out" >&2
  exit 1
fi
echo "ok wait timeout aborts apply and restores auto"

expect_ok "apply failure restores automatic scaling" bash -c '
  : > "$0/gcloud.log"
  set +e
  PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" DRAIN_WAIT_SECONDS=2 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 GCLOUD_LOGS_MODE=shutdown \
    bash "$1" with-drain bash -c "exit 7"
  status=$?
  set -e
  [[ "$status" -eq 7 ]]
  grep -q -- "--scaling=0" "$0/gcloud.log"
  grep -q -- "--scaling=auto" "$0/gcloud.log"
' "$WORKDIR" "$SCRIPT"

expect_ok "success path restores automatic scaling" bash -c '
  : > "$0/gcloud.log"
  PATH="$0/bin:$PATH" GCLOUD_LOG="$0/gcloud.log" DRAIN_WAIT_SECONDS=2 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 GCLOUD_LOGS_MODE=shutdown \
    bash "$1" with-drain bash -c "true"
  grep -q -- "--scaling=0" "$0/gcloud.log"
  grep -q -- "--scaling=auto" "$0/gcloud.log"
' "$WORKDIR" "$SCRIPT"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
set +e
restore_retry_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    DRAIN_WAIT_SECONDS=2 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 GCLOUD_LOGS_MODE=shutdown \
    DRAIN_RESTORE_ATTEMPTS=3 DRAIN_RESTORE_RETRY_SECONDS=0 GCLOUD_RESTORE_FAIL_TIMES=1 \
    bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\"" 2>&1
)"
restore_retry_status=$?
set -e
if [[ "$restore_retry_status" -ne 0 ]]; then
  echo "FAIL restore retry after success should exit 0, got: $restore_retry_out" >&2
  exit 1
fi
grep -q applied "$WORKDIR/apply.log" || { echo "FAIL restore-retry path skipped apply" >&2; exit 1; }
auto_count="$(grep -c -- '--scaling=auto' "$WORKDIR/gcloud.log" || true)"
if [[ "$auto_count" -lt 2 ]]; then
  echo "FAIL expected restore retries after first --scaling=auto failure, got $auto_count" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
fi
echo "ok restore retries after success until automatic scaling returns"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
set +e
restore_fail_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    DRAIN_WAIT_SECONDS=2 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 GCLOUD_LOGS_MODE=shutdown \
    DRAIN_RESTORE_ATTEMPTS=2 DRAIN_RESTORE_RETRY_SECONDS=0 GCLOUD_RESTORE_FAIL_TIMES=99 \
    bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\"" 2>&1
)"
restore_fail_status=$?
set -e
if [[ "$restore_fail_status" -eq 0 ]]; then
  echo "FAIL exhausted restore retries should fail the deploy, got: $restore_fail_out" >&2
  exit 1
fi
grep -q applied "$WORKDIR/apply.log" || { echo "FAIL restore-exhaust path skipped apply" >&2; exit 1; }
if ! printf '%s\n' "$restore_fail_out" | grep -qi 'Could not restore Cloud Run automatic scaling'; then
  echo "FAIL restore exhaustion did not report failure: $restore_fail_out" >&2
  exit 1
fi
echo "ok restore exhaustion after success fails closed"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
if ! PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
  DRAIN_WAIT_SECONDS=2 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 \
  GCLOUD_LOGS_MODE=shutdown GCLOUD_INSTANCE_COUNT=1 GCLOUD_METRIC_MODE=count \
  bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\""; then
  echo "FAIL shut log should apply even when Monitoring still shows instance_count>0" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
fi
grep -q applied "$WORKDIR/apply.log" || { echo "FAIL shut-without-zero-metric did not apply" >&2; exit 1; }
echo "ok shut log applies without waiting for instance_count 0"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
if ! PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
  DRAIN_WAIT_SECONDS=2 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 \
  GCLOUD_LOGS_MODE=idle GCLOUD_INSTANCE_COUNT=0 GCLOUD_METRIC_MODE=count \
  bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\""; then
  echo "FAIL idle scale-to-zero drain should apply when instance_count is 0" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
fi
grep -q applied "$WORKDIR/apply.log" || { echo "FAIL idle drain did not apply" >&2; exit 1; }
echo "ok idle scale-to-zero drain still applies"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
if ! PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
  DRAIN_WAIT_SECONDS=2 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 \
  GCLOUD_LOGS_MODE=idle GCLOUD_METRIC_MODE=empty \
  bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\""; then
  echo "FAIL empty instance_count series should still allow already-idle apply" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
fi
grep -q applied "$WORKDIR/apply.log" || { echo "FAIL empty-metric idle drain did not apply" >&2; exit 1; }
echo "ok empty instance_count series allows already-idle apply"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
set +e
writer_no_shut_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    DRAIN_WAIT_SECONDS=1 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 \
    GCLOUD_LOGS_MODE=idle GCLOUD_INSTANCE_COUNT=1 GCLOUD_METRIC_MODE=count \
    bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\"" 2>&1
)"
writer_no_shut_status=$?
set -e
if [[ "$writer_no_shut_status" -eq 0 ]]; then
  echo "FAIL writer without shut log must not apply, got: $writer_no_shut_out" >&2
  exit 1
fi
if grep -q applied "$WORKDIR/apply.log"; then
  echo "FAIL apply ran while instance_count stayed > 0" >&2
  exit 1
fi
echo "ok instance_count>0 without shut log aborts apply"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
printf '1\n0\n0\n0\n' > "$WORKDIR/instance-counts"
set +e
writer_then_zero_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    DRAIN_WAIT_SECONDS=5 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 DRAIN_ZERO_POLLS=3 \
    GCLOUD_LOGS_MODE=idle GCLOUD_METRIC_MODE=count \
    GCLOUD_INSTANCE_COUNT_FILE="$WORKDIR/instance-counts" \
    bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\"" 2>&1
)"
writer_then_zero_status=$?
set -e
if [[ "$writer_then_zero_status" -ne 0 ]]; then
  echo "FAIL stable zeros after a writer should apply, got: $writer_then_zero_out" >&2
  exit 1
fi
grep -q applied "$WORKDIR/apply.log" || {
  echo "FAIL stable-zero drain did not apply" >&2
  exit 1
}
if ! printf '%s\n' "$writer_then_zero_out" | grep -q 'last flush not proved'; then
  echo "FAIL stable-zero path should warn that flush was not proved: $writer_then_zero_out" >&2
  exit 1
fi
echo "ok stable instance_count 0 after writer applies with flush warning"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
set +e
early_idle_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    DRAIN_WAIT_SECONDS=1 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=30 DRAIN_ZERO_POLLS=3 \
    GCLOUD_LOGS_MODE=idle GCLOUD_METRIC_MODE=empty \
    bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\"" 2>&1
)"
early_idle_status=$?
set -e
if [[ "$early_idle_status" -eq 0 ]]; then
  echo "FAIL zero streak must not skip idle grace when no writer was seen, got: $early_idle_out" >&2
  exit 1
fi
if grep -q applied "$WORKDIR/apply.log"; then
  echo "FAIL apply ran before idle grace without a writer" >&2
  exit 1
fi
echo "ok zero streak without writer still waits for idle grace"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
set +e
metric_fail_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    DRAIN_WAIT_SECONDS=1 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 \
    GCLOUD_LOGS_MODE=idle GCLOUD_METRIC_MODE=error \
    bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\"" 2>&1
)"
metric_fail_status=$?
set -e
if [[ "$metric_fail_status" -eq 0 ]]; then
  echo "FAIL Monitoring API error should abort drain, got: $metric_fail_out" >&2
  exit 1
fi
if grep -q applied "$WORKDIR/apply.log"; then
  echo "FAIL apply ran after Monitoring API error" >&2
  exit 1
fi
grep -q -- "--scaling=auto" "$WORKDIR/gcloud.log" || {
  echo "FAIL Monitoring API error did not restore scaling" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
}
echo "ok Monitoring API failure aborts apply and restores auto"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
set +e
log_fail_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" \
    DRAIN_WAIT_SECONDS=1 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 GCLOUD_LOGS_MODE=error \
    bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\"" 2>&1
)"
log_fail_status=$?
set -e
if [[ "$log_fail_status" -eq 0 ]]; then
  echo "FAIL logging read error should abort drain, got: $log_fail_out" >&2
  exit 1
fi
if grep -q applied "$WORKDIR/apply.log"; then
  echo "FAIL apply ran after logging read error" >&2
  exit 1
fi
grep -q -- "--scaling=auto" "$WORKDIR/gcloud.log" || { echo "FAIL logging error did not restore scaling" >&2; exit 1; }
echo "ok logging read failure aborts apply and restores auto"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
if ! PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" GCLOUD_SERVICE_MISSING=1 \
  bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\""; then
  echo "FAIL missing Cloud Run service should skip drain and apply" >&2
  exit 1
fi
if grep -q -- "--scaling=0" "$WORKDIR/gcloud.log"; then
  echo "FAIL missing service still drained" >&2
  exit 1
fi
grep -q applied "$WORKDIR/apply.log" || { echo "FAIL missing service did not apply" >&2; exit 1; }
echo "ok missing Cloud Run service skips drain"

: > "$WORKDIR/gcloud.log"
: > "$WORKDIR/apply.log"
set +e
describe_fail_out="$(
  PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" GCLOUD_DESCRIBE_FAIL=1 \
    bash "$SCRIPT" with-drain bash -c "echo applied >> \"$WORKDIR/apply.log\"" 2>&1
)"
describe_fail_status=$?
set -e
if [[ "$describe_fail_status" -eq 0 ]]; then
  echo "FAIL describe permission error should abort apply, got: $describe_fail_out" >&2
  exit 1
fi
if grep -q applied "$WORKDIR/apply.log"; then
  echo "FAIL apply ran after describe permission error" >&2
  exit 1
fi
echo "ok describe permission error refuses to apply"

: > "$WORKDIR/gcloud.log"
PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" DRAIN_IAM_WAIT_SECONDS=0 \
  DRAIN_WAIT_SECONDS=2 DRAIN_POLL_SECONDS=0 DRAIN_IDLE_GRACE_SECONDS=0 GCLOUD_LOGS_MODE=shutdown \
  GCLOUD_ROLE_HAS_LOGS=0 GCLOUD_INSTANCE_COUNT=0 GCLOUD_METRIC_MODE=count \
  bash "$SCRIPT" with-drain bash -c "true"
grep -q -- 'iam roles update groopDeploy' "$WORKDIR/gcloud.log" || {
  echo "FAIL drain did not grant logging/monitoring read before waiting" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
}
grep -q 'logging.logEntries.list' "$WORKDIR/gcloud.log" || {
  echo "FAIL drain IAM grant missed logging.logEntries.list" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
}
grep -q 'logging.views.access' "$WORKDIR/gcloud.log" || {
  echo "FAIL drain IAM grant missed logging.views.access" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
}
grep -q 'monitoring.timeSeries.list' "$WORKDIR/gcloud.log" || {
  echo "FAIL drain IAM grant missed monitoring.timeSeries.list" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
}
echo "ok drain grants deploy log and metric read before waiting"

: > "$WORKDIR/gcloud.log"
PATH="$WORKDIR/bin:$PATH" GCLOUD_LOG="$WORKDIR/gcloud.log" DRAIN_IAM_WAIT_SECONDS=0 \
  DRAIN_WAIT_SECONDS=20 DRAIN_POLL_SECONDS=1 DRAIN_IDLE_GRACE_SECONDS=20 \
  GCLOUD_LOGS_MODE=running GCLOUD_INSTANCE_COUNT=1 GCLOUD_METRIC_MODE=count \
  bash "$SCRIPT" with-drain bash -c "true" >/dev/null 2>&1 &
drain_pid=$!
for _ in $(seq 1 50); do
  grep -q -- '--scaling=0' "$WORKDIR/gcloud.log" && break
  sleep 0.1
done
kill -TERM "$drain_pid" 2>/dev/null || true
wait "$drain_pid" 2>/dev/null || true
grep -q -- '--scaling=auto' "$WORKDIR/gcloud.log" || {
  echo "FAIL interrupt during drain wait did not restore --scaling=auto" >&2
  cat "$WORKDIR/gcloud.log" >&2
  exit 1
}
echo "ok interrupt during drain wait restores automatic scaling"

if ! grep -q 'route-latest' "$(cd "$ROOT/../.." && pwd)/.github/scripts/apply-drained-plan.sh"; then
  echo "FAIL apply-drained-plan.sh does not route traffic after drain" >&2
  exit 1
fi
echo "ok drained CD apply routes traffic to latest"
if ! grep -q 'apply-drained-plan.sh' "$(cd "$ROOT/../.." && pwd)/.github/workflows/cd.yml"; then
  echo "FAIL cd.yml does not apply through apply-drained-plan.sh" >&2
  exit 1
fi
echo "ok cd.yml applies through the drained plan helper"

ROOT_REPO="$(cd "$ROOT/../.." && pwd)"
for path in \
  "$ROOT_REPO/.github/workflows/cd.yml" \
  "$ROOT_REPO/.github/scripts/production-cd.sh" \
  "$ROOT_REPO/scripts/update-allowed-emails.sh" \
  "$ROOT_REPO/scripts/bootstrap-wizard.sh" \
  "$ROOT_REPO/scripts/credentials-wizard.sh" \
  "$ROOT_REPO/scripts/custom-domain-wizard.sh" \
  "$ROOT_REPO/scripts/igdb-wizard.sh" \
  "$ROOT_REPO/scripts/pcgw-wizard.sh" \
  "$ROOT_REPO/scripts/steam-key-wizard.sh"
do
  if ! grep -q 'with-drain' "$path"; then
    echo "FAIL $path does not drain Cloud Run before apply" >&2
    exit 1
  fi
  echo "ok $path drains Cloud Run before apply"
done
if ! grep -q 'deploy-digest' "$ROOT_REPO/.github/workflows/rollback.yml"; then
  echo "FAIL rollback does not use deploy-digest" >&2
  exit 1
fi
echo "ok rollback uses deploy-digest"
