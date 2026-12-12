"""Home "For you": for_you.py + GET /api/v1/me/for-you + POST /api/v1/me/for-you/dismiss."""

from __future__ import annotations

import contextlib
import json
import os
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock
from unittest.mock import Mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import for_you  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card  # noqa: E402
from request_auth import RequestIdentity  # noqa: E402

NOW = datetime(2026, 12, 6, 12, 0, tzinfo=timezone.utc)
REF = date(2026, 12, 6)


class ForYouTestBase(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.connection = connect(Path(self.tempdir.name) / "for_you.sqlite")
        self.addCleanup(self.connection.close)
        apply_schema(self.connection, BACKEND_ROOT / "schema.sql")
        for_you.ensure_schema(self.connection)

    def card(self, card_id: str, *, name: str | None = None, set_id: str = "s1", supertype: str = "Pokémon",
             language: str = "English", artist: str | None = None) -> None:
        upsert_card(self.connection, card_id=card_id, name=name or card_id.title(), set_name=f"Set {set_id}",
                    number=card_id.rsplit("-", 1)[-1], rarity="Rare", variant="Raw", language=language,
                    set_id=set_id, supertype=supertype, artist=artist, image_small_url=f"https://img/{card_id}")

    def own(self, owner: str, card_id: str, *, price: float = 10.0, updated_at: str | None = None) -> None:
        stamp = updated_at or NOW.isoformat()
        self.connection.execute(
            "INSERT INTO deck_entries (id, owner_user_id, item_kind, card_id, quantity, added_at, updated_at, "
            "added_market_price) VALUES (?, ?, 'raw', ?, 1, ?, ?, ?)",
            (f"deck-{owner}-{card_id}", owner, card_id, stamp, stamp, price),
        )
        self.connection.commit()

    def watch(self, owner: str, card_id: str) -> None:
        self.connection.execute(
            "INSERT INTO card_favorites (owner_user_id, card_id, variant_key, created_at) VALUES (?, ?, '', ?)",
            (owner, card_id, NOW.isoformat()),
        )
        self.connection.commit()

    def history(self, card_id: str, prices: list[float], *, currency: str = "USD", main: bool = True,
                end: date = REF) -> None:
        """One row per day ending at ``end`` (oldest first)."""
        for offset, price in enumerate(prices):
            day = end - timedelta(days=len(prices) - 1 - offset)
            self.connection.execute(
                "INSERT INTO card_price_history_daily (card_id, provider, price_date, display_currency_code, "
                "default_raw_market_price, main_raw_market_price, main_raw_variant, updated_at) "
                "VALUES (?, 'scrydex', ?, ?, ?, ?, ?, ?)",
                (card_id, day.isoformat(), currency, None if main else price, price if main else None,
                 "normal" if main else None, NOW.isoformat()),
            )
        self.connection.commit()

    def flat(self, card_id: str, price: float = 10.0, days: int = 20) -> None:
        self.history(card_id, [price] * days)

    def rebuild(self, owner: str, **kwargs):
        return for_you.rebuild_user(self.connection, owner, now=NOW, ref_date=REF, **kwargs)

    def payload(self, owner: str | None, **kwargs):
        kwargs.setdefault("allow_rebuild", False)
        return for_you.build_payload(self.connection, owner, now=NOW, **kwargs)

    def ids(self, owner: str, **kwargs) -> list[str]:
        return [item["cardId"] for item in self.payload(owner, limit=60, **kwargs)["items"]]

    def set_gap_fixture(self) -> None:
        """user-a owns 4 of 5 in set s1; s1-5 is the gap."""
        for n in range(1, 6):
            self.card(f"s1-{n}", name=f"Mon{n}")
            self.flat(f"s1-{n}")
        for n in range(1, 5):
            self.own("user-a", f"s1-{n}")


class PriceSignalTests(ForYouTestBase):
    def test_moves_vs_30_day_average_and_7_days(self) -> None:
        self.card("x-1")
        self.history("x-1", [10.0] * 20 + [8.0])
        signal = for_you.read_price_signals(self.connection, ["x-1"], ref_date=REF)["x-1"]
        self.assertEqual(signal.price_usd, 8.0)
        self.assertEqual(signal.history_days, 21)
        avg = (10.0 * 20 + 8.0) / 21
        self.assertAlmostEqual(signal.avg_30d_usd, avg)
        self.assertAlmostEqual(signal.move_30d_pct, (8.0 - avg) / avg * 100)
        self.assertAlmostEqual(signal.move_7d_pct, -20.0)

    def test_short_history_shows_price_but_no_move(self) -> None:
        self.card("x-1")
        self.history("x-1", [10.0] * 5)
        signal = for_you.read_price_signals(self.connection, ["x-1"], ref_date=REF)["x-1"]
        self.assertEqual(signal.price_usd, 10.0)
        self.assertIsNone(signal.move_30d_pct)
        self.assertIsNone(signal.move_7d_pct)

    def test_no_recent_price_is_dropped(self) -> None:
        self.card("x-1")
        self.history("x-1", [10.0] * 20, end=REF - timedelta(days=10))
        self.assertEqual(for_you.read_price_signals(self.connection, ["x-1"], ref_date=REF), {})

    def test_never_jpy(self) -> None:
        self.card("x-1")
        self.history("x-1", [1500.0] * 20, currency="JPY", main=False)
        self.card("x_ja-2", language="Japanese")
        self.history("x_ja-2", [15.0] * 20, main=False)
        self.assertEqual(for_you.read_price_signals(self.connection, ["x-1", "x_ja-2"], ref_date=REF), {})

    def test_glitch_step_hides_moves(self) -> None:
        self.card("x-1")
        self.history("x-1", [10.0] * 10 + [50.0] + [10.0] * 9)
        signal = for_you.read_price_signals(self.connection, ["x-1"], ref_date=REF)["x-1"]
        self.assertIsNone(signal.move_30d_pct)

    def test_mode_score(self) -> None:
        self.assertEqual(for_you.mode_score(0.5, None, "all"), 0.5)
        self.assertIsNone(for_you.mode_score(0.5, None, "dipping"))
        self.assertIsNone(for_you.mode_score(0.5, 1.0, "rising"))
        self.assertAlmostEqual(for_you.mode_score(0.5, -15.0, "dipping"), 0.25)
        self.assertAlmostEqual(for_you.mode_score(0.5, 60.0, "rising"), 0.5)
        self.assertIsNone(for_you.mode_score(0.5, 10.0, "dipping"))


class ScoringTests(ForYouTestBase):
    def test_set_gap_with_finish_bonus(self) -> None:
        self.set_gap_fixture()
        result = self.rebuild("user-a")
        self.assertEqual(result["stored"], 1)
        (item,) = self.payload("user-a")["items"]
        self.assertEqual(item["cardId"], "s1-5")
        self.assertIn("set_gap", item["sources"])
        self.assertIn("set_finish", item["sources"])
        self.assertEqual(item["currencyCode"], "USD")
        self.assertEqual(item["rank"], 1)

    def test_set_below_half_is_not_a_gap(self) -> None:
        for n in range(1, 6):
            self.card(f"s1-{n}", name=f"Mon{n}")
            self.flat(f"s1-{n}")
        self.own("user-a", "s1-1")
        self.own("user-a", "s1-2")
        self.rebuild("user-a")
        self.assertEqual(self.ids("user-a"), [])

    def test_same_pokemon_as_top_owned(self) -> None:
        self.card("a-1", name="Charizard ex", set_id="a")
        self.card("b-1", name="Charizard V", set_id="b")
        self.card("c-1", name="Pidgey", set_id="c")
        for card_id in ("b-1", "c-1"):
            self.flat(card_id)
        self.own("user-a", "a-1", price=100.0)
        self.rebuild("user-a")
        self.assertEqual(self.ids("user-a"), ["b-1"])

    def test_exclusions_owned_watched_dismissed_sealed_unpriced(self) -> None:
        self.set_gap_fixture()
        for n, extra in ((6, {}), (7, {}), (8, {"supertype": "Sealed"}), (9, {})):
            self.card(f"s1-{n}", name=f"Mon{n}", **extra)
        for card_id in ("s1-6", "s1-7", "s1-8"):
            self.flat(card_id)
        # s1-9 has no price at all.
        self.own("user-a", "s1-6")  # 5 of 8 non-sealed owned -> still >= 50%
        self.watch("user-a", "s1-7")
        for_you.dismiss(self.connection, "user-a", "s1-5", now=NOW)
        self.rebuild("user-a")
        self.assertEqual(self.ids("user-a"), [])

    def test_owner_scoping(self) -> None:
        self.set_gap_fixture()
        self.card("z-1", name="Zubat", set_id="z")
        self.card("z-2", name="Zubat", set_id="z2")
        self.flat("z-2")
        self.own("user-b", "z-1")
        self.rebuild("user-a")
        self.rebuild("user-b")
        self.assertEqual(self.ids("user-a"), ["s1-5"])
        self.assertEqual(self.ids("user-b"), ["z-2"])
        # user-b's rows never reflect user-a's collection, and dismissals are per owner.
        for_you.dismiss(self.connection, "user-b", "z-2", now=NOW)
        self.assertEqual(self.ids("user-a"), ["s1-5"])

    def test_dipping_and_rising_resort_the_same_rows(self) -> None:
        for n in range(1, 9):
            self.card(f"s1-{n}", name=f"Mon{n}")
        for n in range(1, 6):
            self.own("user-a", f"s1-{n}")
            self.flat(f"s1-{n}")
        self.history("s1-6", [10.0] * 20 + [7.0])   # dipping
        self.history("s1-7", [10.0] * 20 + [13.0])  # rising
        self.flat("s1-8")                           # flat
        self.rebuild("user-a")
        self.assertEqual(sorted(self.ids("user-a")), ["s1-6", "s1-7", "s1-8"])
        self.assertEqual(self.ids("user-a", mode="dipping"), ["s1-6"])
        self.assertEqual(self.ids("user-a", mode="rising"), ["s1-7"])
        rising = self.payload("user-a", mode="rising")["items"][0]
        self.assertGreater(rising["changePercent30d"], 0)
        self.assertEqual(rising["rank"], 1)

    def test_freshness_down_ranks_cards_shown_without_a_tap(self) -> None:
        for n in range(1, 9):
            self.card(f"s1-{n}", name=f"Mon{n}")
        for n in range(1, 6):
            self.own("user-a", f"s1-{n}")
        for n in range(1, 9):
            self.flat(f"s1-{n}")
        self.rebuild("user-a")
        before = {i["cardId"]: i["fitScore"] for i in self.payload("user-a", limit=60)["items"]}
        self.connection.execute(
            "INSERT OR REPLACE INTO user_card_suggestion_feedback (owner_user_id, card_id, shown_days, "
            "first_shown_at, last_shown_on) VALUES ('user-a', 's1-6', 8, ?, '2026-12-05')",
            ((NOW - timedelta(days=10)).isoformat(),),
        )
        self.connection.commit()
        self.rebuild("user-a")
        after = {i["cardId"]: i["fitScore"] for i in self.payload("user-a", limit=60)["items"]}
        self.assertLess(after["s1-6"], before["s1-6"] * 0.9)
        # A card-page open since it was first shown cancels the penalty.
        self.connection.execute(
            "INSERT INTO card_views (owner_user_id, card_id, viewed_on, viewed_at) VALUES ('user-a', 's1-6', ?, ?)",
            ((NOW - timedelta(days=1)).date().isoformat(), (NOW - timedelta(days=1)).isoformat()),
        )
        self.connection.commit()
        self.rebuild("user-a")
        reopened = {i["cardId"]: i["fitScore"] for i in self.payload("user-a", limit=60)["items"]}
        self.assertAlmostEqual(reopened["s1-6"], before["s1-6"], places=3)


class PayloadTests(ForYouTestBase):
    def test_guest_and_empty_collection_reasons(self) -> None:
        self.assertEqual(self.payload(None)["reason"], "guest")
        self.assertEqual(self.payload("user-a", is_guest=True)["reason"], "guest")
        payload = self.payload("user-a")
        self.assertEqual(payload["reason"], "empty_collection")
        self.assertEqual(payload["items"], [])

    def test_inline_rebuild_when_stale_and_on_collection_change(self) -> None:
        self.set_gap_fixture()
        with mock.patch.object(for_you, "latest_price_date", return_value=REF):
            first = for_you.build_payload(self.connection, "user-a", now=NOW)
            self.assertEqual([i["cardId"] for i in first["items"]], ["s1-5"])
            self.own("user-a", "s1-5", updated_at=(NOW + timedelta(minutes=5)).isoformat())
            # Inside the min interval the stored rows are served, minus the newly owned card.
            soon = for_you.build_payload(self.connection, "user-a", now=NOW + timedelta(seconds=10))
            self.assertEqual(soon["items"], [])
            later = for_you.build_payload(self.connection, "user-a", now=NOW + timedelta(minutes=10))
            self.assertEqual(later["items"], [])
            state = self.connection.execute(
                "SELECT computed_at, fast FROM user_card_suggestion_state WHERE owner_user_id = 'user-a'"
            ).fetchone()
            self.assertEqual(state[0], (NOW + timedelta(minutes=10)).isoformat())
            self.assertEqual(state[1], 1)

    def test_pagination_and_impressions_dedupe_per_day(self) -> None:
        for n in range(1, 13):
            self.card(f"s1-{n}", name=f"Mon{n}")
            self.flat(f"s1-{n}")
        for n in range(1, 7):
            self.own("user-a", f"s1-{n}")
        self.rebuild("user-a")
        page1 = self.payload("user-a", limit=4)
        self.assertEqual(page1["total"], 6)
        self.assertEqual(page1["nextCursor"], "4")
        page2 = self.payload("user-a", limit=4, cursor=page1["nextCursor"])
        self.assertEqual([i["rank"] for i in page2["items"]], [5, 6])
        self.assertIsNone(page2["nextCursor"])
        self.payload("user-a", limit=4)  # same day: no double count
        rows = self.connection.execute(
            "SELECT card_id, shown_days FROM user_card_suggestion_feedback WHERE owner_user_id = 'user-a'"
        ).fetchall()
        self.assertEqual(len(rows), for_you.HOME_IMPRESSION_SLOTS)
        self.assertTrue(all(row[1] == 1 for row in rows))
        for_you.build_payload(self.connection, "user-a", limit=4, now=NOW + timedelta(days=1), allow_rebuild=False)
        shown = dict(self.connection.execute(
            "SELECT card_id, shown_days FROM user_card_suggestion_feedback WHERE owner_user_id = 'user-a'"
        ).fetchall())
        self.assertEqual(max(shown.values()), 2)

    def test_dismiss_removes_the_row_now(self) -> None:
        self.set_gap_fixture()
        self.rebuild("user-a")
        result = for_you.dismiss(self.connection, "user-a", "s1-5", now=NOW)
        self.assertTrue(result["dismissed"])
        self.assertEqual(self.ids("user-a"), [])
        with self.assertRaises(ValueError):
            for_you.dismiss(self.connection, "user-a", " ", now=NOW)

    def test_param_helpers(self) -> None:
        self.assertEqual(for_you.normalize_mode(None), "all")
        self.assertEqual(for_you.normalize_mode("DIPPING"), "dipping")
        self.assertIsNone(for_you.normalize_mode("buy"))
        self.assertEqual(for_you.clamp_limit("999"), for_you.MAX_LIMIT)
        self.assertEqual(for_you.clamp_limit("x"), for_you.DEFAULT_LIMIT)
        self.assertEqual(for_you.parse_cursor("-3"), 0)


class NightlyJobTests(ForYouTestBase):
    def test_active_owners_with_a_collection_only(self) -> None:
        self.set_gap_fixture()
        self.card("w-1")
        self.watch("user-watch-only", "w-1")
        self.own("user-old", "w-1", updated_at=(NOW - timedelta(days=90)).isoformat())
        self.assertEqual(for_you.active_owner_ids(self.connection, now=NOW), ["user-a"])

    def test_run_nightly_rebuilds_each_owner(self) -> None:
        self.set_gap_fixture()
        with mock.patch.object(for_you, "latest_price_date", return_value=REF):
            summary = for_you.run_nightly(self.connection, now=NOW)
        self.assertEqual(summary["owners"], 1)
        self.assertEqual(summary["built"], 1)
        self.assertEqual(summary["storedRows"], 1)

    def test_artist_candidates_in_full_rebuild_only(self) -> None:
        for n in range(1, 4):
            self.card(f"a{n}-1", name=f"Mon{n}", set_id=f"a{n}", artist="Mitsuhiro Arita")
            self.own("user-a", f"a{n}-1")
        self.card("z-9", name="Other", set_id="z", artist="Mitsuhiro Arita")
        self.flat("z-9")
        lookup = for_you.build_artist_lookup(self.connection)
        self.rebuild("user-a", fast=True, artist_lookup=lookup)
        self.assertEqual(self.ids("user-a"), [])
        self.rebuild("user-a", artist_lookup=lookup)
        self.assertEqual(self.ids("user-a"), ["z-9"])


class ForYouRouteTests(unittest.TestCase):
    def _handler(self, path: str, identity: RequestIdentity | None):
        from server import SpotlightRequestHandler

        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.service = Mock()
        handler.service.request_identity_context.return_value = contextlib.nullcontext()
        handler.service.for_you_suggestions.return_value = {"items": []}
        handler.service.for_you_dismiss.return_value = {"dismissed": True}
        handler._require_request_identity = lambda: identity  # type: ignore[method-assign]
        handler._write_json = Mock()  # type: ignore[method-assign]
        return handler

    def _flag(self, on: bool):
        return mock.patch.dict(os.environ, {"FOR_YOU_ENABLED": "1" if on else "0"})

    def test_get_runs_inside_request_identity(self) -> None:
        identity = RequestIdentity(user_id="user-a", auth_source="test")
        handler = self._handler("/api/v1/me/for-you?mode=dipping&limit=4&cursor=8", identity)
        with self._flag(True):
            handler.do_GET()
        handler.service.request_identity_context.assert_called_once_with(identity)
        handler.service.for_you_suggestions.assert_called_once_with(mode="dipping", limit="4", cursor="8")
        self.assertEqual(handler._write_json.call_args[0][0].value, 200)

    def test_get_flag_off_is_404(self) -> None:
        handler = self._handler("/api/v1/me/for-you", RequestIdentity(user_id="u", auth_source="test"))
        with self._flag(False):
            handler.do_GET()
        self.assertEqual(handler._write_json.call_args[0][0].value, 404)
        handler.service.for_you_suggestions.assert_not_called()

    def test_get_requires_identity_and_valid_mode(self) -> None:
        handler = self._handler("/api/v1/me/for-you", None)
        with self._flag(True):
            handler.do_GET()
        handler.service.for_you_suggestions.assert_not_called()
        handler = self._handler("/api/v1/me/for-you?mode=buy", RequestIdentity(user_id="u", auth_source="test"))
        with self._flag(True):
            handler.do_GET()
        self.assertEqual(handler._write_json.call_args[0][0].value, 400)

    def test_dismiss_post(self) -> None:
        identity = RequestIdentity(user_id="user-a", auth_source="test")
        handler = self._handler("/api/v1/me/for-you/dismiss", identity)
        handler._read_json_body = lambda: {"cardId": "s1-5"}  # type: ignore[method-assign]
        with self._flag(True):
            handler.do_POST()
        handler.service.for_you_dismiss.assert_called_once_with("s1-5")
        handler = self._handler("/api/v1/me/for-you/dismiss", identity)
        handler._read_json_body = lambda: {}  # type: ignore[method-assign]
        with self._flag(True):
            handler.do_POST()
        self.assertEqual(handler._write_json.call_args[0][0].value, 400)


class ServiceGuestTests(unittest.TestCase):
    def test_anonymous_identity_is_a_guest(self) -> None:
        from server import SpotlightScanService

        service = SpotlightScanService.__new__(SpotlightScanService)
        identity = RequestIdentity(user_id="anon", auth_source="supabase", is_anonymous=True)
        service._current_request_identity = lambda: identity  # type: ignore[method-assign]
        with mock.patch.object(SpotlightScanService, "connection", new=object()), \
                mock.patch.object(for_you, "build_payload", return_value={"reason": "guest"}) as build:
            service.for_you_suggestions(mode="all")
        self.assertTrue(build.call_args.kwargs["is_guest"])
        self.assertEqual(build.call_args.args[1], "anon")


if __name__ == "__main__":
    unittest.main()
