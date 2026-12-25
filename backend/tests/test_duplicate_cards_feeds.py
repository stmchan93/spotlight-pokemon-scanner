"""App feeds list a card once when the catalog holds both its TCGplayer-only copy
and its Scrydex row (duplicate_cards.py)."""

from __future__ import annotations

import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for path in (BACKEND_ROOT, BACKEND_ROOT / "tests"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from test_duplicate_cards import OWNER, RAIKOU, RAIKOU_COPY, DuplicateCardsCase  # noqa: E402

import for_you  # noqa: E402
import hot_cards  # noqa: E402
import market_analytics  # noqa: E402
import market_index  # noqa: E402
import meta_pulse  # noqa: E402
import set_spotlight  # noqa: E402
from duplicate_cards import canonical_ids, drop_copies  # noqa: E402
from market_movers import compute_top_movers  # noqa: E402
from market_trending import compute_trending_cards  # noqa: E402
from server import _apply_price_history_cells_schema_patch  # noqa: E402
from similar_cards import build_similar_cards_payload, ensure_schema, nearest_neighbours  # noqa: E402
from watchlist_suggestions import build_watchlist_suggestions  # noqa: E402

NOW = datetime.now(timezone.utc)
TODAY = NOW.date()


class FeedCase(DuplicateCardsCase):
    def history(self, card_id, then, now, *, days=40) -> None:
        """One main-lane USD price a day, moving evenly from then to now."""
        for offset in range(days + 1):
            price = round(then + (now - then) * (days - offset) / days, 2)
            self.conn.execute(
                "INSERT INTO card_price_history_daily (card_id, provider, price_date, display_currency_code, "
                "main_raw_market_price, main_raw_variant, updated_at) VALUES (?, 'scrydex', ?, 'USD', ?, 'Normal', ?)",
                (card_id, (TODAY - timedelta(days=offset)).isoformat(), price, NOW.isoformat()),
            )
        self.conn.commit()

    def deck(self, card_id) -> None:
        self.conn.execute(
            "INSERT INTO deck_entries (id, owner_user_id, identity_key, item_kind, card_id, condition, quantity, "
            "added_at, updated_at) VALUES (?, ?, ?, 'raw', ?, 'near_mint', 1, ?, ?)",
            (f"d-{card_id}", OWNER, card_id, card_id, NOW.isoformat(), NOW.isoformat()),
        )
        self.conn.commit()

    def scan(self, card_id, *, user=OWNER, minutes=5) -> None:
        self.conn.execute(
            "INSERT INTO scan_events (scan_id, owner_user_id, created_at, request_json, response_json, "
            "matcher_source, matcher_version, predicted_card_id) VALUES (?, ?, ?, '{}', '{}', 'visualIndex', 't', ?)",
            (f"s-{user}-{card_id}-{minutes}", user, (NOW - timedelta(minutes=minutes)).isoformat(), card_id),
        )
        self.conn.commit()


class DropCopiesTests(FeedCase):
    def test_copy_goes_only_when_its_card_is_there(self) -> None:
        self.raikou()
        self.assertEqual(drop_copies(self.conn, {RAIKOU_COPY: 1, "x": 2, RAIKOU: 3}), {"x": 2, RAIKOU: 3})
        self.assertEqual(drop_copies(self.conn, {RAIKOU_COPY: 1, "x": 2}), {RAIKOU_COPY: 1, "x": 2})


class MarketListTests(FeedCase):
    def setUp(self) -> None:
        super().setUp()
        self.raikou()
        for n in range(1, 7):
            self.card(f"me6-{n}", f"Card {n}", str(n), pid=str(n))
            self.history(f"me6-{n}", 30.0, 40.0 - n)

    def movers(self) -> list[dict]:
        payload = compute_top_movers(self.conn, today=TODAY)
        return next(game["items"] for game in payload["games"] if game["game"] == "pokemon")

    def trending(self) -> list[dict]:
        return compute_trending_cards(self.conn, window="7d", today=TODAY, limit=5)["items"]

    def test_top_trends_and_trending_list_the_card_once_and_stay_full(self) -> None:
        self.history(RAIKOU, 30.0, 45.0)
        self.history(RAIKOU_COPY, 30.0, 45.0)
        for items in (self.movers(), self.trending()):
            ids = [item["cardId"] for item in items]
            self.assertEqual(ids[0], RAIKOU)
            self.assertEqual((len(ids), len(set(ids))), (5, 5))
            self.assertNotIn(RAIKOU_COPY, ids)

    def test_a_new_scrydex_row_is_shown_with_the_copys_move(self) -> None:
        self.history(RAIKOU, 45.0, 45.0, days=2)
        self.history(RAIKOU_COPY, 30.0, 45.0)
        for items in (self.movers(), self.trending()):
            self.assertEqual((items[0]["cardId"], items[0]["setName"]), (RAIKOU, "Delta Reign"))
            self.assertGreater(items[0]["changePercent"], 5)
            self.assertNotIn(RAIKOU_COPY, [item["cardId"] for item in items])

    def test_market_analytics_counts_the_card_once_but_keeps_both_trend_rows(self) -> None:
        self.history(RAIKOU, 45.0, 45.0, days=2)
        self.history(RAIKOU_COPY, 30.0, 45.0)
        _apply_price_history_cells_schema_patch(self.conn)
        trends: dict = {}
        _, payloads, sets = market_analytics.compute_market_analytics(
            self.conn, today=TODAY, games=("pokemon",), card_trends=trends
        )
        payload = payloads[("pokemon", 30)]
        self.assertEqual(payload["cardsRising"][0]["cardId"], RAIKOU)
        self.assertNotIn(RAIKOU_COPY, str(payloads))
        self.assertNotIn(RAIKOU_COPY, str(sets))
        self.assertEqual(payload["pulse"]["breadth"]["up"], 7)
        self.assertIn((RAIKOU_COPY, 30), trends)

    def test_market_index_basket_holds_the_card_once(self) -> None:
        self.history(RAIKOU, 45.0, 45.0)
        self.history(RAIKOU_COPY, 45.0, 45.0)
        selector = market_index._Selector(self.conn, market_index.eligible_cards(self.conn, ("pokemon",)))
        ids = [member.card_id for member in selector.select("pokemon", TODAY)]
        self.assertEqual((ids[0], len(ids)), (RAIKOU, 7))
        self.assertNotIn(RAIKOU_COPY, ids)

    def test_meta_pulse_groups(self) -> None:
        self.history(RAIKOU, 30.0, 45.0)
        self.history(RAIKOU_COPY, 30.0, 45.0)
        self.conn.execute("UPDATE cards SET rarity = 'Special Illustration Rare'")
        self.conn.commit()
        meta_pulse.compute_meta_pulse(
            self.conn, games=("pokemon",), windows=(30,), today=TODAY, min_group_cards=3, min_moved_cards=1
        )
        stored = {row[0] for row in self.conn.execute("SELECT card_id FROM meta_pulse_cards")}
        self.assertIn(RAIKOU, stored)
        self.assertNotIn(RAIKOU_COPY, stored)

    def test_meta_pulse_rows_stored_before_the_pair_existed(self) -> None:
        self.test_meta_pulse_groups()
        group = self.conn.execute(
            "SELECT group_key FROM meta_pulse_cards WHERE card_id = ? LIMIT 1", (RAIKOU,)
        ).fetchone()[0]
        self.conn.execute("UPDATE meta_pulse_cards SET rank = rank + 1000 WHERE group_key = ?", (group,))
        self.conn.execute("UPDATE meta_pulse_cards SET rank = rank - 999 WHERE group_key = ?", (group,))
        columns = [row[1] for row in self.conn.execute("PRAGMA table_info(meta_pulse_cards)")]
        values = ", ".join({"card_id": f"'{RAIKOU_COPY}'", "rank": "1"}.get(name, name) for name in columns)
        self.conn.execute(
            f"INSERT INTO meta_pulse_cards ({', '.join(columns)}) SELECT {values} FROM meta_pulse_cards "
            "WHERE group_key = ? AND card_id = ?", (group, RAIKOU),
        )
        as_of = meta_pulse._latest_as_of(self.conn, "pokemon")
        for limit in (1, 3):
            groups = meta_pulse._load_group_dicts(
                self.conn, game="pokemon", as_of=as_of, window_days=30, group_key=group, kind=None,
                top_cards_limit=limit,
            )
            ids = [card["cardId"] for card in groups[0]["topCards"]]
            self.assertEqual(len(ids), limit)
            self.assertNotIn(RAIKOU_COPY, ids)

    def test_set_spotlight_counts_a_copy_in_its_scrydex_set(self) -> None:
        self.assertEqual(set_spotlight._card_sets(self.conn)[RAIKOU_COPY][0], "me6")

    def test_hot_cards_counts_people_of_both_rows_once(self) -> None:
        for user, card_id in (("u1", RAIKOU), ("u2", RAIKOU_COPY), ("u3", RAIKOU_COPY), ("u3", RAIKOU)):
            self.scan(card_id, user=user)
        self.scan(RAIKOU_COPY, user="u9", minutes=3 * 24 * 60)
        hot_cards.compute_hot_cards(self.conn, now=NOW, min_distinct_users=1, min_card_users=3, baseline_floor=0.01)
        rows = self.conn.execute("SELECT card_id, distinct_users, baseline_rate FROM hot_cards").fetchall()
        self.assertEqual([tuple(row)[:2] for row in rows], [(RAIKOU, 3)])
        self.assertAlmostEqual(rows[0][2], 1 / hot_cards.DEFAULT_BASELINE_DAYS)


class PersonalFeedTests(FeedCase):
    def setUp(self) -> None:
        super().setUp()
        self.raikou()

    def test_watchlist_suggestions(self) -> None:
        self.card("me6-2", "Eevee", "2", pid="2")
        self.scan(RAIKOU_COPY, minutes=1)
        self.scan(RAIKOU, minutes=2)
        self.scan("me6-2", minutes=3)
        items = build_watchlist_suggestions(self.conn, OWNER, limit=2)["items"]
        self.assertEqual([(i["cardId"], i["setName"]) for i in items], [(RAIKOU, "Delta Reign"), ("me6-2", "Delta Reign")])
        self.deck(RAIKOU_COPY)
        items = build_watchlist_suggestions(self.conn, OWNER, limit=2)["items"]
        self.assertEqual([i["cardId"] for i in items], ["me6-2"])

    def for_you_ids(self) -> list[str]:
        return [item["cardId"] for item in for_you.build_payload(self.conn, OWNER, now=NOW, limit=60)["items"]]

    def test_for_you(self) -> None:
        for_you.ensure_schema(self.conn)
        self.card("me6-7", "Raikou", "7", pid="7")
        self.deck("me6-7")
        self.history(RAIKOU, 10.0, 10.0, days=2)
        self.history(RAIKOU_COPY, 10.0, 10.0, days=20)
        self.assertEqual(self.for_you_ids(), [RAIKOU])
        self.assertGreater(self.conn.execute("SELECT history_days FROM user_card_suggestions").fetchone()[0], 14)
        # A row stored before the Scrydex row existed.
        self.conn.execute(
            "INSERT INTO user_card_suggestions SELECT owner_user_id, ?, 2, fit_score, base_fit, sources_json, price_usd, "
            "avg_30d_usd, move_30d_pct, move_7d_pct, history_days, computed_at FROM user_card_suggestions", (RAIKOU_COPY,),
        )
        self.conn.commit()
        self.assertEqual(self.for_you_ids(), [RAIKOU])
        for_you.dismiss(self.conn, OWNER, RAIKOU, now=NOW)
        self.assertEqual(self.for_you_ids(), [])
        for_you.rebuild_user(self.conn, OWNER, now=NOW)
        self.assertEqual(self.for_you_ids(), [])

    def test_for_you_skips_a_card_owned_through_its_copy(self) -> None:
        for_you.ensure_schema(self.conn)
        self.card("me6-7", "Raikou", "7", pid="7")
        self.history("me6-7", 10.0, 10.0, days=20)
        self.history(RAIKOU, 10.0, 10.0, days=20)
        self.deck(RAIKOU_COPY)
        self.assertEqual(self.for_you_ids(), ["me6-7"])

    def test_similar_cards_build(self) -> None:
        ids = [RAIKOU, RAIKOU_COPY, "a", "b", "c"]
        matrix = np.array([[1, 0], [1, 0.01], [1, 0.1], [1, 0.2], [1, 0.3]], dtype=np.float32)
        found = nearest_neighbours(matrix, ids, top_k=3, canonical=canonical_ids(self.conn, ids))
        for own_row in (RAIKOU, RAIKOU_COPY):
            self.assertEqual([n for n, _ in found[own_row]], ["a", "b", "c"])
        self.assertEqual([n for n, _ in found["a"]], [RAIKOU, "b", "c"])

    def test_similar_cards_stored_rows(self) -> None:
        self.card("me6-7", "Raikou", "7", pid="7")
        ensure_schema(self.conn)
        for card_id, neighbours in (
            (RAIKOU, [RAIKOU_COPY, "me6-7"]), (RAIKOU_COPY, [RAIKOU, "me6-7"]), ("me6-7", [RAIKOU_COPY, RAIKOU]),
        ):
            for rank, neighbour in enumerate(neighbours, 1):
                self.conn.execute(
                    "INSERT INTO card_similar VALUES (?, ?, ?, 0.9, 'pokemon', '')", (card_id, rank, neighbour)
                )
        shown = {
            card_id: [c["cardId"] for c in build_similar_cards_payload(self.conn, card_id)["sameName"]]
            for card_id in (RAIKOU, RAIKOU_COPY, "me6-7")
        }
        self.assertEqual(shown, {RAIKOU: ["me6-7"], RAIKOU_COPY: ["me6-7"], "me6-7": [RAIKOU]})


if __name__ == "__main__":
    unittest.main()