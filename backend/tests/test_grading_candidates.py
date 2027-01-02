"""Cards to check (grading_candidates.py + refresh_grading_candidates.py).
Contract: docs/grading-gems-plan-2026-12-29.md section 10."""

from __future__ import annotations

import io
import os
import sqlite3
import sys
import threading
import time
import unittest
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from pathlib import Path
from typing import Any
from unittest.mock import Mock, patch
from urllib.parse import urlparse

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import anthropic_adapter  # noqa: E402
import grading_analysis  # noqa: E402
import grading_candidates as gc  # noqa: E402
import grading_daily_caps as caps  # noqa: E402
import pro_entitlements  # noqa: E402
import refresh_grading_candidates as nightly  # noqa: E402
from sqlite_write_pacing import WriteTxnPacer  # noqa: E402
from catalog_tools import upsert_card  # noqa: E402
from backend.tests.test_grading_daily_caps import CapsBase, _card_llm  # noqa: E402

LIST = gc.LIST_PATH
UNCHECKED_KEYS = {"cardId", "variant", "name", "setName", "number", "imageUrl", "rawPriceUsd", "quantity", "answer"}
T = "2026-01-01T00:00:00Z"


@contextmanager
def _spare_slot():
    yield True


class Base(CapsBase):
    # c1: a 9 pays. c2: only a 10 pays. c3: no graded price. c4: a price that can't be real.
    cards = [
        ("c1", 100.0, {"PSA": {"10": 800.0, "9": 300.0}}),
        ("c2", 200.0, {"PSA": {"10": 900.0, "9": 250.0}}),
        ("c3", 50.0, {}),
        ("c4", 1.0, {"PSA": {"10": 1874.0, "9": 900.0}}),
    ]
    owners: list = []

    def setUp(self) -> None:
        # Before CapsBase's own settings: stopping puts back everything as it was at the start.
        switch = patch.dict(os.environ, {gc.ENABLED_ENV: "1"})
        switch.start()
        self.addCleanup(switch.stop)
        super().setUp()
        self.spawned: list = []
        self.service._grading_candidates = self.refresher()
        # Cards made by add() have no real prices: working one out gives back what row() set.
        self.made_up: dict = {}
        real = gc.evaluate_pair
        patcher = patch.object(gc, "evaluate_pair", side_effect=lambda service, card, variant, fees: (
            self.made_up.get((card, gc.variant_key(variant))) or real(service, card, variant, fees)))
        patcher.start()
        self.addCleanup(patcher.stop)

    def refresher(self, **kwargs: Any) -> gc.CandidateRefresher:
        kwargs.setdefault("slot", _spare_slot)
        kwargs.setdefault("spawn", self.spawned.append)
        return gc.CandidateRefresher(self.service, **kwargs)

    def run_background(self) -> None:
        while self.spawned:
            self.spawned.pop(0)()

    def own(self, card_id: str, *, owner: str = "alice", variant: str | None = None, quantity: int = 1,
            collection: str | None = None, kind: str = "raw", grader: str | None = None,
            condition: str | None = None) -> None:
        self.conn.execute(
            "INSERT INTO deck_entries (id, owner_user_id, item_kind, card_id, variant_name, quantity, grader, "
            "collection_id, condition, added_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (f"{owner}-{card_id}-{variant}-{collection}-{kind}-{quantity}-{condition}", owner, kind, card_id, variant, quantity,
             grader, collection, condition, T, T),
        )
        self.conn.commit()

    def row(self, card_id: str, band: str | None, *, raw: float = 50.0, net9: float | None = None,
            net10: float | None = None, cost: float | None = 80.0, variant: str = "", age_hours: float = 0) -> None:
        computed = gc.stamp(datetime.now(timezone.utc) - timedelta(hours=age_hours))
        if card_id not in {card[0] for card in self.cards}:
            self.made_up[(card_id, variant)] = {
                "band": band, "raw_usd": raw, "net9_usd": net9, "net10_usd": net10, "cost_usd": cost}
        self.conn.execute(
            "INSERT OR REPLACE INTO grading_candidates VALUES (?,?,?,?,?,?,?,?)",
            (card_id, variant, band, raw, net9, net10, cost, computed),
        )
        self.conn.commit()

    def add(self, card_id: str, band: str | None, *, supertype: str = "Pokémon", owner: str = "alice", **row: Any) -> None:
        upsert_card(self.conn, card_id=card_id, name=f"Name {card_id}", set_name="Jungle", number="28/64", rarity="Rare",
                    variant="Raw", language="English", supertype=supertype)
        self.own(card_id, owner=owner)
        self.row(card_id, band, **row)

    def mix(self) -> None:
        self.add("gem", "gem", raw=20, net9=68.4, net10=300)
        self.add("gem2", "gem", raw=10, net9=20, net10=200)
        self.add("ten", "needs_ten", raw=90, net9=-15, net10=500, cost=88)
        self.add("thin", "thin", raw=40)

    def get(self, query: str = "", **kwargs: Any) -> dict:
        out = self.request(f"{LIST}{query}", **kwargs)
        self.assertEqual(out["status"], HTTPStatus.OK, out)
        return out["payload"]

    def served(self, card_id: str, variant: str | None = None, owner: str = "alice") -> None:
        caps.charge_card_check(self.conn, owner, caps.card_key(card_id, variant), self.day)

    def answer(self, card_id: str, condition: str | None = None, variant: str | None = None, **kwargs: Any) -> dict:
        return self.request(f"/api/v1/cards/{card_id}/grading-answer", method="POST",
                            body={"variant": variant, "selfCondition": condition}, **kwargs)

    def check(self, card_id: str, condition: str | None = None, **kwargs: Any) -> dict:
        self.served(card_id, owner=kwargs.get("user", "alice"))
        out = self.answer(card_id, condition, **kwargs)
        self.assertEqual(out["status"], HTTPStatus.OK, out)
        return out["payload"]["answer"]

    def ids(self, payload: dict) -> list[str]:
        return [c["cardId"] for c in payload["candidates"]]


class HeadlineTests(Base):
    def test_scan_more(self) -> None:
        self.add("no", None)
        payload = self.get()
        self.assertEqual(payload["headline"], {
            "kind": "scan_more", "count": 0, "totalUpToUsd": None, "bestBetCount": None, "foundUsd": 0,
            "bestBetsFound": 0, "avoidedUsd": 0, "leftToCheck": 0,
        })
        self.assertEqual((payload["candidates"], payload["tryFirst"], payload["total"], payload["pending"]), ([], None, 0, False))

    def test_money_totals_skip_thin_and_non_candidates(self) -> None:
        self.mix()
        self.add("no", None, net10=9999)
        head = self.get()["headline"]
        self.assertEqual((head["kind"], head["count"], head["totalUpToUsd"], head["bestBetCount"], head["leftToCheck"]),
                         ("money", 4, 1000, 2, 4))

    def test_money_becomes_found_and_avoided_after_checks(self) -> None:
        self.mix()
        self.check("gem")
        self.check("ten", "flaws")
        head = self.get()["headline"]
        # One unchecked card with a dollar value is left: total - known would be its value.
        self.assertEqual((head["kind"], head["totalUpToUsd"], head["bestBetCount"], head["foundUsd"], head["bestBetsFound"],
                          head["avoidedUsd"], head["leftToCheck"]), ("money", None, 2, 68, 1, 88, 2))

    def test_total_goes_when_one_priced_card_is_left_and_best_bets_when_one_card_is_left(self) -> None:
        self.mix()
        seen = []
        for card in ("thin", "gem", "gem2", "ten"):
            self.check(card, "perfect")
            head = self.get()["headline"]
            seen.append((head["kind"], head["leftToCheck"], head["totalUpToUsd"], head["bestBetCount"]))
        self.assertEqual(seen, [("money", 3, 1000, 2), ("money", 2, 1000, 2), ("money", 1, None, None),
                                ("caught_up", 0, None, 2)])

    def test_one_candidate_gives_no_totals(self) -> None:
        self.add("gem", "gem", raw=20, net9=68, net10=300)
        head = self.get()["headline"]
        self.assertEqual((head["kind"], head["count"], head["totalUpToUsd"], head["bestBetCount"], head["foundUsd"]),
                         ("single", 1, None, None, None))

    def test_fewer_than_two_usable_dollar_values_gives_no_totals(self) -> None:
        self.add("gem", "gem", net9=68, net10=None)  # its 10 was doubtful
        self.add("gem2", "gem", net9=20, net10=200)
        self.add("thin", "thin")
        head = self.get()["headline"]
        self.assertEqual((head["kind"], head["count"], head["totalUpToUsd"], head["bestBetCount"], head["foundUsd"]),
                         ("single", 3, None, None, None))

    def test_caught_up(self) -> None:
        self.mix()
        for card in ("gem", "gem2", "thin"):
            self.check(card)
        self.check("ten", "perfect")
        payload = self.get()
        self.assertEqual((payload["headline"]["kind"], payload["headline"]["leftToCheck"], payload["headline"]["foundUsd"]),
                         ("caught_up", 0, 88))
        self.assertIsNone(payload["tryFirst"])


class ListTests(Base):
    def test_try_first_is_the_best_nine_then_the_best_ten_then_nothing(self) -> None:
        self.mix()
        self.add("ten2", "needs_ten", raw=5, net9=-1, net10=900)
        expected = ["gem", "gem2", "ten2", "ten", None]
        seen = []
        for card in expected:
            first = self.get()["tryFirst"]
            seen.append(first and first["cardId"])
            if first:
                self.assertIn(first["cardId"], self.ids(self.get()))  # it keeps its normal place too
                self.check(first["cardId"], "perfect")
        self.assertEqual(seen, expected)  # the thin card left has no number to rank by
        self.assertEqual(self.get()["headline"]["leftToCheck"], 1)

    def test_section_10_sample_starts_with_venusaur(self) -> None:
        self.add("base2-28", "gem", raw=21, net9=54, net10=366)
        self.add("base1-15", "gem", raw=144, net9=76, net10=3000)
        first = self.get()["tryFirst"]
        self.assertEqual((first["cardId"], first["variant"]), ("base1-15", None))

    def test_try_first_is_a_full_row_even_past_the_first_page(self) -> None:
        self.add("gem", "gem", raw=6, net9=68, net10=300)
        for card in ("x", "y"):
            self.add(card, "needs_ten", raw=90, net10=20)
        payload = self.get("?limit=1")
        self.assertEqual(self.ids(payload), ["x"])
        self.assertEqual(payload["tryFirst"], {
            "cardId": "gem", "variant": None, "name": "Name gem", "setName": "Jungle", "number": "28/64",
            "imageUrl": None, "rawPriceUsd": 6, "quantity": 1, "answer": None})

    def test_only_near_mint_or_unknown_copies_count(self) -> None:
        for card in ("played", "mixed", "odd"):
            self.add(card, "gem", net9=50, net10=100)
            self.conn.execute("DELETE FROM deck_entries WHERE card_id = ?", (card,))
        for condition in ("lightly_played", "moderately_played", "heavily_played", "damaged", "LP"):
            self.own("played", condition=condition)
        for condition, quantity in (("damaged", 4), ("near_mint", 2), (None, 1), ("", 1)):
            self.own("mixed", condition=condition, quantity=quantity)
        self.own("odd", condition="sealed fresh")
        payload = self.get()
        self.assertEqual([(c["cardId"], c["quantity"]) for c in payload["candidates"]], [("mixed", 4), ("odd", 1)])
        self.assertEqual({p.card_id for p in gc.all_owned_pairs(self.conn)}, {"mixed", "odd"})

    def test_order_and_pages(self) -> None:
        for card, raw in (("b", 5), ("a", 5), ("d", 90), ("c", 7)):
            self.add(card, "needs_ten", raw=raw, net10=20)
        self.own("a", variant="Holofoil")
        self.row("a", "needs_ten", raw=5, net10=20, variant="holofoil")
        self.assertEqual([(c["cardId"], c["variant"]) for c in self.get()["candidates"]],
                         [("d", None), ("c", None), ("a", "Holofoil"), ("b", None)])
        page = self.get("?limit=2&offset=1")
        self.assertEqual((self.ids(page), page["total"], page["headline"]["count"]), (["c", "a"], 4, 4))
        self.assertEqual(self.ids(self.get("?limit=x&offset=-3")), ["d", "c", "a", "b"])
        self.assertEqual(self.ids(self.get("?offset=99")), [])

    def test_copies_merge_across_entries_and_collections(self) -> None:
        self.add("gem", "gem", net9=68, net10=300)
        self.conn.execute("INSERT INTO collections (id, owner_user_id, name, created_at) VALUES ('binder-2', 'alice', 'B', ?)", (T,))
        self.own("gem", quantity=2, collection="binder-2")
        self.add("holo", None)
        self.own("holo", variant="Holofoil", quantity=2)
        self.own("holo", variant="holofoil", quantity=3)
        self.row("holo", "needs_ten", raw=1, net10=50, variant="holofoil")
        payload = self.get()
        self.assertEqual([(c["cardId"], c["quantity"]) for c in payload["candidates"]], [("gem", 3), ("holo", 6)])
        self.assertEqual(payload["headline"]["totalUpToUsd"], 350)  # each card once, not per copy

    def test_a_blank_printing_joins_its_only_named_twin(self) -> None:
        self.add("one", "needs_ten", raw=20, net10=100)
        self.add("two", "needs_ten", raw=10, net10=50)
        self.own("one", variant="Holofoil")
        self.row("one", "needs_ten", raw=20, net10=100, variant="holofoil")
        for variant in ("Holofoil", "Reverse Holofoil"):  # which one the blank copy is can't be known
            self.own("two", variant=variant)
            self.row("two", "needs_ten", raw=10, net10=50, variant=variant.lower())
        payload = self.get()
        self.assertEqual([(c["cardId"], c["variant"], c["quantity"]) for c in payload["candidates"]],
                         [("one", "Holofoil", 2), ("two", None, 1), ("two", "Holofoil", 1), ("two", "Reverse Holofoil", 1)])
        self.assertEqual(payload["headline"]["totalUpToUsd"], 250)

    def test_slabs_sealed_and_zero_quantity_are_ignored(self) -> None:
        for card in ("slab", "graded", "zero"):
            self.add(card, "gem", net9=50, net10=100)
            self.conn.execute("DELETE FROM deck_entries WHERE card_id = ?", (card,))
        self.own("slab", kind="slab", grader="PSA")
        self.own("graded", grader="CGC")
        self.own("zero", quantity=0)
        self.add("box", "gem", supertype="Sealed", net9=50, net10=100)
        payload = self.get()
        self.assertEqual((payload["total"], payload["pending"]), (0, False))
        self.assertEqual(self.spawned, [])

    def test_two_owners_never_mix(self) -> None:
        self.mix()
        self.own("gem", owner="bob")
        self.own("ten", owner="bob")
        self.check("gem")
        self.request(gc.DISMISS_PATH, method="POST", body={"cardId": "ten", "variant": None})
        alice, bob = self.get(), self.get(user="bob")
        self.assertNotIn("ten", self.ids(alice))
        self.assertEqual(self.ids(bob), ["ten", "gem"])
        self.assertEqual([c["answer"] for c in bob["candidates"]], [None, None])
        self.assertEqual((bob["headline"]["foundUsd"], bob["headline"]["leftToCheck"]), (0, 2))
        self.assertEqual(self.answer("gem", user="bob")["status"], HTTPStatus.CONFLICT)

    def test_dismissed_cards_leave_the_list_at_once(self) -> None:
        self.mix()
        body = {"cardId": "gem", "variant": None}
        for _ in range(2):
            self.assertEqual(self.request(gc.DISMISS_PATH, method="POST", body=body), {"status": HTTPStatus.NO_CONTENT})
        payload = self.get()
        self.assertEqual((sorted(self.ids(payload)), payload["headline"]["totalUpToUsd"], payload["tryFirst"]["cardId"]),
                         (["gem2", "ten", "thin"], 1000, "gem2"))
        for bad, status in (({}, 400), ({"cardId": 5}, 400), ({"cardId": "nope"}, 404), ({"cardId": "gem", "variant": 1}, 400)):
            self.assertEqual(self.request(gc.DISMISS_PATH, method="POST", body=bad)["status"], status)

    def dismiss(self, card: str, *, hours_ago: float = 0) -> dict:
        self.request(gc.DISMISS_PATH, method="POST", body={"cardId": card, "variant": None})
        self.conn.execute("UPDATE grading_candidate_dismissals SET created_at = ? WHERE card_id = ?",
                          (gc.stamp(datetime.now(timezone.utc) - timedelta(hours=hours_ago)), card))
        self.conn.commit()
        return self.get()["headline"]

    def test_dismissing_changes_no_money_for_a_day_whatever_the_card(self) -> None:
        self.mix()
        after_a_day = {"gem": (700, 1), "ten": (500, 2), "thin": (1000, 2)}
        for card, later in after_a_day.items():
            with self.subTest(card=card):
                for hours, expected in ((0, (1000, 2)), (23, (1000, 2)), (25, later)):
                    head = self.dismiss(card, hours_ago=hours)
                    self.assertEqual((head["totalUpToUsd"], head["bestBetCount"]), expected)
                    self.assertEqual((head["kind"], head["count"], head["leftToCheck"]), ("money", 3, 3))
                self.conn.execute("DELETE FROM grading_candidate_dismissals")

    def test_best_bets_never_outnumber_the_cards_left(self) -> None:
        for card in ("a", "b", "c"):
            self.add(card, "gem", net9=10, net10=100)
        self.assertEqual(self.get()["headline"]["bestBetCount"], 3)
        head = self.dismiss("a")
        self.assertEqual((head["totalUpToUsd"], head["bestBetCount"], head["leftToCheck"]), (300, None, 2))
        self.assertEqual(self.dismiss("a", hours_ago=25)["bestBetCount"], 2)

    def test_dismissing_a_checked_find_keeps_it_found_for_the_day(self) -> None:
        self.mix()
        self.check("gem")
        for hours, expected in ((0, (1000, 2, 1, 68)), (25, (700, 1, 0, 0))):
            head = self.dismiss("gem", hours_ago=hours)
            self.assertEqual((head["totalUpToUsd"], head["bestBetCount"], head["bestBetsFound"], head["foundUsd"]), expected)

    def test_last_card_rules_hold_with_a_dismissed_card(self) -> None:
        self.add("gem", "gem", net9=10, net10=100)
        self.add("ten", "needs_ten", net10=200)
        self.add("thin", "thin")
        self.dismiss("ten", hours_ago=25)
        self.assertIsNone(self.get()["headline"]["totalUpToUsd"])
        self.check("gem")
        self.check("thin")
        head = self.dismiss("ten")
        self.assertEqual((head["kind"], head["totalUpToUsd"]), ("caught_up", None))

    def test_a_thousand_cards_from_stored_rows(self) -> None:
        self.conn.executemany(
            "INSERT INTO cards (id, name, set_name, number, rarity, variant, language, created_at, updated_at) "
            "VALUES (?, 'N', 'S', '1', 'R', 'Normal', 'en', ?, ?)", [(f"m{i}", T, T) for i in range(1000)])
        self.conn.executemany(
            "INSERT INTO deck_entries (id, owner_user_id, item_kind, card_id, quantity, added_at, updated_at) "
            "VALUES (?, 'alice', 'raw', ?, 1, ?, ?)", [(f"d{i}", f"m{i}", T, T) for i in range(1000)])
        self.conn.executemany(
            "INSERT INTO grading_candidates VALUES (?, '', 'gem', ?, 10, 20, 80, ?)",
            [(f"m{i}", float(i), gc.stamp()) for i in range(1000)])
        self.conn.commit()
        started = time.perf_counter()
        payload = self.get("?limit=200")
        elapsed = time.perf_counter() - started
        print(f"\n[1000-card list] {elapsed * 1000:.0f} ms")
        self.assertEqual((payload["total"], len(payload["candidates"]), payload["headline"]["totalUpToUsd"]), (1000, 200, 20000))
        self.assertLess(elapsed, 1.0)  # generous for a loaded test machine; the target is 300 ms

    def test_past_the_cap_only_the_most_valuable_are_kept(self) -> None:
        for card in ("c1", "c2", "c3", "c4"):
            self.own(card)
        self.assertEqual([p.card_id for p in gc.owned_pairs(self.conn, "alice", limit=2)], ["c2", "c1"])


class LeakTests(Base):
    """Nothing about an unchecked card beyond identity, image, raw price and quantity, for a
    free person. People with no limit get more, but only inside ``collection``."""

    TOP_KEYS = {"headline", "tryFirst", "candidates", "total", "checks", "pending", "collection"}
    HEADLINE_KEYS = {"kind", "count", "totalUpToUsd", "bestBetCount", "foundUsd", "bestBetsFound", "avoidedUsd", "leftToCheck"}
    COLLECTION_KEYS = {"cardCount", "leftOutCount", "worthCount", "tenOnlyCount", "notWorthCount",
                       "sellAllUsd", "gradeAllUsd", "bestUsd", "plan"}
    ALLOWED = TOP_KEYS | HEADLINE_KEYS | UNCHECKED_KEYS | COLLECTION_KEYS | {"used", "limit"}

    def setUp(self) -> None:
        super().setUp()
        pro_entitlements.set_paywall_tester(self.conn, "alice", enabled=True)

    def served(self, card_id: str, variant: str | None = None, owner: str = "alice") -> None:
        caps.charge_month_check(self.conn, owner, caps.card_key(card_id, variant), self.day)

    def enough_for_totals(self) -> None:
        """Enough ordinary cards that a free person gets the collection's totals."""
        for i in range(5):
            self.add(f"plain{i}", None, raw=30, net9=-70)

    def walk(self, node: Any, path: str = "$") -> None:
        if isinstance(node, dict):
            answered = node.get("answer") is not None
            if "cardId" in node:
                self.assertEqual(set(node), UNCHECKED_KEYS, path)
            for key, value in node.items():
                if key == "answer" and answered:
                    self.assertEqual(set(value), {"result", "netUsd", "avoidedUsd"}, path)
                    continue
                self.assertIn(key, self.ALLOWED, path)
                self.walk(value, f"{path}.{key}")
        elif isinstance(node, list):
            for index, value in enumerate(node):
                self.walk(value, f"{path}[{index}]")

    def test_whole_response(self) -> None:
        self.mix()
        self.own("c3")  # never computed
        for step in (None, "gem", "thin"):
            if step:
                self.check(step)
            payload = self.get()
            self.walk(payload)
            self.assertEqual(set(payload), self.TOP_KEYS)
            self.assertEqual(set(payload["headline"]), self.HEADLINE_KEYS)
            self.assertIsNone(payload["tryFirst"]["answer"])
            self.assertEqual(set(payload["checks"]), {"used", "limit"})
            for card in payload["candidates"]:
                self.assertEqual(card["answer"] is not None, card["cardId"] in ("gem", "thin") and card["cardId"] in self.checked())

    def checked(self) -> set[str]:
        return {r[0] for r in self.conn.execute("SELECT card_id FROM grading_check_answers")}

    def test_whole_response_with_the_collection_totals(self) -> None:
        self.mix()
        self.enough_for_totals()
        payload = self.get()
        self.walk(payload)
        self.assertEqual(set(payload["collection"]), self.COLLECTION_KEYS)
        self.assertIsNone(payload["collection"]["plan"])

    def test_no_limit_changes_nothing_outside_the_collection(self) -> None:
        self.mix()
        self.enough_for_totals()
        pro_entitlements.grant(self.conn, "alice", days=None)
        payload = self.get()
        self.assertIsNotNone(payload["collection"]["plan"])
        with self.assertRaises(AssertionError):
            self.walk(payload)
        self.walk({**payload, "collection": None})

    def test_the_walker_catches_an_extra_key(self) -> None:
        self.mix()
        payload = self.get()
        payload["candidates"][0]["band"] = "gem"
        with self.assertRaises(AssertionError):
            self.walk(payload)

    def test_values_of_unchecked_cards_never_appear(self) -> None:
        self.add("gem", "gem", raw=20, net9=68.41, net10=301.23, cost=77.77)
        self.add("ten", "needs_ten", raw=90, net9=-15.51, net10=512.34, cost=88.88)
        self.enough_for_totals()
        payload = self.get()
        self.assertIsNotNone(payload["collection"])
        text = str(payload)
        # 166 and 163: the two PSA 9 prices (profit + cost + raw).
        for secret in ("nineUsd", "166", "163"):
            self.assertNotIn(secret, text)
        for secret in ("68.41", "301.23", "77.77", "15.51", "512.34", "88.88", "needs_ten", "'gem'}"):
            self.assertNotIn(secret, text)

    def test_a_refusal_says_the_same_for_every_band(self) -> None:
        self.mix()
        self.add("no", None)
        refusals = [self.answer(card, condition) for card in ("gem", "ten", "thin", "no") for condition in (None, "flaws")]
        self.assertEqual(refusals, [{"status": HTTPStatus.CONFLICT,
                                     "payload": {"error": "Check this card first.", "code": "check_required"}}] * 8)


class AnswerTests(Base):
    def test_every_result(self) -> None:
        self.mix()
        self.add("no", None)
        cases = [
            ("gem", None, ("grade", 68.4, None)), ("gem", "flaws", ("grade", 68.4, None)),
            ("ten", "perfect", ("only_at_top", 500, None)), ("ten", "flaws", ("keep_raw", None, 88)),
            ("thin", None, ("could_be", None, None)), ("no", None, ("keep_raw", None, None)),
        ]
        for card, condition, expected in cases:
            with self.subTest(card=card, condition=condition):
                self.assertEqual(tuple(self.check(card, condition).values()), expected)

    def test_a_ten_only_card_needs_the_condition(self) -> None:
        self.mix()
        self.served("ten")
        self.assertEqual(self.answer("ten")["status"], HTTPStatus.BAD_REQUEST)
        self.assertEqual(self.answer("ten", "mint")["status"], HTTPStatus.BAD_REQUEST)
        self.assertEqual(self.answer("ten", "perfect", variant=7)["status"], HTTPStatus.BAD_REQUEST)
        self.assertEqual(self.get()["headline"]["leftToCheck"], 4)

    def test_only_a_held_raw_printing_can_be_answered_or_dismissed(self) -> None:
        self.mix()
        self.own("c1", owner="bob")
        self.own("c2", kind="slab", grader="PSA")
        self.own("c3", quantity=0)
        for card, variant in (("nope", None), ("c1", None), ("c2", None), ("c3", None), ("gem", "Holofoil")):
            self.served(card, variant)
            self.assertEqual(self.answer(card, variant=variant)["status"], HTTPStatus.NOT_FOUND)
            body = {"cardId": card, "variant": variant}
            self.assertEqual(self.request(gc.DISMISS_PATH, method="POST", body=body)["status"], HTTPStatus.NOT_FOUND)
        self.own("c1", condition="damaged")  # holding a played copy is still holding it
        self.assertEqual(self.answer("c1")["status"], HTTPStatus.OK)

    def test_answering_again_replaces(self) -> None:
        self.mix()
        self.check("ten", "flaws")
        self.assertEqual(self.get()["headline"]["avoidedUsd"], 88)
        self.assertEqual(self.answer("ten", "perfect")["status"], HTTPStatus.OK)
        payload = self.get()
        self.assertEqual(payload["headline"]["avoidedUsd"], 0)
        self.assertEqual(payload["candidates"][0]["answer"], {"result": "only_at_top", "netUsd": 500, "avoidedUsd": None})
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM grading_check_answers").fetchone()[0], 1)

    def test_every_answer_uses_the_prices_of_that_moment(self) -> None:
        self.own("c1")
        self.own("c2")
        self.assertEqual(self.check("c1"), {"result": "grade", "netUsd": 110.0, "avoidedUsd": None})
        self.row("c2", "gem", net9=9999)  # fresh, but no longer true: it needs a 10 now
        self.served("c2")
        self.assertEqual(self.answer("c2")["status"], HTTPStatus.BAD_REQUEST)
        row = self.conn.execute("SELECT band, net9_usd FROM grading_candidates WHERE card_id = 'c2'").fetchone()
        self.assertEqual(tuple(row), ("needs_ten", -40.0))
        self.assertEqual(self.check("c2", "flaws"), {"result": "keep_raw", "netUsd": None, "avoidedUsd": 90.0})

    def test_variant_must_match_the_served_check(self) -> None:
        self.mix()
        self.own("gem", variant="Holofoil")
        self.row("gem", "gem", net9=5, net10=6, variant="holofoil")
        self.served("gem", "Holofoil")
        self.assertEqual(self.answer("gem")["status"], HTTPStatus.CONFLICT)
        self.assertEqual(self.answer("gem", variant="holofoil")["payload"]["answer"]["netUsd"], 5)


class WhoMayAnswerTests(Base):
    """The same call sequence the app makes: the plan (which counts), then the answer."""

    def setUp(self) -> None:
        super().setUp()
        for card in ("c1", "c2"):
            self.own(card)
        self.row("c1", "gem", net9=120, net10=620)
        self.row("c2", "needs_ten", net9=-30, net10=620)
        self.limit_env = patch.dict(os.environ, {"PRO_FREE_GRADING_CHECKS_PER_MONTH": "1"})
        self.limit_env.start()

    def tearDown(self) -> None:
        self.limit_env.stop()
        super().tearDown()

    def plan(self, card: str) -> int:
        with patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            return self.request(f"/api/v1/cards/{card}/grading-plan")["status"]

    def paywall(self, *, pro: bool = False) -> None:
        pro_entitlements.set_paywall_tester(self.conn, "alice", enabled=True)
        if pro:
            pro_entitlements.grant(self.conn, "alice", days=None)

    def test_free_person_uses_the_monthly_counter_and_answers_never_charge(self) -> None:
        self.paywall()
        self.assertEqual(self.get()["checks"], {"used": 0, "limit": 1})
        self.assertEqual(self.answer("c1")["status"], HTTPStatus.CONFLICT)
        self.assertEqual(self.plan("c1"), HTTPStatus.OK)
        for _ in range(2):
            out = self.answer("c1")
            self.assertEqual((out["status"], out["payload"]["checks"]), (HTTPStatus.OK, {"used": 1, "limit": 1}))
        self.assertEqual(self.plan("c2"), HTTPStatus.TOO_MANY_REQUESTS)
        self.assertEqual(self.answer("c2", "flaws")["status"], HTTPStatus.CONFLICT)
        self.assertEqual(self.used(), 0)

    def test_pro_and_paywall_off_have_no_limit_and_are_never_stuck(self) -> None:
        for pro in (False, True):
            with self.subTest(pro=pro):
                if pro:
                    self.paywall(pro=True)
                self.assertEqual(self.get()["checks"], {"used": 0, "limit": None})
                self.assertEqual(self.answer("c2", "flaws")["status"], HTTPStatus.CONFLICT)
                self.assertEqual(self.plan("c2"), HTTPStatus.OK)
                before = self.used()
                self.assertEqual(self.answer("c2", "flaws")["status"], HTTPStatus.OK)
                self.assertEqual(self.used(), before)
                self.conn.execute("DELETE FROM grading_card_checks")
                self.conn.execute("DELETE FROM grading_card_results")
                self.conn.execute("DELETE FROM grading_check_answers")
                self.conn.commit()

    def test_changing_tier_after_the_check_keeps_the_answer_open(self) -> None:
        self.assertEqual(self.plan("c1"), HTTPStatus.OK)  # paywall off
        self.paywall()
        self.assertEqual(self.answer("c1")["status"], HTTPStatus.OK)
        self.assertEqual(self.plan("c2"), HTTPStatus.OK)  # free: the month's one check
        self.conn.execute("DELETE FROM grading_card_results")
        pro_entitlements.grant(self.conn, "alice", days=None)
        self.assertEqual(self.answer("c2", "perfect")["status"], HTTPStatus.OK)

    def test_a_card_the_chat_looked_at_is_not_a_free_check_behind_the_paywall(self) -> None:
        self.paywall()
        caps.mark_cards_checked(self.conn, "alice", ["c1"], self.day)
        self.assertEqual(self.answer("c1")["status"], HTTPStatus.CONFLICT)

    def test_a_check_opened_just_before_midnight_can_be_answered(self) -> None:
        for minutes, status in ((30, HTTPStatus.OK), (120, HTTPStatus.CONFLICT)):
            created = gc.stamp(datetime.now(timezone.utc) - timedelta(minutes=minutes))
            self.conn.execute("DELETE FROM grading_card_checks")
            self.conn.execute("DELETE FROM grading_check_answers")
            self.conn.execute("INSERT INTO grading_card_checks VALUES ('alice', '2020-01-01', 'c1|', ?)", (created,))
            self.conn.commit()
            self.assertEqual(self.answer("c1")["status"], status)

    def test_an_answered_card_reopens_free_in_a_later_month_even_at_the_limit(self) -> None:
        self.paywall()
        self.assertEqual(self.plan("c1"), HTTPStatus.OK)
        self.assertEqual(self.answer("c1")["status"], HTTPStatus.OK)
        # Next month: last month's rows are gone and the one free check went to another card.
        self.conn.execute("DELETE FROM grading_month_checks")
        self.conn.execute("DELETE FROM grading_card_results")
        self.assertEqual(self.plan("c1"), HTTPStatus.OK)
        self.assertEqual(self.get()["checks"]["used"], 0)
        self.assertEqual(self.plan("c2"), HTTPStatus.OK)
        self.conn.execute("DELETE FROM grading_card_results")
        self.conn.commit()
        self.assertEqual(self.plan("c1"), HTTPStatus.OK)
        self.assertEqual(self.answer("c1")["status"], HTTPStatus.OK)
        self.assertEqual(self.get()["checks"], {"used": 1, "limit": 1})
        # Someone else's answer opens nothing.
        self.conn.execute("DELETE FROM grading_card_results")
        self.conn.execute("UPDATE grading_check_answers SET owner_user_id = 'bob'")
        self.conn.commit()
        self.assertEqual(self.plan("c1"), HTTPStatus.TOO_MANY_REQUESTS)

    def test_an_answered_card_reopens_free_at_the_daily_cap_with_the_paywall_off(self) -> None:
        self.assertEqual(self.plan("c1"), HTTPStatus.OK)
        self.assertEqual(self.answer("c1")["status"], HTTPStatus.OK)
        self.conn.execute("DELETE FROM grading_card_checks")
        self.conn.execute("DELETE FROM grading_card_results")
        self.set_used(10)
        self.assertEqual(self.plan("c1"), HTTPStatus.OK)
        self.assertEqual(self.plan("c2"), HTTPStatus.TOO_MANY_REQUESTS)
        self.assertEqual(self.used(), 10)

    def test_guests_are_refused_everywhere(self) -> None:
        for call in (
            lambda **kw: self.request(LIST, **kw),
            lambda **kw: self.request(gc.DISMISS_PATH, method="POST", body={"cardId": "c1"}, **kw),
            lambda **kw: self.answer("c1", **kw),
        ):
            self.assertEqual(call(anonymous=True)["status"], HTTPStatus.UNAUTHORIZED)
            self.assertEqual(call(user=None), {})  # _require_request_identity already wrote the 401
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM grading_candidate_dismissals").fetchone()[0], 0)


class RefreshTests(Base):
    def own_all(self) -> None:
        for card in ("c1", "c2", "c3", "c4"):
            self.own(card)

    def test_missing_rows_are_pending_then_filled_and_unpriced_ones_stay_done(self) -> None:
        self.own_all()
        first = self.get()
        self.assertEqual((first["pending"], first["headline"]["kind"], len(self.spawned)), (True, "scan_more", 1))
        self.get()
        self.assertEqual(len(self.spawned), 1)  # never two runs for one owner
        llm = Mock(side_effect=AssertionError("no AI here"))
        with patch.object(anthropic_adapter, "anthropic_messages_request", llm):
            self.run_background()
        rows = {r["card_id"]: tuple(r)[2:7] for r in self.conn.execute("SELECT * FROM grading_candidates")}
        self.assertEqual(rows["c1"], ("gem", 100.0, 110.0, 610.0, 90.0))
        self.assertEqual(rows["c2"], ("needs_ten", 200.0, -40.0, 610.0, 90.0))
        self.assertEqual(rows["c3"], (None, 50.0, None, None, None))
        self.assertEqual((rows["c4"][0], rows["c4"][3]), (None, None))
        after = self.get()
        self.assertEqual((after["pending"], self.ids(after), after["headline"]["totalUpToUsd"]), (False, ["c2", "c1"], 1220))
        self.assertEqual(self.spawned, [])

    def test_stale_rows_show_at_once_and_refresh_behind(self) -> None:
        self.own("c1")
        self.row("c1", "gem", net9=1, net10=2, age_hours=37)
        payload = self.get()
        self.assertEqual((payload["pending"], self.ids(payload), len(self.spawned)), (False, ["c1"], 1))
        self.run_background()
        self.assertEqual(self.conn.execute("SELECT net9_usd FROM grading_candidates").fetchone()[0], 110.0)
        self.row("c1", "gem", age_hours=35)
        self.get()
        self.assertEqual(self.spawned, [])

    def test_a_doubtful_ten_is_stored_as_unknown(self) -> None:
        with patch.object(gc.grading_trust, "ten_counts_in_total", return_value=False):
            row = gc.evaluate_pair(self.service, "c1", None, grading_analysis.load_all_fees())
        self.assertEqual((row["band"], row["net9_usd"], row["net10_usd"]), ("gem", 110.0, None))

    def test_a_broken_card_is_marked_done_but_a_busy_database_is_not(self) -> None:
        fees = grading_analysis.load_all_fees()
        with patch.object(self.service, "grading_plan_inputs_with_thin", side_effect=KeyError("x")), patch("traceback.print_exc"):
            self.assertIsNone(gc.evaluate_pair(self.service, "c1", None, fees)["band"])
        with patch.object(self.service, "grading_plan_inputs_with_thin", side_effect=sqlite3.OperationalError("locked")):
            with self.assertRaises(sqlite3.OperationalError):
                gc.evaluate_pair(self.service, "c1", None, fees)

    def test_one_runner_takes_owners_in_turn_most_valuable_first(self) -> None:
        self.own_all()
        self.own("c1", owner="bob")
        done: list[str] = []
        real = gc.evaluate_pair
        self.service._grading_candidates = self.refresher(chunk_size=1)
        self.get()
        self.get(user="bob")
        self.assertEqual(len(self.spawned), 1)
        with patch.object(gc, "evaluate_pair", side_effect=lambda s, c, v, f: (done.append(c), real(s, c, v, f))[1]):
            self.run_background()
        # Turns: alice's best, bob's only card, then the rest of alice's (c1 is done by then).
        self.assertEqual(done, ["c2", "c1", "c3", "c4"])
        self.assertFalse(self.get(user="bob")["pending"])

    def test_a_short_list_finishes_before_a_long_one(self) -> None:
        for i in range(30):
            self.add(f"big{i}", None)
        self.add("small", None, owner="bob")
        self.conn.execute("DELETE FROM grading_candidates")
        self.conn.commit()
        finished: list[int] = []
        self.service._emit_structured_log = lambda event: finished.append(event["requested"])
        self.service._grading_candidates = self.refresher(chunk_size=10)
        self.get()
        self.get(user="bob")
        self.run_background()
        self.assertEqual(finished, [1, 30])

    def test_one_failing_owner_does_not_stop_the_next(self) -> None:
        self.own("c1")
        self.own("c2", owner="bob")
        self.get()
        self.get(user="bob")
        real = gc.evaluate_pair.side_effect

        def evaluate(service: Any, card: str, variant: Any, fees: Any) -> Any:
            if card == "c1":
                raise sqlite3.OperationalError("locked")
            return real(service, card, variant, fees)

        with patch.object(gc, "evaluate_pair", side_effect=evaluate), patch("traceback.print_exc"):
            self.run_background()
        self.assertTrue(self.get()["pending"])
        self.assertFalse(self.get(user="bob")["pending"])

    def test_yields_to_scans_and_waits_for_a_spare_slot(self) -> None:
        self.own("c1")
        busy, held, naps = [True, True, False], [False, True], []

        @contextmanager
        def slot():
            yield held.pop(0) if held else True

        self.service._grading_candidates = self.refresher(
            slot=slot, scans_busy=lambda: busy.pop(0) if busy else False, sleep=naps.append)
        self.get()
        self.run_background()
        self.assertEqual((naps, held), ([gc.SCAN_YIELD_SECONDS] * 2, []))
        self.assertFalse(self.get()["pending"])

    def test_a_failed_run_cools_down_then_tries_again(self) -> None:
        self.own("c1")
        now = [1000.0]
        self.service._grading_candidates = self.refresher(clock=lambda: now[0])
        self.get()
        with patch.object(grading_analysis, "load_all_fees", side_effect=grading_analysis.NoGradingData("x")), \
                patch("traceback.print_exc"):
            self.run_background()
        self.assertTrue(self.get()["pending"])
        self.assertEqual(self.spawned, [])
        now[0] += gc.FAILURE_COOLDOWN_SECONDS + 1
        self.get()
        self.assertEqual(len(self.spawned), 1)

    def test_the_request_does_not_wait_for_a_real_thread(self) -> None:
        self.own("c1")
        gate, real = threading.Event(), gc.evaluate_pair

        def slow(*args: Any) -> Any:
            gate.wait(10)
            return real(*args)

        self.service._grading_candidates = gc.CandidateRefresher(self.service, slot=_spare_slot)
        with patch.object(gc, "evaluate_pair", side_effect=slow):
            self.assertTrue(self.get()["pending"])  # returns while the runner is held
            gate.set()
            deadline = time.monotonic() + 10
            while self.get()["pending"] and time.monotonic() < deadline:
                time.sleep(0.02)
            while self.service._grading_candidates._running and time.monotonic() < deadline:
                time.sleep(0.02)
        self.assertFalse(self.get()["pending"])


class SwitchedOffTests(Base):
    def test_routes_are_404_and_nothing_runs(self) -> None:
        self.add("gem", "gem", net9=50, net10=100)
        with patch.dict(os.environ, {gc.ENABLED_ENV: ""}):
            answer = f"{gc.ANSWER_PREFIX}gem{gc.ANSWER_SUFFIX}"
            for method, path in (("GET", gc.LIST_PATH), ("POST", gc.DISMISS_PATH), ("POST", answer)):
                handler = Mock()
                self.assertTrue(gc.handle_http(handler, method, urlparse(path)))
                self.assertEqual(handler._write_json.call_args.args[0], HTTPStatus.NOT_FOUND)
                handler._require_request_identity.assert_not_called()
            self.assertEqual(self.spawned, [])
            with patch.object(nightly, "run") as run:
                self.assertEqual(nightly.main(["--database-path", "/nowhere.sqlite"]), 0)
            run.assert_not_called()


class NightlyTests(Base):
    def setUp(self) -> None:
        super().setUp()
        for card in ("c1", "c2", "c3"):
            self.own(card)
        self.own("c1", owner="bob")

    def run_script(self, **kwargs: Any) -> dict:
        return nightly.run(self.service, pacer=WriteTxnPacer(self.conn, yield_ms=0), **kwargs)

    def test_stops_and_resumes_without_repeating(self) -> None:
        ticks = iter([0, 0, 0, 61, 61, 61])
        first = self.run_script(batch_size=1, max_minutes=1, clock=lambda: next(ticks))
        self.assertEqual((first["pairs"], first["written"], first["left"], first["timedOut"]), (3, 1, 2, True))
        second = self.run_script()
        self.assertEqual((second["alreadyFresh"], second["written"], second["left"]), (1, 2, 0))
        self.assertEqual(self.run_script()["written"], 0)

    def test_yesterdays_rows_are_redone_every_night(self) -> None:
        self.run_script()
        self.row("c1", "gem", net9=1, age_hours=24)
        self.assertEqual(self.run_script()["written"], 1)
        self.assertEqual(self.conn.execute("SELECT net9_usd FROM grading_candidates WHERE card_id='c1'").fetchone()[0], 110.0)

    def test_no_transaction_is_open_while_prices_are_read(self) -> None:
        real = gc.evaluate_pair

        def checked(service: Any, *args: Any) -> Any:
            self.assertFalse(service.connection.in_transaction)
            return real(service, *args)

        with patch.object(gc, "evaluate_pair", side_effect=checked):
            summary = self.run_script(batch_size=1)
        self.assertEqual((summary["written"], summary["write_txns"], summary["failedBatches"]), (3, 3, 0))

    def test_a_locked_batch_is_left_for_next_time(self) -> None:
        with patch.object(gc, "save_rows", side_effect=sqlite3.OperationalError("locked")), patch("traceback.print_exc"):
            summary = self.run_script(batch_size=1)
        self.assertEqual((summary["written"], summary["failedBatches"], summary["left"]), (0, 3, 3))
        self.assertEqual(self.run_script()["written"], 3)

    def test_waits_while_scans_run_but_never_past_its_time(self) -> None:
        busy, naps = [True, True, False], []
        summary = self.run_script(scans_busy=lambda: busy.pop(0) if busy else False, sleep=naps.append)
        self.assertEqual((summary["written"], naps), (3, [nightly.SCAN_WAIT_SECONDS] * 2))
        self.conn.execute("DELETE FROM grading_candidates")
        self.conn.commit()
        now = [0.0]

        def nap(seconds: float) -> None:
            now[0] += seconds

        stuck = self.run_script(max_minutes=1, clock=lambda: now[0], scans_busy=lambda: True, sleep=nap)
        self.assertEqual((stuck["written"], stuck["timedOut"]), (0, True))

    def test_reads_the_scan_count_from_the_servers_health_page(self) -> None:
        held = self.service.health()["scanInferencePool"]["heldSlots"]
        self.assertEqual(held, 0)
        for body, expected in ((b'{"scanInferencePool": {"heldSlots": 1}}', True),
                               (b'{"scanInferencePool": {"heldSlots": 0}}', False), (b"oops", False)):
            with patch("urllib.request.urlopen", return_value=io.BytesIO(body)):
                self.assertEqual(nightly.scans_running(), expected)
        with patch("urllib.request.urlopen", side_effect=OSError("down")):
            self.assertFalse(nightly.scans_running())

    def test_main_runs_against_a_database_file(self) -> None:
        with patch("builtins.print"), patch.object(nightly, "scans_running", return_value=False):
            self.assertEqual(nightly.main(["--database-path", str(self.database_path)]), 0)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM grading_candidates").fetchone()[0], 3)

    def test_cron_line_is_installed_on_both_environments(self) -> None:
        source = (BACKEND_ROOT / "deploy_to_vm.sh").read_text(encoding="utf-8")
        (line,) = [x for x in source.splitlines() if x.startswith("GRADING_CANDIDATES_LINE=")]
        self.assertTrue(line.startswith('GRADING_CANDIDATES_LINE="30 12 * * * '))
        self.assertIn("run_grading_candidates_vm.sh >> $GRADING_CANDIDATES_LOG_FILE 2>&1", line)
        self.assertIn('"$SCRIPT_DIR/run_grading_candidates_vm.sh"\n', source)
        production_only = source.split('  if [ "$ENVIRONMENT" = "production" ]; then', 1)[1].split("  fi", 1)[0]
        self.assertNotIn("GRADING_CANDIDATES_LINE", production_only)
        self.assertIn('  echo "$GRADING_CANDIDATES_LINE"', source)


class AccountDeletionTests(Base):
    def test_owner_tables_are_deleted_for_that_owner_only(self) -> None:
        self.mix()
        self.own("gem", owner="bob")
        self.own("gem2", owner="bob")
        for owner in ("alice", "bob"):
            self.check("gem", user=owner)
            self.request(gc.DISMISS_PATH, method="POST", body={"cardId": "gem2"}, user=owner)
        predicates = dict(self.service._ACCOUNT_DELETION_TABLE_PREDICATES)
        for table, _ in gc.OWNER_SCOPED_TABLES:
            self.conn.execute(f"DELETE FROM {table} WHERE {predicates[table]}", {"owner": "alice"})
            self.assertEqual([r[0] for r in self.conn.execute(f"SELECT owner_user_id FROM {table}")], ["bob"])
        self.conn.commit()


class OlderAnalysisRouteTests(Base):
    def test_untrusted_profit_is_no_content_and_not_counted(self) -> None:
        with patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            self.assertEqual(self.request("/api/v1/cards/c4/grading-analysis")["status"], HTTPStatus.NO_CONTENT)
            self.assertEqual(self.used(), 0)
            self.assertEqual(self.request("/api/v1/cards/c1/grading-analysis")["status"], HTTPStatus.OK)


if __name__ == "__main__":
    unittest.main()
