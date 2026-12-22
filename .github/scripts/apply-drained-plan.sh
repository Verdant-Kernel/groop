#!/usr/bin/env bash
# Route traffic to latest and apply the saved Tofu plan after Cloud Run is drained.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
bash "$ROOT/.github/scripts/production-cd.sh" route-latest
tofu apply -input=false -lock-timeout=10m tfplan
