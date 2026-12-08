"""Bulk writes by chat (owner 2026-12-07): "track all of them" / "add all of them" is ONE
tool call that writes server-side with one Undo (no Confirm cards); a removal asks once in
plain text ("Type okay to continue") and runs on the user's next "okay"."""

from __future__ import annotations

import json
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import (  # noqa: E402
    HAVE_DEPS,
    USER_A,
    USER_B,
    AssistantCase,
    bearer,
    content_text,
    message,
    text,
    tool_use,
)

if HAVE_DEPS:
    from catalog_tools import upsert_card
    from mcp_server.assistant import bulk_actions

CAPABLE = ["direct_add", "bulk_actions"]
ASK_2 = "Are you sure you want to remove these 2 cards from your Collection? Type okay to continue."


class ConfirmationWordsTests(unittest.TestCase):
    @unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
    def test_short_yes_confirms_and_anything_else_does_not(self) -> None:
        for yes in ("okay", "OK", "ok!", "yes", "Yes, do it", "confirm", "confirm all", "yes remove them",
                    "go ahead", "do it", "okay remove the 12 cards", "yes please", "remove all of them"):
            self.assertTrue(bulk_actions.is_confirmation(yes), yes)
        for no in ("no", "cancel", "wait", "no don't", "yes but keep the holo", "what's Pikachu worth?",
                   "okay?", "how much is it", "thanks", "", "add Charizard to my watchlist"):
            self.assertFalse(bulk_actions.is_confirmation(no), no)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class BulkAddTests(AssistantCase):
    def seed_cards(self, count: int, name: str = "Stunfisk") -> list[str]:
        ids = [f"stun-{index}" for index in range(count)]
        for index, card_id in enumerate(ids):
            self.card(card_id, name, number=str(index + 1), set_name=f"Set {index}")
            self.price(card_id, 1.0 + index)
        self.conn.commit()
        return ids

    def post(self, text_value: str, *, cmid: str, thread_id: str | None = None, user: str = USER_A,
             capabilities: list[str] | None = None):
        body: dict[str, Any] = {"thread_id": thread_id, "client_message_id": cmid, "text": text_value,
                                "capabilities": CAPABLE if capabilities is None else capabilities}
        return self.http.post("/api/v1/assistant/messages", json=body, headers=bearer(user))

    def watched(self, owner: str = USER_A) -> set[str]:
        return {str(row[0]) for row in self.conn.execute(
            "SELECT card_id FROM card_favorites WHERE owner_user_id = ?", (owner,)
        ).fetchall()}

    def owned(self, card_id: str, owner: str = USER_A) -> int:
        row = self.conn.execute(
            "SELECT COALESCE(SUM(quantity), 0) FROM deck_entries WHERE owner_user_id = ? AND card_id = ?",
            (owner, card_id),
        ).fetchone()
        return int(row[0])

    def tool_result(self, call_index: int) -> dict[str, Any]:
        blocks = self.client.messages.calls[call_index]["messages"][-1]["content"]
        return json.loads(next(block for block in blocks if block.get("type") == "tool_result")["content"])

    # --- adds -------------------------------------------------------------------

    def test_tracking_35_cards_is_one_small_call_one_action_no_confirm(self) -> None:
        ids = self.seed_cards(35)
        call = tool_use(bulk_actions.ADD_WATCHLIST_TOOL, {"cards": ids})
        # One call with plain ids stays far under the 4000-token output cap (~4 chars per token).
        self.assertLess(len(json.dumps(call.input)), 1200)
        self.client.queue(message([call], "tool_use"), message([text("Added 35 Stunfisk to your Watchlist.")]))
        response = self.post("Find me all stunfisk and track them for me", cmid="cm-track")
        self.assertEqual(response.status_code, 200, response.text)
        reply = response.json()["message"]
        self.assertEqual(self.watched(), set(ids))
        [action] = reply["actions"]
        self.assertEqual((action["type"], action["state"]), ("add_batch", "done"))
        self.assertEqual(action["summary"], "Added 35 Stunfisk to your Watchlist")
        self.assertEqual(action["params"]["target"], "watchlist")
        self.assertEqual(action["params"]["count"], 35)
        self.assertTrue(action["undo"]["expires_at"].endswith("Z"))
        self.assertNotIn("Confirm", reply["text"])
        # The added cards stay listed with the result.
        self.assertTrue(reply["cards"])
        self.assertTrue({card["card_id"] for card in reply["cards"]} <= set(ids))
        self.assertTrue(self.tool_result(1)["added"])
        self.assertEqual(len(self.client.messages.calls), 2)

    def test_add_all_to_collection_writes_every_card_once_and_undo_takes_back_the_batch(self) -> None:
        ids = self.seed_cards(3)
        cards = [{"card_id": ids[0], "quantity": 2, "condition": "LP"}, ids[1], {"card_id": ids[2]}]
        for _ in range(2):  # the same client_message_id again = a replay, never a second add
            self.client.queue(
                message([tool_use(bulk_actions.ADD_COLLECTION_TOOL, {"cards": cards})], "tool_use"),
                message([text("Added 3 Stunfisk to your collection.")]),
            )
        reply = self.post("Add all of them to my collection", cmid="cm-add-all").json()["message"]
        again = self.post("Add all of them to my collection", cmid="cm-add-all").json()["message"]
        self.assertEqual(again["id"], reply["id"])
        self.assertEqual([self.owned(card_id) for card_id in ids], [2, 1, 1])
        row = self.conn.execute(
            "SELECT condition FROM deck_entries WHERE owner_user_id = ? AND card_id = ?", (USER_A, ids[0])
        ).fetchone()
        self.assertEqual(row["condition"], "lightly_played")
        [action] = reply["actions"]
        self.assertEqual((action["type"], action["state"], action["params"]["target"]), ("add_batch", "done", "collection"))
        undo = self.http.post(f"/api/v1/assistant/actions/{action['id']}/undo", headers=bearer(USER_A))
        self.assertEqual(undo.status_code, 200, undo.text)
        self.assertEqual(undo.json()["action"]["state"], "undone")
        self.assertEqual([self.owned(card_id) for card_id in ids], [0, 0, 0])
        # Another user can't undo it.
        self.assertEqual(
            self.http.post(f"/api/v1/assistant/actions/{action['id']}/undo", headers=bearer(USER_B)).status_code, 404
        )

    def test_watch_undo_keeps_cards_that_were_already_watched(self) -> None:
        ids = self.seed_cards(2)
        self.conn.execute(
            "INSERT INTO card_favorites (owner_user_id, card_id, variant_key, created_at) VALUES (?, ?, '', ?)",
            (USER_A, ids[0], datetime.now(timezone.utc).isoformat()),
        )
        self.conn.commit()
        self.client.queue(
            message([tool_use(bulk_actions.ADD_WATCHLIST_TOOL, {"cards": ids})], "tool_use"),
            message([text("Added.")]),
        )
        action = self.post("track both", cmid="cm-w").json()["message"]["actions"][0]
        self.assertEqual(self.http.post(f"/api/v1/assistant/actions/{action['id']}/undo",
                                        headers=bearer(USER_A)).status_code, 200)
        self.assertEqual(self.watched(), {ids[0]})

    def test_more_than_the_cap_in_one_call_is_an_error_the_model_can_split(self) -> None:
        ids = self.seed_cards(bulk_actions.MAX_BULK_CARDS + 1)
        self.client.queue(
            message([tool_use(bulk_actions.ADD_WATCHLIST_TOOL, {"cards": ids})], "tool_use"),
            message([tool_use(bulk_actions.ADD_WATCHLIST_TOOL, {"cards": ids[:50]}, "tu_a"),
                     tool_use(bulk_actions.ADD_WATCHLIST_TOOL, {"cards": ids[50:]}, "tu_b")], "tool_use"),
            message([text("Added 51 Stunfisk to your Watchlist.")]),
        )
        reply = self.post("track all of them", cmid="cm-big").json()["message"]
        self.assertIn("At most", self.tool_result(1)["error"])
        self.assertEqual(len(self.watched()), bulk_actions.MAX_BULK_CARDS + 1)
        self.assertEqual([a["state"] for a in reply["actions"]], ["done", "done"])

    def test_older_app_gets_one_proposal_per_card_from_the_same_call(self) -> None:
        ids = self.seed_cards(3)
        self.client.queue(
            message([tool_use(bulk_actions.ADD_WATCHLIST_TOOL, {"cards": ids})], "tool_use"),
            message([text("They're ready to confirm.")]),
        )
        reply = self.post("track them", cmid="cm-old", capabilities=["direct_add"]).json()["message"]
        self.assertEqual([(a["type"], a["state"]) for a in reply["actions"]], [("watch_card", "proposed")] * 3)
        self.assertEqual(self.watched(), set())

    # --- removals -----------------------------------------------------------------

    def ask_removal(self, *, cmid: str = "cm-rm") -> dict[str, Any]:
        self.client.queue(
            message([tool_use(bulk_actions.REMOVE_COLLECTION_TOOL,
                              {"holdings": [{"holding_id": "a1"}, {"holding_id": "a2", "quantity": 1}]})], "tool_use"),
            message([text("Removed them!")]),  # the server replaces any model wording with the ask
        )
        response = self.post("remove my Pikachu and one Charizard", cmid=cmid)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_removal_asks_once_in_text_and_okay_runs_the_whole_batch(self) -> None:
        first = self.ask_removal()
        reply = first["message"]
        self.assertEqual(reply["text"], ASK_2)
        self.assertEqual(reply["actions"], [])
        self.assertEqual(reply["suggestions"], ["Okay"])
        self.assertEqual((self.owned("ssp-1"), self.owned("ssp-2")), (1, 4))  # nothing removed yet
        calls = len(self.client.messages.calls)
        used = first["usage"]["used_today"]

        response = self.post("okay", cmid="cm-ok", thread_id=first["thread_id"])
        self.assertEqual(response.status_code, 200, response.text)
        done = response.json()
        self.assertEqual(len(self.client.messages.calls), calls)  # no model call
        self.assertEqual(done["usage"]["used_today"], used)  # not counted
        self.assertEqual(done["message"]["text"], "Removed 2 cards from your Collection.")
        [action] = done["message"]["actions"]
        self.assertEqual((action["type"], action["state"], action["params"]["target"]),
                         ("remove_batch", "done", "collection"))
        self.assertEqual(self.owned("ssp-1"), 0)
        self.assertEqual(self.conn.execute("SELECT quantity FROM deck_entries WHERE id = 'a2'").fetchone()[0], 2)
        # Replaying the confirmation returns the stored turn; nothing is removed twice.
        replay = self.post("okay", cmid="cm-ok", thread_id=first["thread_id"]).json()
        self.assertEqual(replay["message"]["id"], done["message"]["id"])
        self.assertEqual(self.conn.execute("SELECT quantity FROM deck_entries WHERE id = 'a2'").fetchone()[0], 2)
        # The batch is spent: a later "okay" is an ordinary message.
        self.client.queue(message([text("Anything else?")]))
        self.post("okay", cmid="cm-ok-2", thread_id=first["thread_id"])
        self.assertEqual(len(self.client.messages.calls), calls + 1)

    def test_confirm_all_also_confirms(self) -> None:
        first = self.ask_removal()
        done = self.post("yes, confirm all", cmid="cm-all", thread_id=first["thread_id"]).json()
        self.assertEqual(done["message"]["actions"][0]["type"], "remove_batch")
        self.assertEqual(self.owned("ssp-1"), 0)

    def test_anything_else_cancels_and_tells_the_model(self) -> None:
        first = self.ask_removal()
        self.client.queue(message([text("Okay, nothing was removed.")]))
        reply = self.post("no wait, keep them", cmid="cm-no", thread_id=first["thread_id"]).json()["message"]
        self.assertEqual(reply["text"], "Okay, nothing was removed.")
        sent = self.client.messages.calls[-1]["messages"][-1]
        self.assertIn("nothing was removed", content_text(sent))
        self.assertEqual((self.owned("ssp-1"), self.owned("ssp-2")), (1, 4))
        self.client.queue(message([text("Sure.")]))
        self.post("okay", cmid="cm-late", thread_id=first["thread_id"])
        self.assertEqual(self.owned("ssp-1"), 1)  # the cancelled batch never runs

    def test_only_the_threads_owner_can_confirm(self) -> None:
        first = self.ask_removal()
        self.assertEqual(self.post("okay", cmid="cm-b", thread_id=first["thread_id"], user=USER_B).status_code, 404)
        self.assertEqual(self.owned("ssp-1"), 1)

    def test_an_expired_removal_never_runs(self) -> None:
        first = self.ask_removal()
        past = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat(timespec="seconds").replace("+00:00", "Z")
        self.conn.execute("UPDATE assistant_pending_removals SET expires_at = ?", (past,))
        self.conn.commit()
        self.client.queue(message([text("What would you like to do?")]))
        self.post("okay", cmid="cm-exp", thread_id=first["thread_id"])
        self.assertEqual(self.owned("ssp-1"), 1)

    def test_watchlist_removal_asks_then_removes(self) -> None:
        ids = self.seed_cards(3)
        for card_id in ids:
            self.conn.execute(
                "INSERT INTO card_favorites (owner_user_id, card_id, variant_key, created_at) VALUES (?, ?, '', ?)",
                (USER_A, card_id, datetime.now(timezone.utc).isoformat()),
            )
        self.conn.commit()
        self.client.queue(
            message([tool_use(bulk_actions.REMOVE_WATCHLIST_TOOL, {"card_ids": ids})], "tool_use"),
            message([text("ok")]),
        )
        first = self.post("remove all the Stunfisk from my watchlist", cmid="cm-wr").json()
        self.assertEqual(
            first["message"]["text"],
            "Are you sure you want to remove these 3 cards from your Watchlist? Type okay to continue.",
        )
        self.assertEqual(self.watched(), set(ids))
        done = self.post("yes do it", cmid="cm-wr-ok", thread_id=first["thread_id"]).json()
        self.assertEqual(done["message"]["text"], "Removed 3 cards from your Watchlist.")
        self.assertEqual(self.watched(), set())

    def test_older_app_keeps_per_holding_remove_proposals(self) -> None:
        self.client.queue(
            message([tool_use(bulk_actions.REMOVE_COLLECTION_TOOL,
                              {"holdings": [{"holding_id": "a1"}, {"holding_id": "a2"}]})], "tool_use"),
            message([text("Ready to confirm.")]),
        )
        reply = self.post("remove them", cmid="cm-old-rm", capabilities=["direct_add"]).json()["message"]
        self.assertEqual([(a["type"], a["state"]) for a in reply["actions"]], [("remove_holding", "proposed")] * 2)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM assistant_pending_removals").fetchone()[0], 0)

    def test_other_users_holdings_are_never_queued(self) -> None:
        self.client.queue(
            message([tool_use(bulk_actions.REMOVE_COLLECTION_TOOL, {"holdings": [{"holding_id": "b1"}]})], "tool_use"),
            message([text("I couldn't find that card in your collection.")]),
        )
        reply = self.post("remove it", cmid="cm-b1").json()["message"]
        self.assertNotIn("Type okay", reply["text"])
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM assistant_pending_removals").fetchone()[0], 0)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class MatchAddTests(AssistantCase):
    """"Add all the Geodudes" (owner 2026-12-08): one call with match, the server finds every
    printing named Geodude; the model never writes out ids or adds Graveler/Golem."""

    post = BulkAddTests.post
    watched = BulkAddTests.watched
    owned = BulkAddTests.owned
    tool_result = BulkAddTests.tool_result

    GEODUDES = ("geo-en", "geo-alolan", "geo-brock", "geo-ja", "geo-delta")

    def setUp(self) -> None:
        super().setUp()
        for card_id, name, language, supertype in (
            ("geo-en", "Geodude", "English", "Pokémon"),
            ("geo-alolan", "Alolan Geodude", "English", "Pokémon"),
            ("geo-brock", "Brock's Geodude", "English", "Pokémon"),
            ("geo-ja", "Geodude", "Japanese", "Pokémon"),
            ("geo-delta", "Geodude δ", "English", "Pokémon"),
            ("graveler", "Graveler", "English", "Pokémon"),
            ("golem", "Golem", "English", "Pokémon"),
            ("geodudes-box", "Geodude Collection Box", "English", "Sealed"),
            ("geo-trainer", "Geodude Rock Trainer", "English", "Trainer"),
            ("geodudette", "Geodudette", "English", "Pokémon"),
        ):
            upsert_card(
                self.conn, card_id=card_id, name=name, set_name="Rock Set", number="1", rarity="Common",
                variant="Raw", language=language, source_provider="scrydex", source_record_id=card_id,
                set_id="rock", set_release_date="2020-01-01", supertype=supertype,
                image_url=f"https://img.example/{card_id}.png", source_payload={"id": card_id},
            )
            self.price(card_id, 1.0)
        self.conn.commit()

    def watch(self, card_id: str) -> None:
        self.conn.execute(
            "INSERT INTO card_favorites (owner_user_id, card_id, variant_key, created_at) VALUES (?, ?, '', ?)",
            (USER_A, card_id, datetime.now(timezone.utc).isoformat()),
        )
        self.conn.commit()

    def add_all(self, tool: str, match: dict[str, Any], *, cmid: str = "cm-geo", reply: str = "Added.",
                capabilities: list[str] | None = None) -> dict[str, Any]:
        call = tool_use(tool, {"match": match})
        self.assertLess(len(json.dumps(call.input)), 200)  # no ids written out
        self.client.queue(message([call], "tool_use"), message([text(reply)]))
        response = self.post("add all the geo dudes to my watchlist", cmid=cmid, capabilities=capabilities)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["message"]

    def test_resolver_finds_only_printings_named_geodude(self) -> None:
        for name in ("Geodude", "geodude", "geodudes", "geo dude", "GEODUDE"):
            self.assertEqual({row["id"] for row in bulk_actions.match_cards(self.conn, name)}, set(self.GEODUDES), name)
        english = {row["id"] for row in bulk_actions.match_cards(self.conn, "Geodude", language="English")}
        self.assertEqual(english, set(self.GEODUDES) - {"geo-ja"})
        self.assertEqual({row["id"] for row in bulk_actions.match_cards(self.conn, "Graveler")}, {"graveler"})
        self.assertEqual(bulk_actions.match_cards(self.conn, "Geodud"), [])

    def test_add_all_geodudes_watches_every_geodude_and_never_graveler(self) -> None:
        self.watch("geo-en")
        reply = self.add_all(bulk_actions.ADD_WATCHLIST_TOOL, {"name": "Geodude"})
        self.assertEqual(self.watched(), set(self.GEODUDES))
        [action] = reply["actions"]
        self.assertEqual((action["type"], action["state"], action["params"]["target"]), ("add_batch", "done", "watchlist"))
        self.assertEqual(action["summary"], "Added 4 Geodude cards to your Watchlist")
        self.assertEqual(action["params"]["count"], 4)
        self.assertNotIn("geo-en", action["params"]["card_ids"])
        result = self.tool_result(1)
        self.assertTrue(result["added"])
        self.assertEqual((result["matched"], result["already_on_watchlist"]), (5, 1))
        self.assertTrue({card["card_id"] for card in reply["cards"]} <= set(self.GEODUDES) - {"geo-en"})

    def test_language_en_skips_japanese(self) -> None:
        self.add_all(bulk_actions.ADD_WATCHLIST_TOOL, {"name": "Geodude", "language": "en"})
        self.assertEqual(self.watched(), set(self.GEODUDES) - {"geo-ja"})

    def test_all_already_watched_changes_nothing(self) -> None:
        for card_id in self.GEODUDES:
            self.watch(card_id)
        reply = self.add_all(bulk_actions.ADD_WATCHLIST_TOOL, {"name": "Geodude"})
        self.assertEqual(reply["actions"], [])
        result = self.tool_result(1)
        self.assertFalse(result["added"])
        self.assertEqual(result["already_on_watchlist"], 5)

    def test_more_than_the_cap_adds_nothing_and_gives_counts_by_language(self) -> None:
        with mock.patch.object(bulk_actions, "MAX_MATCH_CARDS", 3):
            reply = self.add_all(bulk_actions.ADD_WATCHLIST_TOOL, {"name": "Geodude"})
        self.assertEqual(self.watched(), set())
        self.assertEqual(reply["actions"], [])
        result = self.tool_result(1)
        self.assertEqual(result["matched"], 5)
        self.assertEqual(result["by_language"], {"English": 4, "Japanese": 1})

    def test_unknown_name_is_an_error(self) -> None:
        self.add_all(bulk_actions.ADD_WATCHLIST_TOOL, {"name": "Geodood"})
        self.assertIn("No card is named", self.tool_result(1)["error"])
        self.assertEqual(self.watched(), set())

    def test_match_action_and_undo_match_a_normal_bulk_add(self) -> None:
        self.watch("geo-en")
        matched = self.add_all(bulk_actions.ADD_WATCHLIST_TOOL, {"name": "Geodude"}, cmid="cm-m")["actions"][0]
        listed_ids = ["graveler", "golem"]
        self.client.queue(
            message([tool_use(bulk_actions.ADD_WATCHLIST_TOOL, {"cards": listed_ids})], "tool_use"),
            message([text("Added.")]),
        )
        listed = self.post("track graveler and golem", cmid="cm-l").json()["message"]["actions"][0]
        self.assertEqual(set(matched), set(listed))
        self.assertEqual(set(matched["params"]), set(listed["params"]))
        self.assertEqual(set(matched["undo"]), set(listed["undo"]))
        self.assertEqual(set(matched["undo"]["items"][0]), set(listed["undo"]["items"][0]))
        self.assertEqual(len(matched["undo"]["items"]), 4)
        undo = self.http.post(f"/api/v1/assistant/actions/{matched['id']}/undo", headers=bearer(USER_A))
        self.assertEqual(undo.status_code, 200, undo.text)
        self.assertEqual(undo.json()["action"]["state"], "undone")
        # The one that was already watched stays; the listed batch is untouched.
        self.assertEqual(self.watched(), {"geo-en", "graveler", "golem"})

    def test_add_all_to_collection_skips_owned_and_undo_takes_back_the_batch(self) -> None:
        self.holding("own-geo", USER_A, "geo-en", quantity=2)
        self.conn.commit()
        reply = self.add_all(bulk_actions.ADD_COLLECTION_TOOL, {"name": "Geodude"})
        self.assertEqual([self.owned(card_id) for card_id in self.GEODUDES], [2, 1, 1, 1, 1])
        self.assertEqual(self.owned("graveler"), 0)
        [action] = reply["actions"]
        self.assertEqual(action["summary"], "Added 4 Geodude cards to your Collection")
        self.assertEqual(self.tool_result(1)["already_in_collection"], 1)
        self.http.post(f"/api/v1/assistant/actions/{action['id']}/undo", headers=bearer(USER_A))
        self.assertEqual([self.owned(card_id) for card_id in self.GEODUDES], [2, 0, 0, 0, 0])

    def test_a_big_batch_lists_a_capped_number_of_tiles(self) -> None:
        for index in range(bulk_actions.MAX_BATCH_TILES + 10):
            self.card(f"geo-x{index}", "Geodude", number=str(100 + index), set_name=f"Set {index}")
        self.conn.commit()
        reply = self.add_all(bulk_actions.ADD_WATCHLIST_TOOL, {"name": "Geodude"})
        [action] = reply["actions"]
        self.assertEqual(action["params"]["count"], bulk_actions.MAX_BATCH_TILES + 15)
        self.assertEqual(len(action["undo"]["items"]), bulk_actions.MAX_BATCH_TILES + 15)
        self.assertLessEqual(len(reply["cards"]), bulk_actions.MAX_BATCH_TILES)
        self.assertEqual(self.tool_result(1)["shown"], bulk_actions.MAX_BATCH_TILES)

    def test_older_app_gets_proposals_for_a_small_match(self) -> None:
        reply = self.add_all(bulk_actions.ADD_WATCHLIST_TOOL, {"name": "Geodude"}, capabilities=["direct_add"])
        self.assertEqual([(a["type"], a["state"]) for a in reply["actions"]], [("watch_card", "proposed")] * 5)
        self.assertEqual(self.watched(), set())

    def test_the_prompt_says_exact_name_and_match(self) -> None:
        from mcp_server.assistant.engine import SYSTEM_PROMPT

        self.assertIn("never Graveler or Golem", SYSTEM_PROMPT)
        self.assertIn("match {name}", SYSTEM_PROMPT)


if __name__ == "__main__":
    unittest.main()
