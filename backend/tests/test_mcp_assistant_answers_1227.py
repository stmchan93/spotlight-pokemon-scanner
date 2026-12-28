"""Live test on staging, 2026-12-27: tiles from the wrong lookup, an answer that corrects itself (and the
printing-name disagreement behind it), and 4 bullets under "Here are 8"."""

from __future__ import annotations

import asyncio
import json
import sys
import unittest
from pathlib import Path
from typing import Any

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, FakeClient, message, text, tool_use  # noqa: E402
from test_mcp_chat_data_fixes import ChatFixCase  # noqa: E402
from test_mcp_tools import _days_ago  # noqa: E402

from catalog_tools import upsert_card, utc_now  # noqa: E402
from mcp_server.assistant import length_guard, self_correction  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant.collection_scope import CollectionRead, reads_answered
    from mcp_server.assistant.engine import AssistantEngine, _mentions_amount
    from mcp_server.assistant.tools import AssistantToolbox

NEW_HIGHS = (
    "Recent 90-day market-price highs, all peaking Dec 26, 2026:\n\n"
    "- **Infernape LV.X** (DP Black Star Promos DP10): **$276.67**, up **189%** from low\n"
    "- **Togepi** (Southern Islands 4/18, {printing}): **$424.15**, up **98%** from low\n"
    "- **Shaymin LV.X** (Platinum 127/127): **$128.75**, up **119%** from low"
)
TOGEPI_FIX = "Correction: Togepi's $424.15 is Holofoil, not Reverse Holofoil."
TAIL = "These are market-price highs, not completed sales. This is past price data, not a prediction."
NAMES = ["Infernape LV.X", "Togepi", "Shaymin LV.X", "Umbreon", "Charizard"]

SIR_INTRO = "Here are 8 Pokémon special illustration rares under $50, sorted by price, from $49.93 down to $44.33."
SIR_BULLETS = (
    "- **Raging Bolt ex** (Prismatic Evolutions 166/131): **$49.93**\n- **Keldeo ex** (White Flare 167/086): **$49.74**\n"
    "- **N's Plan** (Black Bolt 170/086): **$48.16**\n- **Tinkaton ex** (Paldea Evolved 262/193): **$45.55**"
)
SIR_CLOSE = "Want me to watch any of these and ping you if they drop?"
SIR_TILES = [{"card_id": str(i), "name": name} for i, name in enumerate((
    "Raging Bolt ex", "Keldeo ex", "N's Plan", "Tinkaton ex", "Mega Absol ex", "Gouging Fire ex", "Mega Meganium ex",
    "Chi-Yu ex",
))]


def resolve(raw: str, question: str = "Cards with the most recent new high sales", **kwargs: Any) -> str:
    return self_correction.resolve(raw, question, names=NAMES, **kwargs)


class SelfCorrectionTests(unittest.TestCase):
    def test_the_staging_answer(self) -> None:
        want = f"{NEW_HIGHS.format(printing='Holofoil')}\n\n{TAIL}"
        # The list was already right, or it still had the wrong printing: one right list either way.
        for printing in ("Holofoil", "Reverse Holofoil"):
            self.assertEqual(resolve(f"{NEW_HIGHS.format(printing=printing)}\n\n{TOGEPI_FIX}\n\n{TAIL}"), want)

    def test_any_wording(self) -> None:
        body = NEW_HIGHS.format(printing="Reverse Holofoil")
        want = NEW_HIGHS.format(printing="Holofoil")
        claim = "Togepi is Holofoil, not Reverse Holofoil."
        for opener in (
            "Correction: ", "**Correction:** ", "Quick correction — ", "A small correction: ", "Correction on Togepi: ",
            "Actually, ", "To correct myself, ", "To correct myself: ", "Correcting myself: ", "Let me correct that: ",
            "I need to correct the Togepi line: ", "Scratch that, ", "Scratch that. ", "Strike that: ", "My mistake: ",
            "Oops, ", "I misspoke: ", "Wait, ", "On second thought, ", "Edit: ",
        ):
            with self.subTest(opener):
                self.assertEqual(resolve(f"{body}\n\n{opener}{claim}"), want)
        self.assertEqual(resolve(f"{body}\n\nCorrection: Togepi isn't Reverse Holofoil, it's Holofoil."), want)
        self.assertEqual(resolve(f"{body}\n\n{TOGEPI_FIX} Sorry about the mix-up."), want)

    def test_a_wrong_figure_is_fixed_in_place(self) -> None:
        for fix in ("Correction: Umbreon is $950.", "Actually, it's $950.", "Sorry, I meant $950.", "Scratch that, $950."):
            with self.subTest(fix):
                self.assertEqual(resolve(f"Umbreon is **$900.00** today. {fix}"), "Umbreon is **$950** today.")
        # The lookup backs the first figure, not the "corrected" one.
        self.assertEqual(resolve("Umbreon is $900. Correction: Umbreon is $950.", backed={900.0}), "Umbreon is $900.")

    def test_another_card(self) -> None:
        # $900 is Umbreon's price: the statement is replaced, never just the name.
        self.assertEqual(
            resolve("Umbreon is your top card at $900. Correction: your top card is Charizard, not Umbreon."),
            "Your top card is Charizard.",
        )
        self.assertEqual(
            resolve("Umbreon is your top card at $900. Scratch that, it's Charizard at $1,200."),
            "It's Charizard at $1,200.",
        )

    def test_what_cannot_be_applied_stays_as_a_plain_sentence(self) -> None:
        self.assertEqual(resolve("Umbreon is $900.\n\nCorrection: PSA 10 copies sell for more."),
                         "Umbreon is $900.\n\nPSA 10 copies sell for more.")

    def test_must_not_change(self) -> None:
        for question, raw in (
            ("Is my Togepi a Reverse Holofoil?", "You have one Togepi. Actually, Togepi is Holofoil, not Reverse Holofoil."),
            ("Is my Umbreon really $500?", "Umbreon isn't $500. Actually, it's $900."),
            ("Umbreon price?", "Umbreon is $900. Actually, its PSA 10 is $3,000."),
            ("Umbreon price?", "Umbreon is $900. Actually, PSA grades these too."),
            ("Umbreon price?", "Umbreon is $900. Wait for a dip before buying."),
            ("Umbreon price?", "Umbreon is $900. It is actually up 5%."),
            ("Umbreon price?", "Umbreon is $900. A market correction: that's what a 20% drop is called."),
            ("Umbreon price?", "Umbreon is $900. The error cards sell for more, not less."),
            ("Umbreon price?", "Actually, Umbreon is $900."),
            ("Umbreon price?", NEW_HIGHS.format(printing="Holofoil") + "\n\n" + TAIL),
        ):
            with self.subTest(raw):
                self.assertEqual(resolve(raw, question), raw)
        earlier = "Umbreon is $900. Correction: I told you $950 earlier."
        self.assertEqual(resolve(earlier, "Umbreon price?", has_history=True), earlier)


class PartialBulletsTests(unittest.TestCase):
    def test_the_staging_answer(self) -> None:
        self.assertEqual(
            length_guard.fix_partial_bullets(f"{SIR_INTRO}\n\n{SIR_BULLETS}\n\n{SIR_CLOSE}", SIR_TILES),
            f"{SIR_INTRO}\n\n{SIR_CLOSE}",
        )

    def test_a_colon_intro_and_the_other_count_fixes_agree(self) -> None:
        raw = f"Here are the first 8 under $50:\n\n{SIR_BULLETS}"
        out = length_guard.fix_partial_bullets(length_guard.fix_shown_count(raw, 8), SIR_TILES)
        self.assertEqual(out, "Here are the first 8 under $50.")
        self.assertEqual(length_guard.fix_list_counts(out), out)
        self.assertEqual(length_guard.fix_shown_count(out, 8), out)

    def test_bullets_that_say_more_read_as_a_few(self) -> None:
        raw = "Here are 8 cards that fell:\n\n- **Keldeo ex**: **$49.74**, down **12%**\n- **N's Plan**: **$48.16**, down **9%**"
        out = length_guard.fix_partial_bullets(raw, SIR_TILES)
        self.assertEqual(out, raw.replace("fell:", "fell. A few of them:"))
        self.assertEqual(length_guard.fix_list_counts(out), out)
        self.assertEqual(length_guard.fix_partial_bullets(out, SIR_TILES), out)

    def test_must_not_change(self) -> None:
        full = SIR_INTRO + "\n\n" + "\n".join(f"- {tile['name']}: $45" for tile in SIR_TILES)
        groudon = "Biggest gain: Raging Bolt ex. Here are the next three:\n\n- Keldeo ex: $5\n- N's Plan: $4"
        for raw, tiles in (
            (full, SIR_TILES),
            (groudon, SIR_TILES[:3]),
            (f"{SIR_INTRO} The top few:\n\n{SIR_BULLETS}", SIR_TILES),
            (f"Here are 8 cards, including:\n\n{SIR_BULLETS}", SIR_TILES),
            (f"Here are 4 under $50:\n\n{SIR_BULLETS}", SIR_TILES),
            (f"{SIR_INTRO}\n\n- Sorted by price\n- Singles only", SIR_TILES),
            (SIR_INTRO, SIR_TILES),
        ):
            with self.subTest(raw[:60]):
                self.assertEqual(length_guard.fix_partial_bullets(raw, tiles), raw)


class PrintingNameTests(ChatFixCase):
    """TCGplayer's main printing of si1-4 is "Reverse Holofoil"; the app calls that product "Holofoil"."""

    def _seed(self) -> None:
        for card_id, name, number in (("si1-4", "Togepi", "4/18"), ("same-1", "Mew", "1/18")):
            upsert_card(
                self.conn, card_id=card_id, name=name, set_name="Southern Islands", number=number, rarity="Unknown",
                variant="Raw", language="English", source_provider="scrydex", source_record_id=card_id, set_id="si1",
                set_ptcgo_code="SI", set_release_date="2001-07-31", artist=None, supertype="Pokémon",
                national_pokedex_numbers=[], image_url="https://img.example/x.png", source_payload={"id": card_id},
            )
            self.main_price(card_id, 424.15, variant="Holofoil")
            for days in range(0, 60, 5):
                self.cell(card_id, days, 424.15 - days, variant="Reverse Holofoil")
        self.conn.execute(
            "UPDATE card_price_snapshots SET main_raw_variant = 'Reverse Holofoil', main_raw_printings_json = "
            "CASE card_id WHEN 'si1-4' THEN ? ELSE '{}' END",
            (json.dumps({"Holofoil": {"subTypeName": "Reverse Holofoil", "market": 424.15}}),),
        )
        self.conn.execute("INSERT INTO price_highs_runs VALUES (90, 'v', ?, ?, 2, 0)", (_days_ago(0), utc_now()))
        for card_id in ("si1-4", "same-1"):
            self.conn.execute(
                "INSERT INTO price_highs (window_days, card_id, game, source, variant, sealed, price_usd, high_usd, "
                "high_date, low_usd, pct_above_low, days_covered, rank, as_of_date) "
                "VALUES (90, ?, 'pokemon', 'main', 'Reverse Holofoil', 0, 424.15, 424.15, ?, 214.68, 97.6, 90, 1, ?)",
                (card_id, _days_ago(0), _days_ago(0)),
            )
        self.conn.commit()

    def test_new_highs_and_history_use_one_name(self) -> None:
        cards = {card["card_id"]: card for card in self.call("find_new_highs", window="90d")["cards"]}
        self.assertEqual(cards["si1-4"]["variant"], "Holofoil")
        for requested in ("Holofoil", "Reverse Holofoil"):
            history = self.call("get_price_history", card_id="si1-4", variant=requested)
            self.assertEqual((history["variant"], history["last_usd"]), ("Holofoil", 424.15))
            self.assertNotIn("variant_note", history)

    def test_a_real_reverse_holofoil_keeps_its_name(self) -> None:
        cards = {card["card_id"]: card for card in self.call("find_new_highs", window="90d")["cards"]}
        self.assertEqual(cards["same-1"]["variant"], "Reverse Holofoil")
        self.assertEqual(self.call("get_price_history", card_id="same-1", variant="Reverse Holofoil")["variant"],
                         "Reverse Holofoil")


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class ScopeTests(unittest.TestCase):
    def test_which_lookup_the_answer_is_about(self) -> None:
        whole = CollectionRead(428073.2, None)
        op = CollectionRead(135.14, "One Piece", {"game": "onepiece"})
        lorcana = CollectionRead(50.0, "Lorcana", {"game": "lorcana"})
        es = CollectionRead(900.0, None, {"set": "Evolving Skies"})
        reads = [whole, op, lorcana, es]
        for question, answer, want in (
            ("How much is my One Piece collection worth?", "It's worth **$135.14**.", [op]),
            ("How much is my One Piece collection worth?", "Of your $428,073.20, One Piece is $135.14.", [op]),
            ("What are my One Piece and Lorcana cards worth?", "$135.14 and $50.00.", [op, lorcana]),
            ("What is my Evolving Skies collection worth?", "$900.00.", [es]),
            ("How much are those worth?", "Those are worth $135.14.", [op]),
            ("How much is my collection worth?", "It's worth $428,073.20, with $135.14 in One Piece.", []),
            ("How much is my collection worth?", "Umbreon leads it.", []),
        ):
            with self.subTest(question=question, answer=answer):
                self.assertEqual(reads_answered(reads, answer, question, _mentions_amount), want)
        self.assertEqual(reads_answered([op], "$135.14", "my One Piece cards", _mentions_amount), [])


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class AnswerEngineTests(AssistantCase):
    def _seed(self) -> None:
        super()._seed()
        for card_id, name, price in (("onepiece~OP05-091", "Rebecca", 96.69), ("onepiece~ST30-001", "Luffy & Ace", 25.13)):
            upsert_card(
                self.conn, card_id=card_id, name=name, set_name="Awakening of the New Era", number=card_id[-8:],
                rarity="Rare", variant="Raw", language="English", source_provider="scrydex", source_record_id=card_id,
                set_id="op05", set_ptcgo_code="OP05", set_release_date="2023-12-08", artist=None, supertype="Character",
                national_pokedex_numbers=[], image_url="https://img.example/op.png", source_payload={"id": card_id},
                game="onepiece",
            )
            self.price(card_id, price)
            self.holding(f"op-{name}", USER_A, card_id)
        self.conn.commit()

    def turn(self, question: str, calls: list[Any], answer: str) -> Any:
        client = FakeClient([message(calls, "tool_use"), message([text(answer)])])
        engine = AssistantEngine(self.config, AssistantToolbox(self.tools), client)
        return asyncio.run(engine.run_turn(owner_user_id=USER_A, history=[], question=question))

    def both(self) -> list[Any]:
        return [
            tool_use("get_portfolio_summary", {"focus": "value"}, "p1"),
            tool_use("get_my_collection", {"filter": {"game": "onepiece"}, "sort": "value_desc", "limit": 3}, "c1"),
        ]

    def test_scoped_value_shows_scoped_tiles_in_either_order(self) -> None:
        for calls in (self.both(), self.both()[::-1]):
            turn = self.turn("How much is my One Piece collection worth?", calls,
                             "Your One Piece collection is worth **$121.82** across 2 holdings. The biggest is Rebecca at $96.69.")
            self.assertEqual([card["card_id"] for card in turn.cards], ["onepiece~OP05-091", "onepiece~ST30-001"])

    def test_scoped_total_is_added_when_the_text_has_none(self) -> None:
        turn = self.turn("How much is my One Piece collection worth?", self.both()[::-1], "Rebecca leads it.")
        self.assertTrue(turn.text.startswith("Your One Piece cards are worth about $121.82"), turn.text)

    def test_whole_collection_value_still_shows_everything(self) -> None:
        turn = self.turn("How much is my collection worth?", [self.both()[0]], "Here's your collection.")
        self.assertIn("ssp-1", [card["card_id"] for card in turn.cards])

    def test_correction_never_reaches_the_user(self) -> None:
        turn = self.turn(
            "How is Pikachu ex doing?", [tool_use("search_cards", {"filter": {"text": "pikachu"}}, "s1")],
            "Pikachu ex (Reverse Holofoil) is **$120.00**.\n\nCorrection: Pikachu ex is Holofoil, not Reverse Holofoil.",
        )
        self.assertEqual(turn.text, "Pikachu ex (Holofoil) is **$120.00**.")

    def test_disputed_answer_keeps_its_correction(self) -> None:
        raw = "You're right. Correction: Pikachu ex is $120.00."
        turn = self.turn("That's wrong, check Pikachu ex", [tool_use("search_cards", {"filter": {"text": "pikachu"}}, "s1")], raw)
        self.assertIn("Correction:", turn.text)


if __name__ == "__main__":
    unittest.main()
