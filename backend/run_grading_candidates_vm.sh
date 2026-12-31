#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RUNTIME_CONFIG_FILE="${SPOTLIGHT_VM_RUNTIME_CONFIG:-$SCRIPT_DIR/.vm-runtime.conf}"

if [ ! -f "$RUNTIME_CONFIG_FILE" ]; then
  echo "Missing VM runtime config: $RUNTIME_CONFIG_FILE" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
. "$RUNTIME_CONFIG_FILE"
if [ -n "${SPOTLIGHT_RUNTIME_ENV_FILE:-}" ] && [ -f "${SPOTLIGHT_RUNTIME_ENV_FILE}" ]; then
  # shellcheck disable=SC1090
  . "${SPOTLIGHT_RUNTIME_ENV_FILE}"
fi
if [ -n "${SPOTLIGHT_SECRETS_FILE:-}" ] && [ -f "${SPOTLIGHT_SECRETS_FILE}" ]; then
  # shellcheck disable=SC1090
  . "${SPOTLIGHT_SECRETS_FILE}"
fi
# Re-apply runtime config last so VM-specific overrides win over staged defaults.
# shellcheck disable=SC1090
. "$RUNTIME_CONFIG_FILE"
set +a

# "Cards to check" rows (refresh_grading_candidates.py). Daily via the
# deploy_to_vm.sh crontab, in its OWN process, after the daily price sync.
# DB-only (no AI, no Scrydex/eBay calls, no credits). Stops itself after 90
# minutes; the next run carries on with what is left.

PYTHON_BIN="${SPOTLIGHT_VM_PYTHON:-$SCRIPT_DIR/.venv/bin/python}"
DATABASE_PATH="${SPOTLIGHT_DATABASE_PATH:-$SCRIPT_DIR/data/spotlight_scanner.sqlite}"
HOSTNAME_VALUE="$(hostname -s 2>/dev/null || hostname)"
export SPOTLIGHT_RUNTIME_LABEL="${SPOTLIGHT_RUNTIME_LABEL:-vm-grading-candidates:${HOSTNAME_VALUE}}"

echo "[grading-candidates] $(date -u +"%Y-%m-%dT%H:%M:%SZ") computing"
# "$@" forwards manual flags (e.g. --max-minutes 10); the cron passes none.
cd "$SCRIPT_DIR"
# Low priority: the live server keeps its CPUs for scans. The lock skips a run
# while an earlier one is still going.
flock -n -E 0 "$(dirname "$DATABASE_PATH")/grading-candidates.lock" \
  nice -n 10 "$PYTHON_BIN" "$SCRIPT_DIR/refresh_grading_candidates.py" --database-path "$DATABASE_PATH" "$@"
