"""A card with graded prices but no raw price shows no price, never a slab's."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from catalog_tools import apply_schema, connect, upsert_card  # noqa: E402
from server import PricingContext, SpotlightScanService  # noqa: E402


class RawPriceNeverGradedTests(unittest.TestCase):
    def setUp(self):
        tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(tempdir.cleanup)
        path = Path(tempdir.name) / "db.sqlite"
        connection = connect(path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        upsert_card(
            connection, card_id="mep-131", name="Pokémon RUN Pikachu", set_name="Promos", number="131",
            rarity="Promo", variant="Raw", language="English", game="pokemon", source_provider="scrydex",
            set_id="mep", supertype="Pokémon", source_payload={},
        )
        graded = {"graders": {"CGC": {"10": [{"market": 87.49, "currencyCode": "USD"}]}}}
        connection.execute(
            "INSERT INTO card_price_snapshots (card_id, provider, display_currency_code, graded_contexts_json,"
            " updated_at) VALUES ('mep-131', 'scrydex', 'USD', ?, '2026-12-07T00:00:00Z')",
            (json.dumps(graded),),
        )
        connection.commit()
        connection.close()
        self.service = SpotlightScanService(path, BACKEND_ROOT.parent)
        self.addCleanup(self.service.connection.close)

    def test_card_page_opens_on_raw(self):
        detail = self.service.card_detail("mep-131")
        self.assertIsNone(detail["card"]["pricing"])
        self.assertIsNone(detail["gradedReference"])

    def test_raw_scan_candidate_has_no_price(self):
        candidate = self.service._candidate_payload(
            {"id": "mep-131", "name": "Pokémon RUN Pikachu"},
            pricing_context=PricingContext(mode="raw"), trigger_source="test",
        )
        self.assertIsNone((candidate.get("pricing") or {}).get("market"))


if __name__ == "__main__":
    unittest.main()
