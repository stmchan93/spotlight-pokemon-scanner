#!/usr/bin/env python3
"""Supabase auth-config parity gate: staging vs production.

Why this exists: production 1.3.5 shipped native Google sign-in, which cannot
pass a nonce on iOS. Staging had Google "Skip nonce check" ON, production had it
OFF, and every production Google sign-in failed (incident 2026-12-02). Nothing
compared the two projects. This script does, before any production build/OTA.

Read-only: one GET of /v1/projects/{ref}/config/auth per project via the
Supabase Management API. Only the settings listed below are ever printed —
never secrets.

Exit codes: 0 PASS (or SKIPPED with --allow-missing-token), 1 FAIL (drift),
2 ERROR (could not audit: no token, HTTP error). Any non-zero aborts a gate.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable, Sequence

try:
    from tools.mobile_env_resolver import load_eas_profile, parse_dotenv
except ModuleNotFoundError:  # pragma: no cover - direct script execution path
    from mobile_env_resolver import load_eas_profile, parse_dotenv


STAGING_REF = "mphjenaaorntwkyivqtm"
PRODUCTION_REF = "lvnjshymwvagwadqeofm"
PROJECTS = {"staging": STAGING_REF, "production": PRODUCTION_REF}
API_URL = "https://api.supabase.com/v1/projects/{ref}/config/auth"
TOKEN_ENV_VAR = "SUPABASE_ACCESS_TOKEN"
KEYCHAIN_SERVICE = "Supabase CLI"  # where `supabase login` stores the token on macOS
GOOGLE_CLIENT_SUFFIX = ".apps.googleusercontent.com"

# The app signs in with native Google via signInWithIdToken and
# @react-native-google-signin, which cannot pass a nonce on iOS
# (apps/spotlight-rn/src/features/auth/auth-service.ts). While that is true,
# Google "Skip nonce check" must be ON in every project the app talks to.
APP_USES_NATIVE_GOOGLE_WITHOUT_NONCE = True

# The sign-in screen offers Google, Apple and email; each must be enabled in both.
REQUIRED_TRUE = (
    "external_google_enabled",
    "external_apple_enabled",
    "external_email_enabled",
)

# Must be identical in both projects. A difference FAILS the gate unless the key
# is in EXPECTED_DIFFERENCES.
PARITY_KEYS = (
    "external_google_enabled",
    "external_google_skip_nonce_check",
    "external_apple_enabled",
    "external_email_enabled",
    "external_anonymous_users_enabled",  # guest mode = anonymous sign-in
    "disable_signup",
    "mailer_autoconfirm",
    "smtp_host",
    "smtp_port",
    "smtp_admin_email",
    "smtp_sender_name",
)

# Reported as warnings, never fail the gate (tuning, not sign-in correctness).
ADVISORY_KEYS = (
    "rate_limit_email_sent",
    "rate_limit_otp",
    "rate_limit_verify",
    "rate_limit_token_refresh",
    "rate_limit_anonymous_users",
)

# Settings allowed to differ between staging and production. Key -> why.
EXPECTED_DIFFERENCES: dict[str, str] = {
    # Apple's audience is the bundle id, and each environment ships its own app
    # (com.ekalight.app.staging vs com.ekalight.app). Instead of equality, each
    # project must list ITS OWN environment's bundle id (checked below).
    "apple_client_ids": "per-environment bundle ids; each project must contain its own app's",
}


@dataclass
class Finding:
    check: str
    setting: str
    staging: Any = None
    production: Any = None
    message: str = ""


@dataclass
class AuditResult:
    status: str  # PASS | FAIL | SKIPPED | ERROR
    failures: list[Finding] = field(default_factory=list)
    warnings: list[Finding] = field(default_factory=list)
    allowed_differences: list[Finding] = field(default_factory=list)
    error: str | None = None

    def to_json(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "failures": [asdict(item) for item in self.failures],
            "warnings": [asdict(item) for item in self.warnings],
            "allowed_differences": [asdict(item) for item in self.allowed_differences],
            "error": self.error,
        }


class AuditError(RuntimeError):
    pass


def repo_root() -> Path:
    return Path(__file__).resolve().parents[1]


# ---------------------------------------------------------------------------
# Token + HTTP
# ---------------------------------------------------------------------------
def _decode_keyring_value(raw: str) -> str:
    # Newer supabase CLIs store the keychain value as `go-keyring-base64:<b64>`.
    prefix = "go-keyring-base64:"
    if raw.startswith(prefix):
        try:
            return base64.b64decode(raw[len(prefix):]).decode().strip()
        except (ValueError, UnicodeDecodeError):
            return ""
    return raw


def resolve_token(environ: dict[str, str] | None = None) -> tuple[str | None, str]:
    """(token, source). Env var first, then the supabase CLI's macOS keychain login."""
    environ = os.environ if environ is None else environ
    value = str(environ.get(TOKEN_ENV_VAR) or "").strip()
    if value:
        return value, f"env:{TOKEN_ENV_VAR}"
    try:
        raw = subprocess.run(
            ["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return None, "none"
    if raw.returncode == 0:
        token = _decode_keyring_value(raw.stdout.strip())
        if token:
            return token, f"keychain:{KEYCHAIN_SERVICE}"
    return None, "none"


def fetch_auth_config(ref: str, token: str) -> dict[str, Any]:
    request = urllib.request.Request(
        API_URL.format(ref=ref),
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "User-Agent": "spotlight-auth-parity-audit/1.0",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.loads(response.read().decode())
    except urllib.error.HTTPError as error:
        raise AuditError(f"Management API returned HTTP {error.code} for project {ref}") from error
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as error:
        raise AuditError(f"Could not read auth config for project {ref}: {error}") from error
    if not isinstance(payload, dict):
        raise AuditError(f"Unexpected auth config payload for project {ref}")
    return payload


# ---------------------------------------------------------------------------
# Expected values from the app's own per-environment config
# ---------------------------------------------------------------------------
def load_app_env(root: Path, environment: str) -> dict[str, str]:
    """eas.json build-profile env (what store builds use), local .env.<env> fills gaps."""
    values = {
        str(key): str(value)
        for key, value in (load_eas_profile(root, environment).get("env") or {}).items()
    }
    local = root / "apps" / "spotlight-rn" / f".env.{environment}"
    if local.exists():
        for key, value in parse_dotenv(local).items():
            if not str(values.get(key) or "").strip():
                values[key] = value
    return values


def split_ids(*values: Any) -> list[str]:
    out: list[str] = []
    for value in values:
        if not value:
            continue
        for part in str(value).split(","):
            part = part.strip()
            if part and part not in out:
                out.append(part)
    return out


def google_id_key(client_id: str) -> str:
    """Normalize a Google client id to its unique suffix-less part."""
    value = client_id.strip().lower()
    if value.endswith(GOOGLE_CLIENT_SUFFIX):
        value = value[: -len(GOOGLE_CLIENT_SUFFIX)]
    return value


def google_client_ids(config: dict[str, Any]) -> list[str]:
    # Supabase lists accepted audiences in external_google_client_id
    # (comma-separated, first = the browser-flow OAuth client) plus the older
    # external_google_additional_client_ids field. Both count.
    return [
        google_id_key(item)
        for item in split_ids(
            config.get("external_google_client_id"),
            config.get("external_google_additional_client_ids"),
        )
    ]


def apple_client_ids(config: dict[str, Any]) -> list[str]:
    return [
        item.lower()
        for item in split_ids(
            config.get("external_apple_client_id"),
            config.get("external_apple_additional_client_ids"),
        )
    ]


def supabase_ref_from_url(url: str) -> str:
    host = url.split("://", 1)[-1].split("/", 1)[0]
    return host.split(".", 1)[0] if host.endswith(".supabase.co") else ""


# ---------------------------------------------------------------------------
# Comparison
# ---------------------------------------------------------------------------
def compare(
    configs: dict[str, dict[str, Any]],
    app_envs: dict[str, dict[str, str]],
) -> AuditResult:
    result = AuditResult(status="PASS")
    staging, production = configs["staging"], configs["production"]

    def fail(check: str, setting: str, message: str, **values: Any) -> None:
        result.failures.append(Finding(check, setting, values.get("staging"), values.get("production"), message))

    # 1. Parity on sign-in-critical scalars.
    for key in PARITY_KEYS:
        s_val, p_val = staging.get(key), production.get(key)
        if s_val == p_val:
            continue
        finding = Finding("parity", key, s_val, p_val, "differs between staging and production")
        if key in EXPECTED_DIFFERENCES:
            finding.message = f"allowed: {EXPECTED_DIFFERENCES[key]}"
            result.allowed_differences.append(finding)
        else:
            result.failures.append(finding)

    for key in ADVISORY_KEYS:
        s_val, p_val = staging.get(key), production.get(key)
        if s_val != p_val:
            result.warnings.append(Finding("advisory", key, s_val, p_val, "differs (non-blocking)"))

    # 2. Hard invariants, per project.
    for key in REQUIRED_TRUE:
        for env in ("staging", "production"):
            if configs[env].get(key) is not True:
                fail("invariant", key, f"must be true in {env} (the app offers this sign-in method)",
                     **{env: configs[env].get(key)})
    if APP_USES_NATIVE_GOOGLE_WITHOUT_NONCE:
        for env in ("staging", "production"):
            if configs[env].get("external_google_skip_nonce_check") is not True:
                fail(
                    "invariant",
                    "external_google_skip_nonce_check",
                    f"must be true in {env}: native Google sign-in sends no nonce "
                    "(2026-12-02 incident: every prod Google sign-in failed)",
                    **{env: configs[env].get("external_google_skip_nonce_check")},
                )

    # 3. Google client ids: set parity + each env's app ids present in its project.
    google_sets = {env: set(google_client_ids(configs[env])) for env in configs}
    if google_sets["staging"] != google_sets["production"]:
        key = "google_client_ids"
        finding = Finding(
            "parity",
            key,
            sorted(google_sets["staging"] - google_sets["production"]),
            sorted(google_sets["production"] - google_sets["staging"]),
            "Google client-id sets differ (values shown = ids only in that project)",
        )
        if key in EXPECTED_DIFFERENCES:
            finding.message = f"allowed: {EXPECTED_DIFFERENCES[key]}"
            result.allowed_differences.append(finding)
        else:
            result.failures.append(finding)

    for env in ("staging", "production"):
        app_env = app_envs.get(env) or {}
        ids = google_client_ids(configs[env])
        # Android OAuth clients are matched by package + SHA-1 in Google Cloud and
        # never appear in app config; Android id tokens carry the WEB client id as
        # audience, so the web id requirement covers Android. An explicit
        # GOOGLE_ANDROID_CLIENT_ID, if ever added to the env, is required too.
        for var in ("GOOGLE_WEB_CLIENT_ID", "GOOGLE_IOS_CLIENT_ID", "GOOGLE_ANDROID_CLIENT_ID"):
            expected = str(app_env.get(var) or "").strip()
            if expected and google_id_key(expected) not in ids:
                fail("app-config", "google_client_ids",
                     f"{env} project is missing {var} from its {env} app config ({expected})",
                     **{env: sorted(ids)})
        web = str(app_env.get("GOOGLE_WEB_CLIENT_ID") or "").strip()
        if web and ids and ids[0] != google_id_key(web):
            fail("app-config", "external_google_client_id[0]",
                 f"{env}: first Google client id (the browser-flow OAuth client) should be GOOGLE_WEB_CLIENT_ID",
                 **{env: ids[0]})

    # 4. Apple: per-environment bundle ids (allowed to differ, see EXPECTED_DIFFERENCES).
    apple_sets = {env: apple_client_ids(configs[env]) for env in configs}
    if set(apple_sets["staging"]) != set(apple_sets["production"]):
        result.allowed_differences.append(Finding(
            "parity", "apple_client_ids", apple_sets["staging"], apple_sets["production"],
            f"allowed: {EXPECTED_DIFFERENCES['apple_client_ids']}",
        ))
    for env in ("staging", "production"):
        bundle = str((app_envs.get(env) or {}).get("SPOTLIGHT_IOS_BUNDLE_IDENTIFIER") or "").strip().lower()
        if not bundle:
            fail("app-config", "apple_client_ids", f"no SPOTLIGHT_IOS_BUNDLE_IDENTIFIER found for {env}")
        elif bundle not in apple_sets[env]:
            fail("app-config", "apple_client_ids",
                 f"{env} project does not list its own bundle id {bundle}",
                 **{env: apple_sets[env]})

    # 5. Sanity: the app config points at the project we audited.
    for env, ref in PROJECTS.items():
        url = str((app_envs.get(env) or {}).get("EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL") or "")
        actual = supabase_ref_from_url(url)
        if actual and actual != ref:
            fail("app-config", "EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL",
                 f"{env} app config points at project {actual}, expected {ref}", **{env: actual})

    result.status = "FAIL" if result.failures else "PASS"
    return result


def run(
    *,
    allow_missing_token: bool,
    root: Path | None = None,
    environ: dict[str, str] | None = None,
    fetch: Callable[[str, str], dict[str, Any]] = fetch_auth_config,
) -> AuditResult:
    root = root or repo_root()
    token, _source = resolve_token(environ)
    if not token:
        message = (
            "No Supabase Management API token. Set SUPABASE_ACCESS_TOKEN (a personal access "
            "token from https://supabase.com/dashboard/account/tokens) or run `supabase login` "
            "(stored in the macOS keychain as 'Supabase CLI')."
        )
        if allow_missing_token:
            return AuditResult(status="SKIPPED", error=message)
        return AuditResult(status="ERROR", error=message)
    try:
        configs = {env: fetch(ref, token) for env, ref in PROJECTS.items()}
        app_envs = {env: load_app_env(root, env) for env in PROJECTS}
    except (AuditError, RuntimeError, OSError, ValueError) as error:
        return AuditResult(status="ERROR", error=str(error))
    return compare(configs, app_envs)


def _fmt(value: Any) -> str:
    return json.dumps(value) if not isinstance(value, str) else value


def print_human(result: AuditResult) -> None:
    if result.status == "PASS":
        print(f"supabase auth parity: PASS (staging {STAGING_REF} vs production {PRODUCTION_REF}; "
              f"{len(result.warnings)} warning(s), {len(result.allowed_differences)} allowed difference(s))")
    elif result.status == "FAIL":
        print(f"supabase auth parity: FAIL ({len(result.failures)} problem(s)) — production build/OTA blocked")
    elif result.status == "SKIPPED":
        print("supabase auth parity: SKIPPED (no token, --allow-missing-token) — NOT a release pass")
    else:
        print("supabase auth parity: ERROR — could not audit, failing closed")
    if result.error:
        print(f"  {result.error}")
    for title, items in (("FAILURES", result.failures), ("WARNINGS", result.warnings),
                         ("ALLOWED DIFFERENCES", result.allowed_differences)):
        if not items:
            continue
        print(f"\n{title}:")
        for item in items:
            print(f"  - [{item.check}] {item.setting}: {item.message}")
            if item.staging is not None or item.production is not None:
                print(f"      staging:    {_fmt(item.staging)}")
                print(f"      production: {_fmt(item.production)}")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--json", action="store_true", help="machine-readable output")
    parser.add_argument(
        "--allow-missing-token",
        action="store_true",
        help="local dry runs only: exit 0 with a warning when no token is available",
    )
    args = parser.parse_args(argv)
    result = run(allow_missing_token=args.allow_missing_token)
    if args.json:
        print(json.dumps(result.to_json(), indent=2))
    else:
        print_human(result)
    if result.status == "SKIPPED":
        print("WARNING: auth parity audit skipped (no token).", file=sys.stderr)
    return {"PASS": 0, "SKIPPED": 0, "FAIL": 1}.get(result.status, 2)


if __name__ == "__main__":
    raise SystemExit(main())
