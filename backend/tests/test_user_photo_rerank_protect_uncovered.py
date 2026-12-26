"""The rerank bonus must not lift a card with user photos past one without any."""
from __future__ import annotations

import sys
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import raw_visual_matcher  # noqa: E402
from raw_visual_index import RawVisualSearchMatch  # noqa: E402
from raw_visual_matcher import RawVisualMatcher  # noqa: E402


class _Pool:
    row_count = 1
    artifact_version = "test"

    def __init__(self, sims: dict[str, float]) -> None:
        self.sims = sims
        self.unique_card_count = len(sims)

    def has_rows_for(self, card_id: str) -> bool:
        return card_id in self.sims

    def max_similarity_for(self, card_id: str, _query: np.ndarray) -> float | None:
        return self.sims.get(card_id)


class ProtectUncoveredTests(unittest.TestCase):
    def rank(self, scores: list[tuple[str, float]], photos: dict[str, float], *, protect: bool):
        matcher = object.__new__(RawVisualMatcher)
        matcher._user_photo_rerank_pool = _Pool(photos)
        matcher.user_photo_rerank_alpha = 0.10
        matcher.user_photo_rerank_threshold = 0.50
        matcher.user_photo_rerank_protect_uncovered = protect
        matches = [
            RawVisualSearchMatch(row_index=i, similarity=score, entry={"providerCardId": card_id})
            for i, (card_id, score) in enumerate(scores)
        ]
        ranked, debug = matcher._apply_user_photo_rerank(
            matches, query_embedding=np.zeros(2, dtype=np.float32), top_k=10
        )
        return [m.entry["providerCardId"] for m in ranked], debug

    # Prod scan 43ebfb6a (2026-12-19): 30th Celebration Pikachu 027 was first.
    NAP_PIKACHU = [("me55-27", 0.523200), ("sv4pt5-131", 0.508685), ("sv5-51", 0.471541)]
    NAP_PHOTOS = {"sv4pt5-131": 0.538347, "sv5-51": 0.567421}

    def test_off_reproduces_the_reported_miss(self) -> None:
        ranked, debug = self.rank(self.NAP_PIKACHU, self.NAP_PHOTOS, protect=False)
        self.assertEqual(ranked[0], "sv4pt5-131")
        self.assertEqual(debug["boostsCapped"], 0)

    def test_on_keeps_the_photo_less_card_first(self) -> None:
        ranked, debug = self.rank(self.NAP_PIKACHU, self.NAP_PHOTOS, protect=True)
        self.assertEqual(ranked[0], "me55-27")
        self.assertEqual(debug["boostsCapped"], 2)

    def test_boost_still_reorders_cards_that_both_have_photos(self) -> None:
        ranked, _ = self.rank([("a", 0.60), ("b", 0.58), ("c", 0.50)], {"a": 0.10, "b": 0.90}, protect=True)
        self.assertEqual(ranked, ["b", "a", "c"])

    def test_photo_less_card_below_does_not_cap_the_boost(self) -> None:
        ranked, debug = self.rank([("a", 0.60), ("b", 0.58), ("c", 0.50)], {"b": 0.90, "a": 0.90}, protect=True)
        self.assertEqual(ranked, ["a", "b", "c"])
        self.assertEqual(debug["boostsCapped"], 0)


class PoolLoadTests(unittest.TestCase):
    """A pool built for another encoder must be skipped, not crash the scan."""

    def loaded_pool(self, *, pool_dim: int):
        here = Path(__file__)
        matcher = object.__new__(RawVisualMatcher)
        matcher._runtime_ready = False
        matcher._runtime_lock = threading.Lock()
        matcher.model_id = "test"
        matcher.adapter_checkpoint_path = None
        matcher.user_photo_rerank_enabled = True
        matcher.user_photo_rerank_npz_path = matcher.user_photo_rerank_manifest_path = here
        matcher._user_photo_rerank_pool = None
        pool = SimpleNamespace(load=lambda: None, embedding_dim=pool_dim)
        with patch.object(raw_visual_matcher, "RawVisualFrozenEncoder", return_value=SimpleNamespace(embedding_dim=768)), \
                patch.object(raw_visual_matcher, "RawVisualUserPhotoRerankPool", return_value=pool):
            matcher._ensure_runtime()
        return matcher._user_photo_rerank_pool

    def test_matching_pool_is_used(self) -> None:
        self.assertIsNotNone(self.loaded_pool(pool_dim=768))

    def test_pool_from_another_encoder_is_skipped(self) -> None:
        self.assertIsNone(self.loaded_pool(pool_dim=512))


if __name__ == "__main__":
    unittest.main()
