"""A scan lists a card once when the visual index holds both its TCGplayer-only
copy and its Scrydex row (duplicate_cards.py)."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for path in (BACKEND_ROOT, BACKEND_ROOT / "tests"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from test_duplicate_cards import RAIKOU, RAIKOU_COPY, REPO_ROOT, DuplicateCardsCase  # noqa: E402

import server as server_module  # noqa: E402
from raw_visual_index import RawVisualSearchMatch  # noqa: E402
from server import SpotlightScanService  # noqa: E402
from test_scan_two_phase_phase8 import raw_payload  # noqa: E402

POOL = server_module.SCAN_CANDIDATE_POOL_SIZE


def match(card_id, similarity, *, row=0, language="English", **entry) -> RawVisualSearchMatch:
    return RawVisualSearchMatch(row, similarity, {
        "providerCardId": card_id, "name": f"Index {card_id}", "collectorNumber": "1", "language": language,
        "setName": "Index Set", "imageUrl": f"https://index/{card_id}", "sourceProvider": "scrydex", **entry,
    })


class ScanDuplicateTests(DuplicateCardsCase):
    def setUp(self) -> None:
        super().setUp()
        self.raikou(price=12.0)
        self.others = [f"me6-{n}" for n in range(1, POOL + 10)]
        for n, card_id in enumerate(self.others, 1):
            self.card(card_id, f"Card {n}", str(n), pid=str(n), price=1.0)
        self.service = SpotlightScanService(self.path, REPO_ROOT)
        self.addCleanup(self.service.connection.close)
        self.requested: list[dict] = []

    def tail(self, start=0.80) -> list[RawVisualSearchMatch]:
        return [match(card_id, start - 0.001 * n, row=n + 10) for n, card_id in enumerate(self.others)]

    def matcher(self, matches):
        case = self

        class Matcher:
            def match_payload(self, payload, *, top_k=10, spare_k=0):  # noqa: ARG002
                case.requested.append({"top_k": top_k, "spare_k": spare_k})
                return list(matches[: top_k + spare_k]), {"timings": {}}

        self.service._raw_visual_matcher = Matcher()

    def phase(self, matches, **payload):
        self.matcher(matches)
        found, debug, _, other = self.service._run_raw_visual_phase(
            {**raw_payload(scan_id="s"), **payload}, requested_top_k=POOL
        )
        return found, debug, other

    @staticmethod
    def ids(matches) -> list[str]:
        return [m.entry["providerCardId"] for m in matches]

    def test_no_copy_in_the_list_changes_nothing_and_reads_nothing(self) -> None:
        matches = [match(RAIKOU, 0.9), *self.tail()]
        self.matcher(matches)
        with mock.patch.object(server_module, "cards_by_ids", side_effect=AssertionError("no read expected")):
            found, debug, other = self.phase(matches)
        self.assertEqual(len(found), POOL)
        self.assertTrue(all(a is b for a, b in zip(found, matches)))
        self.assertEqual((debug, other), ({"timings": {}}, []))

    def test_copy_without_a_scrydex_card_is_untouched(self) -> None:
        self.card("tcgplayer-900", "Only TCGplayer", "900", pid="900")
        matches = [match("tcgplayer-900", 0.9), *self.tail()]
        found, debug, _ = self.phase(matches)
        self.assertTrue(all(a is b for a, b in zip(found, matches)))
        self.assertNotIn("duplicateCardIds", debug)

    def test_copy_wins_top_1(self) -> None:
        found, debug, _ = self.phase([match(RAIKOU_COPY, 0.91, row=7), match(RAIKOU, 0.90, row=3), *self.tail()])
        self.assertEqual(self.ids(found)[0], RAIKOU)
        self.assertEqual((found[0].similarity, found[0].row_index), (0.91, 7))
        self.assertEqual(found[0].entry["name"], "Raikou ex")
        self.assertEqual(found[0].entry["collectorNumber"], "136/103")
        self.assertEqual(found[0].entry["setId"], "me6")
        self.assertEqual(found[0].entry["imageUrl"], f"https://img.example/{RAIKOU}.png")
        self.assertEqual((len(found), len(set(self.ids(found)))), (POOL, POOL))
        self.assertEqual(debug["duplicateCardIds"], {RAIKOU_COPY: RAIKOU})
        self.assertEqual(self.requested[-1]["top_k"], POOL)

    def test_scrydex_row_wins_and_keeps_its_art_version(self) -> None:
        winner = match(RAIKOU, 0.91, row=3, referenceSource="tcgplayer", tcgplayerProductId="55")
        found, _, _ = self.phase([winner, match(RAIKOU_COPY, 0.90, row=7), *self.tail()])
        self.assertIs(found[0], winner)
        self.assertNotIn(RAIKOU_COPY, self.ids(found))

    def test_only_the_copy_is_in_the_list(self) -> None:
        found, _, _ = self.phase([match("me6-1", 0.9), match(RAIKOU_COPY, 0.88), *self.tail()[1:]])
        self.assertEqual(self.ids(found)[:2], ["me6-1", RAIKOU])

    def test_printings_with_another_product_or_number_stay_apart(self) -> None:
        self.card("me6-200", "Raikou ex", "200", pid="999")
        self.card("tcgplayer-999", "Raikou ex", "201", pid="999")
        found, debug, _ = self.phase([match("me6-200", 0.9), match("tcgplayer-999", 0.89), match(RAIKOU, 0.88)])
        self.assertEqual(self.ids(found), ["me6-200", "tcgplayer-999", RAIKOU])
        self.assertNotIn("duplicateCardIds", debug)

    def test_language_toggle_over_fetches_already(self) -> None:
        japanese = match("jp-1", 0.7, language="Japanese")
        found, _, other = self.phase(
            [match(RAIKOU_COPY, 0.91), match(RAIKOU, 0.90), *self.tail(), japanese], cardLanguage="english"
        )
        self.assertEqual((self.ids(found)[0], len(found)), (RAIKOU, POOL))
        self.assertEqual(self.ids(other), ["jp-1"])
        self.assertEqual(self.requested[-1], {"top_k": POOL * 3, "spare_k": 0})

    def test_scan_response_confidence_and_stored_rows_agree(self) -> None:
        self.matcher([match(RAIKOU_COPY, 0.91), match(RAIKOU, 0.905), *self.tail()])
        response = self.service.visual_match_scan(raw_payload(scan_id="scan-dup"))
        top = response["topCandidates"]
        self.assertEqual((top[0]["candidate"]["id"], len(top)), (RAIKOU, 10))
        self.assertEqual(top[0]["candidate"]["setName"], "Delta Reign")
        # 0.91 vs 0.80, not vs the same card's second row.
        self.assertEqual((response["confidence"], response["confidenceDetail"]["margin"]), ("high", 0.11))
        conn = self.service.connection
        row = conn.execute("SELECT predicted_card_id, response_json FROM scan_events WHERE scan_id = 'scan-dup'").fetchone()
        self.assertEqual(row[0], RAIKOU)
        self.assertEqual(json.loads(row[1])["topCandidates"][0]["candidate"]["id"], RAIKOU)
        stored = [r[0] for r in conn.execute(
            "SELECT card_id FROM scan_prediction_candidates WHERE scan_id = 'scan-dup' ORDER BY rank")]
        self.assertEqual((stored[0], len(stored), len(set(stored))), (RAIKOU, POOL, POOL))
        self.assertNotIn(RAIKOU_COPY, stored)
        priced = [r[0] for r in conn.execute(
            "SELECT card_id FROM scan_price_observations WHERE scan_id = 'scan-dup'")]
        self.assertNotIn(RAIKOU_COPY, priced)
        pending = self.service._pending_visual_scan("scan-dup")
        self.assertEqual(pending.visual_matches[0].entry["providerCardId"], RAIKOU)


if __name__ == "__main__":
    unittest.main()