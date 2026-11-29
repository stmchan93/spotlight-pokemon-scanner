from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from contextlib import nullcontext
from http import HTTPStatus
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch
from urllib.parse import urlparse

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import grading_submissions  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card  # noqa: E402
from server import SpotlightRequestHandler, SpotlightScanService  # noqa: E402
TESTS_ROOT = Path(__file__).resolve().parent
if str(TESTS_ROOT) not in sys.path:
    sys.path.insert(0, str(TESTS_ROOT))
from test_grading_plan import _FRESH, PlanFeeMixin, _graded, _raw  # noqa: E402

REPO_ROOT = BACKEND_ROOT.parent


class SubmissionTests(PlanFeeMixin, unittest.TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tempdir = tempfile.TemporaryDirectory()
        self.database_path = Path(self.tempdir.name) / "subs.sqlite"
        connection = connect(self.database_path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        for card_id, raw, graded in [
            ("c1", 100.0, {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"10": 500.0, "9": 260.0}}),
            ("big", 900.0, {"CGC": {"10": 1500.0, "9": 1200.0}}),
            ("bare", 5.0, {}),
        ]:
            upsert_card(connection, card_id=card_id, name=f"Card {card_id}", set_name="Base", number="1",
                        rarity="Rare", variant="Raw", language="English", supertype="Pokémon")
            connection.execute(
                "INSERT INTO card_price_snapshots (card_id, provider, graded_contexts_json, raw_contexts_json, "
                "display_currency_code, updated_at) VALUES (?,?,?,?,?,?)",
                (card_id, "scrydex", _graded(graded), _raw(raw), "USD", _FRESH),
            )
        connection.commit()
        connection.close()
        self.service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.service._emit_structured_log = Mock()  # type: ignore[method-assign]

    def tearDown(self) -> None:
        self.service.connection.close()
        self.tempdir.cleanup()
        super().tearDown()

    def test_schema_is_created_at_startup(self) -> None:
        columns = {row[1] for row in self.service.connection.execute("PRAGMA table_info(grading_submissions)")}
        self.assertTrue({"id", "owner_user_id", "status", "items_json", "sent_at"} <= columns)

    def test_create_prices_items_and_totals(self) -> None:
        sub = grading_submissions.create_submission(
            self.service, "alice", {"grader": "psa", "tier": "Standard", "items": [{"cardId": "c1"}, {"cardId": "c1"}]}
        )
        self.assertEqual((sub["status"], sub["grader"], sub["tier"]), ("draft", "PSA", "standard"))
        self.assertEqual(len(sub["items"]), 1)  # duplicates collapse
        item = sub["items"][0]
        self.assertEqual((item["name"], item["rawPriceUsd"], item["feeUsd"]), ("Card c1", 100.0, 60.0))
        self.assertEqual(item["expectedNetUsd"], 140.0)  # 300 - 100 - 60, shipping in totals
        self.assertEqual(sub["totals"]["feesUsd"], 60.0)
        self.assertEqual(sub["totals"]["shippingUsd"], 30.0)  # $10 inbound + $20 return (1-4 cards)
        self.assertEqual(sub["totals"]["expectedProfitUsd"], 110.0)
        self.assertEqual(sub["warnings"], [])

    def test_warnings(self) -> None:
        sub = grading_submissions.create_submission(self.service, "alice", {
            "grader": "CGC", "tier": "bulk",
            "items": [{"cardId": "c1"}, {"cardId": "big"}, {"cardId": "bare", "grader": "PSA", "tier": "standard"}],
        })
        kinds = sorted(w["kind"] for w in sub["warnings"])
        # 2 cards on CGC Bulk (min 3); big's $1,500 CGC 10 is over Bulk's $500 cap; bare has no PSA prices.
        self.assertEqual(kinds, ["bulk_minimum", "missing_graded_sales", "mixed_graders", "over_value_cap"])
        psa_item = next(i for i in sub["items"] if i["grader"] == "PSA")
        self.assertEqual((psa_item["tier"], psa_item["expectedNetUsd"]), ("standard", None))
        # Two packages: CGC ($10 inbound, no published return fee) + PSA ($10 + $20 return).
        self.assertEqual(sub["totals"]["shippingUsd"], 40.0)

    def test_validation(self) -> None:
        with self.assertRaises(ValueError):
            grading_submissions.create_submission(self.service, "alice", {"grader": "XYZ", "tier": "a", "items": []})
        with self.assertRaises(ValueError):
            grading_submissions.create_submission(self.service, "alice", {"grader": "PSA", "tier": "value", "items": []})
        with self.assertRaises(ValueError):
            grading_submissions.create_submission(self.service, "alice", {"grader": "PSA", "tier": "standard",
                                                                          "items": [{"cardId": "missing"}]})

    def test_patch_send_and_freeze_and_owner_scope(self) -> None:
        sub = grading_submissions.create_submission(self.service, "alice", {"grader": "PSA", "tier": "standard", "items": []})
        with self.assertRaises(ValueError):
            grading_submissions.update_submission(self.service, "alice", sub["id"], {"status": "sent"})  # empty
        sub = grading_submissions.update_submission(self.service, "alice", sub["id"], {"items": [{"cardId": "c1"}],
                                                                                       "grader": "CGC", "tier": "economy"})
        self.assertEqual((sub["grader"], sub["items"][0]["feeUsd"]), ("CGC", 20.0))
        with self.assertRaises(FileNotFoundError):
            grading_submissions.update_submission(self.service, "bob", sub["id"], {"status": "sent"})
        self.assertEqual(grading_submissions.list_submissions(self.service, "bob"), {"submissions": []})
        sent = grading_submissions.update_submission(self.service, "alice", sub["id"], {"status": "sent"})
        self.assertEqual(sent["status"], "sent")
        self.assertIsNotNone(sent["sentAt"])
        with self.assertRaises(ValueError):
            grading_submissions.update_submission(self.service, "alice", sub["id"], {"items": []})
        with self.assertRaises(FileNotFoundError):
            grading_submissions.delete_submission(self.service, "bob", sub["id"])
        self.assertEqual(grading_submissions.delete_submission(self.service, "alice", sub["id"]), {"deleted": sub["id"]})
        self.assertEqual(grading_submissions.list_submissions(self.service, "alice"), {"submissions": []})

    def test_account_deletion_covers_the_table(self) -> None:
        source = (BACKEND_ROOT / "server.py").read_text(encoding="utf-8")
        self.assertIn("*grading_submissions.OWNER_SCOPED_TABLES", source)


class RouteTests(unittest.TestCase):
    def _handler(self, method: str, path: str, body=None):
        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.headers = {}
        handler.service = MagicMock()
        handler.service.request_identity_context.return_value = nullcontext()
        handler.service._current_owner_user_id.return_value = "alice"
        handler._require_request_identity = Mock(return_value=Mock())  # type: ignore[method-assign]
        handler._read_json_body = Mock(return_value=body)  # type: ignore[method-assign]
        captured: dict = {}
        handler._write_json = lambda status, payload: captured.update(status=status, payload=payload)  # type: ignore[method-assign]
        return handler, captured

    def test_dispatch(self) -> None:
        with patch.object(grading_submissions, "list_submissions", return_value={"submissions": []}) as listing:
            handler, captured = self._handler("GET", "/api/v1/grading-submissions")
            handler.do_GET()
        listing.assert_called_once_with(handler.service, "alice")
        self.assertEqual(captured["status"], HTTPStatus.OK)
        with patch.object(grading_submissions, "update_submission", side_effect=FileNotFoundError("nope")):
            handler, captured = self._handler("PATCH", "/api/v1/grading-submissions/abc", {"status": "sent"})
            handler.do_PATCH()
        self.assertEqual(captured["status"], HTTPStatus.NOT_FOUND)
        with patch.object(grading_submissions, "delete_submission", return_value={"deleted": "abc"}) as delete:
            handler, captured = self._handler("DELETE", "/api/v1/grading-submissions/abc")
            handler.do_DELETE()
        delete.assert_called_once_with(handler.service, "alice", "abc")
        with patch.object(grading_submissions, "create_submission", side_effect=ValueError("bad")):
            handler, captured = self._handler("POST", "/api/v1/grading-submissions", {})
            handler.do_POST()
        self.assertEqual(captured["status"], HTTPStatus.BAD_REQUEST)

    def test_unrelated_paths_fall_through(self) -> None:
        handler, _ = self._handler("GET", "/api/v1/grading-submissionsx")
        self.assertFalse(grading_submissions.handle_http(handler, "GET", urlparse(handler.path)))


if __name__ == "__main__":
    unittest.main()
