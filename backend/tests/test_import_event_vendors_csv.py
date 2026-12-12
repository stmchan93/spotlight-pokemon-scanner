from __future__ import annotations

import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1].parent
TOOLS_ROOT = REPO_ROOT / "tools"
BACKEND_ROOT = REPO_ROOT / "backend"
for root in (TOOLS_ROOT, BACKEND_ROOT):
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))

import import_event_vendors_csv as tool  # noqa: E402
import spotlight_event_vendors_admin as admin  # noqa: E402


CSV = """Name,Category,Instagram,Location
Wabi-Sabi Collectibles,Pokemon; One Piece,@wabisabi,Hall A
Gridiron Cards,Sports,https://instagram.com/gridiron/,
"""


class ParseCsvTests(unittest.TestCase):
    def test_parses_rows_with_aliases_and_cleans_handles(self) -> None:
        vendors, errors = tool.parse_csv(CSV)
        self.assertEqual(errors, [])
        self.assertEqual([v["id"] for v in vendors], ["wabi-sabi-collectibles", "gridiron-cards"])
        self.assertEqual(vendors[0]["tags"], ["Pokemon", "One Piece"])
        self.assertEqual(vendors[0]["instagram"], "wabisabi")
        self.assertEqual(vendors[1]["instagram"], "gridiron")
        self.assertEqual(vendors[1]["tags"], ["Sports"])

    def test_every_parsed_vendor_passes_the_server_validator(self) -> None:
        vendors, _ = tool.parse_csv(CSV)
        for vendor in vendors:
            admin.validate_vendor(tool.vendor_payload(vendor, with_tables=False), set())

    def test_reports_bad_rows_with_line_numbers(self) -> None:
        text = "name,category\n,Pokemon\n" + "X" * 90 + ",\nDupe,\nDupe,\n"
        vendors, errors = tool.parse_csv(text)
        self.assertEqual(len(errors), 3)
        self.assertTrue(errors[0].startswith("line 2"))
        self.assertIn("over 80", errors[1])
        self.assertIn("same vendor id as line 4", errors[2])
        self.assertEqual([v["name"] for v in vendors], ["Dupe"])

    def test_needs_a_name_column(self) -> None:
        _, errors = tool.parse_csv("vendor_title,category\nA,B\n")
        self.assertEqual(errors, ["the CSV needs a `name` column"])


class PlanTests(unittest.TestCase):
    def test_no_map_is_list_mode_and_replaces_the_list(self) -> None:
        vendors, _ = tool.parse_csv(CSV)
        result = tool.plan(vendors, {"tables": [], "vendors": [{"id": "old-vendor"}]}, prune=False)
        self.assertEqual(result["mode"], "list")
        self.assertEqual(len(result["add"]), 2)
        self.assertEqual(result["remove"], ["old-vendor"])

    def test_tables_without_a_map_are_an_error(self) -> None:
        vendors, _ = tool.parse_csv("name,tables\nA,A1\n")
        result = tool.plan(vendors, {"tables": [], "vendors": []}, prune=False)
        self.assertIn("no floor map yet", result["errors"][0])

    def test_map_mode_checks_tables_and_prunes_only_when_asked(self) -> None:
        vendors, _ = tool.parse_csv("name,tables\nA,T1\nB,T9\n")
        current = {"tables": [{"id": "T1"}, {"id": "T2"}], "vendors": [{"id": "a"}, {"id": "gone"}]}
        result = tool.plan(vendors, current, prune=False)
        self.assertEqual(result["mode"], "map")
        self.assertIn("unknown tables T9", result["errors"][0])
        vendors, _ = tool.parse_csv("name,tables\nA,T1\n")
        self.assertEqual(tool.plan(vendors, current, prune=False)["remove"], [])
        self.assertEqual(tool.plan(vendors, current, prune=True)["remove"], ["gone"])


class SafetyTests(unittest.TestCase):
    def test_production_apply_needs_the_typed_confirm(self) -> None:
        import os
        import tempfile
        from unittest import mock

        with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False) as handle:
            handle.write(CSV)
        env = {"SPOTLIGHT_OPS_TOKEN": "t"}
        with mock.patch.dict(os.environ, env, clear=False):
            os.environ.pop("SPOTLIGHT_PROD_CONFIRM", None)
            with mock.patch.object(tool.AdminClient, "request") as request:
                code = tool.main(["--env", "production", "--event-id", "x", "--csv", handle.name, "--apply"])
        self.assertEqual(code, 1)
        request.assert_not_called()



FIXTURE = Path(__file__).resolve().parent / "fixtures" / "event_vendors_export_sample.csv"


class TicketingExportTests(unittest.TestCase):
    def test_detects_the_ticketing_export_and_not_the_simple_csv(self) -> None:
        self.assertTrue(tool.is_ticketing_export(FIXTURE.read_text(encoding="utf-8-sig")))
        self.assertFalse(tool.is_ticketing_export(CSV))

    def test_builds_a_document_the_server_accepts_and_keeps_known_ids(self) -> None:
        current = {"tables": [], "vendors": [{"id": "keep-me", "name": "Main Street Cards"}]}
        document, report, hashes = tool.build_from_export(FIXTURE, "fixture-show", current)
        admin.validate_map_document(document)
        ids = {v["id"] for v in document["vendors"]}
        self.assertIn("keep-me", ids)  # carried: booth claims and logos are keyed by id
        for vendor in document["vendors"]:
            self.assertNotIn("email", vendor)
            self.assertNotIn("phone", vendor)
        self.assertTrue(all(len(h) == 64 for hashes_ in hashes.values() for h in hashes_))

    def test_export_dry_run_sends_nothing_and_apply_posts_the_list(self) -> None:
        import os
        from unittest import mock

        current = {"tables": [], "vendors": []}
        calls: list[tuple[str, str]] = []

        def fake_request(self, method, path, body=None):  # noqa: ANN001
            calls.append((method, path))
            return current if method == "GET" else {"vendors": len(body["vendors"])}

        args = ["--env", "staging", "--event-id", "fixture-show", "--csv", str(FIXTURE)]
        with mock.patch.dict(os.environ, {"SPOTLIGHT_OPS_TOKEN": "t"}), \
                mock.patch.object(tool.AdminClient, "request", fake_request), \
                mock.patch.object(tool, "MAPS_DIR", Path(tempfile_dir())):
            self.assertEqual(tool.main(args), 0)
            self.assertEqual([m for m, _ in calls], ["GET"])
            self.assertEqual(tool.main(args + ["--apply"]), 0)
        self.assertIn(("POST", "/api/v1/admin/events/fixture-show/map"), calls)

    def test_refuses_to_replace_a_map_that_has_tables(self) -> None:
        import os
        from unittest import mock

        def fake_request(self, method, path, body=None):  # noqa: ANN001
            return {"tables": [{"id": "A1"}], "vendors": []}

        with mock.patch.dict(os.environ, {"SPOTLIGHT_OPS_TOKEN": "t"}), \
                mock.patch.object(tool.AdminClient, "request", fake_request):
            code = tool.main(["--env", "staging", "--event-id", "x", "--csv", str(FIXTURE), "--apply"])
        self.assertEqual(code, 1)


def tempfile_dir() -> str:
    import tempfile

    return tempfile.mkdtemp()


if __name__ == "__main__":
    unittest.main()
