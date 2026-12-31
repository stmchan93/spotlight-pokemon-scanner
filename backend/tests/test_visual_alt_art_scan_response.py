"""Scan responses carry `matchedVariant` on each topCandidates item whose
winning visual-index row was an alt-art (TCGplayer) row, across every visual
response path: single scan, binder batch, rerank, and the persisted pool."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent

if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from catalog_tools import apply_schema, connect, upsert_catalog_card  # noqa: E402
import server as server_module  # noqa: E402
from server import SpotlightScanService  # noqa: E402
from test_scan_two_phase_phase8 import catalog_card, raw_payload  # type: ignore  # noqa: E402

POOL_SIZE = server_module.SCAN_CANDIDATE_POOL_SIZE

EXPECTED_VARIANT = {
    "label": "Manga Alt Art",
    "tcgplayerProductId": "527026",
    "imageUrl": "https://tcgplayer-cdn.tcgplayer.com/product/527026_in_1000x1000.jpg",
    "source": "tcgplayer",
}


def _match(card_id: str, similarity: float, *, alt_product_id: str | None = None) -> SimpleNamespace:
    entry = {
        "providerCardId": card_id,
        "name": f"Card {card_id}",
        "collectorNumber": f"{card_id}/000",
        "setId": "set",
        "setName": "Alt Set",
        "sourceProvider": "scrydex",
        "sourceRecordID": card_id,
        "imageUrl": f"https://images.example/{card_id}-large.png",
        "language": "English",
    }
    if alt_product_id is not None:
        entry.update(
            {
                "referenceSource": "tcgplayer",
                "variantLabel": "Manga Alt Art",
                "tcgplayerProductId": alt_product_id,
                "tcgplayerOrdinal": 1,
            }
        )
    return SimpleNamespace(row_index=0, similarity=similarity, entry=entry)


class _FakeVisualMatcher:
    def __init__(self, matches: list[SimpleNamespace]) -> None:
        self.matches = matches

    def prewarm(self):
        return {"available": True, "prewarmed": True}

    def match_payload(self, payload, *, top_k: int = 10, **_kwargs):  # noqa: ARG002
        return list(self.matches[:top_k]), {"source": "fake", "timings": {}}


class AltArtScanResponseTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        database_path = Path(self.tempdir.name) / "alt-art.sqlite"
        connection = connect(database_path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        # 12 cards so the persisted pool reaches past the hydrated top 10.
        self.card_ids = [f"alt-{i:02d}" for i in range(12)]
        for index, card_id in enumerate(self.card_ids):
            upsert_catalog_card(
                connection,
                catalog_card(
                    card_id=card_id,
                    name=f"Card {card_id}",
                    set_name="Alt Set",
                    number=f"{card_id}/000",
                    set_id="set",
                    market_price=10.0 + index,
                ),
                REPO_ROOT,
                "2026-04-09T04:00:00Z",
                refresh_embeddings=False,
            )
        connection.commit()
        connection.close()
        self.service = SpotlightScanService(database_path, REPO_ROOT)
        # Rank 1 and rank 11 won on an alt-art row; everything else on its base row.
        self.service._raw_visual_matcher = _FakeVisualMatcher(  # noqa: SLF001
            [
                _match(
                    card_id,
                    0.95 - 0.01 * index,
                    alt_product_id="527026" if index in (0, 10) else None,
                )
                for index, card_id in enumerate(self.card_ids)
            ]
        )

    def tearDown(self) -> None:
        self.service.connection.close()
        self.tempdir.cleanup()

    def _assert_variant_only_on_first(self, top_candidates: list[dict]) -> None:
        self.assertEqual(top_candidates[0]["candidate"]["id"], "alt-00")
        self.assertEqual(top_candidates[0]["matchedVariant"], EXPECTED_VARIANT)
        for item in top_candidates[1:]:
            self.assertNotIn("matchedVariant", item)

    def test_single_scan_surfaces_variant_and_persists_it(self) -> None:
        response = self.service.visual_match_scan(raw_payload(scan_id="scan-alt"))
        self._assert_variant_only_on_first(response["topCandidates"])
        self.assertNotIn("matchedVariant", response["topCandidates"][0]["candidate"])

        row = self.service.connection.execute(
            "SELECT response_json FROM scan_events WHERE scan_id = ?", ("scan-alt",)
        ).fetchone()
        persisted = json.loads(row["response_json"])
        self.assertEqual(persisted["topCandidates"][0]["matchedVariant"], EXPECTED_VARIANT)

    def test_load_more_window_keeps_variant_on_lightweight_rows(self) -> None:
        self.service.visual_match_scan(raw_payload(scan_id="scan-alt"))
        window = self.service.scan_candidates_window("scan-alt", offset=0, limit=POOL_SIZE)
        by_id = {item["candidate"]["id"]: item for item in window["candidates"]}
        self.assertEqual(by_id["alt-00"]["matchedVariant"], EXPECTED_VARIANT)
        if POOL_SIZE > 10:
            self.assertEqual(by_id["alt-10"]["matchedVariant"], EXPECTED_VARIANT)
        self.assertNotIn("matchedVariant", by_id["alt-01"])

    def test_rerank_keeps_variant(self) -> None:
        self.service.visual_match_scan(raw_payload(scan_id="scan-alt"))
        response = self.service.rerank_visual_match(raw_payload(scan_id="scan-alt"))
        self.assertEqual(response["matchingStage"], "reranked")
        by_id = {item["candidate"]["id"]: item for item in response["topCandidates"]}
        self.assertEqual(by_id["alt-00"]["matchedVariant"], EXPECTED_VARIANT)
        self.assertNotIn("matchedVariant", by_id["alt-01"])

        # The reranked pool is what "load more" reads next.
        window = self.service.scan_candidates_window("scan-alt", offset=0, limit=POOL_SIZE)
        by_id = {item["candidate"]["id"]: item for item in window["candidates"]}
        self.assertEqual(by_id["alt-00"]["matchedVariant"], EXPECTED_VARIANT)

    def test_binder_batch_surfaces_variant(self) -> None:
        base = raw_payload(scan_id="unused")
        payload = {key: value for key, value in base.items() if key not in ("scanID", "image")}
        payload["items"] = [
            {"scanID": "scan-pocket-0", "pocketIndex": 0, "image": {"jpegBase64": "dGVzdA==", "width": 630, "height": 880}}
        ]
        response = self.service.visual_match_scan_batch(payload)
        self._assert_variant_only_on_first(response["results"][0]["topCandidates"])

    def test_base_row_scan_has_no_variant(self) -> None:
        self.service._raw_visual_matcher = _FakeVisualMatcher(  # noqa: SLF001
            [_match(card_id, 0.9 - 0.01 * i) for i, card_id in enumerate(self.card_ids)]
        )
        response = self.service.visual_match_scan(raw_payload(scan_id="scan-base"))
        for item in response["topCandidates"]:
            self.assertNotIn("matchedVariant", item)

    # Rows added from the Scrydex variant pictures (visual_index_incremental).
    def _scan_scrydex_variant(self, *, entry_product: str | None, products: list[tuple[str, str]],
                              prices: dict[str, float], currency: str = "USD", graded: dict | None = None) -> dict:
        connection = self.service.connection
        connection.executemany(
            "INSERT INTO card_tcgplayer_products (card_id, ordinal, product_id, variant_label) VALUES ('alt-00', ?, ?, ?)",
            [(ordinal, pid, label) for ordinal, (pid, label) in enumerate(products)],
        )
        contexts = {
            "variants": {
                label: {"variant": label, "variantKey": label, "conditions": {"NM": {
                    "variant": label, "variantKey": label, "condition": "NM", "currencyCode": currency, "market": price,
                }}}
                for label, price in prices.items()
            }
        }
        connection.execute("DELETE FROM card_price_snapshots WHERE card_id = 'alt-00'")
        connection.execute(
            "INSERT INTO card_price_snapshots (card_id, provider, display_currency_code, default_raw_variant, "
            "default_raw_condition, default_raw_market_price, raw_contexts_json, graded_contexts_json, updated_at) "
            "VALUES ('alt-00', 'scrydex', ?, 'Holofoil', 'NM', ?, ?, ?, '2026-12-28T00:00:00Z')",
            (currency, prices.get("Holofoil"), json.dumps(contexts), json.dumps(graded or {})),
        )
        connection.commit()
        match = _match("alt-00", 0.95)
        match.entry.update(referenceSource="scrydex_variant", scrydexVariant="premiumAltArt",
                           variantLabel="Premium Alt Art", altReferenceImageUrl="https://images.example/alt-00B/large")
        if entry_product:
            match.entry["tcgplayerProductId"] = entry_product
        self.service._raw_visual_matcher = _FakeVisualMatcher([match, _match("alt-01", 0.9)])  # noqa: SLF001
        with patch.dict(os.environ, {"RAW_MAIN_PRICE_SOURCE": "scrydex"}):
            return self.service.visual_match_scan(raw_payload(scan_id="scan-sv"))["topCandidates"][0]

    BASE_AND_ALT = [("1", "Holofoil"), ("2", "Premium Alt Art")]

    def test_scrydex_variant_with_its_own_price_is_named(self) -> None:
        top = self._scan_scrydex_variant(
            entry_product="2", products=self.BASE_AND_ALT, prices={"Holofoil": 4.45, "Premium Alt Art": 66.38}
        )
        self.assertEqual(top["matchedVariant"], {
            "label": "Premium Alt Art",
            "tcgplayerProductId": "2",
            "imageUrl": "https://tcgplayer-cdn.tcgplayer.com/product/2_in_1000x1000.jpg",
            "source": "scrydex_variant",
        })
        # The name the app gets is a row of the price list it opens.
        prices = {row["variant"]: row["conditions"][0]["market"] for row in self.service.raw_pricing_matrix("alt-00")["variants"]}
        self.assertEqual(prices[top["matchedVariant"]["label"]], 66.38)

    def test_scrydex_variant_without_a_product_uses_its_scrydex_price_and_picture(self) -> None:
        top = self._scan_scrydex_variant(
            entry_product=None, products=self.BASE_AND_ALT[:1], prices={"Holofoil": 4.45, "Premium Alt Art": 60.0}
        )
        self.assertIsNone(top["matchedVariant"]["tcgplayerProductId"])
        self.assertEqual(top["matchedVariant"]["imageUrl"], "https://images.example/alt-00B/large")

    def test_scrydex_variant_product_listed_later_is_picked_up(self) -> None:
        top = self._scan_scrydex_variant(
            entry_product=None, products=self.BASE_AND_ALT, prices={"Holofoil": 4.45, "Premium Alt Art": 60.0}
        )
        self.assertEqual(top["matchedVariant"]["tcgplayerProductId"], "2")

    def test_scrydex_variant_that_cannot_be_priced_is_not_named(self) -> None:
        priced = {"Holofoil": 4.45, "Premium Alt Art": 66.38}
        cases = {
            "no price for the version": dict(entry_product="2", products=self.BASE_AND_ALT, prices={"Holofoil": 4.45}),
            "only another version has a price": dict(
                entry_product="2", products=self.BASE_AND_ALT, prices={"Holofoil": 4.45, "Alt Art": 30.0}),
            "price belongs to another product": dict(
                entry_product="3", products=[*self.BASE_AND_ALT, ("3", "Premium Alt Art")], prices=priced),
            "two products and no telling which": dict(
                entry_product=None, products=[*self.BASE_AND_ALT, ("3", "Premium Alt Art")], prices=priced),
            "only a graded price": dict(
                entry_product="2", products=self.BASE_AND_ALT, prices={"Holofoil": 4.45},
                graded={"variants": {"Premium Alt Art": {"PSA": {"10": {"market": 900.0, "currencyCode": "USD"}}}}}),
        }
        for name, case in cases.items():
            with self.subTest(name):
                self.service.connection.execute("DELETE FROM card_tcgplayer_products WHERE card_id = 'alt-00'")
                self.assertNotIn("matchedVariant", self._scan_scrydex_variant(**case))

    def test_scrydex_variant_priced_in_yen_is_not_named(self) -> None:
        matrix = {"cardID": "alt-00", "currencyCode": "JPY", "variants": [
            {"variant": "Premium Alt Art", "variantKey": "premiumAltArt", "conditions": [{"code": "NM", "market": 9000.0}]}
        ]}
        with patch.object(self.service, "raw_pricing_matrix", return_value=matrix):
            top = self._scan_scrydex_variant(entry_product="2", products=self.BASE_AND_ALT, prices={"Holofoil": 4.45})
        self.assertNotIn("matchedVariant", top)


if __name__ == "__main__":
    unittest.main()
