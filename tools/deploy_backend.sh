#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_DIR="$REPO_ROOT/backend"
AUDIT_SCRIPT="$REPO_ROOT/tools/audit_release_config.py"
MOBILE_ENV_DIR="$REPO_ROOT/apps/spotlight-rn"

usage() {
  cat <<'EOF'
Usage: tools/deploy_backend.sh [staging|production] [backend/.env.<environment>.secrets]

Canonical local entrypoint for backend VM deploys.

Examples:
  bash tools/deploy_backend.sh staging
  bash tools/deploy_backend.sh production backend/.env.production.secrets

For a deploy run directly on the Linux VM host, use backend/deploy.sh instead.
EOF
}

case "${1:-}" in
  -h|--help|help)
    usage
    exit 0
    ;;
esac

ENVIRONMENT="${1:-staging}"

case "$ENVIRONMENT" in
  staging|production)
    ;;
  *)
    usage >&2
    exit 1
    ;;
esac

# Production gate: deploys default to staging; production requires an explicit,
# per-invocation confirmation so nobody (human or agent) hits prod by accident.
if [ "$ENVIRONMENT" = "production" ] && [ "${SPOTLIGHT_PROD_CONFIRM:-}" != "yes" ]; then
  echo "" >&2
  echo "🛑 PRODUCTION deploy blocked." >&2
  echo "   This targets the box real App Store users are on." >&2
  echo "   If intentional, re-run with:" >&2
  echo "     SPOTLIGHT_PROD_CONFIRM=yes bash tools/deploy_backend.sh production" >&2
  exit 1
fi

default_secrets_file() {
  local environment="$1"
  local environment_upper
  environment_upper="$(printf '%s' "$environment" | tr '[:lower:]' '[:upper:]')"
  local environment_key="SPOTLIGHT_BACKEND_${environment_upper}_SECRETS_FILE"
  local environment_override="${!environment_key:-}"

  # Only env-scoped overrides (SPOTLIGHT_BACKEND_STAGING_SECRETS_FILE /
  # SPOTLIGHT_BACKEND_PRODUCTION_SECRETS_FILE) are honored. A generic
  # SPOTLIGHT_BACKEND_SECRETS_FILE var left in a shell once nearly shipped the
  # staging secrets file to production, so it is deliberately ignored here.
  if [ -n "$environment_override" ]; then
    printf '%s\n' "$environment_override"
    return
  fi
  printf '%s/.env.%s.secrets\n' "$BACKEND_DIR" "$environment"
}

default_instance() {
  local environment="$1"
  case "$environment" in
    staging)
      # Split 2026-07-10: staging is its own isolated box (no syncs, no
      # litestream, keyless Scrydex). Production = spotlight-backend-vm-small.
      printf '%s\n' "spotlight-backend-staging"
      ;;
    production)
      printf '%s\n' "spotlight-backend-vm-small"
      ;;
  esac
}

default_zone() {
  local environment="$1"
  case "$environment" in
    staging)
      # Staging box lives in -a (only zone with e2 capacity at 2026-07-10
      # provisioning; staging has no zone affinity — it talks to nothing).
      printf '%s\n' "us-central1-a"
      ;;
    production)
      # Production moved -b → -c 2026-07-07 (t2d stockouts in -b).
      printf '%s\n' "us-central1-c"
      ;;
  esac
}

resolve_target_value() {
  local environment="$1"
  local kind="$2"
  local environment_upper
  environment_upper="$(printf '%s' "$environment" | tr '[:lower:]' '[:upper:]')"
  local environment_key="SPOTLIGHT_VM_${environment_upper}_${kind}"
  local environment_override="${!environment_key:-}"

  # Only env-scoped overrides (SPOTLIGHT_VM_STAGING_* / SPOTLIGHT_VM_PRODUCTION_*)
  # are honored. Generic SPOTLIGHT_VM_INSTANCE/ZONE vars are deliberately ignored:
  # a stale generic var can silently retarget a deploy at the wrong box (the same
  # failure mode that once nearly shipped staging secrets to prod).
  if [ -n "$environment_override" ]; then
    printf '%s\n' "$environment_override"
    return
  fi

  case "$kind" in
    INSTANCE)
      default_instance "$environment"
      ;;
    ZONE)
      default_zone "$environment"
      ;;
    REMOTE_DIR)
      printf '%s\n' "~/spotlight"
      ;;
  esac
}

read_dotenv_value() {
  local file_path="$1"
  local key="$2"
  python3 - "$file_path" "$key" <<'PY'
from pathlib import Path
import sys

env_path = Path(sys.argv[1])
target = sys.argv[2]

if not env_path.exists():
    raise SystemExit(0)

for raw_line in env_path.read_text(encoding="utf-8").splitlines():
    line = raw_line.strip()
    if not line or line.startswith("#"):
        continue
    if line.startswith("export "):
        line = line[len("export "):].strip()
    if "=" not in line:
        continue
    key, value = line.split("=", 1)
    if key.strip() != target:
        continue
    value = value.strip()
    if value and len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
        value = value[1:-1]
    print(value, end="")
    break
PY
}

gcloud_cmd() {
  if [ -n "${GCLOUD_PROJECT:-}" ]; then
    gcloud --project "$GCLOUD_PROJECT" "$@"
  else
    gcloud "$@"
  fi
}

if ! command -v gcloud >/dev/null 2>&1; then
  echo "gcloud is required for local VM deploys." >&2
  exit 1
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 is required for local VM deploys." >&2
  exit 1
fi

SECRETS_FILE="${2:-$(default_secrets_file "$ENVIRONMENT")}"
if [ ! -f "$SECRETS_FILE" ]; then
  echo "Missing secrets file: $SECRETS_FILE" >&2
  echo "Create it from backend/.env.secrets.example, for example:" >&2
  echo "  cp backend/.env.secrets.example backend/.env.${ENVIRONMENT}.secrets" >&2
  exit 1
fi

INSTANCE="$(resolve_target_value "$ENVIRONMENT" "INSTANCE")"
ZONE="$(resolve_target_value "$ENVIRONMENT" "ZONE")"
REMOTE_DIR="$(resolve_target_value "$ENVIRONMENT" "REMOTE_DIR")"

if [ -z "$INSTANCE" ]; then
  echo "Missing VM instance for $ENVIRONMENT." >&2
  echo "Set SPOTLIGHT_VM_${ENVIRONMENT^^}_INSTANCE (the generic SPOTLIGHT_VM_INSTANCE is no longer honored)." >&2
  exit 1
fi

if [ -z "$ZONE" ]; then
  echo "Missing VM zone for $ENVIRONMENT." >&2
  echo "Set SPOTLIGHT_VM_${ENVIRONMENT^^}_ZONE (the generic SPOTLIGHT_VM_ZONE is no longer honored)." >&2
  exit 1
fi

GCLOUD_PROJECT="${SPOTLIGHT_GCLOUD_PROJECT:-$(gcloud config get-value core/project 2>/dev/null || true)}"
GCLOUD_PROJECT="$(printf '%s' "$GCLOUD_PROJECT" | tr -d '\n')"
if [ "$GCLOUD_PROJECT" = "(unset)" ]; then
  GCLOUD_PROJECT=""
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/spotlight-vm-deploy.XXXXXX")"
REMOTE_BUNDLE_PATH="/tmp/spotlight-${ENVIRONMENT}-backend-bundle-$$.tgz"
REMOTE_SECRET_PATH="/tmp/spotlight-${ENVIRONMENT}-backend-secrets-$$.env"

cleanup() {
  local exit_code="$1"
  rm -rf "$TMP_DIR"
  if [ -n "${INSTANCE:-}" ] && [ -n "${ZONE:-}" ]; then
    gcloud_cmd compute ssh "$INSTANCE" \
      --zone "$ZONE" \
      --command "rm -f $REMOTE_BUNDLE_PATH $REMOTE_SECRET_PATH" >/dev/null 2>&1 || true
  fi
  exit "$exit_code"
}
trap 'cleanup $?' EXIT

echo "Running local release config audit for $ENVIRONMENT..."
python3 "$AUDIT_SCRIPT" --environment "$ENVIRONMENT" --backend-secrets-file "$SECRETS_FILE"

BUNDLE_ROOT="$TMP_DIR/backend-root"
mkdir -p "$BUNDLE_ROOT/tools"

COPYFILE_DISABLE=1 tar -C "$BACKEND_DIR" \
  --exclude='./.venv' \
  --exclude='./.env' \
  --exclude='./.env*secrets*' \
  --exclude='./__pycache__' \
  --exclude='./data' \
  --exclude='./logs' \
  --exclude='./tests/__pycache__' \
  --exclude='./._*' \
  -cf - . | tar -C "$BUNDLE_ROOT" -xf -

COPYFILE_DISABLE=1 tar -C "$REPO_ROOT" \
  --exclude='./tools/__pycache__' \
  --exclude='./tools/.pytest_cache' \
  --exclude='./tools/._*' \
  -cf - tools | tar -C "$BUNDLE_ROOT" -xf -

cp "$AUDIT_SCRIPT" "$BUNDLE_ROOT/tools/audit_release_config.py"
if [ -f "$BACKEND_DIR/data/slab_set_aliases.json" ]; then
  mkdir -p "$BUNDLE_ROOT/data"
  cp "$BACKEND_DIR/data/slab_set_aliases.json" "$BUNDLE_ROOT/data/slab_set_aliases.json"
fi
# Hand-maintained "Coming up" dates (calendar_feed.py); optional at runtime.
if [ -f "$BACKEND_DIR/data/calendar_events.json" ]; then
  mkdir -p "$BUNDLE_ROOT/data"
  cp "$BACKEND_DIR/data/calendar_events.json" "$BUNDLE_ROOT/data/calendar_events.json"
fi
# Hand-maintained grader fee table (grading_analysis.py, mcp_server/grading_fees.py).
# Without it the Worth-grading analysis answers 204 for every card.
if [ -f "$BACKEND_DIR/data/grading_fees.json" ]; then
  mkdir -p "$BUNDLE_ROOT/data"
  cp "$BACKEND_DIR/data/grading_fees.json" "$BUNDLE_ROOT/data/grading_fees.json"
fi
# Spotlight's own shows (spotlight_events.py) + their flyer images; optional at runtime.
if [ -f "$BACKEND_DIR/data/spotlight_events.json" ]; then
  mkdir -p "$BUNDLE_ROOT/data"
  cp "$BACKEND_DIR/data/spotlight_events.json" "$BUNDLE_ROOT/data/spotlight_events.json"
fi
if [ -d "$BACKEND_DIR/data/spotlight_event_flyers" ]; then
  mkdir -p "$BUNDLE_ROOT/data/spotlight_event_flyers"
  cp -R "$BACKEND_DIR/data/spotlight_event_flyers/." "$BUNDLE_ROOT/data/spotlight_event_flyers/"
fi
if [ -d "$BACKEND_DIR/data/spotlight_event_maps" ]; then
  mkdir -p "$BUNDLE_ROOT/data/spotlight_event_maps"
  cp -R "$BACKEND_DIR/data/spotlight_event_maps/." "$BUNDLE_ROOT/data/spotlight_event_maps/"
fi
# --------------------------------------------------------------------------
# Rerank-pool / adapter embedding-space preflight guard.
#
# This script EXCLUDES ./data from the bundle (see the tar --exclude='./data'
# above), so it does NOT deploy the raw-visual adapter (.pt) or the reference
# visual index (.npz/manifest). Those are provisioned on the VM out-of-band.
# It DOES ship the small user-photo rerank pool. That asymmetry is the trap we
# guard against here: the stage-2 rerank compares query embeddings (produced by
# the VM's ACTIVE adapter) against the pool's stored embeddings (produced by
# whatever adapter the pool was BUILT against). If those two adapters differ,
# the embeddings live in different spaces and the boost is meaningless/harmful.
#
# We cannot see the VM's adapter from here, so we verify the locally-active
# adapter against the pool the deployed env actually loads, and we shout the
# out-of-band requirement so the operator confirms the VM adapter matches.
guard_rerank_pool() {
  if [ "${SPOTLIGHT_SKIP_RERANK_GUARD:-0}" = "1" ]; then
    echo "NOTE: rerank-pool guard skipped (SPOTLIGHT_SKIP_RERANK_GUARD=1)." >&2
    return 0
  fi

  echo
  echo "NOTE: this deploy does NOT ship the raw-visual adapter or reference index."
  echo "      (./data is excluded from the bundle.) Only code + the user-photo"
  echo "      rerank pool travel with this deploy. The VM's active adapter/index"
  echo "      must be updated out-of-band, and the shipped rerank pool MUST have"
  echo "      been built in that SAME adapter's embedding space."

  local active_meta="$BACKEND_DIR/data/visual-models/raw_visual_adapter_active_metadata.json"
  local env_file="$BACKEND_DIR/.env.$ENVIRONMENT"

  # The pool the deployed env actually loads (preferred), else any shipped pool.
  local pool_manifest=""
  if [ -f "$env_file" ]; then
    pool_manifest="$(read_dotenv_value "$env_file" "SPOTLIGHT_VISUAL_USER_PHOTO_RERANK_POOL_MANIFEST_PATH")"
  fi
  if [ -n "$pool_manifest" ]; then
    case "$pool_manifest" in
      /*) : ;;
      *) pool_manifest="$REPO_ROOT/$pool_manifest" ;;
    esac
  fi

  # Run the comparison in python3. Exit codes: 0 ok, 2 mismatch (hard abort),
  # 3 indeterminate (warn-only, fail-safe).
  local guard_out=""
  set +e
  guard_out="$(python3 - "$active_meta" "$pool_manifest" "$BACKEND_DIR" <<'PY'
import json, re, sys
from pathlib import Path

active_meta_path = Path(sys.argv[1])
configured_pool = sys.argv[2].strip()
backend_dir = Path(sys.argv[3])

def load(p):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8"))
    except Exception:
        return None

def version_token(s):
    # Pull an explicit adapter version token like "v010"/"v011" if present.
    if not s:
        return None
    m = re.search(r"v0*(\d+)", str(s))
    return f"v{int(m.group(1))}" if m else None

active = load(active_meta_path)
if not active:
    print("INDETERMINATE|local active adapter metadata missing or unreadable "
          f"at {active_meta_path}")
    sys.exit(3)

active_version = active.get("artifactVersion")
active_generated = active.get("generatedAt")
active_model = active.get("modelId")
active_dim = active.get("embeddingDim")
active_vtok = version_token(active_version)

# Resolve the pool manifest to guard. Prefer the env-configured pool; else fall
# back to the shipped active pool; else any shipped dated pool.
candidates = []
if configured_pool:
    candidates.append(Path(configured_pool))
vidx = backend_dir / "data" / "visual-index"
candidates.append(vidx / "visual_index_user_photos_rerank_pool_active_manifest.json")
for p in sorted(vidx.glob("visual_index_user_photos_rerank_pool_*_manifest.json")):
    candidates.append(p)

pool_path = next((c for c in candidates if c and c.exists()), None)
if pool_path is None:
    # No pool to ship -> nothing to guard. (The bundling step below is also a no-op.)
    print(f"OK|no rerank pool present to guard (active adapter {active_version})")
    sys.exit(0)

pool = load(pool_path)
if not pool:
    print(f"INDETERMINATE|rerank pool manifest unreadable at {pool_path}")
    sys.exit(3)

pool_version = pool.get("artifactVersion")
pool_generated = pool.get("generatedAt")
pool_model = pool.get("modelId")
pool_dim = pool.get("embeddingDimension") or pool.get("embeddingDim")
pool_ckpt = pool.get("adapterCheckpointPath")
pool_vtok = version_token(pool_version)

ctx = (f"active adapter={active_version} (built {active_generated}); "
       f"pool={pool_path.name} version={pool_version} (built {pool_generated}, "
       f"adapterCheckpointPath={pool_ckpt})")

# --- Hard mismatch: model / embedding-dim disagree (different encoder entirely).
if pool_model and active_model and pool_model != active_model:
    print(f"MISMATCH|pool modelId {pool_model!r} != active adapter modelId "
          f"{active_model!r}. {ctx}")
    sys.exit(2)
if pool_dim and active_dim and int(pool_dim) != int(active_dim):
    print(f"MISMATCH|pool embedding dim {pool_dim} != active adapter dim "
          f"{active_dim}. {ctx}")
    sys.exit(2)

# --- Hard mismatch: explicit, differing adapter-version tokens on both sides.
# Pools built against a specific adapter often carry that token (e.g. "...-v011").
# If both carry a token and they differ, the pool was built in another space.
if active_vtok and pool_vtok and active_vtok != pool_vtok:
    print(f"MISMATCH|pool adapter-version token {pool_vtok} != active adapter "
          f"token {active_vtok}. {ctx}")
    sys.exit(2)

# --- Hard mismatch: pool predates the active adapter swap. The pool's
# adapterCheckpointPath points at the rolling raw_visual_adapter_active.pt, so a
# pool built BEFORE the current adapter became active was necessarily built in a
# prior adapter's space.
def parse_ts(s):
    if not s:
        return None
    try:
        from datetime import datetime, timezone
        s2 = str(s).replace("Z", "+00:00")
        dt = datetime.fromisoformat(s2)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return None

a_ts = parse_ts(active_generated)
p_ts = parse_ts(pool_generated)
if a_ts and p_ts and p_ts < a_ts:
    print(f"MISMATCH|rerank pool was built ({pool_generated}) BEFORE the current "
          f"active adapter became active ({active_generated}), so it was built in "
          f"a prior adapter's embedding space. {ctx}")
    sys.exit(2)

# --- Could not positively confirm a match (e.g. no tokens, no timestamps).
if not ((active_vtok and pool_vtok) or (a_ts and p_ts)):
    print(f"INDETERMINATE|could not compare adapter versions (no version tokens "
          f"and no comparable build timestamps). {ctx}")
    sys.exit(3)

print(f"OK|rerank pool appears built in the active adapter's space. {ctx}")
sys.exit(0)
PY
)"
  local guard_rc=$?
  set -e

  local guard_kind="${guard_out%%|*}"
  local guard_msg="${guard_out#*|}"

  case "$guard_rc" in
    0)
      echo "Rerank-pool guard: OK. $guard_msg"
      ;;
    3)
      echo >&2
      echo "WARNING: rerank-pool guard could not verify adapter/pool match." >&2
      echo "         $guard_msg" >&2
      echo "         Proceeding (fail-safe). Manually confirm the shipped pool was" >&2
      echo "         built in the VM's active adapter space before relying on rerank." >&2
      echo "         Set SPOTLIGHT_SKIP_RERANK_GUARD=1 to silence this." >&2
      ;;
    2)
      echo >&2
      echo "ABORT: rerank-pool / adapter embedding-space MISMATCH detected." >&2
      echo "       $guard_msg" >&2
      echo >&2
      echo "       Shipping this pool would compare embeddings from two different" >&2
      echo "       adapters, producing meaningless or harmful stage-2 rerank boosts." >&2
      echo >&2
      echo "       Rebuild the pool in the active adapter's space, e.g.:" >&2
      echo "         python3 tools/build_user_photo_rerank_pool.py \\" >&2
      echo "           --adapter-checkpoint backend/data/visual-models/raw_visual_adapter_active.pt \\" >&2
      echo "           --output-dir backend/data/visual-index \\" >&2
      echo "           --artifact-version <new-pool-version>" >&2
      echo "       then point SPOTLIGHT_VISUAL_USER_PHOTO_RERANK_POOL_{NPZ,MANIFEST}_PATH" >&2
      echo "       in backend/.env.$ENVIRONMENT at the new pool and redeploy." >&2
      echo >&2
      echo "       If you are certain the pool matches the VM's active adapter," >&2
      echo "       re-run with SPOTLIGHT_SKIP_RERANK_GUARD=1 to override." >&2
      exit 1
      ;;
    *)
      echo >&2
      echo "WARNING: rerank-pool guard exited unexpectedly (rc=$guard_rc); proceeding." >&2
      echo "         ${guard_out:-<no output>}" >&2
      ;;
  esac
}

# --------------------------------------------------------------------------
# Read one value out of a JSON/text file ON THE VM. Returns empty on any
# failure (unreachable box, missing file) so a guard can distinguish
# "mismatch" from "could not check" and never blocks on a flaky tunnel.
remote_probe() {
  # $1 is a python program. It is base64'd so no layer of shell/ssh quoting can
  # mangle it — nested quotes through `gcloud ssh --command` silently produced
  # empty output, which reads as "could not check" rather than a real answer.
  local encoded
  encoded="$(printf '%s' "$1" | base64 | tr -d '\n')"
  gcloud_cmd compute ssh "$INSTANCE" --zone "$ZONE" --tunnel-through-iap \
    --command "echo $encoded | base64 -d | python3 -" 2>/dev/null \
    | tr -d "\r" | tail -1 || true
}

# --------------------------------------------------------------------------
# Adapter drift guard.
#
# ./data is excluded from the bundle, so the VM's adapter and reference index
# are provisioned out-of-band and NOTHING here reports when they fall behind.
# Production ran siglip2-384-v001 from June through two card shows while
# staging and local were on v003, and no deploy ever said a word — the drift
# only surfaced when the rerank guard tripped for an unrelated reason.
guard_adapter_drift() {
  if [ "${SPOTLIGHT_SKIP_ADAPTER_DRIFT_GUARD:-0}" = "1" ]; then
    echo "NOTE: adapter-drift guard skipped (SPOTLIGHT_SKIP_ADAPTER_DRIFT_GUARD=1)." >&2
    return 0
  fi

  local local_meta="$BACKEND_DIR/data/visual-models/raw_visual_adapter_active_metadata.json"
  [ -f "$local_meta" ] || return 0

  local local_version
  local_version="$(python3 -c "import json,sys;print(json.load(open(sys.argv[1])).get('artifactVersion') or '')" "$local_meta" 2>/dev/null || true)"
  [ -n "$local_version" ] || return 0

  local remote_version
  remote_version="$(remote_probe "
import json, os
p = os.path.expanduser('$REMOTE_DIR/data/visual-models/raw_visual_adapter_active_metadata.json')
try:
    print(json.load(open(p)).get('artifactVersion') or '')
except Exception:
    print('')
" || true)"

  if [ -z "$remote_version" ]; then
    echo "NOTE: could not read the VM's active adapter; skipping drift check." >&2
    return 0
  fi

  echo "Active adapter — local: $local_version | $INSTANCE: $remote_version"
  if [ "$local_version" = "$remote_version" ]; then
    return 0
  fi

  echo >&2
  echo "ABORT: adapter DRIFT — $INSTANCE is not running the adapter you validated." >&2
  echo "       local=$local_version  vm=$remote_version" >&2
  echo >&2
  echo "       Model artifacts never ride with a deploy (./data is excluded), so" >&2
  echo "       this gap persists silently until someone promotes them by hand:" >&2
  echo "         1. tools/reproject_visual_index_adapter.py  (compose the VM's OWN" >&2
  echo "            index into the new space — never copy a local index over it;" >&2
  echo "            the VM holds rows no local index has)" >&2
  echo "         2. copy the adapter + metadata + a rerank pool built in the SAME" >&2
  echo "            space, then redeploy to restart" >&2
  echo "       Back up *.pre-<version> first; that is the rollback." >&2
  echo >&2
  echo "       If the VM is deliberately staying on its adapter, re-run with" >&2
  echo "       SPOTLIGHT_SKIP_ADAPTER_DRIFT_GUARD=1." >&2
  exit 1
}

# --------------------------------------------------------------------------
# Art-crop label guard.
#
# Each non-Pokémon game has an art-crop file that names the adapter it was built
# with; the matcher skips the artwork check for a game whose file names another
# adapter. The 2026-12-16 swap left the old name on all four production files and
# nothing said so for 11 days.
guard_artcrop_labels() {
  if [ "${SPOTLIGHT_SKIP_ARTCROP_LABEL_GUARD:-0}" = "1" ]; then
    echo "NOTE: art-crop label guard skipped (SPOTLIGHT_SKIP_ARTCROP_LABEL_GUARD=1)." >&2
    return 0
  fi

  local checker="$REPO_ROOT/tools/check_artcrop_adapter_labels.py"
  local result
  # The VM's data dir travels as argv: remote_probe pipes the program to python3.
  result="$(remote_probe "import sys
sys.argv = ['check', '$REMOTE_DIR/data']
$(cat "$checker")" || true)"

  case "$result" in
    OK\|*)
      echo "Art-crop label guard: OK. ${result#*|}"
      ;;
    WARN\|*)
      echo "WARNING: art-crop label guard: ${result#*|}" >&2
      ;;
    MISMATCH\|*)
      echo >&2
      echo "ABORT: art-crop files on $INSTANCE do not match its live adapter, so the" >&2
      echo "       artwork check is OFF for those games." >&2
      echo "       ${result#*|}" >&2
      echo >&2
      echo "       Re-project each file with tools/reproject_visual_index_adapter.py" >&2
      echo "       (it writes the new label), or relabel it when the rows are proven" >&2
      echo "       to be in the live adapter's space already." >&2
      echo "       To deploy anyway: SPOTLIGHT_SKIP_ARTCROP_LABEL_GUARD=1." >&2
      exit 1
      ;;
    *)
      echo "NOTE: could not read the art-crop labels on the VM; skipping check." >&2
      ;;
  esac
}

# --------------------------------------------------------------------------
# TCGplayer history guard.
#
# Flipping RAW_MAIN_PRICE_SOURCE=tcgcsv changes every raw headline price to the
# TCGplayer lane, but the graphs and Top Trends read HISTORY cells. An
# environment with no TCGplayer history shows a TCGplayer price above a Scrydex
# graph until a month of daily syncs accrues. The history is a one-time replay
# per environment, so this only bites a fresh box — which is exactly when it is
# easiest to forget.
guard_tcgcsv_history() {
  if [ "${SPOTLIGHT_SKIP_TCGCSV_HISTORY_GUARD:-0}" = "1" ]; then
    echo "NOTE: TCGCSV history guard skipped (SPOTLIGHT_SKIP_TCGCSV_HISTORY_GUARD=1)." >&2
    return 0
  fi

  local env_file="$BACKEND_DIR/.env.$ENVIRONMENT"
  [ -f "$env_file" ] || return 0
  local source_value
  source_value="$(read_dotenv_value "$env_file" "RAW_MAIN_PRICE_SOURCE" 2>/dev/null || true)"
  [ "$source_value" = "tcgcsv" ] || return 0

  local min_days="${SPOTLIGHT_TCGCSV_MIN_HISTORY_DAYS:-25}"
  local days
  days="$(remote_probe "
import sqlite3, os
p = 'file:' + os.path.expanduser('$REMOTE_DIR/data/spotlight_scanner.sqlite') + '?mode=ro'
try:
    c = sqlite3.connect(p, uri=True)
    print(c.execute('SELECT COUNT(DISTINCT price_date) FROM card_price_history_daily WHERE main_raw_market_price IS NOT NULL').fetchone()[0])
except Exception:
    print('')
" || true)"

  if [ -z "$days" ]; then
    echo "NOTE: could not count TCGplayer history on the VM; skipping check." >&2
    return 0
  fi

  echo "TCGplayer history on $INSTANCE: $days day(s) (need >= $min_days)"
  if [ "$days" -ge "$min_days" ] 2>/dev/null; then
    return 0
  fi

  echo >&2
  echo "ABORT: RAW_MAIN_PRICE_SOURCE=tcgcsv but $INSTANCE has only $days day(s)" >&2
  echo "       of TCGplayer history. Cards would show a TCGplayer price above a" >&2
  echo "       Scrydex graph until ~30 days of daily syncs accrue." >&2
  echo >&2
  echo "       Replay the archives first (one-time per environment):" >&2
  echo "         python3 tools/extract_tcgcsv_archives.py --start <today-32> \\" >&2
  echo "             --end <yesterday> --out-dir ~/tcgcsv-history   # laptop, needs 7zz" >&2
  echo "         gcloud compute scp ~/tcgcsv-history/*.gz $INSTANCE:~/tcgcsv-history/ --zone $ZONE" >&2
  echo "         # on the VM, sourcing .vm-runtime.conf LAST (the env file stages a /tmp path):" >&2
  echo "         ./.venv/bin/python backfill_tcgcsv_history.py \\" >&2
  echo "             --database-path \$SPOTLIGHT_DATABASE_PATH --prices-dir ~/tcgcsv-history" >&2
  echo >&2
  echo "       To ship the code with the lane still dark, unset RAW_MAIN_PRICE_SOURCE." >&2
  echo "       To override anyway: SPOTLIGHT_SKIP_TCGCSV_HISTORY_GUARD=1." >&2
  exit 1
}

guard_rerank_pool
guard_adapter_drift
guard_artcrop_labels
guard_tcgcsv_history

# Preflight-only mode: run every guard against the real target and stop before
# anything is shipped. Lets you check whether a deploy WOULD be safe without
# restarting a box people are using.
if [ "${SPOTLIGHT_GUARDS_ONLY:-0}" = "1" ]; then
  echo
  echo "Preflight guards passed for $ENVIRONMENT ($INSTANCE). Nothing was deployed."
  exit 0
fi

# Ship the user-photo rerank pool with the bundle. It is small (~1MB) and changes
# as new confirmed scans accrue, so unlike the large reference index (provisioned
# on the VM separately and excluded above) it travels with each deploy. The remote
# extract is additive — it drops these files into data/visual-index without
# disturbing the index already on the VM.
if compgen -G "$BACKEND_DIR/data/visual-index/visual_index_user_photos_rerank_pool_*" > /dev/null; then
  mkdir -p "$BUNDLE_ROOT/data/visual-index"
  cp "$BACKEND_DIR"/data/visual-index/visual_index_user_photos_rerank_pool_* "$BUNDLE_ROOT/data/visual-index/"
fi

# Ship the placeholder card-back denylist (tiny) so the matcher excludes the
# card-back "attractor" entries on the VM. The matcher reads it from beside the
# active manifest (data/visual-index/placeholder_card_ids.json); additive extract
# drops it in without touching the reference index already provisioned there.
if [ -f "$BACKEND_DIR/data/visual-index/placeholder_card_ids.json" ]; then
  mkdir -p "$BUNDLE_ROOT/data/visual-index"
  cp "$BACKEND_DIR/data/visual-index/placeholder_card_ids.json" "$BUNDLE_ROOT/data/visual-index/"
fi

BUNDLE_ARCHIVE="$TMP_DIR/backend-bundle.tgz"
COPYFILE_DISABLE=1 tar --exclude='./._*' -C "$BUNDLE_ROOT" -czf "$BUNDLE_ARCHIVE" .

echo "Syncing backend bundle to $INSTANCE ($ZONE)..."
gcloud_cmd compute scp "$BUNDLE_ARCHIVE" "$INSTANCE:$REMOTE_BUNDLE_PATH" --zone "$ZONE" --tunnel-through-iap
gcloud_cmd compute scp "$SECRETS_FILE" "$INSTANCE:$REMOTE_SECRET_PATH" --zone "$ZONE" --tunnel-through-iap

# Staging: check search with the NEW code on the real catalog before it goes live;
# a check that passed last time and fails now blocks the deploy
# (backend/tools/search_eval_gate.sh). SEARCH_EVAL_SKIP=1 deploys anyway.
SEARCH_GATE_RAN=0
if [ "$ENVIRONMENT" = "staging" ] && [ "${SEARCH_EVAL_SKIP:-}" != "1" ]; then
  REMOTE_CANDIDATE_DIR="/tmp/spotlight-search-candidate-$$"
  REMOTE_GATE_COMMAND="rm -rf $REMOTE_CANDIDATE_DIR && mkdir -p $REMOTE_CANDIDATE_DIR && tar -C $REMOTE_CANDIDATE_DIR -xzf $REMOTE_BUNDLE_PATH && bash $REMOTE_CANDIDATE_DIR/tools/search_eval_gate.sh check $REMOTE_DIR $REMOTE_CANDIDATE_DIR; rc=\$?; rm -rf $REMOTE_CANDIDATE_DIR; exit \$rc"
  echo "Checking search on the VM before going live..."
  if gcloud_cmd compute ssh "$INSTANCE" --zone "$ZONE" --tunnel-through-iap --command "$REMOTE_GATE_COMMAND"; then
    SEARCH_GATE_RAN=1
  else
    gate_rc=$?
    if [ "$gate_rc" = 3 ]; then
      echo "Search got worse (list above). Fix it, or deploy anyway with SEARCH_EVAL_SKIP=1." >&2
      exit 1
    fi
    echo "Search check could not run (exit $gate_rc); continuing the deploy." >&2
  fi
fi

REMOTE_SETUP_COMMAND="mkdir -p $REMOTE_DIR && tar -C $REMOTE_DIR -xzf $REMOTE_BUNDLE_PATH && find $REMOTE_DIR -maxdepth 1 -name '._*' -delete"
echo "Extracting bundle on the VM..."
gcloud_cmd compute ssh "$INSTANCE" --zone "$ZONE" --tunnel-through-iap --command "$REMOTE_SETUP_COMMAND"

REMOTE_DEPLOY_COMMAND="cd $REMOTE_DIR && bash deploy.sh $ENVIRONMENT $REMOTE_SECRET_PATH"
echo "Running VM-local deploy..."
gcloud_cmd compute ssh "$INSTANCE" --zone "$ZONE" --tunnel-through-iap --command "$REMOTE_DEPLOY_COMMAND"

REMOTE_HEALTH_COMMAND="cd $REMOTE_DIR && bash run_vm_health_check.sh"
echo "Running post-deploy VM health check..."
gcloud_cmd compute ssh "$INSTANCE" --zone "$ZONE" --tunnel-through-iap --command "$REMOTE_HEALTH_COMMAND"

PUBLIC_BASE_URL="$(read_dotenv_value "$MOBILE_ENV_DIR/.env.$ENVIRONMENT" "EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL" 2>/dev/null || true)"
if [ -z "$PUBLIC_BASE_URL" ]; then
  # Staging has no app env file (its settings live in eas.json), which silently skipped these checks.
  # The same address the app is built with: some home networks block the sslip.io hosts.
  PUBLIC_BASE_URL="$(python3 -c '
import json, sys
profile = json.load(open(sys.argv[1]))["build"].get(sys.argv[2], {})
print(profile.get("env", {}).get("EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL", ""))
' "$MOBILE_ENV_DIR/eas.json" "$ENVIRONMENT" 2>/dev/null || true)"
fi
if [ -n "$PUBLIC_BASE_URL" ]; then
  echo "Running public health check against ${PUBLIC_BASE_URL%/}/api/v1/health..."
  # After a restart the service can take well over 20s to answer publicly
  # (e.g. SigLIP2 visual-model load + reverse-proxy warm-up). A single
  # short-timeout curl false-fails an otherwise-successful deploy, so poll with
  # a generous budget and only fail if it never comes up.
  PUBLIC_HEALTH_OK=0
  for attempt in $(seq 1 18); do
    if curl -fsS --max-time 15 "${PUBLIC_BASE_URL%/}/api/v1/health" >/dev/null 2>&1; then
      PUBLIC_HEALTH_OK=1
      [ "$attempt" -gt 1 ] && echo "  public health passed on attempt ${attempt}."
      break
    fi
    echo "  public health not ready yet (attempt ${attempt}/18); retrying in 10s..."
    sleep 10
  done
  if [ "$PUBLIC_HEALTH_OK" != "1" ]; then
    echo "Public health check never passed within the warm-up budget (~5m)." >&2
    exit 1
  fi

  # Health passes while pages crawl (2026-12-29: five minutes of timeouts after a green deploy),
  # so time a real search and a real card's prices through the warm-up.
  echo "Timing real pages through the warm-up..."
  if ! python3 "$REPO_ROOT/tools/check_live_pages.py" "${PUBLIC_BASE_URL%/}"; then
    echo "The new code IS live on $INSTANCE, but pages are slow or failing. Look before walking away." >&2
    exit 1
  fi
fi

if [ "$SEARCH_GATE_RAN" = "1" ]; then
  gcloud_cmd compute ssh "$INSTANCE" --zone "$ZONE" --tunnel-through-iap \
    --command "bash $REMOTE_DIR/tools/search_eval_gate.sh promote $REMOTE_DIR" || true
fi

echo
echo "Deploy finished."
echo "Environment: $ENVIRONMENT"
echo "Instance: $INSTANCE"
echo "Zone: $ZONE"
echo "Remote dir: $REMOTE_DIR"
