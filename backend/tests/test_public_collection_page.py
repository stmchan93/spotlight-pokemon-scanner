"""Tests for the public collection web page (``GET /u/<handle>``) and the
universal-link files (AASA / assetlinks) in ``public_collection_page.py``."""

from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch
from urllib.parse import urlparse

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent

if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import public_collection_page as page  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card  # noqa: E402
from request_auth import RequestIdentity  # noqa: E402
from server import SpotlightScanService, _normalize_http_route  # noqa: E402

OWNER_ID = "22222222-2222-4222-8222-222222222222"
PROFILE = {
    "user_id": OWNER_ID,
    "display_name": "Ash Ketchum",
    "avatar_url": "https://example.supabase.co/storage/v1/object/public/avatars/ash.png",
    "handle": "ash",
}


class _FakeHandler:
    def __init__(self, service: Any) -> None:
        self.service = service
        self.status: int | None = None
        self.headers: dict[str, str] = {}
        self.wfile = io.BytesIO()

    def send_response(self, code: int, message: str | None = None) -> None:
        self.status = int(code)

    def send_header(self, key: str, value: str) -> None:
        self.headers[key] = value

    def end_headers(self) -> None:
        pass

    @property
    def body(self) -> str:
        return self.wfile.getvalue().decode("utf-8")


def _fake_supabase(profiles: list[dict[str, Any]]):
    calls: list[tuple[str, dict[str, str]]] = []

    def _get(table: str, params: dict[str, str]) -> list[dict[str, Any]]:
        calls.append((table, params))
        assert table == "public_profiles"
        for column in ("handle", "user_id"):
            if column in params:
                wanted = params[column].removeprefix("eq.")
                return [p for p in profiles if str(p.get(column)).lower() == wanted.lower()][:1]
        return []

    _get.calls = calls  # type: ignore[attr-defined]
    return _get


def _entry(
    name: str,
    *,
    price: float | None,
    currency: str = "USD",
    quantity: int = 1,
    slab: dict[str, Any] | None = None,
    status: str | None = None,
) -> dict[str, Any]:
    pricing = None
    if price is not None:
        pricing = {"market": price, "currencyCode": currency}
        if status:
            pricing["priceStatus"] = status
    return {
        "id": f"entry-{name}",
        "itemKind": "slab" if slab else "raw",
        "quantity": quantity,
        "slabContext": slab,
        "costBasisTotal": 31337.0,
        "printingImageSmallUrl": f"https://images.example.com/{name}.png",
        "card": {
            "id": f"card-{name}",
            "name": name,
            "setName": "Base Set",
            "number": "4/102",
            "pricing": pricing,
        },
    }


class _FakeService:
    def __init__(self, entries: list[dict[str, Any]]) -> None:
        self.entries = entries
        self.calls: list[str] = []

    def deck_entries_for_owner(self, owner_user_id: str, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(owner_user_id)
        return {"entries": self.entries, "summary": {"totalValue": 123456.0}}

    _public_top_holding_price = staticmethod(SpotlightScanService._public_top_holding_price)


class PageRenderTests(unittest.TestCase):
    def setUp(self) -> None:
        page.clear_caches()
        self.env = patch.dict(os.environ, {"SPOTLIGHT_DEPLOY_ENVIRONMENT": "staging"})
        self.env.start()
        self.supabase = patch.object(page, "supabase_get_rows", _fake_supabase([PROFILE]))
        self.supabase.start()

    def tearDown(self) -> None:
        self.supabase.stop()
        self.env.stop()
        page.clear_caches()

    def _get(self, service: Any, path: str) -> _FakeHandler:
        handler = _FakeHandler(service)
        self.assertTrue(page.handle_http(handler, "GET", urlparse(path)))
        return handler

    def test_renders_profile_total_count_and_top_cards(self) -> None:
        service = _FakeService(
            [
                _entry("Pikachu", price=5.0, quantity=2),
                _entry("Charizard", price=420.0),
                _entry("Mewtwo", price=88.0, slab={"grader": "PSA", "grade": "10", "certNumber": "12345678"}),
                _entry("Unpriced", price=None),
            ]
        )
        handler = self._get(service, "/u/Ash")
        self.assertEqual(handler.status, 200)
        self.assertEqual(handler.headers["Content-Type"], "text/html; charset=utf-8")
        body = handler.body
        self.assertIn("Ash Ketchum", body)
        self.assertIn("@ash", body)
        self.assertIn(PROFILE["avatar_url"], body)
        # 5*2 + 420 + 88 = 518; count = 2 + 1 + 1 + 1 = 5.
        self.assertIn("$518.00", body)
        self.assertIn("<b>5</b>", body)
        # Highest value first, unpriced last.
        self.assertLess(body.index(">Charizard<"), body.index(">Mewtwo<"))
        self.assertLess(body.index(">Mewtwo<"), body.index(">Pikachu<"))
        self.assertLess(body.index(">Pikachu<"), body.index(">Unpriced<"))
        self.assertIn("PSA 10", body)
        # Open Graph / Twitter.
        self.assertIn('<meta property="og:title" content="Ash Ketchum&#x27;s collection on Ekalight">', body)
        self.assertIn('content="5 cards worth $518.00.', body)
        self.assertIn('<meta property="og:image" content="https://images.example.com/Charizard.png">', body)
        self.assertIn('<meta property="og:url" content="https://staging-api.ekalight.com/u/ash">', body)
        self.assertIn("twitter:card", body)
        # App buttons.
        self.assertIn('href="spotlight://u/ash"', body)
        self.assertIn("https://apps.apple.com/app/id6778252784", body)

    def test_usd_only_never_shows_or_counts_another_currency(self) -> None:
        service = _FakeService(
            [
                _entry("Umbreon", price=50000.0, currency="JPY"),
                _entry("Gengar", price=10.0),
                _entry("Stale", price=900.0, status="stale"),
            ]
        )
        body = self._get(service, "/u/ash").body
        self.assertNotIn("50,000", body)
        self.assertNotIn("¥", body)
        self.assertNotIn("JPY", body)
        self.assertNotIn("$900", body)
        # The yen card still appears, priceless; the summary's 123456 (which a
        # non-USD price could have polluted) is never used.
        self.assertIn(">Umbreon<", body)
        self.assertIn("$10.00", body)
        self.assertNotIn("123,456", body)

    def test_no_private_fields(self) -> None:
        service = _FakeService(
            [_entry("Mewtwo", price=88.0, slab={"grader": "PSA", "grade": "10", "certNumber": "87654321"})]
        )
        body = self._get(service, "/u/ash").body
        self.assertNotIn(OWNER_ID, body)
        self.assertNotIn("87654321", body)  # cert number
        self.assertNotIn("31337", body)  # cost basis
        self.assertNotIn("entry-Mewtwo", body)  # deck row id
        self.assertNotIn("@example", body)

    def test_unknown_or_malformed_handle_is_a_404(self) -> None:
        service = _FakeService([])
        for path in ("/u/nobody", "/u/", "/u/a", "/u/<script>", "/u/" + "x" * 40):
            with self.subTest(path=path):
                handler = self._get(service, path)
                self.assertEqual(handler.status, 404)
                self.assertIn("Collector not found", handler.body)
        self.assertEqual(service.calls, [])

    def test_page_is_cached(self) -> None:
        service = _FakeService([_entry("Pikachu", price=5.0)])
        self._get(service, "/u/ash")
        self._get(service, "/u/ASH")
        self.assertEqual(service.calls, [OWNER_ID])

    def test_lookup_failure_is_a_503_not_a_crash(self) -> None:
        def _boom(table: str, params: dict[str, str]) -> list[dict[str, Any]]:
            raise RuntimeError("supabase down")

        with patch.object(page, "supabase_get_rows", _boom):
            handler = self._get(_FakeService([]), "/u/ash")
        self.assertEqual(handler.status, 503)

    def test_other_paths_are_not_handled(self) -> None:
        handler = _FakeHandler(_FakeService([]))
        self.assertFalse(page.handle_http(handler, "GET", urlparse("/api/v1/health")))
        self.assertFalse(page.handle_http(handler, "POST", urlparse("/u/ash")))

    def test_route_logs_with_the_handle_collapsed(self) -> None:
        self.assertEqual(_normalize_http_route("/u/ash"), "/u/:id")


class PublicProfileUrlTests(unittest.TestCase):
    def setUp(self) -> None:
        page.clear_caches()

    def tearDown(self) -> None:
        page.clear_caches()

    def test_url_per_environment(self) -> None:
        with patch.object(page, "supabase_get_rows", _fake_supabase([PROFILE])):
            with patch.dict(os.environ, {"SPOTLIGHT_DEPLOY_ENVIRONMENT": "production"}):
                self.assertEqual(page.public_profile_url(OWNER_ID), "https://api.ekalight.com/u/ash")
            with patch.dict(os.environ, {"SPOTLIGHT_DEPLOY_ENVIRONMENT": "staging"}):
                self.assertEqual(page.public_profile_url(OWNER_ID), "https://staging-api.ekalight.com/u/ash")

    def test_none_without_a_handle_or_on_failure(self) -> None:
        no_handle = {**PROFILE, "handle": None}
        with patch.object(page, "supabase_get_rows", _fake_supabase([no_handle])):
            self.assertIsNone(page.public_profile_url(OWNER_ID))
        page.clear_caches()
        with patch.object(page, "supabase_get_rows", _fake_supabase([])):
            self.assertIsNone(page.public_profile_url(OWNER_ID))
        self.assertIsNone(page.public_profile_url("not-a-uuid"))
        self.assertIsNone(page.public_profile_url(None))
        page.clear_caches()

        def _boom(table: str, params: dict[str, str]) -> list[dict[str, Any]]:
            raise RuntimeError("down")

        with patch.object(page, "supabase_get_rows", _boom):
            self.assertIsNone(page.public_profile_url(OWNER_ID))


class UniversalLinkFileTests(unittest.TestCase):
    def _get(self, path: str) -> _FakeHandler:
        handler = _FakeHandler(None)
        self.assertTrue(page.handle_http(handler, "GET", urlparse(path)))
        return handler

    def test_aasa_per_environment(self) -> None:
        for environment, expected in (
            ("production", ["DR794CMJC4.com.ekalight.app"]),
            ("staging", ["DR794CMJC4.com.ekalight.app.staging", "DR794CMJC4.com.ekalight.app.dev"]),
        ):
            with self.subTest(environment=environment):
                with patch.dict(os.environ, {"SPOTLIGHT_DEPLOY_ENVIRONMENT": environment}):
                    handler = self._get("/.well-known/apple-app-site-association")
                self.assertEqual(handler.status, 200)
                self.assertEqual(handler.headers["Content-Type"], "application/json")
                payload = json.loads(handler.body)
                details = payload["applinks"]["details"]
                self.assertEqual(details[0]["appIDs"], expected)
                self.assertEqual(details[0]["components"][0]["/"], "/u/*")
                self.assertEqual([d["appID"] for d in details[1:]], expected)
                self.assertTrue(all(d["paths"] == ["/u/*"] for d in details[1:]))

    def test_assetlinks_absent_until_the_fingerprint_is_set(self) -> None:
        with patch.dict(os.environ, {"SPOTLIGHT_DEPLOY_ENVIRONMENT": "production"}, clear=False):
            os.environ.pop("ANDROID_APP_SHA256", None)
            self.assertEqual(self._get("/.well-known/assetlinks.json").status, 404)
            os.environ["ANDROID_APP_SHA256"] = "ab:cd:ef"
            try:
                handler = self._get("/.well-known/assetlinks.json")
            finally:
                os.environ.pop("ANDROID_APP_SHA256", None)
        self.assertEqual(handler.status, 200)
        links = json.loads(handler.body)
        self.assertEqual(links[0]["target"]["package_name"], "com.ekalight.app")
        self.assertEqual(links[0]["target"]["sha256_cert_fingerprints"], ["AB:CD:EF"])
        self.assertEqual(links[0]["relation"], ["delegate_permission/common.handle_all_urls"])


class RealInventoryTests(unittest.TestCase):
    """End to end over a real SQLite service: hidden collections stay off the page."""

    def setUp(self) -> None:
        page.clear_caches()
        self.tempdir = tempfile.TemporaryDirectory()
        database_path = Path(self.tempdir.name) / "public-page.sqlite"
        connection = connect(database_path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        connection.close()
        self.service = SpotlightScanService(database_path, REPO_ROOT)

    def tearDown(self) -> None:
        self.service.connection.close()
        self.tempdir.cleanup()
        page.clear_caches()

    def _insert_card(self, card_id: str, name: str) -> None:
        upsert_card(
            self.service.connection,
            card_id=card_id,
            name=name,
            set_name="Base Set",
            number="1/102",
            rarity="Rare",
            variant="Raw",
            language="English",
            source_provider="scrydex",
            source_record_id=card_id,
            set_id="bs",
            set_ptcgo_code="BS",
            set_release_date="1999-01-09",
            source_payload={"id": card_id},
        )
        self.service.connection.commit()

    def test_hidden_collection_cards_are_excluded(self) -> None:
        self._insert_card("bs-pikachu", "Pikachu")
        self._insert_card("bs-secretgrail", "Secretgrail")
        identity = RequestIdentity(user_id=OWNER_ID, auth_source="test")
        with self.service.request_identity_context(identity):
            self.service.create_deck_entry({"cardID": "bs-pikachu", "quantity": 1, "condition": "near_mint"})
            hidden_id = self.service.create_collection({"name": "Vault"})["collection"]["id"]
            self.service.create_deck_entry(
                {"cardID": "bs-secretgrail", "quantity": 1, "condition": "near_mint", "collectionID": hidden_id}
            )
            self.service.update_collection({"collectionID": hidden_id, "hidden": True})

        handler = _FakeHandler(self.service)
        with patch.object(page, "supabase_get_rows", _fake_supabase([PROFILE])):
            self.assertTrue(page.handle_http(handler, "GET", urlparse("/u/ash")))
        self.assertEqual(handler.status, 200)
        self.assertIn(">Pikachu<", handler.body)
        self.assertNotIn("Secretgrail", handler.body)
        self.assertNotIn("Vault", handler.body)
        self.assertNotIn(OWNER_ID, handler.body)


if __name__ == "__main__":
    unittest.main()
