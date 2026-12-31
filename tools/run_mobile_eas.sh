#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_DIR="$REPO_ROOT/apps/spotlight-rn"
RELEASE_NOTES_SCRIPT="$REPO_ROOT/tools/release_notes.mjs"
ENV_RESOLVER_SCRIPT="$REPO_ROOT/tools/mobile_env_resolver.py"
FINGERPRINT_GUARD="$REPO_ROOT/tools/native_fingerprint_guard.py"

ENVIRONMENT="${1:-}"
ACTION="${2:-}"
PLATFORM="${3:-ios}"
PROFILE="${4:-$ENVIRONMENT}"
ENV_FILE="${MOBILE_EAS_ENV_FILE:-$APP_DIR/.env.${ENVIRONMENT}}"
TEMP_ENV_FILE=""
FINGERPRINT_STATE_FILE=""
# Drop the four positionals this script reads so anything AFTER them is the
# caller's own eas-cli flags — see the submit branch, which forwards them.
shift $(( $# < 4 ? $# : 4 )) || true

if [ -z "$ENVIRONMENT" ] || [ -z "$ACTION" ]; then
  echo "Usage: $0 <development|staging|production> <build|submit|release|update> [ios|android] [profile]" >&2
  exit 1
fi

case "$ENVIRONMENT" in
  development|staging|production)
    ;;
  *)
    echo "Unsupported environment: $ENVIRONMENT" >&2
    exit 1
    ;;
esac

# Production gate: OTA updates / builds / submits to the production channel
# require an explicit, per-invocation confirmation (mirrors deploy_backend.sh).
if [ "$ENVIRONMENT" = "production" ] && [ "${SPOTLIGHT_PROD_CONFIRM:-}" != "yes" ]; then
  echo "" >&2
  echo "🛑 PRODUCTION mobile action blocked ($ACTION)." >&2
  echo "   This ships to real App Store users." >&2
  echo "   If intentional, re-run with:" >&2
  echo "     SPOTLIGHT_PROD_CONFIRM=yes pnpm frontend:${ACTION}:production" >&2
  exit 1
fi

case "$ACTION" in
  build|submit|release|update)
    ;;
  *)
    echo "Unsupported action: $ACTION" >&2
    exit 1
    ;;
esac

# Every production build/release/submit/OTA first checks that the production
# Supabase project's sign-in settings match staging's (read-only GETs). This is
# the one choke point for production OTAs (frontend:update:production) and
# Android builds, which don't go through run_production_mobile_release_gate.sh.
# 2026-12-02: prod Google "Skip nonce check" was off while staging's was on, so
# every Google sign-in on production 1.3.5 failed. No bypass flag on purpose.
if [ "$ENVIRONMENT" = "production" ]; then
  if ! python3 "$REPO_ROOT/tools/audit_supabase_auth_parity.py"; then
    echo "" >&2
    echo "🛑 Supabase auth parity check failed — production $ACTION aborted." >&2
    echo "   Fix the drift in the Supabase dashboard (or provide SUPABASE_ACCESS_TOKEN), then re-run." >&2
    exit 1
  fi
fi

require_non_placeholder_env() {
  local key="$1"
  local value="${!key:-}"
  if [ -z "$value" ]; then
    echo "Missing required value in $ENV_FILE: $key" >&2
    exit 1
  fi
  case "$value" in
    *example.com*|*your-project-ref*|*your-supabase-anon-or-publishable-key*|*com.yourcompany.*|your-expo-account|00000000-0000-0000-0000-000000000000)
      echo "Placeholder value detected for $key in $ENV_FILE. Replace it before running this command." >&2
      exit 1
      ;;
  esac
}

require_non_empty_env() {
  local key="$1"
  local value="${!key:-}"
  if [ -z "$value" ]; then
    echo "Missing required value for $key." >&2
    exit 1
  fi
}

is_enabled_flag() {
  case "${1:-}" in
    1|true|TRUE|True|yes|YES|Yes|on|ON|On)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

cleanup() {
  if [ -n "$TEMP_ENV_FILE" ] && [ -f "$TEMP_ENV_FILE" ]; then
    rm -f "$TEMP_ENV_FILE"
  fi
  if [ -n "$FINGERPRINT_STATE_FILE" ] && [ -f "$FINGERPRINT_STATE_FILE" ]; then
    rm -f "$FINGERPRINT_STATE_FILE"
  fi
}

trap cleanup EXIT INT TERM

create_temp_env_file() {
  python3 - "$1" "${TMPDIR:-/tmp}" <<'PY'
import os
import sys
import tempfile

environment = sys.argv[1]
tmpdir = sys.argv[2]
fd, path = tempfile.mkstemp(prefix=f"spotlight-mobile-{environment}.", suffix=".env", dir=tmpdir)
os.close(fd)
print(path)
PY
}

ensure_clean_git_worktree() {
  if [ "${SPOTLIGHT_ALLOW_DIRTY_MOBILE_RELEASE:-0}" = "1" ]; then
    return 0
  fi

  local status_output
  status_output="$(git -C "$REPO_ROOT" status --porcelain --untracked-files=normal)"
  if [ -n "$status_output" ]; then
    echo "Refusing to run $ACTION for $ENVIRONMENT with a dirty git worktree." >&2
    echo "Commit or stash your changes first, or set SPOTLIGHT_ALLOW_DIRTY_MOBILE_RELEASE=1 to bypass." >&2
    echo "$status_output" >&2
    exit 1
  fi
}

resolve_eas_server_environment() {
  python3 - "$APP_DIR/eas.json" "$PROFILE" <<'PY'
import json
import sys

eas_json_path = sys.argv[1]
profile = sys.argv[2]
with open(eas_json_path, "r", encoding="utf-8") as handle:
    data = json.load(handle)

environment = (
    ((data.get("build") or {}).get(profile) or {}).get("environment")
    or profile
)
print(str(environment).strip())
PY
}

verify_channel_head_matches_git_commit() {
  local channel_name="$1"
  local platform_name="$2"
  local expected_commit="$3"
  local channel_json

  channel_json="$(pnpm dlx eas-cli channel:view "$channel_name" --json 2>/dev/null)"
  python3 - "$platform_name" "$expected_commit" "$channel_json" <<'PY'
import json
import sys

platform = sys.argv[1]
expected_commit = sys.argv[2]
payload = json.loads(sys.argv[3])

groups = (
    ((payload.get("currentPage") or {}).get("updateBranches") or [{}])[0]
    .get("updateGroups")
    or []
)
if not groups or not groups[0]:
    raise SystemExit("Could not find any update groups on the channel.")

latest_group = groups[0]
matching_update = next((item for item in latest_group if item.get("platform") == platform), None)
if matching_update is None:
    raise SystemExit(f"Could not find a {platform} update in the latest channel group.")

actual_commit = str(matching_update.get("gitCommitHash") or "").strip()
if actual_commit != expected_commit:
    raise SystemExit(
        f"Staging channel drift detected for {platform}: expected {expected_commit}, got {actual_commit or '<empty>'}."
    )

print(actual_commit)
PY
}

if [ -z "${MOBILE_EAS_ENV_FILE:-}" ] && { [ "$ENVIRONMENT" = "staging" ] || [ "$ENVIRONMENT" = "development" ]; }; then
  TEMP_ENV_FILE="$(create_temp_env_file "$ENVIRONMENT")"
  python3 "$ENV_RESOLVER_SCRIPT" --environment "$ENVIRONMENT" --profile "$PROFILE" --output "$TEMP_ENV_FILE"
  ENV_FILE="$TEMP_ENV_FILE"
fi

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  export SPOTLIGHT_APP_ENV="$ENVIRONMENT"
  export EXPO_NO_DOTENV=1
  set +a
elif [ "${CI:-}" != "true" ] && [ "${GITHUB_ACTIONS:-}" != "true" ]; then
  echo "Missing env file: $ENV_FILE" >&2
  echo "Create it from apps/spotlight-rn/.env.${ENVIRONMENT}.example" >&2
  exit 1
fi

export SPOTLIGHT_APP_ENV="$ENVIRONMENT"
export EXPO_NO_DOTENV=1

EAS_SERVER_ENVIRONMENT="$(resolve_eas_server_environment)"

require_non_placeholder_env "EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL"
require_non_placeholder_env "EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL"
require_non_placeholder_env "EXPO_PUBLIC_SPOTLIGHT_SUPABASE_ANON_KEY"
require_non_placeholder_env "EXPO_PUBLIC_SPOTLIGHT_AUTH_REDIRECT_URL"
require_non_placeholder_env "EXPO_PUBLIC_SPOTLIGHT_AUTH_SCHEME"
require_non_placeholder_env "SPOTLIGHT_APP_SCHEME"
require_non_placeholder_env "SPOTLIGHT_EXPO_OWNER"
require_non_placeholder_env "SPOTLIGHT_EAS_PROJECT_ID"

if [ "$PLATFORM" = "ios" ]; then
  require_non_placeholder_env "SPOTLIGHT_IOS_BUNDLE_IDENTIFIER"
fi

if [ "$PLATFORM" = "android" ]; then
  require_non_placeholder_env "SPOTLIGHT_ANDROID_PACKAGE"
fi

if is_enabled_flag "${EXPO_PUBLIC_SPOTLIGHT_POSTHOG_ENABLED:-0}"; then
  require_non_empty_env "EXPO_PUBLIC_SPOTLIGHT_POSTHOG_API_KEY"
  if [ -n "${EXPO_PUBLIC_SPOTLIGHT_POSTHOG_HOST:-}" ]; then
    require_non_placeholder_env "EXPO_PUBLIC_SPOTLIGHT_POSTHOG_HOST"
  fi
fi

cd "$APP_DIR"

resolve_build_message() {
  if [ -n "${SPOTLIGHT_BUILD_MESSAGE:-}" ]; then
    printf '%s' "$SPOTLIGHT_BUILD_MESSAGE"
    return 0
  fi

  if [ -f "$RELEASE_NOTES_SCRIPT" ]; then
    node "$RELEASE_NOTES_SCRIPT" --format build-message 2>/dev/null || true
  fi
}

resolve_testflight_notes() {
  if [ -n "${SPOTLIGHT_TESTFLIGHT_NOTES:-}" ]; then
    printf '%s' "$SPOTLIGHT_TESTFLIGHT_NOTES"
    return 0
  fi

  if [ -n "${SPOTLIGHT_TESTFLIGHT_NOTES_FILE:-}" ] && [ -f "$SPOTLIGHT_TESTFLIGHT_NOTES_FILE" ]; then
    cat "$SPOTLIGHT_TESTFLIGHT_NOTES_FILE"
    return 0
  fi

  if [ -f "$RELEASE_NOTES_SCRIPT" ]; then
    node "$RELEASE_NOTES_SCRIPT" --format testflight 2>/dev/null || true
  fi
}

BUILD_MESSAGE="$(resolve_build_message)"
TESTFLIGHT_NOTES=""
if [ "$PLATFORM" = "ios" ] && [ "$ENVIRONMENT" != "development" ]; then
  TESTFLIGHT_NOTES="$(resolve_testflight_notes)"
fi

if [ "$ENVIRONMENT" != "development" ] && [ "$ACTION" != "submit" ]; then
  ensure_clean_git_worktree
fi

TESTFLIGHT_CHANGELOG_ENABLED="${SPOTLIGHT_EAS_TESTFLIGHT_CHANGELOG_ENABLED:-0}"
testflight_changelog_enabled() {
  case "$TESTFLIGHT_CHANGELOG_ENABLED" in
    1|true|TRUE|True|yes|YES|Yes|on|ON|On)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

log_testflight_notes_skipped() {
  echo "Skipping TestFlight changelog notes because EAS changelog submission requires an Enterprise plan." >&2
  echo "Set SPOTLIGHT_EAS_TESTFLIGHT_CHANGELOG_ENABLED=1 to pass --what-to-test explicitly." >&2
}

# `eas update` never applies eas.json's build-profile env (only `eas build` does),
# so fill in whatever the env file left unset. Values already set win.
load_missing_profile_env() {
  local exports
  exports="$(python3 - "$REPO_ROOT" "$PROFILE" <<'PY'
import os
import shlex
import sys
from pathlib import Path

root = Path(sys.argv[1])
sys.path.insert(0, str(root / "tools"))
from mobile_env_resolver import load_eas_profile

for key, value in (load_eas_profile(root, sys.argv[2]).get("env") or {}).items():
    if not os.environ.get(key, "").strip():
        print(f"export {key}={shlex.quote(str(value))}")
PY
)"
  eval "$exports"
}

run_update() {
  local channel_name="$ENVIRONMENT"
  local expected_commit
  expected_commit="$(git -C "$REPO_ROOT" rev-parse HEAD)"

  UPDATE_ARGS=(update --channel "$channel_name" --platform "$PLATFORM" --environment "$EAS_SERVER_ENVIRONMENT" --non-interactive)
  if [ -n "$BUILD_MESSAGE" ]; then
    UPDATE_ARGS+=(--message "$BUILD_MESSAGE")
  fi

  # Refuse an OTA whose native fingerprint differs from the build this
  # runtimeVersion was cut from (see tools/native_fingerprint_guard.py).
  python3 "$FINGERPRINT_GUARD" check-update --environment "$ENVIRONMENT" --platform "$PLATFORM"

  # After the guard on purpose: its records were made without GOOGLE_*_CLIENT_ID.
  load_missing_profile_env
  local revenuecat_key="EXPO_PUBLIC_REVENUECAT_IOS_KEY"
  if [ "$PLATFORM" = "android" ]; then
    revenuecat_key="EXPO_PUBLIC_REVENUECAT_ANDROID_KEY"
  fi
  require_non_placeholder_env "$revenuecat_key"
  case "${!revenuecat_key}" in
    *_TBD) echo "Placeholder value detected for $revenuecat_key." >&2; exit 1 ;;
  esac

  pnpm dlx eas-cli "${UPDATE_ARGS[@]}"
  verify_channel_head_matches_git_commit "$channel_name" "$PLATFORM" "$expected_commit" >/dev/null
}

# Fingerprint the tree BEFORE the upload (edits made during a long build must
# not leak into the record), refuse a build that would put different native code
# on an existing runtimeVersion, and record the fingerprint once the build
# succeeds. The record file then needs committing — the clean-worktree check
# makes the next build/OTA insist on it.
run_native_build_with_fingerprint() {
  FINGERPRINT_STATE_FILE="$(create_temp_env_file "$ENVIRONMENT-fingerprint")"
  python3 "$FINGERPRINT_GUARD" check-build --environment "$ENVIRONMENT" --platform "$PLATFORM" --save-to "$FINGERPRINT_STATE_FILE"
  pnpm dlx eas-cli "$@"
  if ! python3 "$FINGERPRINT_GUARD" record --environment "$ENVIRONMENT" --platform "$PLATFORM" --from-file "$FINGERPRINT_STATE_FILE" --via build; then
    echo "Build succeeded but recording its native fingerprint failed. Record it from the build's commit with:" >&2
    echo "  python3 tools/native_fingerprint_guard.py record --environment $ENVIRONMENT --platform $PLATFORM --profile $PROFILE --resolve-env --via build --force" >&2
    exit 1
  fi
  echo "Commit tools/native-fingerprints.json (native fingerprint for this $ENVIRONMENT $PLATFORM build)." >&2
}

if [ "$ACTION" = "update" ]; then
  run_update
  exit 0
fi

if [ "$ACTION" = "build" ]; then
  BUILD_ARGS=(build --platform "$PLATFORM" --profile "$PROFILE")
  if [ -n "$BUILD_MESSAGE" ]; then
    BUILD_ARGS+=(--message "$BUILD_MESSAGE")
  fi
  run_native_build_with_fingerprint "${BUILD_ARGS[@]}"
  exit 0
fi

if [ "$ACTION" = "release" ]; then
  if [ "$ENVIRONMENT" = "development" ]; then
    echo "The development profile is for internal dev-client builds only. Use staging or production for TestFlight release." >&2
    exit 1
  fi
  if [ "$PLATFORM" != "ios" ]; then
    echo "The release action is currently intended for iOS/TestFlight." >&2
    exit 1
  fi
  BUILD_ARGS=(build --platform "$PLATFORM" --profile "$PROFILE" --auto-submit)
  if [ -n "$BUILD_MESSAGE" ]; then
    BUILD_ARGS+=(--message "$BUILD_MESSAGE")
  fi
  if [ -n "$TESTFLIGHT_NOTES" ]; then
    if testflight_changelog_enabled; then
      BUILD_ARGS+=(--what-to-test "$TESTFLIGHT_NOTES")
    else
      log_testflight_notes_skipped
    fi
  fi
  run_native_build_with_fingerprint "${BUILD_ARGS[@]}"
  exit 0
fi

# Extra args are forwarded (see the `exec` below) so a submit can name the build
# it means — `... production submit ios production --id <build-id>`. Without one,
# eas-cli prompts "What would you like to submit?" and a non-interactive shell
# has no stdin to answer with, so the submit fails after the confirmation guard
# has already passed. Naming the build is also the safer habit: picking from a
# list is how you submit the wrong binary.
SUBMIT_ARGS=(submit --platform "$PLATFORM" --profile "$PROFILE")
if [ -n "$TESTFLIGHT_NOTES" ]; then
  if testflight_changelog_enabled; then
    SUBMIT_ARGS+=(--what-to-test "$TESTFLIGHT_NOTES")
  else
    log_testflight_notes_skipped
  fi
fi
exec pnpm dlx eas-cli "${SUBMIT_ARGS[@]}" "$@"
