from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for folder in (BACKEND_ROOT, BACKEND_ROOT / "tools"):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))

import photo_card_ai_match_eval as tool  # noqa: E402

LIMITS = tool.Thresholds(min_score=0.6, min_margin=0.03, unreadable_score=0.5)


def variant(top: list, named: list) -> dict:
    return {"top": top, "named": named}


class NameTests(unittest.TestCase):
    def test_lookup_by_exact_name_japanese_alias_and_species(self) -> None:
        lookup = tool.NameLookup.build(
            [
                {"name": "Charizard-EX", "titleAliases": []},
                {"name": "Koffing", "titleAliases": ["ドガース"]},
                {"name": "Dark Charizard", "titleAliases": None},
            ]
        )
        self.assertEqual(lookup.rows(["Charizard EX"]), ([0], [0, 2]))
        self.assertEqual(lookup.rows(["ドガース"]), ([1], [1]))
        self.assertEqual(lookup.rows(["Pokémon (card back)"]), ([], []))

    def test_species_key_drops_owners_and_forms(self) -> None:
        for name in ("Mega Charizard X ex", "Charizard V", "Blaine's Charizard", "M Charizard-EX"):
            self.assertEqual(tool.species_key(name), "charizard")
        # A name made only of form words keeps them.
        self.assertEqual(tool.species_key("Mega"), "mega")


class CropTests(unittest.TestCase):
    def test_orientations_follow_the_box_shape(self) -> None:
        self.assertEqual(tool.orientations([0.0, 0.0, 0.5, 0.7], 100, 100), (0, 2))
        self.assertEqual(tool.orientations([0.0, 0.0, 0.7, 0.5], 100, 100), (1, 3))
        self.assertEqual(tool.orientations([0.0, 0.0, 0.5, 0.5], 100, 100), (0, 1, 2, 3))

    def test_cut_turns_a_sideways_card_upright(self) -> None:
        # Landscape card whose top edge (white) is on the right.
        photo = np.zeros((100, 140, 3), dtype=np.uint8)
        photo[:, 120:] = 255
        quad = tool.box_quad([0.0, 0.0, 1.0, 1.0], 140, 100, 0.0)
        upright = tool.cut(photo, quad, 1)
        self.assertEqual(upright.shape, (880, 630, 3))
        self.assertGreater(upright[:80].mean(), 200)
        self.assertLess(upright[400:].mean(), 10)
        self.assertGreater(tool.cut(photo, quad, 3)[-80:].mean(), 200)

    def test_refine_finds_the_card_edge_inside_a_loose_box(self) -> None:
        photo = np.full((400, 400, 3), 20, dtype=np.uint8)
        photo[60:340, 100:300] = 220  # 200x280, a card's shape
        quad = tool.refine_quad(photo, [0.2, 0.1, 0.8, 0.9])
        assert quad is not None
        self.assertTrue(np.allclose(quad[0], [100, 60], atol=6))
        self.assertTrue(np.allclose(quad[2], [300, 340], atol=6))
        self.assertIsNone(tool.refine_quad(np.zeros((400, 400, 3), dtype=np.uint8), [0.2, 0.1, 0.8, 0.9]))

    def test_tiny_boxes_are_not_cut(self) -> None:
        photo = np.zeros((100, 100, 3), dtype=np.uint8)
        self.assertEqual(tool.card_crops(photo, {"box": [0.1, 0.1, 0.12, 0.5]}), [])


class DecideTests(unittest.TestCase):
    def outcome(self, variants: list, known: set) -> tuple:
        result = tool.decide(variants, known, LIMITS)
        return result["outcome"], result["card_id"]

    def test_confirmed_needs_name_score_and_a_clear_printing(self) -> None:
        clear = variant([["a", 0.8]], [["a", 0.8], ["b", 0.7]])
        close = variant([["a", 0.8]], [["a", 0.8], ["b", 0.79]])
        weak = variant([["a", 0.55]], [["a", 0.55], ["b", 0.4]])
        self.assertEqual(self.outcome([clear], {"a", "b"}), ("confirmed", "a"))
        self.assertEqual(self.outcome([close], {"a", "b"}), ("ask", "a"))
        self.assertEqual(self.outcome([weak], {"a", "b"}), ("ask", "a"))

    def test_the_best_crop_decides(self) -> None:
        upside_down = variant([["z", 0.5]], [["b", 0.4], ["a", 0.3]])
        upright = variant([["a", 0.9]], [["a", 0.9], ["b", 0.6]])
        self.assertEqual(self.outcome([upside_down, upright], {"a", "b"}), ("confirmed", "a"))

    def test_disagreement_asks_with_the_named_card_and_gives_up_when_both_are_weak(self) -> None:
        limits = tool.Thresholds(0.6, 0.03, 0.5, min_ai_confidence=0.4)
        weak = [variant([["z", 0.45]], [["a", 0.4]])]
        self.assertEqual(self.outcome([variant([["z", 0.8]], [["a", 0.5]])], {"a"}), ("ask", "a"))
        self.assertEqual(tool.decide(weak, {"a"}, limits, ai_confidence=0.8)["outcome"], "ask")
        self.assertEqual(tool.decide(weak, {"a"}, limits, ai_confidence=0.2)["outcome"], "unreadable")

    def test_a_small_card_is_never_confirmed(self) -> None:
        limits = tool.Thresholds(0.6, 0.03, 0.5, min_card_width=110)
        clear = [variant([["a", 0.9]], [["a", 0.9], ["b", 0.6]])]
        self.assertEqual(tool.decide(clear, {"a", "b"}, limits, card_width=109)["outcome"], "ask")
        self.assertEqual(tool.decide(clear, {"a", "b"}, limits, card_width=110)["outcome"], "confirmed")

    def test_a_name_the_catalog_does_not_have_is_never_confirmed(self) -> None:
        self.assertEqual(self.outcome([variant([["z", 0.9]], [])], set()), ("ask", "z"))
        self.assertEqual(self.outcome([variant([["z", 0.4]], [])], set()), ("unreadable", None))
        self.assertEqual(self.outcome([], {"a"}), ("unreadable", None))


if __name__ == "__main__":
    unittest.main()
