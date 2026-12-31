#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# ENVIRONMENT is a REQUIRED first argument. It used to default to staging; an
# implicit default means a forgotten argument silently picks an environment,
# which is exactly the class of mistake this deploy path must not allow.
if [ -z "${1:-}" ]; then
  echo "Usage: $0 <staging|production> [backend/.env.<environment>.secrets]" >&2
  echo "ENVIRONMENT is required (no default)." >&2
  exit 1
fi

ENVIRONMENT="$1"
SECRETS_FILE="${2:-$SCRIPT_DIR/.env.$ENVIRONMENT.secrets}"

case "$ENVIRONMENT" in
  staging|production)
    ;;
  *)
    echo "Usage: $0 <staging|production> [backend/.env.<environment>.secrets]" >&2
    exit 1
    ;;
esac

if [ "$(uname -s)" != "Linux" ]; then
  echo "backend/deploy_to_vm.sh configures the Linux VM host directly." >&2
  echo "From your local machine, use tools/deploy_vm_one_shot.sh instead." >&2
  exit 1
fi

ENV_FILE="$SCRIPT_DIR/.env.$ENVIRONMENT"
if [ ! -f "$ENV_FILE" ]; then
  echo "Missing env file: $ENV_FILE" >&2
  exit 1
fi

if [ ! -f "$SECRETS_FILE" ]; then
  echo "Missing secrets file: $SECRETS_FILE" >&2
  exit 1
fi

SECRETS_FILE="$(cd "$(dirname "$SECRETS_FILE")" && pwd)/$(basename "$SECRETS_FILE")"

# Cross-environment secrets guard: the secrets file must belong to the SAME
# Supabase project as the selected env file. A wrong secrets file here would
# persist as .env.$ENVIRONMENT.secrets below and point this box at the other
# environment's Supabase project. Verify BEFORE anything is copied.
echo "Verifying secrets file Supabase project matches $ENV_FILE..."
python3 - "$SECRETS_FILE" "$ENV_FILE" <<'PY'
import re
import sys
from pathlib import Path

def read_dotenv(path):
    values = {}
    for raw_line in Path(path).read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export "):].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.strip()
        if value and len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        values[key.strip()] = value
    return values

def project_ref(url):
    match = re.match(r"https?://([a-z0-9-]+)\.supabase\.", str(url or "").strip())
    return match.group(1) if match else ""

secrets_path, env_path = sys.argv[1], sys.argv[2]
secrets_values = read_dotenv(secrets_path)
env_values = read_dotenv(env_path)

secrets_ref = project_ref(secrets_values.get("SUPABASE_URL")) or project_ref(
    secrets_values.get("SUPABASE_JWKS_URL")
)
env_ref = project_ref(env_values.get("SUPABASE_URL"))

if not env_ref:
    print(f"Could not read a Supabase project ref from SUPABASE_URL in {env_path}.", file=sys.stderr)
    sys.exit(1)
if not secrets_ref:
    print(
        f"Could not read a Supabase project ref from SUPABASE_URL/SUPABASE_JWKS_URL in {secrets_path}.",
        file=sys.stderr,
    )
    sys.exit(1)
if secrets_ref != env_ref:
    print(
        f"Supabase project mismatch: secrets file {secrets_path} targets project "
        f"'{secrets_ref}' but {env_path} targets '{env_ref}'.",
        file=sys.stderr,
    )
    print(
        "Refusing to deploy: this would point the box at the WRONG Supabase project.",
        file=sys.stderr,
    )
    sys.exit(1)
PY

PERSISTED_SECRETS_FILE="$SCRIPT_DIR/.env.$ENVIRONMENT.secrets"
if [ "$SECRETS_FILE" != "$PERSISTED_SECRETS_FILE" ]; then
  cp "$SECRETS_FILE" "$PERSISTED_SECRETS_FILE"
  chmod 600 "$PERSISTED_SECRETS_FILE"
  SECRETS_FILE="$PERSISTED_SECRETS_FILE"
else
  chmod 600 "$SECRETS_FILE"
fi

AUDIT_SCRIPT=""
for candidate in \
  "$REPO_ROOT/tools/audit_release_config.py" \
  "$SCRIPT_DIR/tools/audit_release_config.py"
do
  if [ -f "$candidate" ]; then
    AUDIT_SCRIPT="$candidate"
    break
  fi
done

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 is required on the VM." >&2
  exit 1
fi

if [ -f "$AUDIT_SCRIPT" ]; then
  echo "Running hosted backend config audit..."
  python3 "$AUDIT_SCRIPT" \
    --environment "$ENVIRONMENT" \
    --backend-secrets-file "$SECRETS_FILE" \
    --skip-mobile
fi

if ! command -v crontab >/dev/null 2>&1; then
  echo "crontab is required on the VM." >&2
  exit 1
fi

if ! command -v flock >/dev/null 2>&1; then
  echo "flock is required on the VM." >&2
  echo "On Ubuntu/Debian install util-linux." >&2
  exit 1
fi

if ! command -v systemctl >/dev/null 2>&1; then
  echo "systemctl is required on the VM." >&2
  exit 1
fi

read_dotenv_value() {
  local file_path="$1"
  local key="$2"
  python3 - "$file_path" "$key" <<'PY'
from pathlib import Path
import sys

env_path = Path(sys.argv[1])
target = sys.argv[2]

for raw_line in env_path.read_text().splitlines():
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

read_first_dotenv_value() {
  local key="$1"
  shift
  local candidate_file=""
  local value=""

  for candidate_file in "$@"; do
    if [ -z "$candidate_file" ] || [ ! -f "$candidate_file" ]; then
      continue
    fi
    value="$(read_dotenv_value "$candidate_file" "$key")"
    if [ -n "$value" ]; then
      printf '%s' "$value"
      return
    fi
  done
}

env_flag_enabled() {
  local raw_value="${1:-}"
  case "${raw_value,,}" in
    1|true|yes|on)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

normalize_vm_repo_path() {
  local raw_path="${1:-}"
  if [ -z "$raw_path" ]; then
    printf '%s' ""
    return
  fi

  if [[ "$raw_path" = /* ]]; then
    printf '%s' "$raw_path"
    return
  fi

  if [ -e "$SCRIPT_DIR/$raw_path" ]; then
    printf '%s' "$SCRIPT_DIR/$raw_path"
    return
  fi

  if [[ "$raw_path" == backend/* ]]; then
    local stripped_path="${raw_path#backend/}"
    if [ -e "$SCRIPT_DIR/$stripped_path" ]; then
      printf '%s' "$SCRIPT_DIR/$stripped_path"
      return
    fi
  fi

  printf '%s' "$raw_path"
}

stage_runtime_data_file() {
  local relative_target_path="$1"
  shift

  local target_path="$DATA_DIR/$relative_target_path"
  local source_path=""
  local candidate_path=""

  mkdir -p "$(dirname "$target_path")"

  for candidate_path in "$@"; do
    if [ -n "$candidate_path" ] && [ -f "$candidate_path" ]; then
      source_path="$candidate_path"
      break
    fi
  done

  if [ -z "$source_path" ]; then
    if [ -f "$target_path" ]; then
      return
    fi
    echo "Missing required runtime data file: $relative_target_path" >&2
    echo "Checked candidate paths:" >&2
    for candidate_path in "$@"; do
      if [ -n "$candidate_path" ]; then
        echo "  $candidate_path" >&2
      fi
    done
    exit 1
  fi

  if [ "$source_path" != "$target_path" ]; then
    cp "$source_path" "$target_path"
  fi
}

# Split 2026-07-10: only PRODUCTION talks to Scrydex. Staging is keyless by
# design (data arrives via litestream restore from prod), so Scrydex keys are
# required on production and FORBIDDEN on staging.
if [ "$ENVIRONMENT" = "production" ]; then
  REQUIRED_ENV_KEYS=(
    SCRYDEX_API_KEY
    SCRYDEX_TEAM_ID
  )
  for key in "${REQUIRED_ENV_KEYS[@]}"; do
    value="$(read_dotenv_value "$SECRETS_FILE" "$key")"
    if [ -z "$value" ]; then
      echo "Missing required value in $SECRETS_FILE: $key" >&2
      exit 1
    fi
  done
else
  for key in SCRYDEX_API_KEY; do
    value="$(read_dotenv_value "$SECRETS_FILE" "$key")"
    if [ -n "$value" ]; then
      echo "$key must NOT be set in $SECRETS_FILE for staging (keyless by design)." >&2
      exit 1
    fi
  done
fi

EBAY_BROWSE_ENABLED_VALUE="$(read_first_dotenv_value "SPOTLIGHT_EBAY_BROWSE_ENABLED" "$ENV_FILE" "$SECRETS_FILE")"
if env_flag_enabled "$EBAY_BROWSE_ENABLED_VALUE"; then
  for key in EBAY_CLIENT_ID EBAY_CLIENT_SECRET; do
    value="$(read_first_dotenv_value "$key" "$SECRETS_FILE" "$ENV_FILE")"
    if [ -z "$value" ]; then
      echo "eBay Browse is enabled, but $key is missing from $SECRETS_FILE or $ENV_FILE." >&2
      exit 1
    fi
  done
fi

VENV_DIR="$SCRIPT_DIR/.venv"
LOG_DIR="$SCRIPT_DIR/logs"
DATA_DIR="$SCRIPT_DIR/data"
DATABASE_PATH="$DATA_DIR/spotlight_scanner.sqlite"
RUNTIME_CONFIG_FILE="$SCRIPT_DIR/.vm-runtime.conf"
FLOCK_BIN="$(command -v flock)"
SYNC_LOCK_FILE="$DATA_DIR/scrydex-sync.lock"
TCGCSV_SYNC_LOCK_FILE="$DATA_DIR/tcgcsv-sync.lock"
SOCIAL_MODERATION_LOCK_FILE="$DATA_DIR/social-moderation.lock"
DEAL_SCAN_LOCK_FILE="$DATA_DIR/deal-scan.lock"
SYNC_LOG_FILE="$LOG_DIR/scrydex_sync.log"
TCGCSV_SYNC_LOG_FILE="$LOG_DIR/tcgcsv_sync.log"
HEALTH_MONITOR_LOG_FILE="$LOG_DIR/health_monitor.log"
RESOURCE_MONITOR_LOG_FILE="$LOG_DIR/resource_monitor.log"
SOCIAL_MODERATION_LOG_FILE="$LOG_DIR/social_moderation.log"
POST_MEDIA_PURGE_LOG_FILE="$LOG_DIR/post_media_purge.log"
DEAL_SCAN_LOG_FILE="$LOG_DIR/deal_scan.log"
META_PULSE_LOG_FILE="$LOG_DIR/meta_pulse.log"
HOT_CARDS_LOG_FILE="$LOG_DIR/hot_cards.log"
SET_SPOTLIGHT_LOG_FILE="$LOG_DIR/set_spotlight.log"
NEWS_FEED_LOG_FILE="$LOG_DIR/news_feed.log"
SIMILAR_CARDS_LOG_FILE="$LOG_DIR/similar_cards.log"
FOR_YOU_LOG_FILE="$LOG_DIR/for_you.log"
GRADING_CANDIDATES_LOG_FILE="$LOG_DIR/grading_candidates.log"
MARKET_ALERTS_LOG_FILE="$LOG_DIR/market_alerts.log"
BOOTH_RECAPS_LOG_FILE="$LOG_DIR/booth_recaps.log"
TORCH_CPU_INDEX_URL="${SPOTLIGHT_VM_TORCH_INDEX_URL:-https://download.pytorch.org/whl/cpu}"
TORCH_PACKAGE_SPEC="${SPOTLIGHT_VM_TORCH_PACKAGE_SPEC:-torch==2.11.0+cpu}"
# Heavy price syncs run at 1-3:30 AM PT: outside card-show hours in every US
# timezone (the 10/24 Hawaii show lost scans to the 1:35 PM PT TCGCSV write).
SYNC_CRON_SCHEDULE="${SPOTLIGHT_VM_SYNC_CRON:-0 3 * * *}"
SYNC_CRON_TIMEZONE="${SPOTLIGHT_VM_SYNC_CRON_TZ:-America/Los_Angeles}"
# TCGCSV main-lane price sync — 1:05 AM PT, finishing before the 3 AM Scrydex
# sync. The previous day's ~13:05 PT publish is long done, and prices are
# labeled with that publish date (not the run date). 1:35-2:35 are catch-ups for
# a failed crawl; the last-updated guard makes extra attempts one-request no-ops.
TCGCSV_SYNC_CRON_SCHEDULE="${SPOTLIGHT_VM_TCGCSV_SYNC_CRON:-5,35 1,2 * * *}"
BACKEND_HOST="${SPOTLIGHT_VM_BACKEND_HOST:-127.0.0.1}"
PUBLIC_BASE_URL="${SPOTLIGHT_VM_PUBLIC_BASE_URL:-}"
# Public hostnames Caddy answers on (see install_caddyfile below). Unset primary
# = leave /etc/caddy/Caddyfile alone, which is how every box was run before.
PUBLIC_HOST="$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_PUBLIC_HOST")"
PUBLIC_HOST_ALIASES="$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_PUBLIC_HOST_ALIASES")"
CADDY_MCP_ROUTES="$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_CADDY_MCP_ROUTES")"
CADDY_MCP_ROUTES="${CADDY_MCP_ROUTES:-auto}"
PUBLIC_HOSTS=""
if [ -n "$PUBLIC_HOST" ]; then
  # Validates every name up front so a typo fails the deploy before anything changes.
  PUBLIC_HOSTS="$(python3 "$SCRIPT_DIR/vm_caddyfile.py" --primary-host "$PUBLIC_HOST" --aliases "$PUBLIC_HOST_ALIASES" --print-hosts)"
fi
HEALTH_CRON_SCHEDULE="${SPOTLIGHT_VM_HEALTH_CRON:-*/5 * * * *}"
RESOURCE_CRON_SCHEDULE="${SPOTLIGHT_VM_RESOURCE_CRON:-*/15 * * * *}"
MODERATION_CRON_SCHEDULE="${SPOTLIGHT_VM_MODERATION_CRON:-*/2 * * * *}"
# Watchlist deal scan — four times a day (~6h apart) at :50 PT, evaluated by
# the wrapper (vixie cron has no CRON_TZ). The minute and the hour list are both collision avoidance
# against the price syncs, because a scan reads the same price tables the syncs
# are rewriting:
#   :50 is the midpoint of the only clear half-hour in a TCGCSV hour — its
#   attempts start at :05 and :35, so :50 is 15 min clear of the :35 attempt and
#   45 min clear of the heavy :05 crawl, and still 15 min ahead of the next
#   hour's :05.
#   18-19h PT are skipped for the same reason the TCGCSV schedule above skips
#   them: the 18:00 Scrydex sync runs long (catalog + a visual-index refresh
#   allowed up to 15 min + a portfolio prewarm), so every minute of those two
#   hours is inside its write window.
DEAL_SCAN_CRON_SCHEDULE="${SPOTLIGHT_VM_DEAL_SCAN_CRON:-50 2,8,14,21 * * *}"
VISUAL_INDEX_NPZ_PATH="$(normalize_vm_repo_path "$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_VISUAL_INDEX_NPZ_PATH")")"
VISUAL_INDEX_MANIFEST_PATH="$(normalize_vm_repo_path "$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_VISUAL_INDEX_MANIFEST_PATH")")"
VISUAL_ADAPTER_CHECKPOINT_PATH="$(normalize_vm_repo_path "$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_VISUAL_ADAPTER_CHECKPOINT_PATH")")"
VISUAL_ADAPTER_METADATA_PATH="$(normalize_vm_repo_path "$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_VISUAL_ADAPTER_METADATA_PATH")")"
# User-photo rerank pool: normalize to an absolute VM path like the index/adapter
# above. Without this the pool path stays repo-relative ("backend/data/...") and
# mis-resolves on the flat VM layout (repo_root=$HOME -> $HOME/backend/data), so
# the rerank pool silently never loads. Empty values are skipped by write_runtime_override.
VISUAL_USER_PHOTO_RERANK_POOL_NPZ_PATH="$(normalize_vm_repo_path "$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_VISUAL_USER_PHOTO_RERANK_POOL_NPZ_PATH")")"
VISUAL_USER_PHOTO_RERANK_POOL_MANIFEST_PATH="$(normalize_vm_repo_path "$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_VISUAL_USER_PHOTO_RERANK_POOL_MANIFEST_PATH")")"
SCAN_ARTIFACTS_STORAGE="$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_SCAN_ARTIFACTS_STORAGE")"
SCAN_ARTIFACTS_GCS_BUCKET="$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_SCAN_ARTIFACTS_GCS_BUCKET")"
SCAN_ARTIFACTS_ROOT="$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_SCAN_ARTIFACTS_ROOT")"
SCAN_ARTIFACT_UPLOADS_ENABLED="$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_SCAN_ARTIFACT_UPLOADS_ENABLED")"
SERVICE_NAME="spotlight-backend.service"
SERVICE_PATH="/etc/systemd/system/$SERVICE_NAME"
SERVICE_USER="$(id -un)"

if [ -z "$SYNC_CRON_SCHEDULE" ] || [[ "$SYNC_CRON_SCHEDULE" == *$'\n'* ]]; then
  echo "SPOTLIGHT_VM_SYNC_CRON must be a single non-empty cron schedule line." >&2
  exit 1
fi

if [ -z "$SYNC_CRON_TIMEZONE" ] || [[ "$SYNC_CRON_TIMEZONE" == *$'\n'* ]]; then
  echo "SPOTLIGHT_VM_SYNC_CRON_TZ must be a single non-empty timezone name." >&2
  exit 1
fi

if [ -z "$BACKEND_HOST" ] || [[ "$BACKEND_HOST" == *$'\n'* ]]; then
  echo "SPOTLIGHT_VM_BACKEND_HOST must be a single non-empty host value." >&2
  exit 1
fi

if [[ "$PUBLIC_BASE_URL" == *$'\n'* ]]; then
  echo "SPOTLIGHT_VM_PUBLIC_BASE_URL must be a single-line URL." >&2
  exit 1
fi

for schedule_var in SYNC_CRON_SCHEDULE TCGCSV_SYNC_CRON_SCHEDULE HEALTH_CRON_SCHEDULE RESOURCE_CRON_SCHEDULE MODERATION_CRON_SCHEDULE DEAL_SCAN_CRON_SCHEDULE; do
  schedule_value="${!schedule_var}"
  if [ -z "$schedule_value" ] || [[ "$schedule_value" == *$'\n'* ]]; then
    echo "$schedule_var must be a single non-empty cron schedule line." >&2
    exit 1
  fi
done

if [ -n "$SCAN_ARTIFACTS_GCS_BUCKET" ] && [ -z "$SCAN_ARTIFACTS_STORAGE" ]; then
  SCAN_ARTIFACTS_STORAGE="gcs"
fi

if [ "$SCAN_ARTIFACTS_STORAGE" = "gcs" ] && [ -z "$SCAN_ARTIFACTS_GCS_BUCKET" ]; then
  echo "SPOTLIGHT_SCAN_ARTIFACTS_GCS_BUCKET is required when SPOTLIGHT_SCAN_ARTIFACTS_STORAGE=gcs" >&2
  exit 1
fi

mkdir -p "$LOG_DIR" "$DATA_DIR"

stage_runtime_data_file \
  "slab_set_aliases.json" \
  "$SCRIPT_DIR/data/slab_set_aliases.json" \
  "$SCRIPT_DIR/backend/data/slab_set_aliases.json" \
  "$REPO_ROOT/backend/data/slab_set_aliases.json"

python3 -m venv "$VENV_DIR"
"$VENV_DIR/bin/python" -m pip install --upgrade pip setuptools wheel
"$VENV_DIR/bin/python" -m pip install --no-cache-dir --index-url "$TORCH_CPU_INDEX_URL" "$TORCH_PACKAGE_SPEC"
"$VENV_DIR/bin/python" -m pip install --no-cache-dir -r "$SCRIPT_DIR/requirements.vm.txt"

cat > "$RUNTIME_CONFIG_FILE" <<EOF
SPOTLIGHT_DEPLOY_ENVIRONMENT=$ENVIRONMENT
SPOTLIGHT_RUNTIME_ENV_FILE=$ENV_FILE
SPOTLIGHT_SECRETS_FILE=$SECRETS_FILE
SPOTLIGHT_VM_PYTHON=$VENV_DIR/bin/python
SPOTLIGHT_DATABASE_PATH=$DATABASE_PATH
SPOTLIGHT_HOST=$BACKEND_HOST
SPOTLIGHT_PORT=8788
SPOTLIGHT_PUBLIC_BASE_URL=$PUBLIC_BASE_URL
EOF

write_runtime_override() {
  local env_key="$1"
  local env_value="${2:-}"
  if [ -n "$env_value" ]; then
    printf '%s=%q\n' "$env_key" "$env_value" >> "$RUNTIME_CONFIG_FILE"
  fi
}

write_runtime_override "SPOTLIGHT_VISUAL_INDEX_NPZ_PATH" "$VISUAL_INDEX_NPZ_PATH"
write_runtime_override "SPOTLIGHT_VISUAL_INDEX_MANIFEST_PATH" "$VISUAL_INDEX_MANIFEST_PATH"
write_runtime_override "SPOTLIGHT_VISUAL_ADAPTER_CHECKPOINT_PATH" "$VISUAL_ADAPTER_CHECKPOINT_PATH"
write_runtime_override "SPOTLIGHT_VISUAL_ADAPTER_METADATA_PATH" "$VISUAL_ADAPTER_METADATA_PATH"
write_runtime_override "SPOTLIGHT_VISUAL_USER_PHOTO_RERANK_POOL_NPZ_PATH" "$VISUAL_USER_PHOTO_RERANK_POOL_NPZ_PATH"
write_runtime_override "SPOTLIGHT_VISUAL_USER_PHOTO_RERANK_POOL_MANIFEST_PATH" "$VISUAL_USER_PHOTO_RERANK_POOL_MANIFEST_PATH"

# PER-GAME VISUAL INDEXES, normalized the same way Pokemon's are.
#
# Without an override the matcher builds the path itself, from a repo root that
# is NOT where the data lives on a VM — it resolved
# /home/stephenchan/backend/data/visual-index, while the deploy puts the files
# under ~/spotlight/data/visual-index. Pokemon never hit that because its paths
# come from the env and go through normalize_vm_repo_path; the per-game lanes
# had no env entry to normalize, so every non-Pokemon game reported
# "missing_artifacts" on a box where the artifacts were present and correct
# (production, 2026-09-12 — a Lorcana scan answered "Visual-only resolver could
# not run").
for game_env_suffix in LORCANA ONEPIECE GUNDAM RIFTBOUND; do
  for path_kind in NPZ MANIFEST; do
    game_path_key="SPOTLIGHT_VISUAL_INDEX_${path_kind}_PATH_${game_env_suffix}"
    game_path_value="$(normalize_vm_repo_path "$(read_dotenv_value "$ENV_FILE" "$game_path_key")")"
    if [ -n "$game_path_value" ]; then
      write_runtime_override "$game_path_key" "$game_path_value"
    fi
  done
done
write_runtime_override "SPOTLIGHT_SCAN_ARTIFACT_UPLOADS_ENABLED" "$SCAN_ARTIFACT_UPLOADS_ENABLED"
write_runtime_override "SPOTLIGHT_SCAN_ARTIFACTS_STORAGE" "$SCAN_ARTIFACTS_STORAGE"
write_runtime_override "SPOTLIGHT_SCAN_ARTIFACTS_GCS_BUCKET" "$SCAN_ARTIFACTS_GCS_BUCKET"
write_runtime_override "SPOTLIGHT_SCAN_ARTIFACTS_ROOT" "$SCAN_ARTIFACTS_ROOT"
write_runtime_override "SPOTLIGHT_VM_SYNC_CRON" "$SYNC_CRON_SCHEDULE"
write_runtime_override "SPOTLIGHT_VM_SYNC_CRON_TZ" "$SYNC_CRON_TIMEZONE"
write_runtime_override "SPOTLIGHT_SYNC_LOCK_FILE" "$SYNC_LOCK_FILE"
write_runtime_override "SPOTLIGHT_SYNC_LOG_FILE" "$SYNC_LOG_FILE"
write_runtime_override "SPOTLIGHT_VM_TCGCSV_SYNC_CRON" "$TCGCSV_SYNC_CRON_SCHEDULE"
write_runtime_override "SPOTLIGHT_TCGCSV_SYNC_LOCK_FILE" "$TCGCSV_SYNC_LOCK_FILE"
write_runtime_override "SPOTLIGHT_TCGCSV_SYNC_LOG_FILE" "$TCGCSV_SYNC_LOG_FILE"
# Recorded for observability only — crontab owns the moderation cadence, so
# editing this on the box changes nothing. The lock path below IS read, by
# run_social_moderation_vm.sh.
write_runtime_override "SPOTLIGHT_VM_MODERATION_CRON" "$MODERATION_CRON_SCHEDULE"
write_runtime_override "SPOTLIGHT_SOCIAL_MODERATION_LOCK_FILE" "$SOCIAL_MODERATION_LOCK_FILE"
# Load-bearing, unlike the moderation line above: the deal-scan crontab entry is
# minute-level, so the wrapper — not cron — evaluates this expression.
write_runtime_override "SPOTLIGHT_VM_DEAL_SCAN_CRON" "$DEAL_SCAN_CRON_SCHEDULE"
write_runtime_override "SPOTLIGHT_DEAL_SCAN_LOCK_FILE" "$DEAL_SCAN_LOCK_FILE"
write_runtime_override "SPOTLIGHT_DEAL_SCAN_LOG_FILE" "$DEAL_SCAN_LOG_FILE"
# The MCP server's DNS-rebinding guard rejects any Host it doesn't know, so it
# must accept every name Caddy serves. run_mcp_server_vm.sh sources this file
# last, so this wins over the unit's Environment= line (on its next restart).
write_runtime_override "SPOTLIGHT_MCP_ALLOWED_HOSTS" "$PUBLIC_HOSTS"

chmod 600 "$RUNTIME_CONFIG_FILE"
chmod +x \
  "$SCRIPT_DIR/run_backend_vm.sh" \
  "$SCRIPT_DIR/run_backend_vm_forever.sh" \
  "$SCRIPT_DIR/run_vm_prewarm_visual.sh" \
  "$SCRIPT_DIR/run_sync_vm.sh" \
  "$SCRIPT_DIR/run_sync_vm_scheduled.sh" \
  "$SCRIPT_DIR/run_scrydex_backfill_vm_scheduled.sh" \
  "$SCRIPT_DIR/run_tcgcsv_sync_vm.sh" \
  "$SCRIPT_DIR/run_tcgcsv_sync_vm_scheduled.sh" \
  "$SCRIPT_DIR/run_vm_health_check.sh" \
  "$SCRIPT_DIR/run_vm_resource_snapshot.sh" \
  "$SCRIPT_DIR/run_social_moderation_vm.sh" \
  "$SCRIPT_DIR/run_post_media_purge_vm.sh" \
  "$SCRIPT_DIR/run_deal_scan_vm.sh" \
  "$SCRIPT_DIR/run_deal_scan_vm_scheduled.sh" \
  "$SCRIPT_DIR/run_meta_pulse_vm.sh" \
  "$SCRIPT_DIR/run_hot_cards_vm.sh" \
  "$SCRIPT_DIR/run_set_spotlight_vm.sh" \
  "$SCRIPT_DIR/run_news_feed_vm.sh" \
  "$SCRIPT_DIR/run_market_alerts_vm.sh" \
  "$SCRIPT_DIR/run_booth_recaps_vm.sh" \
  "$SCRIPT_DIR/run_similar_cards_vm.sh" \
  "$SCRIPT_DIR/run_for_you_vm.sh" \
  "$SCRIPT_DIR/run_grading_candidates_vm.sh"

sudo tee "$SERVICE_PATH" >/dev/null <<EOF
[Unit]
Description=Looty backend
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SERVICE_USER
WorkingDirectory=$SCRIPT_DIR
ExecStart=$SCRIPT_DIR/run_backend_vm.sh
ExecStartPost=$SCRIPT_DIR/run_vm_prewarm_visual.sh
Restart=always
RestartSec=5
# The visual model cold-loads from disk at startup; on a slow disk this can take
# minutes. Keep the start timeout well above that so a slow cold-load can't trip a
# crash-loop (systemd killing it at the timeout, restarting, re-reading cold). 2026-06-10.
TimeoutStartSec=300
# Hard memory cap, no MemoryHigh. A soft MemoryHigh throttled the process
# instead of killing it: on 2026-11-15 prod sat at 13GB serving 15-59 minute
# requests for hours while systemd still saw it as "active". Now an overrun is
# OOM-killed and Restart=always brings it back in ~1-2 min. Percentages scale
# with the machine type; swap is capped so the cgroup can't thrash on disk.
MemoryMax=80%
MemorySwapMax=512M
# glibc otherwise keeps a malloc arena per thread and never returns the freed
# pages, so RSS only ratchets up under the request thread pool.
Environment=MALLOC_ARENA_MAX=2
# Cap BLAS/OpenMP threads so one scan's index matmul (numpy) can't grab every core
# and starve the others under concurrency. The ONNX session threads are already
# capped via SPOTLIGHT_VISUAL_ONNX_INTRA/INTER_OP_THREADS in the env file.
Environment=OMP_NUM_THREADS=2
Environment=OPENBLAS_NUM_THREADS=2

[Install]
WantedBy=multi-user.target
EOF

echo "Validating Scrydex configuration..."
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
# shellcheck disable=SC1090
. "$SECRETS_FILE"
set +a
"$VENV_DIR/bin/python" "$SCRIPT_DIR/validate_scrydex.py" --database-path "$DATABASE_PATH"

if [ "${SPOTLIGHT_RUN_INITIAL_SYNC:-0}" = "1" ]; then
  echo "Running initial Scrydex sync (explicit opt-in)..."
  "$SCRIPT_DIR/run_sync_vm.sh" >> "$SYNC_LOG_FILE" 2>&1
else
  echo "Skipping initial Scrydex sync by default; relying on the scheduled cron ($SYNC_CRON_SCHEDULE $SYNC_CRON_TIMEZONE)."
  echo "Set SPOTLIGHT_RUN_INITIAL_SYNC=1 to opt in during deploy."
fi

CRON_BEGIN="# BEGIN spotlight-backend-vm"
CRON_END="# END spotlight-backend-vm"
SYNC_LINE="* * * * * cd $REPO_ROOT && $SCRIPT_DIR/run_sync_vm_scheduled.sh"
# TCGCSV main-lane sync — minute-level wrapper like the Scrydex line; the wrapper
# evaluates SPOTLIGHT_VM_TCGCSV_SYNC_CRON itself.
TCGCSV_SYNC_LINE="* * * * * cd $REPO_ROOT && $SCRIPT_DIR/run_tcgcsv_sync_vm_scheduled.sh"
# Scrydex history gap backfill — production only (it spends credits, under the
# nightly + billing-cycle caps in run_scrydex_backfill_vm_scheduled.sh).
SCRYDEX_BACKFILL_LINE="* * * * * cd $REPO_ROOT && $SCRIPT_DIR/run_scrydex_backfill_vm_scheduled.sh"
HEALTH_LINE="$HEALTH_CRON_SCHEDULE cd $REPO_ROOT && $SCRIPT_DIR/run_vm_health_check.sh >> $HEALTH_MONITOR_LOG_FILE 2>&1"
RESOURCE_LINE="$RESOURCE_CRON_SCHEDULE cd $REPO_ROOT && $SCRIPT_DIR/run_vm_resource_snapshot.sh >> $RESOURCE_MONITOR_LOG_FILE 2>&1"
# Social moderation — every 2 minutes by default, on BOTH environments. Unlike
# the Scrydex job above this burns no credits: OpenAI's omni-moderation
# endpoint is free for text and images, so the only cost is GCS egress reading
# each image once. It has to run on staging precisely because that is where the
# users are — post images stay hidden by RLS until this approves them.
# Two minutes is a latency choice, not a throughput one: the worker batches, so
# the interval only sets how long a new image waits to become visible to others.
# Override with SPOTLIGHT_VM_MODERATION_CRON (validated as a single line above).
#
# The runner takes an exclusive flock (SPOTLIGHT_SOCIAL_MODERATION_LOCK_FILE) and
# exits immediately if a previous tick still holds it. That guard is load-bearing,
# not belt-and-braces: a tick that drains a full backlog batch can outlast the
# 2-minute interval, and the worker's own poll filters ("unchecked" / "pending")
# do NOT deduplicate overlapping runs — a row stays selectable until its verdict
# is written, so a second concurrent tick would re-moderate the same rows and
# double the OpenAI calls and GCS egress. flock availability is verified near the
# top of this script, so the cron entry can rely on it existing.
SOCIAL_MODERATION_LINE="$MODERATION_CRON_SCHEDULE cd $REPO_ROOT && $SCRIPT_DIR/run_social_moderation_vm.sh >> $SOCIAL_MODERATION_LOG_FILE 2>&1"
# Retention purge for post images. Daily at 08:15 UTC (~1:15am PT): clear of the
# Scrydex sync (01:00-02:00 UTC) and the 3am-PT disk snapshot. Daily is right — the window is 30 DAYS, so a day of
# latency is irrelevant, and a run that hits its cap just continues tomorrow.
#
# Ships in DRY RUN. The runner only deletes when SPOTLIGHT_POST_MEDIA_PURGE_APPLY
# is explicitly truthy, so scheduling it here arms nothing: read a few days of
# post_media_purge.log first, then set the flag.
POST_MEDIA_PURGE_LINE="15 8 * * * cd $REPO_ROOT && $SCRIPT_DIR/run_post_media_purge_vm.sh >> $POST_MEDIA_PURGE_LOG_FILE 2>&1"
# Watchlist deal scan — minute-level wrapper like the Scrydex and TCGCSV lines,
# because the real cadence is PT and vixie cron has no CRON_TZ. The wrapper
# evaluates SPOTLIGHT_VM_DEAL_SCAN_CRON itself and flocks its own lock, so a
# scan that outlives its hour cannot stack with the next tick. Output goes to
# $DEAL_SCAN_LOG_FILE from inside the wrapper, which is why this line has no
# redirect of its own.
DEAL_SCAN_LINE="* * * * * cd $REPO_ROOT && $SCRIPT_DIR/run_deal_scan_vm_scheduled.sh"
# Social-feed market blocks (docs/meta-feed-api-contracts-2026-09-23.md). All
# free (own DB + free RSS/YouTube quota), so they install on BOTH environments;
# each runner no-ops unless its *_ENABLED flag is truthy in the env files.
# Cron is UTC. Meta pulse at 07:10 UTC (00:10 PDT / 23:10 PST): after the last
# TCGCSV catch-up attempt (20:35 PT) and prod's 18:00 PT Scrydex sync, so it
# sees the day's final prices. Set
# spotlight follows it. Hot cards hourly at :41 and news at :17 stay clear of
# the :05/:35 TCGCSV and :50 deal-scan minutes.
META_PULSE_LINE="10 7 * * * cd $REPO_ROOT && $SCRIPT_DIR/run_meta_pulse_vm.sh >> $META_PULSE_LOG_FILE 2>&1"
SET_SPOTLIGHT_LINE="25 7 * * * cd $REPO_ROOT && $SCRIPT_DIR/run_set_spotlight_vm.sh >> $SET_SPOTLIGHT_LOG_FILE 2>&1"
HOT_CARDS_LINE="41 * * * * cd $REPO_ROOT && $SCRIPT_DIR/run_hot_cards_vm.sh >> $HOT_CARDS_LOG_FILE 2>&1"
NEWS_FEED_LINE="17 * * * * cd $REPO_ROOT && $SCRIPT_DIR/run_news_feed_vm.sh >> $NEWS_FEED_LOG_FILE 2>&1"
# Market-alert pushes: HOURLY because quiet hours and the Sunday summary are in
# each user's local time. :03 so a user's 09:00 deferral flush lands early in
# the hour; clear of every other job minute.
MARKET_ALERTS_LINE="3 * * * * cd $REPO_ROOT && $SCRIPT_DIR/run_market_alerts_vm.sh >> $MARKET_ALERTS_LOG_FILE 2>&1"
# PDP "More like this" neighbours — daily at 07:40 UTC (~00:40 PT), after the
# feed jobs, in its own process (~15s, ~0.8GB peak on the Pokémon index). Free
# (reads the on-disk visual indexes), so both envs.
SIMILAR_CARDS_LINE="40 7 * * * cd $REPO_ROOT && $SCRIPT_DIR/run_similar_cards_vm.sh >> $SIMILAR_CARDS_LOG_FILE 2>&1"
# Home "For you" suggestions — daily at 12:15 UTC (04:15 PST / 05:15 PDT), after
# the 3 AM PT price sync, for owners active in 30 days. DB-only (no credits),
# so both envs. :15 is clear of the
# :05/:35 TCGCSV, :17 news, :41 hot-cards and :50 deal-scan minutes.
FOR_YOU_LINE="15 12 * * * cd $REPO_ROOT && $SCRIPT_DIR/run_for_you_vm.sh >> $FOR_YOU_LOG_FILE 2>&1"
# "Cards to check" rows for every owned raw card — daily at 12:30 UTC (04:30 PST /
# 05:30 PDT), after the 3 AM PT price sync and For you. DB-only (no AI, no
# credits), so both envs; low priority and capped at 90 minutes.
GRADING_CANDIDATES_LINE="30 12 * * * cd $REPO_ROOT && $SCRIPT_DIR/run_grading_candidates_vm.sh >> $GRADING_CANDIDATES_LOG_FILE 2>&1"
# Post-show booth recaps — daily at 18:20 UTC (10:20 PT / 8:20 HST), the morning
# after a show in both show timezones. Supabase-only and idempotent (the SQL
# dedupes per claimer + show), so both envs; no-op without the service-role key.
BOOTH_RECAPS_LINE="20 18 * * * cd $REPO_ROOT && $SCRIPT_DIR/run_booth_recaps_vm.sh >> $BOOTH_RECAPS_LOG_FILE 2>&1"

CURRENT_CRONTAB="$(mktemp "${TMPDIR:-/tmp}/spotlight-crontab.XXXXXX")"
trap 'rm -f "$CURRENT_CRONTAB"' EXIT

crontab -l > "$CURRENT_CRONTAB" 2>/dev/null || true
python3 - "$CURRENT_CRONTAB" "$CRON_BEGIN" "$CRON_END" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
begin = sys.argv[2]
end = sys.argv[3]
lines = path.read_text(encoding="utf-8").splitlines()
filtered: list[str] = []
inside = False
for line in lines:
    stripped = line.strip()
    if stripped == begin:
        inside = True
        continue
    if stripped == end:
        inside = False
        continue
    if not inside:
        filtered.append(line)
path.write_text("\n".join(filtered).strip() + ("\n" if filtered else ""), encoding="utf-8")
PY

{
  cat "$CURRENT_CRONTAB"
  echo "$CRON_BEGIN"
  # Staging boxes never run the credit-burning Scrydex sync — staging data arrives via litestream restore from prod's
  # bucket. Only production gets the sync cron; both keep the monitors.
  if [ "$ENVIRONMENT" = "production" ]; then
    echo "$SYNC_LINE"
    echo "$SCRYDEX_BACKFILL_LINE"
  fi
  # TCGCSV is a free mirror (no credits), so its line installs on BOTH
  # environments. Staging needs it live for main-lane shadow history.
  echo "$TCGCSV_SYNC_LINE"
  echo "$HEALTH_LINE"
  echo "$RESOURCE_LINE"
  echo "$SOCIAL_MODERATION_LINE"
  echo "$POST_MEDIA_PURGE_LINE"
  # Deal scan burns no Scrydex credits — it reads price snapshots already in the
  # local DB and, for the eBay lane, an API that is gated separately by
  # SPOTLIGHT_EBAY_BROWSE_ENABLED plus credentials in the env/secrets files. So
  # it installs on BOTH environments and stays dark where that lane is off;
  # staging is where it needs to run first anyway.
  echo "$DEAL_SCAN_LINE"
  echo "$META_PULSE_LINE"
  echo "$SET_SPOTLIGHT_LINE"
  echo "$HOT_CARDS_LINE"
  echo "$NEWS_FEED_LINE"
  echo "$MARKET_ALERTS_LINE"
  echo "$SIMILAR_CARDS_LINE"
  echo "$FOR_YOU_LINE"
  echo "$GRADING_CANDIDATES_LINE"
  echo "$BOOTH_RECAPS_LINE"
  echo "$CRON_END"
} | crontab -

pkill -f "$SCRIPT_DIR/run_backend_vm_forever.sh" 2>/dev/null || true
pkill -f "$SCRIPT_DIR/server.py" 2>/dev/null || true
sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE_NAME"
restart_failed=0
if ! sudo systemctl restart "$SERVICE_NAME"; then
  restart_failed=1
  echo "systemctl restart returned non-zero; waiting for service recovery..." >&2
fi

wait_for_backend_service() {
  local attempt=""
  local state=""
  for attempt in $(seq 1 90); do
    state="$(systemctl is-active "$SERVICE_NAME" 2>/dev/null || true)"
    if [ "$state" = "active" ]; then
      return 0
    fi
    sleep 1
  done
  return 1
}

if ! wait_for_backend_service; then
  echo "Backend service did not reach active state after restart." >&2
  systemctl status "$SERVICE_NAME" --no-pager --lines=60 || true
  exit 1
fi

if [ "$restart_failed" -ne 0 ]; then
  echo "Backend service recovered after a transient restart failure." >&2
fi

# The MCP server (/mcp + /api/v1/assistant) is its own unit running this same
# code tree; without a restart it keeps serving the previous deploy's code.
# Only boxes where the unit was installed get it.
MCP_SERVICE_NAME="spotlight-mcp.service"
MCP_PORT="$(read_dotenv_value "$ENV_FILE" "SPOTLIGHT_MCP_PORT")"
MCP_HEALTH_URL="http://127.0.0.1:${MCP_PORT:-8790}/healthz"
restart_mcp_service() {
  local attempt=""
  local body=""
  if ! systemctl cat "$MCP_SERVICE_NAME" >/dev/null 2>&1; then
    echo "MCP: $MCP_SERVICE_NAME not installed; nothing to restart."
    return 0
  fi
  if ! sudo systemctl restart "$MCP_SERVICE_NAME"; then
    echo "MCP: systemctl restart $MCP_SERVICE_NAME failed." >&2
    systemctl status "$MCP_SERVICE_NAME" --no-pager --lines=40 || true
    return 1
  fi
  for attempt in $(seq 1 "${SPOTLIGHT_MCP_HEALTH_ATTEMPTS:-45}"); do
    if body="$(curl -fsS --max-time 3 "$MCP_HEALTH_URL" 2>/dev/null)"; then
      echo "MCP: $MCP_SERVICE_NAME restarted; $MCP_HEALTH_URL -> $body"
      return 0
    fi
    sleep 1
  done
  echo "MCP: $MCP_HEALTH_URL never answered after restarting $MCP_SERVICE_NAME." >&2
  systemctl status "$MCP_SERVICE_NAME" --no-pager --lines=40 || true
  return 1
}

# Caddy fronts the backend on every public hostname. Old App Store / TestFlight
# binaries and un-updated OTA bundles call the sslip.io name forever, so it stays
# in the list alongside the ekalight.com names.
#
# A name whose DNS isn't live yet is safe to list: Caddy obtains certificates in
# the background after the config loads, per name, so a failing ACME order only
# retries (with backoff, against the Let's Encrypt staging CA after a failure)
# and never blocks the reload or the names that already have certificates.
install_caddyfile() {
  local caddyfile="${SPOTLIGHT_CADDYFILE_PATH:-/etc/caddy/Caddyfile}"
  local mcp_routes="0"
  local rendered=""
  local backup=""

  if [ -z "$PUBLIC_HOST" ]; then
    echo "Caddy: SPOTLIGHT_PUBLIC_HOST unset in $ENV_FILE; leaving $caddyfile untouched."
    return 0
  fi
  if ! command -v caddy >/dev/null 2>&1; then
    echo "Caddy: caddy binary not found; skipping Caddyfile install." >&2
    return 0
  fi

  case "$CADDY_MCP_ROUTES" in
    auto)
      if systemctl cat spotlight-mcp.service >/dev/null 2>&1; then
        mcp_routes="1"
      fi
      ;;
    1|true|yes|on) mcp_routes="1" ;;
    0|false|no|off) mcp_routes="0" ;;
    *)
      echo "SPOTLIGHT_CADDY_MCP_ROUTES must be auto, 1 or 0 (got '$CADDY_MCP_ROUTES')." >&2
      return 1
      ;;
  esac

  rendered="$(mktemp "${TMPDIR:-/tmp}/spotlight-caddyfile.XXXXXX")"
  python3 "$SCRIPT_DIR/vm_caddyfile.py" \
    --primary-host "$PUBLIC_HOST" \
    --aliases "$PUBLIC_HOST_ALIASES" \
    --mcp-routes "$mcp_routes" > "$rendered"

  if sudo cmp -s "$rendered" "$caddyfile"; then
    echo "Caddy: $caddyfile already serves $PUBLIC_HOSTS; no reload."
    rm -f "$rendered"
    return 0
  fi

  if ! caddy validate --adapter caddyfile --config "$rendered" >/dev/null 2>&1; then
    echo "Caddy: rendered Caddyfile failed validation; $caddyfile left unchanged." >&2
    caddy validate --adapter caddyfile --config "$rendered" >&2 || true
    rm -f "$rendered"
    return 1
  fi

  backup="$caddyfile.pre-deploy-$(date -u +%Y%m%dT%H%M%SZ)"
  sudo cp -p "$caddyfile" "$backup" 2>/dev/null || backup=""
  sudo install -m 0644 -o root -g root "$rendered" "$caddyfile"
  rm -f "$rendered"
  if ! sudo systemctl reload caddy; then
    echo "Caddy: reload failed; restoring ${backup:-<no backup>}." >&2
    if [ -n "$backup" ]; then
      sudo install -m 0644 -o root -g root "$backup" "$caddyfile"
      sudo systemctl reload caddy || sudo systemctl restart caddy || true
    fi
    return 1
  fi
  echo "Caddy: now serving $PUBLIC_HOSTS (mcp routes: $mcp_routes; previous config: ${backup:-<none>})."
}

mcp_restart_failed=0
restart_mcp_service || mcp_restart_failed=1

# One tiny real chat call with the deployed tool definitions: the API can reject a
# request shape that every unit test accepts (2026-11-22: "compiled grammar is too large").
assistant_probe_failed=0
if [ "$mcp_restart_failed" -eq 0 ] && systemctl cat "$MCP_SERVICE_NAME" >/dev/null 2>&1; then
  if ! (set -a; . "$ENV_FILE"; . "$SECRETS_FILE"; set +a; cd "$SCRIPT_DIR" && "$VENV_DIR/bin/python" tools/assistant_api_probe.py); then
    assistant_probe_failed=1
  fi
fi

install_caddyfile

if [ "$mcp_restart_failed" -ne 0 ]; then
  # Backend + Caddy are live; fail loudly so the MCP outage isn't missed.
  echo "VM deploy finished, but $MCP_SERVICE_NAME is NOT healthy (see above)." >&2
  exit 1
fi
if [ "$assistant_probe_failed" -ne 0 ]; then
  echo "VM deploy finished, but the Ask Ekalight API probe FAILED: every chat turn will error (see above)." >&2
  exit 1
fi

echo "VM deploy complete"
echo "  Environment: $ENVIRONMENT"
echo "  Python: $VENV_DIR/bin/python"
echo "  Database: $DATABASE_PATH"
echo "  Runtime config: $RUNTIME_CONFIG_FILE"
echo "  Backend log: $LOG_DIR/backend.log"
echo "  Sync log: $SYNC_LOG_FILE"
echo "  Health monitor log: $HEALTH_MONITOR_LOG_FILE"
echo "  Resource monitor log: $RESOURCE_MONITOR_LOG_FILE"
echo "  Social moderation log: $SOCIAL_MODERATION_LOG_FILE"
echo "  Booth recaps log: $BOOTH_RECAPS_LOG_FILE"
echo "  Post media purge log: $POST_MEDIA_PURGE_LOG_FILE"
echo "  Deal scan log: $DEAL_SCAN_LOG_FILE"
echo "  Feed job logs: $META_PULSE_LOG_FILE $SET_SPOTLIGHT_LOG_FILE $HOT_CARDS_LOG_FILE $NEWS_FEED_LOG_FILE"
echo "  Sync schedule: $SYNC_CRON_SCHEDULE timezone=$SYNC_CRON_TIMEZONE (minute scheduler wrapper)"
echo "  Health cron: $HEALTH_CRON_SCHEDULE"
echo "  Resource cron: $RESOURCE_CRON_SCHEDULE"
echo "  Social moderation cron: $MODERATION_CRON_SCHEDULE (lock: $SOCIAL_MODERATION_LOCK_FILE)"
echo "  Deal scan schedule: $DEAL_SCAN_CRON_SCHEDULE timezone=$SYNC_CRON_TIMEZONE (minute scheduler wrapper, lock: $DEAL_SCAN_LOCK_FILE)"
# Post images are hidden by RLS until this worker approves them, so a silently
# disabled moderation pass reads to users as "image posting is broken". Point the
# operator at the one grep that distinguishes the two.
echo "  Social moderation status: grep 'moderation disabled' $SOCIAL_MODERATION_LOG_FILE"
echo "  Backend bind: $BACKEND_HOST:8788"
echo "  Backend service: $SERVICE_NAME"
echo "  Public base URL: ${PUBLIC_BASE_URL:-<unset>}"
echo "  Caddy hosts: ${PUBLIC_HOSTS:-<unmanaged>}"
echo "  eBay Browse: $(if env_flag_enabled "$EBAY_BROWSE_ENABLED_VALUE"; then printf '%s' "enabled"; else printf '%s' "disabled"; fi)"
echo "  Health: curl http://127.0.0.1:8788/api/v1/health"
echo "  Provider status: curl http://127.0.0.1:8788/api/v1/ops/provider-status"
echo "  MCP health: curl $MCP_HEALTH_URL"
