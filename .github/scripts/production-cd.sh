#!/usr/bin/env bash
# Shared production CD helpers for GitHub Actions.
set -euo pipefail

GCP_PROJECT_ID="${GCP_PROJECT_ID:-vk-groop}"
GCP_REGION="${GCP_REGION:-europe-north1}"
CLOUD_RUN_SERVICE="${CLOUD_RUN_SERVICE:-groop}"
ARTIFACT_REPOSITORY="${ARTIFACT_REPOSITORY:-groop}"
ARTIFACT_IMAGE="${ARTIFACT_IMAGE:-groop}"

image_repo() {
  printf '%s-docker.pkg.dev/%s/%s/%s\n' \
    "$GCP_REGION" "$GCP_PROJECT_ID" "$ARTIFACT_REPOSITORY" "$ARTIFACT_IMAGE"
}

require_wif_vars() {
  if [ -z "${WORKLOAD_IDENTITY_PROVIDER:-}" ] || [ -z "${DEPLOY_SERVICE_ACCOUNT:-}" ]; then
    echo "WORKLOAD_IDENTITY_PROVIDER and DEPLOY_SERVICE_ACCOUNT must be set as GitHub Actions variables."
    echo "Jobs that run before production approval read repository variables."
    exit 1
  fi
}

normalize_digest() {
  local raw="${1:-}"
  raw="${raw##*@}"
  if [[ ! "$raw" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    echo "Image digest must be sha256:<64 hex chars>, optionally prefixed with the image repository." >&2
    exit 1
  fi
  printf '%s\n' "$raw"
}

cloud_run_service_json() {
  gcloud run services describe "$CLOUD_RUN_SERVICE" \
    --project="$GCP_PROJECT_ID" \
    --region="$GCP_REGION" \
    --format=json
}

discover_tofu_vars() {
  cloud_run_service_json |
    python3 -c '
import json, sys

data = json.load(sys.stdin)
containers = (
    data.get("spec", {}).get("template", {}).get("spec", {}).get("containers")
    or data.get("template", {}).get("containers")
    or []
)
if not containers:
    raise SystemExit("Cloud Run service has no containers")

env = {}
for item in containers[0].get("env") or []:
    name = item.get("name")
    if name and "value" in item:
        env[name] = item["value"]

client_id = env.get("OIDC_CLIENT_ID", "").strip()
redirect = env.get("OIDC_REDIRECT_URL", "").strip()
suffix = "/api/auth/google/callback"
if not client_id:
    raise SystemExit("Cloud Run is missing OIDC_CLIENT_ID")
if not redirect.endswith(suffix):
    raise SystemExit("Cloud Run OIDC_REDIRECT_URL must end with /api/auth/google/callback")
if "\n" in client_id or "\n" in redirect:
    raise SystemExit("Cloud Run OIDC settings must be single-line values")

print(f"TF_VAR_oidc_client_id={client_id}")
print(f"TF_VAR_public_base_url={redirect[: -len(suffix)]}")

discord_id = env.get("DISCORD_CLIENT_ID", "").strip()
if discord_id:
    if "\n" in discord_id:
        raise SystemExit("Cloud Run DISCORD_CLIENT_ID must be a single-line value")
    print("TF_VAR_enable_discord=true")
    print(f"TF_VAR_discord_client_id={discord_id}")
else:
    print("TF_VAR_enable_discord=false")

if "EMAIL_ALLOWLIST" in env:
    allowlist = env.get("EMAIL_ALLOWLIST") or ""
    if "\n" in allowlist:
        raise SystemExit("Cloud Run EMAIL_ALLOWLIST must be a single-line value")
    print(f"TF_VAR_email_allowlist={allowlist}")

igdb_id = env.get("IGDB_CLIENT_ID", "").strip()
if igdb_id:
    if "\n" in igdb_id:
        raise SystemExit("Cloud Run IGDB_CLIENT_ID must be a single-line value")
    print("TF_VAR_enable_igdb=true")
    print(f"TF_VAR_igdb_client_id={igdb_id}")
else:
    print("TF_VAR_enable_igdb=false")

pcgw_user = env.get("PCGW_BOT_USER", "").strip()
if pcgw_user:
    if "\n" in pcgw_user:
        raise SystemExit("Cloud Run PCGW_BOT_USER must be a single-line value")
    print("TF_VAR_enable_pcgw=true")
    print(f"TF_VAR_pcgw_bot_user={pcgw_user}")
else:
    print("TF_VAR_enable_pcgw=false")
' || return 1
  if gcloud secrets versions access latest \
    --secret="${CLOUD_RUN_SERVICE}-steam-web-api-key" \
    --project="$GCP_PROJECT_ID" >/dev/null 2>&1; then
    echo "TF_VAR_enable_steam=true"
  else
    echo "TF_VAR_enable_steam=false"
  fi
}

serving_revision() {
  cloud_run_service_json |
    python3 -c '
import json, sys

data = json.load(sys.stdin)
traffic = data.get("status", {}).get("traffic") or data.get("traffic") or []
serving = [
    item for item in traffic
    if int(item.get("percent") or 0) > 0
]
if not serving:
    latest = (
        data.get("status", {}).get("latestReadyRevisionName")
        or data.get("latestReadyRevision")
        or ""
    )
    if not latest:
        raise SystemExit("Cloud Run has no serving revision")
    print(latest)
    raise SystemExit(0)

serving.sort(key=lambda item: int(item.get("percent") or 0), reverse=True)
revision = serving[0].get("revisionName") or serving[0].get("revision") or ""
if not revision:
    raise SystemExit("Cloud Run traffic entry is missing a revision name")
print(revision)
'
}

serving_digest() {
  local revision digest
  revision="$(serving_revision)"
  digest="$(gcloud run revisions describe "$revision" \
    --project="$GCP_PROJECT_ID" \
    --region="$GCP_REGION" \
    --format='value(status.imageDigest)')"
  normalize_digest "$digest"
}

serving_image() {
  printf '%s@%s\n' "$(image_repo)" "$(serving_digest)"
}

registry_manifest() {
  local digest="$1" token
  token="$(gcloud auth print-access-token)"
  curl -fsSL \
    -H "Authorization: Bearer ${token}" \
    -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json" \
    "https://${GCP_REGION}-docker.pkg.dev/v2/${GCP_PROJECT_ID}/${ARTIFACT_REPOSITORY}/${ARTIFACT_IMAGE}/manifests/${digest}"
}

# Cloud Run records the linux/amd64 child when the deployed digest is an OCI index.
index_has_platform_digest() {
  local index_digest="$1" platform_digest="$2" manifest
  manifest="$(registry_manifest "$index_digest")" || return 1
  printf '%s' "$manifest" | python3 -c '
import json, sys

want = sys.argv[1]
data = json.load(sys.stdin)
for item in data.get("manifests") or []:
    platform = item.get("platform") or {}
    if (
        platform.get("os") == "linux"
        and platform.get("architecture") == "amd64"
        and item.get("digest") == want
    ):
        raise SystemExit(0)
raise SystemExit(1)
' "$platform_digest"
}

verify_serving_digest() {
  local want got
  want="$(normalize_digest "$1")"
  got="$(serving_digest)"
  if [ "$got" = "$want" ] || index_has_platform_digest "$want" "$got"; then
    echo "Cloud Run is serving $got"
    return
  fi
  echo "Serving digest is $got; expected $want. Previous ready revision remains in service if the new revision failed." >&2
  exit 1
}

planned_email_allowlist() {
  local plan="${1:-}"
  if [ ! -f "$plan" ]; then
    echo "Plan $plan is missing." >&2
    exit 1
  fi
  tofu show -json "$plan" | python3 -c '
import json, sys

data = json.load(sys.stdin)

def resources(module):
    for resource in module.get("resources") or []:
        yield resource
    for child in module.get("child_modules") or []:
        yield from resources(child)

root = (data.get("planned_values") or {}).get("root_module") or {}
for resource in resources(root):
    if resource.get("type") != "google_cloud_run_v2_service":
        continue
    templates = (resource.get("values") or {}).get("template") or []
    if not templates:
        continue
    containers = templates[0].get("containers") or []
    if not containers:
        continue
    for item in containers[0].get("env") or []:
        if item.get("name") == "EMAIL_ALLOWLIST":
            value = item.get("value")
            if value is None:
                raise SystemExit("Saved plan EMAIL_ALLOWLIST is not a plain value")
            if "\n" in value:
                raise SystemExit("Saved plan EMAIL_ALLOWLIST must be a single-line value")
            print(value)
            raise SystemExit(0)
raise SystemExit("Saved plan is missing Cloud Run EMAIL_ALLOWLIST")
'
}

live_email_allowlist() {
  local discovered line found=0 value=""
  discovered="$(discover_tofu_vars)" || exit 1
  while IFS= read -r line; do
    case "$line" in
      TF_VAR_email_allowlist=*)
        value="${line#TF_VAR_email_allowlist=}"
        found=1
        ;;
    esac
  done <<< "$discovered"
  if [ "$found" -eq 1 ]; then
    printf '%s\n' "$value"
    return
  fi
  # Keep the Tofu default in variables.tf.
  printf '%s\n' "dr.horv@gmail.com"
}

assert_plan_allowlist() {
  local plan="${1:-}" planned live
  planned="$(planned_email_allowlist "$plan")"
  live="$(live_email_allowlist)"
  if [ "$planned" != "$live" ]; then
    echo "Saved Tofu plan EMAIL_ALLOWLIST does not match live Cloud Run." >&2
    echo "Re-run CD so a new plan picks up the current allowlist." >&2
    exit 1
  fi
}

summarize_plan() {
  local plan="${1:-}"
  if [ ! -f "$plan" ]; then
    echo "Plan $plan is missing." >&2
    exit 1
  fi
  # JSON keeps secret values, so classify here and print only the banner.
  tofu show -json "$plan" | python3 -c '
import json, sys

CLOUD_RUN = "google_cloud_run_v2_service.app"
IMAGE_PATH = "template[0].containers[0].image"
# shortcut: CD plans also clear leftover Cloud Run metadata from provider drift and laptop/console applies; stop ignoring a field when a real config change uses it.
IGNORED_SCALING = {
    "scaling[0].manual_instance_count",
    "scaling[0].min_instance_count",
    "scaling.manual_instance_count",
    "scaling.min_instance_count",
}
CLEARED_METADATA = {"client", "client_version", "template[0].revision"}

data = json.load(sys.stdin)

def zero_or_unset(value):
    return value in (0, None, "")

def default_scaling_block(value):
    if value in (None, []):
        return True
    if isinstance(value, list) and len(value) == 1 and isinstance(value[0], dict):
        return all(zero_or_unset(item) for item in value[0].values())
    if isinstance(value, dict):
        return all(zero_or_unset(item) for item in value.values())
    return False

def collect(before, after, unknown, path, out):
    if unknown is True:
        return
    if isinstance(unknown, dict):
        keys = set()
        if isinstance(before, dict):
            keys.update(before)
        if isinstance(after, dict):
            keys.update(after)
        keys.update(unknown)
        for key in keys:
            next_path = f"{path}.{key}" if path else key
            collect(
                before.get(key) if isinstance(before, dict) else None,
                after.get(key) if isinstance(after, dict) else None,
                unknown.get(key),
                next_path,
                out,
            )
        return
    if isinstance(unknown, list):
        length = max(
            len(before) if isinstance(before, list) else 0,
            len(after) if isinstance(after, list) else 0,
            len(unknown),
        )
        for index in range(length):
            next_path = f"{path}[{index}]"
            collect(
                before[index] if isinstance(before, list) and index < len(before) else None,
                after[index] if isinstance(after, list) and index < len(after) else None,
                unknown[index] if index < len(unknown) else None,
                next_path,
                out,
            )
        return
    if isinstance(before, dict) and isinstance(after, dict):
        for key in set(before) | set(after):
            next_path = f"{path}.{key}" if path else key
            collect(before.get(key), after.get(key), None, next_path, out)
        return
    if isinstance(before, list) and isinstance(after, list):
        if len(before) != len(after):
            out.append((path, before, after))
            return
        for index, (left, right) in enumerate(zip(before, after)):
            collect(left, right, None, f"{path}[{index}]", out)
        return
    if before != after:
        out.append((path, before, after))

def ignored_drift(path, before, after):
    if path == "scaling" and default_scaling_block(before) and default_scaling_block(after):
        return True
    if path in IGNORED_SCALING and zero_or_unset(before) and zero_or_unset(after):
        return True
    return path in CLEARED_METADATA and after in (None, "")

changed = []
for resource in data.get("resource_changes") or []:
    actions = ((resource.get("change") or {}).get("actions")) or []
    if actions in (["no-op"], ["read"]):
        continue
    changed.append(resource)

image_changed = False
infra_changed = False
leftover_drift = False
if len(changed) != 1 or changed[0].get("address") != CLOUD_RUN:
    infra_changed = bool(changed)
else:
    change = changed[0].get("change") or {}
    if change.get("actions") != ["update"]:
        infra_changed = True
    else:
        diffs = []
        collect(change.get("before"), change.get("after"), change.get("after_unknown"), "", diffs)
        for path, before, after in diffs:
            if path == IMAGE_PATH and before != after:
                image_changed = True
                continue
            if ignored_drift(path, before, after):
                leftover_drift = True
                continue
            infra_changed = True

for output in (data.get("output_changes") or {}).values():
    actions = (output or {}).get("actions") or []
    if actions not in (["no-op"], ["read"], []):
        infra_changed = True

if image_changed and not infra_changed:
    print("> [!NOTE]")
    print("> **Image-only deploy.** No infrastructure changes besides the Cloud Run image.")
    if leftover_drift:
        print("> Other plan lines are leftover Cloud Run metadata, not infrastructure changes.")
elif not changed and not infra_changed:
    print("> [!NOTE]")
    print("> **No changes.** Nothing to apply.")
else:
    print("> [!WARNING]")
    print("> **Review the full plan.** This deploy changes more than the Cloud Run image.")
'
}

assert_plan_redacted() {
  local plan="${1:-}"
  local secret value
  if [ ! -f "$plan" ]; then
    echo "Plan summary $plan is missing." >&2
    exit 1
  fi
  for secret in \
    "${CLOUD_RUN_SERVICE}-session-secret" \
    "${CLOUD_RUN_SERVICE}-internal-sync-token" \
    "${CLOUD_RUN_SERVICE}-oidc-client-secret"
  do
    value="$(gcloud secrets versions access latest --secret="$secret" --project="$GCP_PROJECT_ID")"
    if [ -z "$value" ]; then
      echo "Secret $secret has an empty latest version." >&2
      exit 1
    fi
    if grep -F -q -- "$value" "$plan"; then
      echo "Published plan contains the value of $secret." >&2
      exit 1
    fi
  done
  local discord_secret="${CLOUD_RUN_SERVICE}-discord-client-secret"
  if value="$(gcloud secrets versions access latest --secret="$discord_secret" --project="$GCP_PROJECT_ID" 2>/dev/null)"; then
    if [ -z "$value" ]; then
      echo "Secret $discord_secret has an empty latest version." >&2
      exit 1
    fi
    if grep -F -q -- "$value" "$plan"; then
      echo "Published plan contains the value of $discord_secret." >&2
      exit 1
    fi
  fi
  local steam_secret="${CLOUD_RUN_SERVICE}-steam-web-api-key"
  if value="$(gcloud secrets versions access latest --secret="$steam_secret" --project="$GCP_PROJECT_ID" 2>/dev/null)"; then
    if [ -z "$value" ]; then
      echo "Secret $steam_secret has an empty latest version." >&2
      exit 1
    fi
    if grep -F -q -- "$value" "$plan"; then
      echo "Published plan contains the value of $steam_secret." >&2
      exit 1
    fi
  fi
  local igdb_secret="${CLOUD_RUN_SERVICE}-igdb-client-secret"
  if value="$(gcloud secrets versions access latest --secret="$igdb_secret" --project="$GCP_PROJECT_ID" 2>/dev/null)"; then
    if [ -z "$value" ]; then
      echo "Secret $igdb_secret has an empty latest version." >&2
      exit 1
    fi
    if grep -F -q -- "$value" "$plan"; then
      echo "Published plan contains the value of $igdb_secret." >&2
      exit 1
    fi
  fi
}

route_latest() {
  # A named-revision pin keeps later deploys on the old revision.
  gcloud run services update-traffic "$CLOUD_RUN_SERVICE" \
    --project="$GCP_PROJECT_ID" \
    --region="$GCP_REGION" \
    --to-latest
}

# 0 = exists, 1 = missing, 2 = describe failed for another reason.
cloud_run_presence() {
  local err
  if err="$(gcloud run services describe "$CLOUD_RUN_SERVICE" \
    --project="$GCP_PROJECT_ID" \
    --region="$GCP_REGION" 2>&1)"; then
    return 0
  fi
  if printf '%s\n' "$err" | grep -qiE 'cannot find service|NOT_FOUND'; then
    return 1
  fi
  printf '%s\n' "$err" >&2
  return 2
}

restore_cloud_run_scaling() {
  local presence=0
  cloud_run_presence || presence=$?
  if [[ "$presence" -eq 1 ]]; then
    return 0
  fi
  if [[ "$presence" -ne 0 ]]; then
    return 1
  fi
  gcloud run services update "$CLOUD_RUN_SERVICE" \
    --project="$GCP_PROJECT_ID" \
    --region="$GCP_REGION" \
    --scaling=auto
}

restore_cloud_run_scaling_with_retry() {
  local attempts="${DRAIN_RESTORE_ATTEMPTS:-5}"
  local sleep_s="${DRAIN_RESTORE_RETRY_SECONDS:-2}"
  local i
  for ((i = 1; i <= attempts; i++)); do
    if restore_cloud_run_scaling; then
      return 0
    fi
    if ((i < attempts)); then
      sleep "$sleep_s"
    fi
  done
  echo "Could not restore Cloud Run automatic scaling after ${attempts} attempts" >&2
  return 1
}

latest_log_timestamp() {
  local filter="$1" raw
  if ! raw="$(gcloud logging read "$filter" \
    --project="$GCP_PROJECT_ID" \
    --limit=1 \
    --order=desc \
    --freshness=30d \
    --format=json)"; then
    echo "Could not read Cloud Run logs" >&2
    return 1
  fi
  printf '%s' "$raw" | python3 -c '
import json, sys
raw = sys.stdin.read().strip() or "[]"
data = json.loads(raw)
print(data[0].get("timestamp", "") if data else "")
'
}

cloud_run_log_filter() {
  printf 'resource.type="cloud_run_revision" AND resource.labels.service_name="%s" AND resource.labels.location="%s" AND %s' \
    "$CLOUD_RUN_SERVICE" "$GCP_REGION" "$1"
}

utc_now_rfc3339() {
  python3 -c 'from datetime import datetime, timezone; print(datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z")'
}

utc_minutes_ago_rfc3339() {
  python3 -c 'from datetime import datetime, timedelta, timezone; print((datetime.now(timezone.utc) - timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%SZ"))'
}

# Prints the latest container instance count. Exit 2 = API failure, 3 = no metric points.
cloud_run_instance_count() {
  local token end start raw
  token="$(gcloud auth print-access-token)" || return 2
  end="$(utc_now_rfc3339)"
  start="$(utc_minutes_ago_rfc3339)"
  if ! raw="$(curl -sS -f -G \
    "https://monitoring.googleapis.com/v3/projects/${GCP_PROJECT_ID}/timeSeries" \
    --data-urlencode "filter=metric.type=\"run.googleapis.com/container/instance_count\" AND resource.labels.service_name=\"${CLOUD_RUN_SERVICE}\" AND resource.labels.location=\"${GCP_REGION}\"" \
    --data-urlencode "interval.startTime=${start}" \
    --data-urlencode "interval.endTime=${end}" \
    -H "Authorization: Bearer ${token}" \
    -H "Accept: application/json")"; then
    echo "Could not read Cloud Run instance_count metric" >&2
    return 2
  fi
  printf '%s' "$raw" | python3 -c '
import json, sys

data = json.load(sys.stdin)
series = data.get("timeSeries") or []
latest = None
for ts in series:
    points = ts.get("points") or []
    if not points:
        continue
    value = points[0].get("value") or {}
    raw = value.get("int64Value")
    if raw is None:
        raw = value.get("doubleValue")
    if raw is None:
        continue
    n = int(float(raw))
    latest = n if latest is None else max(latest, n)
if latest is None:
    sys.exit(3)
print(latest)
'
}

# 0 = shutdown seen, 1 = not yet, 2 = log read failed.
litestream_shutdown_since() {
  local since="$1" ts
  # Exclusive lower bound so a prior shut in the same second cannot count as this drain.
  ts="$(latest_log_timestamp "$(cloud_run_log_filter "timestamp>\"${since}\" AND textPayload:\"litestream shut down\"")")" || return 2
  [[ -n "$ts" ]]
}

wait_for_cloud_run_drain() {
  local started_at="$1"
  local timeout="${DRAIN_WAIT_SECONDS:-90}"
  local poll="${DRAIN_POLL_SECONDS:-2}"
  local grace="${DRAIN_IDLE_GRACE_SECONDS:-15}"
  # Consecutive zero/empty Monitoring samples after a writer was seen prove it is gone
  # even when Litestream never logs "shut down" (failed flush on an older image).
  # Do not use this streak to skip idle grace when no writer was observed.
  local zero_needed="${DRAIN_ZERO_POLLS:-3}"
  if (( zero_needed < 1 )); then
    zero_needed=1
  fi
  local deadline=$((SECONDS + timeout))
  local grace_at=$((SECONDS + grace))
  local shut_rc count_rc count saw_writer=0 zero_streak=0
  while (( SECONDS < deadline )); do
    shut_rc=0
    count_rc=0
    litestream_shutdown_since "$started_at" || shut_rc=$?
    if [[ "$shut_rc" -eq 2 ]]; then
      echo "Could not tell whether Cloud Run is still running" >&2
      return 1
    fi
    # Flush proved: the writer is gone. Do not wait on lagging Monitoring samples.
    if [[ "$shut_rc" -eq 0 ]]; then
      echo "Cloud Run drained after Litestream shutdown"
      return 0
    fi

    count="$(cloud_run_instance_count)" || count_rc=$?
    if [[ "$count_rc" -eq 2 ]]; then
      echo "Could not tell whether Cloud Run is still running" >&2
      return 1
    fi
    if [[ "$count_rc" -eq 0 && "$count" -gt 0 ]]; then
      saw_writer=1
      zero_streak=0
    elif [[ "$count_rc" -eq 0 && "$count" -eq 0 ]] || [[ "$count_rc" -eq 3 ]]; then
      zero_streak=$((zero_streak + 1))
    else
      zero_streak=0
    fi
    # Already idle: never saw a writer. Explicit 0 or empty series after grace is enough;
    # long-idle services often return no points, and requiring a 0 blocks safe applies.
    if (( SECONDS >= grace_at && saw_writer == 0 )); then
      if [[ "$count_rc" -eq 0 && "$count" -eq 0 ]] || [[ "$count_rc" -eq 3 ]]; then
        echo "Cloud Run already had no running instance"
        return 0
      fi
    fi
    # Writer gone: stable zeros beat a sticky saw_writer latch when flush was not logged.
    if (( saw_writer == 1 && zero_streak >= zero_needed )); then
      echo "Cloud Run drained after instance_count stayed 0 (Litestream shutdown not observed; last flush not proved)"
      return 0
    fi
    sleep "$poll"
  done
  echo "Timed out waiting for Litestream shutdown and no running Cloud Run instance" >&2
  return 1
}

ensure_drain_log_access() {
  local perms missing=()
  if ! perms="$(gcloud iam roles describe "${CLOUD_RUN_SERVICE}Deploy" \
    --project="$GCP_PROJECT_ID" \
    --format='value(includedPermissions)' 2>/dev/null)"; then
    return 0
  fi
  if ! printf '%s' "$perms" | grep -q 'logging.logEntries.list'; then
    missing+=(logging.logEntries.list)
  fi
  # gcloud logging read resolves log views; logEntries.list alone returns
  # "Permission denied for all log views".
  if ! printf '%s' "$perms" | grep -q 'logging.views.access'; then
    missing+=(logging.views.access)
  fi
  if ! printf '%s' "$perms" | grep -q 'monitoring.timeSeries.list'; then
    missing+=(monitoring.timeSeries.list)
  fi
  if [[ "${#missing[@]}" -eq 0 ]]; then
    return 0
  fi
  local joined
  joined="$(IFS=,; echo "${missing[*]}")"
  gcloud iam roles update "${CLOUD_RUN_SERVICE}Deploy" \
    --project="$GCP_PROJECT_ID" \
    --add-permissions="$joined" \
    --quiet
  # shortcut: custom-role grants can take a few seconds to apply; wait once after adding drain reads.
  sleep "${DRAIN_IAM_WAIT_SECONDS:-5}"
}

drain_cloud_run() {
  local started_at
  started_at="$(utc_now_rfc3339)"
  gcloud run services update "$CLOUD_RUN_SERVICE" \
    --project="$GCP_PROJECT_ID" \
    --region="$GCP_REGION" \
    --scaling=0
  if ! wait_for_cloud_run_drain "$started_at"; then
    restore_cloud_run_scaling
    return 1
  fi
}

restore_drain_on_exit() {
  restore_cloud_run_scaling || true
}

with_drain() {
  if [[ "$#" -lt 1 ]]; then
    echo "usage: $0 with-drain COMMAND [ARG...]" >&2
    return 1
  fi
  local presence=0 status=0
  cloud_run_presence || presence=$?
  if [[ "$presence" -eq 2 ]]; then
    echo "Could not describe Cloud Run; refusing to apply while a writer may still be alive." >&2
    return 1
  fi
  if [[ "$presence" -eq 1 ]]; then
    echo "Cloud Run service is missing; skip drain"
    "$@"
    return
  fi
  ensure_drain_log_access
  trap restore_drain_on_exit EXIT
  drain_cloud_run
  set +e
  "$@"
  status=$?
  set -e
  # Keep the EXIT trap until restore succeeds so a flaky gcloud cannot leave --scaling=0.
  if ! restore_cloud_run_scaling_with_retry; then
    return 1
  fi
  trap - EXIT
  return "$status"
}

deploy_revision() {
  local image="$1"
  # Clear any named-revision pin only after the old writer is gone.
  route_latest
  gcloud run services update "$CLOUD_RUN_SERVICE" \
    --project="$GCP_PROJECT_ID" \
    --region="$GCP_REGION" \
    --image="$image"
}

deploy_digest() {
  local digest image
  digest="$(normalize_digest "$1")"
  image="$(image_repo)@${digest}"
  with_drain deploy_revision "$image"
  verify_serving_digest "$digest"
}

cmd="${1:-}"
shift || true
case "$cmd" in
  image-repo) image_repo ;;
  require-wif) require_wif_vars ;;
  normalize-digest) normalize_digest "${1:-}" ;;
  discover-tofu-vars) discover_tofu_vars ;;
  serving-digest) serving_digest ;;
  serving-image) serving_image ;;
  verify-serving-digest) verify_serving_digest "${1:-}" ;;
  route-latest) route_latest ;;
  deploy-digest) deploy_digest "${1:-}" ;;
  with-drain) with_drain "$@" ;;
  assert-plan-redacted) assert_plan_redacted "${1:-}" ;;
  assert-plan-allowlist) assert_plan_allowlist "${1:-}" ;;
  summarize-plan) summarize_plan "${1:-}" ;;
  *)
    echo "usage: $0 {image-repo|require-wif|normalize-digest|discover-tofu-vars|serving-digest|serving-image|verify-serving-digest|route-latest|deploy-digest|with-drain|assert-plan-redacted|assert-plan-allowlist|summarize-plan}" >&2
    exit 1
    ;;
esac
