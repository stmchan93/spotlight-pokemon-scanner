from __future__ import annotations

import copy
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from tools import audit_supabase_auth_parity as audit

WEB = "111-web.apps.googleusercontent.com"
IOS_STAGING = "111-iosstaging.apps.googleusercontent.com"
IOS_PROD = "111-iosprod.apps.googleusercontent.com"
ALL_GOOGLE = ",".join([WEB, IOS_PROD, IOS_STAGING])

EAS_JSON = {
    "build": {
        "staging": {
            "environment": "preview",
            "env": {
                "EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL": f"https://{audit.STAGING_REF}.supabase.co",
                "SPOTLIGHT_IOS_BUNDLE_IDENTIFIER": "com.ekalight.app.staging",
                "GOOGLE_IOS_CLIENT_ID": IOS_STAGING,
                "GOOGLE_WEB_CLIENT_ID": WEB,
            },
        },
        "production": {
            "environment": "production",
            "env": {
                "EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL": f"https://{audit.PRODUCTION_REF}.supabase.co",
                "SPOTLIGHT_IOS_BUNDLE_IDENTIFIER": "com.ekalight.app",
                "GOOGLE_IOS_CLIENT_ID": IOS_PROD,
                "GOOGLE_WEB_CLIENT_ID": WEB,
            },
        },
    }
}

BASE_CONFIG = {
    "external_google_enabled": True,
    "external_google_skip_nonce_check": True,
    "external_google_client_id": ALL_GOOGLE,
    "external_google_additional_client_ids": None,
    "external_apple_enabled": True,
    "external_apple_additional_client_ids": None,
    "external_email_enabled": True,
    "external_anonymous_users_enabled": True,
    "disable_signup": False,
    "mailer_autoconfirm": True,
    "smtp_host": "smtp.resend.com",
    "smtp_port": "587",
    "smtp_admin_email": "no-reply@example.test",
    "smtp_sender_name": "Ekalight",
    "smtp_pass": "SECRET-SHOULD-NEVER-PRINT",
    "rate_limit_otp": 30,
}


def configs(staging_overrides=None, production_overrides=None):
    staging = copy.deepcopy(BASE_CONFIG)
    staging["external_apple_client_id"] = "com.ekalight.app.dev,com.ekalight.app.staging"
    production = copy.deepcopy(BASE_CONFIG)
    production["external_apple_client_id"] = "com.ekalight.app"
    staging.update(staging_overrides or {})
    production.update(production_overrides or {})
    return {audit.STAGING_REF: staging, audit.PRODUCTION_REF: production}


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class AuthParityTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        app_dir = self.root / "apps" / "spotlight-rn"
        app_dir.mkdir(parents=True)
        (app_dir / "eas.json").write_text(json.dumps(EAS_JSON), encoding="utf-8")
        self.token_env = {audit.TOKEN_ENV_VAR: "sbp_test_token"}

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def run_with_http(self, by_ref, *, environ=None, allow_missing_token=False):
        """Mock the Management API at the urlopen layer."""
        seen = []

        def fake_urlopen(request, timeout=None):
            self.assertEqual(request.get_method(), "GET")
            self.assertEqual(request.get_header("Authorization"), "Bearer sbp_test_token")
            ref = request.full_url.split("/projects/")[1].split("/")[0]
            seen.append(ref)
            return FakeResponse(json.dumps(by_ref[ref]).encode())

        with patch.object(audit.urllib.request, "urlopen", side_effect=fake_urlopen):
            result = audit.run(
                allow_missing_token=allow_missing_token,
                root=self.root,
                environ=self.token_env if environ is None else environ,
            )
        return result, seen

    def failing_settings(self, result):
        return {finding.setting for finding in result.failures}

    def test_identical_sign_in_config_passes(self) -> None:
        result, seen = self.run_with_http(configs())
        self.assertEqual(result.status, "PASS", result.failures)
        self.assertEqual(sorted(seen), sorted([audit.STAGING_REF, audit.PRODUCTION_REF]))

    def test_prod_skip_nonce_off_fails_and_names_the_setting(self) -> None:
        result, _ = self.run_with_http(configs(production_overrides={"external_google_skip_nonce_check": False}))
        self.assertEqual(result.status, "FAIL")
        self.assertIn("external_google_skip_nonce_check", self.failing_settings(result))
        invariant = [f for f in result.failures if f.check == "invariant"]
        self.assertTrue(any("production" in f.message for f in invariant))

    def test_skip_nonce_off_in_both_still_fails_the_invariant(self) -> None:
        off = {"external_google_skip_nonce_check": False}
        result, _ = self.run_with_http(configs(off, off))
        self.assertEqual(result.status, "FAIL")
        self.assertEqual(
            [f.check for f in result.failures if f.setting == "external_google_skip_nonce_check"],
            ["invariant", "invariant"],
        )

    def test_missing_ios_client_id_on_prod_fails(self) -> None:
        result, _ = self.run_with_http(
            configs(production_overrides={"external_google_client_id": f"{WEB},{IOS_STAGING}"})
        )
        self.assertEqual(result.status, "FAIL")
        messages = " ".join(f.message for f in result.failures)
        self.assertIn("production project is missing GOOGLE_IOS_CLIENT_ID", messages)
        self.assertIn("google_client_ids", self.failing_settings(result))

    def test_client_ids_compare_as_normalized_sets(self) -> None:
        # Same ids, different order/case/spacing, split across the two fields.
        result, _ = self.run_with_http(configs(production_overrides={
            "external_google_client_id": f"{WEB}, {IOS_STAGING.upper()}",
            "external_google_additional_client_ids": IOS_PROD.removesuffix(audit.GOOGLE_CLIENT_SUFFIX),
        }))
        self.assertEqual(result.status, "PASS", result.failures)

    def test_per_environment_bundle_ids_pass(self) -> None:
        result, _ = self.run_with_http(configs())
        self.assertEqual(result.status, "PASS")
        self.assertEqual([f.setting for f in result.allowed_differences], ["apple_client_ids"])

    def test_project_missing_its_own_bundle_id_fails(self) -> None:
        result, _ = self.run_with_http(configs(production_overrides={"external_apple_client_id": "com.ekalight.app.staging"}))
        self.assertEqual(result.status, "FAIL")
        self.assertIn("apple_client_ids", self.failing_settings(result))

    def test_rate_limit_difference_is_only_a_warning(self) -> None:
        result, _ = self.run_with_http(configs(production_overrides={"rate_limit_otp": 100}))
        self.assertEqual(result.status, "PASS")
        self.assertEqual([f.setting for f in result.warnings], ["rate_limit_otp"])

    def test_no_token_fails_closed(self) -> None:
        with patch.object(audit, "resolve_token", return_value=(None, "none")):
            result = audit.run(allow_missing_token=False, root=self.root, environ={})
            self.assertEqual(result.status, "ERROR")
            self.assertIn("SUPABASE_ACCESS_TOKEN", result.error)
            with redirect_stdout(io.StringIO()):
                self.assertEqual(audit.main([]), 2)

    def test_allow_missing_token_skips_with_warning(self) -> None:
        with patch.object(audit, "resolve_token", return_value=(None, "none")):
            result = audit.run(allow_missing_token=True, root=self.root, environ={})
            self.assertEqual(result.status, "SKIPPED")
            out = io.StringIO()
            with redirect_stdout(out), patch("sys.stderr", new_callable=io.StringIO) as err:
                self.assertEqual(audit.main(["--allow-missing-token"]), 0)
            self.assertIn("SKIPPED", out.getvalue())
            self.assertIn("WARNING", err.getvalue())

    def test_http_error_fails_closed(self) -> None:
        def boom(request, timeout=None):
            raise audit.urllib.error.HTTPError(request.full_url, 401, "Unauthorized", {}, None)

        with patch.object(audit.urllib.request, "urlopen", side_effect=boom):
            result = audit.run(allow_missing_token=False, root=self.root, environ=self.token_env)
        self.assertEqual(result.status, "ERROR")
        self.assertIn("401", result.error)

    def test_token_from_env_var_wins(self) -> None:
        token, source = audit.resolve_token({audit.TOKEN_ENV_VAR: " sbp_x "})
        self.assertEqual((token, source), ("sbp_x", f"env:{audit.TOKEN_ENV_VAR}"))

    def test_output_never_contains_secrets_and_json_is_parseable(self) -> None:
        by_ref = configs(production_overrides={"external_google_skip_nonce_check": False})
        with patch.object(audit, "resolve_token", return_value=("sbp_test_token", "env")), \
             patch.object(audit, "repo_root", return_value=self.root), \
             patch.object(audit.urllib.request, "urlopen",
                          side_effect=lambda req, timeout=None: FakeResponse(
                              json.dumps(by_ref[req.full_url.split("/projects/")[1].split("/")[0]]).encode())):
            for argv in ([], ["--json"]):
                out = io.StringIO()
                with redirect_stdout(out):
                    self.assertEqual(audit.main(argv), 1)
                self.assertNotIn("SECRET-SHOULD-NEVER-PRINT", out.getvalue())
                self.assertNotIn("sbp_test_token", out.getvalue())
            payload = json.loads(out.getvalue())
            self.assertEqual(payload["status"], "FAIL")


if __name__ == "__main__":
    unittest.main()
