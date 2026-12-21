#!/usr/bin/env bash
# Update the production email allowlist from gitignored .env.allowed-emails.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CD_SCRIPT="$ROOT/.github/scripts/production-cd.sh"
TOFU_DIR="$ROOT/deploy/tofu"
ALLOWLIST_FILE="${ALLOWLIST_FILE:-$ROOT/.env.allowed-emails}"
PROJECT_ID="${GCP_PROJECT_ID:-vk-groop}"
REGION="${GCP_REGION:-europe-north1}"
SERVICE_NAME="${CLOUD_RUN_SERVICE:-groop}"

die() {
  echo "$1" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Install $1 and re-run."
}

# Canonicalize, diff, and format the same way production sign-in matches Users.
allowlist_tool() {
  python3 - "$@" <<'PY'
import sys

def canonical_email(email: str) -> str:
    email = email.strip().lower()
    if "@" not in email:
        return email
    local, _, domain = email.partition("@")
    if not local or not domain:
        return email
    if domain == "googlemail.com":
        domain = "gmail.com"
    if domain == "gmail.com":
        local = local.split("+", 1)[0].replace(".", "")
        if not local:
            return email
    return f"{local}@{domain}"

def looks_like_email(email: str) -> bool:
    local, sep, domain = email.partition("@")
    return bool(sep and local and domain and " " not in email and "," not in email)

def parse_file(path: str) -> list[str]:
    try:
        raw = open(path, encoding="utf-8").read()
    except OSError as exc:
        raise SystemExit(f"Cannot read {path}: {exc}") from exc
    out: list[str] = []
    seen: set[str] = set()
    for lineno, line in enumerate(raw.splitlines(), start=1):
        text = line.split("#", 1)[0].strip()
        if not text:
            continue
        for part in text.split(","):
            email = canonical_email(part)
            if not email:
                continue
            if not looks_like_email(email):
                raise SystemExit(f"{path}:{lineno}: not an email address: {part.strip()}")
            if email in seen:
                continue
            seen.add(email)
            out.append(email)
    if not out:
        raise SystemExit(f"{path} has no email addresses. Production sign-in stays closed only while the list is non-empty.")
    return out

def parse_csv(raw: str) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for part in raw.split(","):
        email = canonical_email(part)
        if not email or email in seen:
            continue
        seen.add(email)
        out.append(email)
    return out

def print_group(title: str, emails: list[str], prefix: str) -> None:
    print(f"{title}:")
    if not emails:
        print("  (none)")
        return
    for email in emails:
        print(f"  {prefix}{email}")

cmd = sys.argv[1]
if cmd == "format":
    print(",".join(parse_file(sys.argv[2])))
elif cmd == "diff":
    desired = parse_file(sys.argv[2])
    current = parse_csv(sys.argv[3] if len(sys.argv) > 3 else "")
    desired_set = set(desired)
    current_set = set(current)
    added = [email for email in desired if email not in current_set]
    removed = [email for email in current if email not in desired_set]
    print(f"Current production allowlist: {len(current)} address(es)")
    print(f"Desired allowlist: {len(desired)} address(es)")
    print()
    print_group("Added", added, "+ ")
    print()
    print_group("Removed", removed, "- ")
    if not added and not removed:
        print()
        print("No membership changes.")
    sys.exit(0 if added or removed else 2)
else:
    raise SystemExit("usage: allowlist_tool {format|diff} ...")
PY
}

cloud_run_has_env() {
  gcloud run services describe "$SERVICE_NAME" \
    --project="$PROJECT_ID" \
    --region="$REGION" \
    --format=json |
    python3 -c '
import json, sys
want = sys.argv[1]
data = json.load(sys.stdin)
containers = (
    data.get("spec", {}).get("template", {}).get("spec", {}).get("containers")
    or data.get("template", {}).get("containers")
    or []
)
if not containers:
    raise SystemExit(1)
for item in containers[0].get("env") or []:
    if item.get("name") == want:
        raise SystemExit(0)
raise SystemExit(1)
' "$1"
}

tofu_has_var() {
  grep -q "variable \"$1\"" "$TOFU_DIR/variables.tf"
}

load_live_vars() {
  local discovered line
  IMAGE="$(bash "$CD_SCRIPT" serving-image)"
  ENABLE_DISCORD="false"
  DISCORD_CLIENT_ID=""
  ENABLE_STEAM=""
  ENABLE_IGDB=""
  IGDB_CLIENT_ID=""
  ENABLE_PCGW=""
  PCGW_BOT_USER=""
  CURRENT_ALLOWLIST=""
  CURRENT_ALLOWLIST_SET=0
  discovered="$(bash "$CD_SCRIPT" discover-tofu-vars)" \
    || die "Could not read the live Cloud Run Tofu variables."
  while IFS= read -r line; do
    case "$line" in
      TF_VAR_oidc_client_id=*) OIDC_CLIENT_ID="${line#TF_VAR_oidc_client_id=}" ;;
      TF_VAR_public_base_url=*) PUBLIC_BASE_URL="${line#TF_VAR_public_base_url=}" ;;
      TF_VAR_enable_discord=*) ENABLE_DISCORD="${line#TF_VAR_enable_discord=}" ;;
      TF_VAR_discord_client_id=*) DISCORD_CLIENT_ID="${line#TF_VAR_discord_client_id=}" ;;
      TF_VAR_enable_steam=*) ENABLE_STEAM="${line#TF_VAR_enable_steam=}" ;;
      TF_VAR_enable_igdb=*) ENABLE_IGDB="${line#TF_VAR_enable_igdb=}" ;;
      TF_VAR_igdb_client_id=*) IGDB_CLIENT_ID="${line#TF_VAR_igdb_client_id=}" ;;
      TF_VAR_enable_pcgw=*) ENABLE_PCGW="${line#TF_VAR_enable_pcgw=}" ;;
      TF_VAR_pcgw_bot_user=*) PCGW_BOT_USER="${line#TF_VAR_pcgw_bot_user=}" ;;
      TF_VAR_email_allowlist=*)
        CURRENT_ALLOWLIST="${line#TF_VAR_email_allowlist=}"
        CURRENT_ALLOWLIST_SET=1
        ;;
    esac
  done <<< "$discovered"
  [[ -n "${IMAGE:-}" && -n "${OIDC_CLIENT_ID:-}" && -n "${PUBLIC_BASE_URL:-}" ]] \
    || die "Could not read the serving image, Google client ID, and public URL from Cloud Run."
}

cmd="${1:-apply}"
case "$cmd" in
  format)
    allowlist_tool format "${2:-$ALLOWLIST_FILE}"
    exit 0
    ;;
  diff)
    allowlist_tool diff "${2:-$ALLOWLIST_FILE}" "${3:-}"
    exit $?
    ;;
  apply) ;;
  *)
    die "usage: $0 [apply|format|diff]"
    ;;
esac

need_cmd gcloud
need_cmd tofu
need_cmd python3

if [[ ! -f "$ALLOWLIST_FILE" ]]; then
  die "Create $ALLOWLIST_FILE with one email per line, then re-run."
fi

DESIRED="$(allowlist_tool format "$ALLOWLIST_FILE")"

if ! gcloud run services describe "$SERVICE_NAME" --project="$PROJECT_ID" --region="$REGION" >/dev/null 2>&1; then
  die "Cloud Run ${SERVICE_NAME} is missing. Finish production bootstrap first."
fi
if cloud_run_has_env STEAM_WEB_API_KEY && ! tofu_has_var enable_steam; then
  die "Cloud Run currently mounts Steam, but this checkout's Tofu cannot keep Steam. Merge or rebase onto the Steam production Tofu first."
fi
if cloud_run_has_env IGDB_CLIENT_ID && ! tofu_has_var enable_igdb; then
  die "Cloud Run currently mounts IGDB, but this checkout's Tofu cannot keep IGDB. Merge or rebase onto the IGDB production Tofu first."
fi
if cloud_run_has_env PCGW_BOT_USER && ! tofu_has_var enable_pcgw; then
  die "Cloud Run currently mounts PCGamingWiki, but this checkout's Tofu cannot keep PCGamingWiki. Merge or rebase onto the PCGamingWiki production Tofu first."
fi

gcloud auth application-default print-access-token >/dev/null 2>&1 \
  || die "Application Default Credentials are missing. Run: gcloud auth application-default login"

load_live_vars
if [[ "$CURRENT_ALLOWLIST_SET" != "1" ]]; then
  CURRENT_ALLOWLIST="dr.horv@gmail.com"
fi

echo "Local file: $ALLOWLIST_FILE"
echo
set +e
allowlist_tool diff "$ALLOWLIST_FILE" "$CURRENT_ALLOWLIST"
diff_status=$?
set -e
if [[ "$diff_status" -eq 2 ]]; then
  echo
  echo "Production already matches this file. Nothing to apply."
  exit 0
fi
if [[ "$diff_status" -ne 0 ]]; then
  exit "$diff_status"
fi

echo
echo "Do not run this while a production CD apply is in progress."
tofu -chdir="$TOFU_DIR" init -input=false

vars=(
  -var="image=${IMAGE}"
  -var="oidc_client_id=${OIDC_CLIENT_ID}"
  -var="public_base_url=${PUBLIC_BASE_URL}"
  -var="enable_discord=${ENABLE_DISCORD}"
  -var="email_allowlist=${DESIRED}"
)
if [[ "$ENABLE_DISCORD" == "true" ]]; then
  vars+=(-var="discord_client_id=${DISCORD_CLIENT_ID}")
fi
if tofu_has_var enable_steam && [[ -n "$ENABLE_STEAM" ]]; then
  vars+=(-var="enable_steam=${ENABLE_STEAM}")
fi
if tofu_has_var enable_igdb && [[ -n "$ENABLE_IGDB" ]]; then
  vars+=(-var="enable_igdb=${ENABLE_IGDB}")
  if [[ "$ENABLE_IGDB" == "true" ]]; then
    vars+=(-var="igdb_client_id=${IGDB_CLIENT_ID}")
  fi
fi
if tofu_has_var enable_pcgw && [[ -n "$ENABLE_PCGW" ]]; then
  vars+=(-var="enable_pcgw=${ENABLE_PCGW}")
  if [[ "$ENABLE_PCGW" == "true" ]]; then
    vars+=(-var="pcgw_bot_user=${PCGW_BOT_USER}")
  fi
fi

PLAN_FILE="$(mktemp)"
trap 'rm -f "$PLAN_FILE"' EXIT
tofu -chdir="$TOFU_DIR" plan -input=false -out="$PLAN_FILE" "${vars[@]}"
read -r -p "Apply this Tofu plan? [y/N] " ans
[[ "$ans" == [yY] || "$ans" == [yY][eE][sS] ]] || die "Allowlist update cancelled."
bash "$CD_SCRIPT" with-drain tofu -chdir="$TOFU_DIR" apply -input=false -refresh=false "$PLAN_FILE"

LIVE="$(
  bash "$CD_SCRIPT" discover-tofu-vars |
    sed -n 's/^TF_VAR_email_allowlist=//p'
)"
set +e
allowlist_tool diff "$ALLOWLIST_FILE" "$LIVE" >/dev/null
live_diff=$?
set -e
[[ "$live_diff" -eq 2 ]] || die "Cloud Run EMAIL_ALLOWLIST does not match $ALLOWLIST_FILE after apply."

echo "Production allowlist updated."
echo "Sign in with an added address, and confirm a removed address can no longer sign in."
