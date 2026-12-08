"""Low-confidence art-tag retry for POST /api/v1/assistant/search: before a facet is dropped,
the same filter retries once with tags down to LOOSE_MIN_CONFIDENCE ("luffy eating": Luffy
holding meat is tagged eating at 0.5). A hit is a normal result, not a relaxed one."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, bearer  # noqa: E402

if HAVE_DEPS:
    import art_search
    from catalog_tools import utc_now


def tag_art(conn, card_id: str, *tags: tuple[str, str, float]) -> None:
    """One art group per card, tagged (facet, value, confidence)."""
    conn.execute(
        "INSERT INTO card_art_groups (art_group_id, representative_card_id, tags_json, alt_text, tagger_model, "
        "prompt_version, vocab_version, tagged_at) VALUES (?, ?, '{}', 'art', 'm', 'p1', 'v1.1', ?)",
        (card_id, card_id, utc_now()),
    )
    conn.execute(
        "INSERT INTO card_art_group_members (card_id, art_group_id, link_source) VALUES (?, ?, 'self')",
        (card_id, card_id),
    )
    conn.executemany(
        "INSERT INTO card_art_tags (art_group_id, facet, value, role, confidence) VALUES (?, ?, ?, NULL, ?)",
        [(card_id, facet, value, confidence) for facet, value, confidence in tags],
    )
    conn.commit()


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class LooseTagRetryTests(AssistantCase):
    def build(self, **overrides):
        overrides.setdefault("search_enabled", True)
        super().build(**overrides)

    def _seed(self) -> None:
        super()._seed()
        self.card("ssp-9", "Pikachu", number="9")
        self.card("ssp-10", "Charizard", number="10")
        self.price("ssp-9", 30.0)
        self.conn.commit()

    def tag(self, card_id: str, *tags: tuple[str, str, float]) -> None:
        tag_art(self.conn, card_id, *tags)

    def search(self, body: dict) -> dict:
        response = self.http.post("/api/v1/assistant/search", json={"game": "pokemon", "limit": 10, **body},
                                  headers=bearer(USER_A))
        self.assertEqual(response.status_code, 200)
        return response.json()

    def ids(self, body: dict) -> list[str]:
        return [row["id"] for row in body["results"]]

    def eating(self, name: str, **extra) -> dict:
        return self.search({"interpretation": {"filter": {"text": name, "activity": ["eating"]}}, **extra})

    def test_weak_tag_is_found_without_relaxing(self) -> None:
        self.assertLess(art_search.LOOSE_MIN_CONFIDENCE, 0.5)
        self.assertLess(0.5, art_search.MIN_CONFIDENCE)
        self.tag("ssp-1", ("activity", "eating", 0.5))
        with self.assertLogs("ekalight.assistant", level="INFO") as logs:
            body = self.eating("Pikachu")
        self.assertEqual(self.ids(body), ["ssp-1"])
        self.assertNotIn("relaxed", body)
        self.assertEqual(body["interpretation"]["filter"], {"text": "Pikachu", "activity": ["eating"]})
        self.assertIn("Eating", [chip["label"] for chip in body["chips"]])
        self.assertTrue(any("loose=1" in line for line in logs.output))
        self.assertEqual(self.client.messages.calls, [])

    def test_typed_query_uses_loose_retry(self) -> None:
        self.tag("ssp-1", ("activity", "eating", 0.5))
        body = self.search({"query": "pikachu eating"})
        self.assertEqual(body["intent"], "search")
        self.assertEqual(self.ids(body), ["ssp-1"])
        self.assertNotIn("relaxed", body)
        self.assertEqual(self.client.messages.calls, [])

    def test_tag_below_loose_floor_still_relaxes(self) -> None:
        self.tag("ssp-1", ("activity", "eating", 0.3))
        with self.assertLogs("ekalight.assistant", level="INFO") as logs:
            body = self.eating("Pikachu")
        self.assertEqual(sorted(self.ids(body)), ["ssp-1", "ssp-9"])
        self.assertEqual(body["relaxed"]["dropped"], ["activity"])
        self.assertFalse(any("loose=1" in line for line in logs.output))
        self.assertEqual(self.client.messages.calls, [])

    def test_confident_results_skip_the_loose_pass(self) -> None:
        self.tag("ssp-2", ("activity", "eating", 0.9))
        self.tag("ssp-10", ("activity", "eating", 0.5))
        calls: list = []
        original = self.tools.search_cards

        def spy(*args, **kwargs):
            calls.append(kwargs.get("min_confidence"))
            return original(*args, **kwargs)

        self.tools.search_cards = spy
        with self.assertLogs("ekalight.assistant", level="INFO") as logs:
            body = self.eating("Charizard")
        self.assertEqual(self.ids(body), ["ssp-2"])  # the 0.5 Charizard stays out
        self.assertNotIn("relaxed", body)
        self.assertEqual(calls, [None])
        self.assertFalse(any("loose=1" in line for line in logs.output))

    def test_loose_mode_carries_to_the_next_page(self) -> None:
        self.tag("ssp-1", ("activity", "eating", 0.5))
        self.tag("ssp-9", ("activity", "eating", 0.45))
        first = self.eating("Pikachu", limit=1)
        self.assertEqual(self.ids(first), ["ssp-1"])  # higher confidence ranks first
        self.assertTrue(first["nextCursor"])
        second = self.search({"interpretation": first["interpretation"], "cursor": first["nextCursor"], "limit": 1})
        self.assertEqual(self.ids(second), ["ssp-9"])
        self.assertNotIn("relaxed", second)
        self.assertIsNone(second["nextCursor"])

    def test_change_sort_and_non_tag_filters_skip_loose(self) -> None:
        from mcp_server.assistant.smart_search import sanitize_interpretation, uses_loose_tags

        self.assertTrue(uses_loose_tags(sanitize_interpretation({"filter": {"text": "Luffy", "activity": ["eating"]}})))
        self.assertTrue(uses_loose_tags(sanitize_interpretation({"filter": {"pokemon": ["Pikachu"]}})))
        self.assertFalse(uses_loose_tags(sanitize_interpretation({"filter": {"text": "Pikachu", "language": "japanese"}})))
        self.assertFalse(uses_loose_tags(sanitize_interpretation({"filter": {"art_text": "leaf"}})))
        self.assertFalse(uses_loose_tags(sanitize_interpretation(
            {"filter": {"activity": ["eating"]}, "sort": "change_desc"})))


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class ArtSearchMinConfidenceTests(AssistantCase):
    def test_default_unchanged_and_cursor_fingerprint_differs(self) -> None:
        tag_art(self.conn, "ssp-1", ("activity", "eating", 0.5))
        tag_art(self.conn, "ssp-3", ("activity", "eating", 0.45))
        card_filter = {"activity": ["eating"]}
        self.assertEqual(art_search.search_card_ids(self.conn, card_filter)["card_ids"], [])
        loose = art_search.search_card_ids(self.conn, card_filter, min_confidence=0.4, limit=1)
        self.assertEqual(loose["card_ids"], ["ssp-1"])
        # A loose cursor is rejected by a strict query and vice versa.
        with self.assertRaises(art_search.ArtFilterError):
            art_search.search_card_ids(self.conn, card_filter, cursor=loose["next_cursor"])
        page2 = art_search.search_card_ids(self.conn, card_filter, min_confidence=0.4, cursor=loose["next_cursor"])
        self.assertEqual(page2["card_ids"], ["ssp-3"])
        for bad in ("x", 2, True):
            with self.assertRaises(art_search.ArtFilterError):
                art_search.search_card_ids(self.conn, card_filter, min_confidence=bad)


if __name__ == "__main__":
    unittest.main()
