"""Photo-cards mode of /api/v1/scan/binder-page/prepare (chat photos): the server
finds every card in a full photo, stores one crop per card, and grid-inferred
cells only count as cards when the matcher is confident."""

from __future__ import annotations

import base64
import unittest
import io
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

import server as server_module  # noqa: E402
from photo_card_detector import find_photo_cards  # noqa: E402
from test_binder_page_prepare import (  # noqa: E402
    BinderPageStoreTestCase,
    CapturingVisualMatcher,
    _fake_match,
)
from test_scan_two_phase_phase8 import raw_payload  # noqa: E402

CARD_W, CARD_H = 200, 280


def _photo(*, faint: frozenset[int] = frozenset(), sideways: bool = False) -> bytes:
    """3x3 cards on a dark table. A `faint` card has no visible edge (same
    tone as the table), so only grid completion can find it."""
    width, height = (1000, 760) if sideways else (760, 1000)
    image = Image.new("RGB", (width, height), (30, 30, 34))
    draw = ImageDraw.Draw(image)
    cw, ch = (CARD_H, CARD_W) if sideways else (CARD_W, CARD_H)
    for index in range(9):
        row, column = divmod(index, 3)
        x0, y0 = 40 + column * (cw + 30), 40 + row * (ch + 30)
        if index in faint:
            draw.rectangle((x0 + 30, y0 + 30, x0 + cw - 30, y0 + ch - 30), fill=(34, 34, 38))
            continue
        draw.rectangle((x0, y0, x0 + cw, y0 + ch), fill=(235, 210, 60))
        draw.rectangle((x0 + 14, y0 + 14, x0 + cw - 14, y0 + ch - 14), fill=(60 + index * 20, 90, 160))
    out = io.BytesIO()
    image.save(out, format="JPEG", quality=92)
    return out.getvalue()


def _bgr(jpeg: bytes) -> np.ndarray:
    with Image.open(io.BytesIO(jpeg)) as decoded:
        return np.asarray(decoded.convert("RGB"))[:, :, ::-1].copy()


class PhotoCardDetectorTests(unittest.TestCase):
    def test_finds_every_card_in_a_grid(self) -> None:
        cards = find_photo_cards(_bgr(_photo()))
        self.assertEqual(len(cards), 9)
        self.assertFalse(any(card.inferred for card in cards))
        self.assertFalse(any(card.sideways for card in cards))

    def test_grid_completion_proposes_the_card_with_no_edge(self) -> None:
        cards = find_photo_cards(_bgr(_photo(faint=frozenset({4}))))
        self.assertEqual(len(cards), 9)
        inferred = [card for card in cards if card.inferred]
        self.assertEqual(len(inferred), 1)
        center = inferred[0].quad.mean(0)
        # Cell 4 = the middle card.
        self.assertAlmostEqual(float(center[0]), 40 + CARD_W * 1.5 + 30, delta=25)
        self.assertAlmostEqual(float(center[1]), 40 + CARD_H * 1.5 + 30, delta=25)

    def test_outer_card_edge_beats_the_inner_art_box(self) -> None:
        cards = find_photo_cards(_bgr(_photo()))
        widths = sorted(float(np.ptp(card.quad[:, 0])) for card in cards)
        self.assertGreater(widths[0], CARD_W * 0.9)

    def test_blank_photo_finds_nothing(self) -> None:
        out = io.BytesIO()
        Image.new("RGB", (800, 600), (40, 40, 40)).save(out, format="JPEG")
        self.assertEqual(find_photo_cards(_bgr(out.getvalue())), [])


class PhotoCardsPrepareTests(BinderPageStoreTestCase):
    def _prepare(self, jpeg: bytes) -> dict:
        return self.service.prepare_binder_page(
            {"detectCards": True, "pageImage": {"jpegBase64": base64.b64encode(jpeg).decode("ascii")}}
        )

    def test_prepare_stores_one_630x880_crop_per_card(self) -> None:
        response = self._prepare(_photo())
        self.assertEqual(response["pocketCount"], 9)
        self.assertEqual(len(response["cards"]), 9)
        self.assertEqual(response["cards"][0]["pocketIndexes"], [0])
        x0, y0, x1, y1 = response["cards"][0]["box"]
        self.assertTrue(0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1)
        entry = server_module._binder_page_store[response["pageToken"]]
        for pocket in entry["pockets"]:
            with Image.open(io.BytesIO(pocket)) as decoded:
                self.assertEqual(decoded.size, (630, 880))

    def test_sideways_cards_store_both_upright_guesses(self) -> None:
        response = self._prepare(_photo(sideways=True))
        self.assertEqual(len(response["cards"]), 9)
        self.assertEqual(response["pocketCount"], 18)
        self.assertEqual(response["cards"][0]["pocketIndexes"], [0, 1])

    def test_no_cards_returns_an_empty_list(self) -> None:
        out = io.BytesIO()
        Image.new("RGB", (800, 600), (40, 40, 40)).save(out, format="JPEG")
        response = self._prepare(out.getvalue())
        self.assertEqual(response["cards"], [])
        self.assertEqual(response["pocketCount"], 0)

    def test_weak_match_on_an_inferred_cell_is_reported_empty(self) -> None:
        class WeakMatcher(CapturingVisualMatcher):
            def match_payload(self, payload, *, top_k: int = 10, prepared=None, **_kwargs):  # noqa: ARG002
                super().match_payload(payload, top_k=top_k, prepared=prepared)
                return [_fake_match("obf-223", similarity=0.45)], {"source": "fake", "timings": {"embeddingMs": 1.0}}

        self.service._raw_visual_matcher = WeakMatcher()
        response = self._prepare(_photo(faint=frozenset({4})))
        token = response["pageToken"]
        inferred_index = next(c["pocketIndexes"][0] for c in response["cards"] if c["inferred"])
        found_index = next(c["pocketIndexes"][0] for c in response["cards"] if not c["inferred"])

        def reference(pocket_index: int, scan_id: str) -> dict:
            payload = raw_payload(scan_id=scan_id, jpeg_base64=None)
            payload["binderPage"] = {"pageToken": token, "pocketIndex": pocket_index}
            return payload

        self.assertTrue(self.service.visual_match_scan(reference(inferred_index, "scan-inferred")).get("emptyPocket"))
        # An edge-found card keeps its weak match: it is a card the matcher isn't sure of.
        self.assertNotIn("emptyPocket", self.service.visual_match_scan(reference(found_index, "scan-found")))

    def test_confident_match_on_an_inferred_cell_is_a_card(self) -> None:
        self.service._raw_visual_matcher = CapturingVisualMatcher()
        response = self._prepare(_photo(faint=frozenset({4})))
        inferred_index = next(c["pocketIndexes"][0] for c in response["cards"] if c["inferred"])
        payload = raw_payload(scan_id="scan-inferred-ok", jpeg_base64=None)
        payload["binderPage"] = {"pageToken": response["pageToken"], "pocketIndex": inferred_index}
        self.assertNotIn("emptyPocket", self.service.visual_match_scan(payload))

    def _first_card_scan(self, *, similarity: float, sideways: bool) -> dict:
        class FixedMatcher(CapturingVisualMatcher):
            def match_payload(self, payload, *, top_k: int = 10, prepared=None, **_kwargs):  # noqa: ARG002
                return [_fake_match("obf-223", similarity=similarity)], {
                    "source": "fake", "timings": {"embeddingMs": 1.0},
                }

        self.service._raw_visual_matcher = FixedMatcher()
        response = self._prepare(_photo(sideways=sideways))
        self.assertFalse(any(card["inferred"] for card in response["cards"]))
        payload = raw_payload(scan_id="scan-first-card", jpeg_base64=None)
        payload["binderPage"] = {"pageToken": response["pageToken"], "pocketIndex": 0}
        return self.service.visual_match_scan(payload)

    def test_weak_match_on_a_sideways_card_is_dropped(self) -> None:
        self.assertTrue(self._first_card_scan(similarity=0.4747, sideways=True).get("emptyPocket"))

    def test_strong_match_on_a_sideways_card_is_kept(self) -> None:
        self.assertNotIn("emptyPocket", self._first_card_scan(similarity=0.718, sideways=True))

    def test_weak_match_on_an_upright_card_is_kept(self) -> None:
        self.assertNotIn("emptyPocket", self._first_card_scan(similarity=0.4747, sideways=False))


if __name__ == "__main__":

    unittest.main()
