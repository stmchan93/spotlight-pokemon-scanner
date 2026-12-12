"""Chat tiles name the collection(s) an owned card is in, only for multi-collection owners."""

from __future__ import annotations

import sqlite3
import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from mcp_server.assistant.holding_labels import with_collections  # noqa: E402
from mcp_server.assistant.shared_answers import USER_CARD_KEYS  # noqa: E402

OWNER = "user-a"
OTHER = "user-b"


class HoldingLabelsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = sqlite3.connect(":memory:")
        self.conn.executescript(
            """
            CREATE TABLE collections (id TEXT PRIMARY KEY, owner_user_id TEXT, name TEXT, sort_order INTEGER,
                created_at TEXT, hidden INTEGER DEFAULT 0);
            CREATE TABLE deck_entries (id TEXT PRIMARY KEY, owner_user_id TEXT, card_id TEXT, grader TEXT,
                grade TEXT, quantity INTEGER, collection_id TEXT);
            """
        )
        self.add_collection("c-main", "Main Collection", 0)

    def add_collection(self, cid: str, name: str, order: int, owner: str = OWNER) -> None:
        self.conn.execute(
            "INSERT INTO collections VALUES (?, ?, ?, ?, '2026-01-01', 0)", (cid, owner, name, order)
        )

    def hold(self, eid: str, card_id: str, qty: int, collection_id: str | None, *, owner: str = OWNER,
             grader: str | None = None, grade: str | None = None) -> None:
        self.conn.execute(
            "INSERT INTO deck_entries VALUES (?, ?, ?, ?, ?, ?, ?)",
            (eid, owner, card_id, grader, grade, qty, collection_id),
        )

    def test_single_collection_adds_nothing(self) -> None:
        self.hold("e1", "card-1", 1, "c-main")
        cards = [{"card_id": "card-1", "quantity_owned": 1}]
        self.assertEqual(with_collections(self.conn, OWNER, cards), cards)

    def test_two_collections_names_the_one_holding_it(self) -> None:
        self.add_collection("c-test", "Test", 1)
        self.hold("e1", "card-1", 1, "c-test")
        [tile] = with_collections(self.conn, OWNER, [{"card_id": "card-1", "quantity_owned": 1}])
        self.assertEqual(tile["collections"], [{"id": "c-test", "name": "Test", "quantity": 1}])

    def test_owned_in_both_largest_first_and_unassigned_rows_go_to_default(self) -> None:
        self.add_collection("c-test", "Test", 1)
        self.hold("e1", "card-1", 1, "c-test")
        self.hold("e2", "card-1", 1, None)
        self.hold("e3", "card-1", 1, "c-main")
        [tile] = with_collections(self.conn, OWNER, [{"card_id": "card-1", "quantity_owned": 3}])
        self.assertEqual(
            tile["collections"],
            [{"id": "c-main", "name": "Main Collection", "quantity": 2}, {"id": "c-test", "name": "Test", "quantity": 1}],
        )

    def test_slab_and_raw_tiles_count_separately(self) -> None:
        self.add_collection("c-test", "Test", 1)
        self.hold("e1", "card-1", 1, "c-main")
        self.hold("e2", "card-1", 1, "c-test", grader="PSA", grade="10")
        raw, slab = with_collections(
            self.conn, OWNER,
            [{"card_id": "card-1", "quantity_owned": 1}, {"card_id": "card-1", "quantity_owned": 1,
                                                            "grader": "PSA", "grade": "10"}],
        )
        self.assertEqual([c["name"] for c in raw["collections"]], ["Main Collection"])
        self.assertEqual([c["name"] for c in slab["collections"]], ["Test"])

    def test_owner_scoped_and_unowned_tiles_untouched(self) -> None:
        self.add_collection("c-test", "Test", 1)
        self.add_collection("c-other", "Secret", 0, owner=OTHER)
        self.hold("e1", "card-1", 1, "c-other", owner=OTHER)
        cards = [{"card_id": "card-1", "quantity_owned": None}, {"card_id": "card-1", "quantity_owned": 1}]
        out = with_collections(self.conn, OWNER, cards)
        self.assertNotIn("collections", out[0])
        self.assertNotIn("collections", out[1])

    def test_shared_answers_strip_collection_names(self) -> None:
        self.assertIn("collections", USER_CARD_KEYS)


if __name__ == "__main__":
    unittest.main()
