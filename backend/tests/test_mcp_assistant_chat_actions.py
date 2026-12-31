"""Owner 2026-12-15 chat fixes: moves / creates / edits run in the turn (no Confirm card; a
move into a missing collection asks once in text), app-written questions don't use the
daily limit, the new limit defaults, and the button answers (copy_listing / open_settings /
share_link)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import (  # noqa: E402
    HAVE_DEPS,
    USER_A,
    AssistantCase,
    bearer,
    message,
    text,
    tool_use,
)

if HAVE_DEPS:
    from catalog_tools import utc_now
    from mcp_server.assistant import collection_moves, help_actions
    from mcp_server.assistant.config import AssistantConfig
    from mcp_server.assistant.engine import SYSTEM_PROMPT

CAPABLE = ["direct_add", "bulk_actions", "link_actions"]


class CollectionNameTests(unittest.TestCase):
    @unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
    def test_match_is_case_plural_and_noise_forgiving(self) -> None:
        cols = [{"collection_id": "c1", "name": "Main Collection"}, {"collection_id": "c2", "name": "Extras"},
                {"collection_id": "c3", "name": "Grading pile"}]
        self.assertEqual(collection_moves.match_collection(cols, "extras")["collection_id"], "c2")
        self.assertEqual(collection_moves.match_collection(cols, "my extra collection")["collection_id"], "c2")
        self.assertEqual(collection_moves.match_collection(cols, "c3")["collection_id"], "c3")
        self.assertEqual(collection_moves.match_collection(cols, "grading")["collection_id"], "c3")
        self.assertEqual(collection_moves.match_collection(cols, "main")["collection_id"], "c1")
        self.assertIsNone(collection_moves.match_collection(cols, "binder"))

    @unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
    def test_yes_and_no_to_a_create_ask(self) -> None:
        pending = {"name": "extras", "card_names": ["Pikachu ex"]}
        for yes in ("yes", "Yes please", "sure, create it", "yes add pikachu to extras", "ok do it", "yeah"):
            self.assertTrue(collection_moves.is_yes(yes, pending), yes)
        for other in ("no", "what's pikachu worth?", "no don't", "move it to binder instead"):
            self.assertFalse(collection_moves.is_yes(other, pending), other)
        for no in ("no", "No thanks", "nah", "never mind", "don't"):
            self.assertTrue(collection_moves.is_no(no), no)
        self.assertFalse(collection_moves.is_no("no, put it in my binder"))


class LimitDefaultsTests(unittest.TestCase):
    @unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
    def test_defaults_are_10_signed_in_3_guest_30_app_prompts(self) -> None:
        config = AssistantConfig()
        self.assertEqual((config.daily_limit, config.guest_daily_limit, config.app_prompt_daily_limit), (10, 3, 30))
        with mock.patch.dict("os.environ", {}, clear=True):
            env = AssistantConfig.from_env()
        self.assertEqual((env.daily_limit, env.guest_daily_limit, env.app_prompt_daily_limit), (10, 3, 30))
        self.assertEqual(env.limit_for("u", is_guest=False), 10)
        self.assertEqual(env.limit_for("u", is_guest=True), 3)
        import grading_daily_caps

        self.assertEqual((grading_daily_caps.DEFAULT_QUESTION_LIMIT, grading_daily_caps.DEFAULT_GUEST_QUESTION_LIMIT),
                         (10, 3))


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class ChatCase(AssistantCase):
    def post(self, text_value: str, *, cmid: str, thread_id: str | None = None, capabilities: list[str] | None = None,
             origin: str | None = None):
        body: dict[str, Any] = {"thread_id": thread_id, "client_message_id": cmid, "text": text_value,
                                "capabilities": CAPABLE if capabilities is None else capabilities}
        if origin is not None:
            body["origin"] = origin
        return self.http.post("/api/v1/assistant/messages", json=body, headers=bearer(USER_A))

    def setUp(self) -> None:
        super().setUp()
        # The default (first) collection adopts holdings with no collection_id, as in the app.
        self.collection("col-main", "Main Collection", sort_order=0)
        self.conn.execute("UPDATE deck_entries SET collection_id = 'col-main' WHERE owner_user_id = ?", (USER_A,))
        self.conn.commit()

    def collection(self, collection_id: str, name: str, *, sort_order: int = 5) -> None:
        self.conn.execute(
            "INSERT INTO collections (id, owner_user_id, name, sort_order, created_at, hidden) VALUES (?, ?, ?, ?, ?, 0)",
            (collection_id, USER_A, name, sort_order, utc_now()),
        )
        self.conn.commit()

    def collection_of(self, holding_id: str) -> str | None:
        row = self.conn.execute("SELECT collection_id FROM deck_entries WHERE id = ?", (holding_id,)).fetchone()
        return row[0] if row else None

    def collections_named(self, name: str) -> list[str]:
        return [str(row[0]) for row in self.conn.execute(
            "SELECT id FROM collections WHERE owner_user_id = ? AND LOWER(name) = LOWER(?)", (USER_A, name)
        ).fetchall()]


class DirectMoveTests(ChatCase):
    def test_move_into_an_existing_collection_happens_in_the_turn(self) -> None:
        self.collection("col-extras", "Extras")
        self.client.queue(
            message([tool_use("move_to_collection", {"holding_ids": ["a1"], "collection": "extras", "quantity": None})],
                    "tool_use"),
            message([text("Moved Pikachu ex to Extras.")]),
        )
        response = self.post("Move my Pikachu into extras", cmid="cm-mv")
        self.assertEqual(response.status_code, 200, response.text)
        reply = response.json()["message"]
        self.assertEqual(reply["text"], "Moved Pikachu ex to Extras.")
        [action] = reply["actions"]
        self.assertEqual((action["type"], action["state"]), ("move_holding", "done"))
        self.assertEqual((action["params"]["collection_id"], action["params"]["holding_id"]), ("col-extras", "a1"))
        self.assertEqual(self.collection_of("a1"), "col-extras")
        self.assertEqual(self.count("mcp_write_requests", "owner_user_id = ? AND tool = 'move_holding'", (USER_A,)), 1)
        # A retried request replays the stored turn: no second write, same action id.
        calls = len(self.client.messages.calls)
        replay = self.post("Move my Pikachu into extras", cmid="cm-mv").json()["message"]
        self.assertEqual(replay["actions"][0]["id"], action["id"])
        self.assertEqual(len(self.client.messages.calls), calls)

    def test_missing_collection_asks_then_yes_creates_and_moves(self) -> None:
        self.client.queue(
            message([tool_use("move_to_collection", {"holding_ids": ["a1"], "collection": "extras", "quantity": None})],
                    "tool_use"),
            message([text("I can't access your collection.")]),  # replaced by the ask
        )
        first = self.post("Move my Pikachu into extras", cmid="cm-ask").json()
        reply = first["message"]
        self.assertEqual(reply["text"], "You don't have an “extras” collection. Want me to create it and add Pikachu ex?")
        self.assertEqual(reply["actions"], [])
        self.assertEqual(reply["suggestions"], ["Yes", "No"])
        self.assertEqual(self.collections_named("extras"), [])
        self.assertEqual(self.collection_of("a1"), "col-main")
        calls, used = len(self.client.messages.calls), first["usage"]["used_today"]

        done = self.post("yes", cmid="cm-yes", thread_id=first["thread_id"]).json()
        self.assertEqual(len(self.client.messages.calls), calls)  # no model call
        self.assertEqual(done["usage"]["used_today"], used)  # not counted
        [created_id] = self.collections_named("extras")
        self.assertEqual(self.collection_of("a1"), created_id)
        self.assertEqual(done["message"]["text"], "Created your “extras” collection and moved Pikachu ex into it.")
        types = [(action["type"], action["state"]) for action in done["message"]["actions"]]
        self.assertEqual(types, [("create_collection", "done"), ("move_holding", "done")])
        self.assertEqual(done["message"]["actions"][0]["params"]["collection_id"], created_id)
        # Spent: a later "yes" is an ordinary question and creates nothing more.
        self.client.queue(message([text("Anything else?")]))
        self.post("yes", cmid="cm-yes-2", thread_id=first["thread_id"])
        self.assertEqual(len(self.collections_named("extras")), 1)

    def test_missing_collection_no_creates_nothing(self) -> None:
        self.client.queue(
            message([tool_use("move_to_collection", {"holding_ids": ["a1"], "collection": "extras", "quantity": None})],
                    "tool_use"),
            message([text("ok")]),
        )
        first = self.post("Move my Pikachu into extras", cmid="cm-ask-no").json()
        calls = len(self.client.messages.calls)
        declined = self.post("no thanks", cmid="cm-no", thread_id=first["thread_id"]).json()["message"]
        self.assertEqual(declined["text"], collection_moves.DECLINED_TEXT)
        self.assertEqual(len(self.client.messages.calls), calls)
        self.assertEqual(self.collections_named("extras"), [])
        self.assertEqual(self.collection_of("a1"), "col-main")
        self.assertEqual(self.count("assistant_pending_removals"), 0)

    def test_create_collection_is_immediate_and_not_duplicated(self) -> None:
        self.client.queue(
            message([tool_use("create_collection", {"name": "Show stock", "holding_ids": ["a2"]})], "tool_use"),
            message([text("Created Show stock and moved your Charizard ex into it.")]),
        )
        reply = self.post("Make a collection called Show stock and put my Charizard in it", cmid="cm-cr").json()["message"]
        [created_id] = self.collections_named("Show stock")
        self.assertEqual([(a["type"], a["state"]) for a in reply["actions"]],
                         [("create_collection", "done"), ("move_holding", "done")])
        self.assertEqual(self.collection_of("a2"), created_id)
        self.client.queue(
            message([tool_use("create_collection", {"name": "show stock", "holding_ids": []})], "tool_use"),
            message([text("You already have it.")]),
        )
        self.post("make a show stock collection", cmid="cm-cr2")
        self.assertEqual(len(self.collections_named("Show stock")), 1)

    def test_update_holding_is_direct(self) -> None:
        self.client.queue(
            message([tool_use("update_holding", {"holding_id": "a2", "quantity": 5, "condition": None})], "tool_use"),
            message([text("Updated: you have 5 Charizard ex now.")]),
        )
        reply = self.post("I have 5 Charizard now", cmid="cm-up").json()["message"]
        [action] = reply["actions"]
        self.assertEqual((action["type"], action["state"]), ("update_holding", "done"))
        self.assertEqual(self.conn.execute("SELECT quantity FROM deck_entries WHERE id = 'a2'").fetchone()[0], 5)

    def test_older_app_keeps_the_confirm_card(self) -> None:
        self.collection("col-extras", "Extras")
        self.client.queue(
            message([tool_use("move_to_collection", {"holding_ids": ["a1"], "collection": "Extras", "quantity": None})],
                    "tool_use"),
            message([text("Ready to confirm.")]),
        )
        reply = self.post("move pikachu to extras", cmid="cm-old", capabilities=[]).json()["message"]
        self.assertEqual([(a["type"], a["state"]) for a in reply["actions"]], [("move_holding", "proposed")])
        self.assertEqual(self.collection_of("a1"), "col-main")

    def test_prompt_never_sends_moves_to_a_confirm_card(self) -> None:
        self.assertNotIn("propose_move_holding", SYSTEM_PROMPT)
        self.assertIn("never say you can't access", SYSTEM_PROMPT)
        self.assertIn("move_to_collection", SYSTEM_PROMPT)
        self.assertNotIn("You can't sell, list, or buy", SYSTEM_PROMPT)


class AppPromptOriginTests(ChatCase):
    def test_tapped_suggestions_use_the_daily_limit(self) -> None:
        # Owner 2026-12-30: 12 of 15 messages in a day were free taps.
        self.build(daily_limit=2)
        first = self.post("What's my collection worth?", cmid="s1", origin="app_prompt")
        self.assertEqual(first.json()["usage"]["used_today"], 1)
        second = self.post("Is it worth grading?", cmid="s2", thread_id=first.json()["thread_id"], origin="app_prompt")
        usage = second.json()["usage"]
        self.assertEqual((usage["used_today"], usage["app_prompts_used_today"]), (2, 0))
        capped = self.post("Show its price history", cmid="s3", thread_id=first.json()["thread_id"], origin="app_prompt")
        self.assertEqual(capped.status_code, 429)
        self.assertNotIn("origin", capped.json())

    def test_free_app_prompts_keep_their_own_cap(self) -> None:
        self.build(daily_limit=0, app_prompt_daily_limit=1)
        self.assertEqual(self.post("Add all 2 to my collection", cmid="p1", origin="app_prompt").status_code, 200)
        capped = self.post("Add all 3 to my collection", cmid="p2", origin="app_prompt")
        self.assertEqual((capped.status_code, capped.json()["origin"]), (429, "app_prompt"))

    def test_which_app_prompts_are_free(self) -> None:
        from mcp_server.assistant.service import free_app_prompt

        card_page = {"kind": "card", "params": {"card_id": "c"}}
        for free, request in (
            (True, {"text": "I mean Pikachu", "thread_id": "t", "card_ids": ["c"]}),
            (True, {"text": "What cards are in this photo?", "attached_card_ids": ["c"]}),
            (True, {"text": "Is my Pikachu (SSP 1) worth grading with PSA? Help me pick a tier.", "page": card_page}),
            (True, {"text": "Why isn't my Pikachu worth grading?", "page": card_page}),
            (False, {"text": "Is it worth grading?", "page": card_page}),
            (False, {"text": "Is my collection worth grading?"}),
            (False, {"text": "Should I grade this card?", "card_ids": ["c"]}),
            (False, {"text": "I mean Pikachu", "thread_id": "t", "card_ids": ["c"], "origin": "typed"}),
        ):
            self.assertIs(free_app_prompt({"origin": "app_prompt", **request}), free, request["text"])

    def test_bad_origin_is_400(self) -> None:
        self.assertEqual(self.post("hi", cmid="bad", origin="robot").status_code, 400)


class ButtonAnswerTests(ChatCase):
    def test_sell_lists_top_raw_cards_with_copy_listing_actions(self) -> None:
        outcome = self.assistant.toolbox._help("sell_my_cards", {}, USER_A, buttons=True)
        self.assertFalse(outcome.is_error, outcome.content)
        actions = [outcome.action, *outcome.more_actions]
        self.assertEqual([a["type"] for a in actions], ["copy_listing", "copy_listing"])
        top = actions[0]
        self.assertEqual(top["state"], "ready")
        self.assertEqual(top["card_id"], "ssp-1")
        self.assertEqual(top["title"], "Pikachu ex Surging Sparks 238 Near Mint")
        self.assertEqual(top["price_usd"], 120.0)
        self.assertIn("Raw (ungraded), Near Mint", top["description"])
        self.assertTrue(top["marketplace_url"].startswith("https://www.tcgplayer.com/search/all/product?q=pokemon"))
        self.assertIn("Condition=Near+Mint", top["marketplace_url"])
        self.assertEqual(outcome.content["listings"][0]["suggested_price_usd"], 120.0)

    def test_graded_listing_links_to_ebay_sold(self) -> None:
        outcome = self.assistant.toolbox._help("sell_my_cards", {"holding_ids": ["a-slab"]}, USER_A, buttons=True)
        action = outcome.action
        self.assertEqual(action["title"], "Charizard ex Surging Sparks 2 PSA 10")
        self.assertIn("Graded PSA 10", action["description"])
        self.assertTrue(action["marketplace_url"].startswith("https://www.ebay.com/sch/i.html?_nkw=PSA+10+Charizard"))
        self.assertIn("LH_Sold=1", action["marketplace_url"])

    def test_sell_reaches_the_message_actions(self) -> None:
        self.client.queue(
            message([tool_use("sell_my_cards", {})], "tool_use"),
            message([text("- **Pikachu ex**: list at **$120**\nA shop is fastest; online pays more.")]),
        )
        reply = self.post("where can I sell my raw cards", cmid="cm-sell").json()["message"]
        self.assertEqual([a["type"] for a in reply["actions"]], ["copy_listing", "copy_listing"])
        self.assertEqual(reply["actions"][0]["marketplace_url"][:24], "https://www.tcgplayer.co")

    def test_camera_question_gets_open_settings(self) -> None:
        self.client.queue(
            message([tool_use("camera_settings_help", {})], "tool_use"),
            message([text("Camera access is off for Ekalight. Tap Open Settings and turn on Camera.")]),
        )
        reply = self.post("It won't let me take a picture", cmid="cm-cam").json()["message"]
        [action] = reply["actions"]
        self.assertEqual({k: action[k] for k in ("type", "state", "label")},
                         {"type": "open_settings", "state": "ready", "label": "Open Settings"})

    def test_share_link_uses_the_handle_and_environment_host(self) -> None:
        self.assistant.toolbox.handle_lookup = lambda user_id: "ash" if user_id == USER_A else None
        with mock.patch.dict("os.environ", {"ASSISTANT_ANALYTICS_ENV": "staging"}):
            outcome = self.assistant.toolbox._help("share_collection_link", {}, USER_A, buttons=True)
        self.assertEqual({k: outcome.action[k] for k in ("type", "state", "url", "label")},
                         {"type": "share_link", "state": "ready", "url": "https://staging-api.ekalight.com/u/ash",
                          "label": "Share"})
        with mock.patch.dict("os.environ", {"ASSISTANT_ANALYTICS_ENV": "production"}):
            outcome = self.assistant.toolbox._help("share_collection_link", {}, USER_A, buttons=True)
        self.assertEqual(outcome.action["url"], "https://api.ekalight.com/u/ash")
        self.assistant.toolbox.handle_lookup = lambda user_id: None
        outcome = self.assistant.toolbox._help("share_collection_link", {}, USER_A, buttons=True)
        self.assertIsNone(outcome.action)
        self.assertFalse(outcome.content["has_handle"])
        self.assertIn("Edit Profile", outcome.content["note"])

    def test_older_app_gets_text_only_steps_and_no_buttons(self) -> None:
        # 1.5.0 and older can't render these buttons: no actions, and the note gives the steps.
        self.client.queue(
            message([tool_use("camera_settings_help", {})], "tool_use"),
            message([text("Camera access is off. Open Settings, tap Ekalight, turn on Camera.")]),
        )
        reply = self.post("It won't let me take a picture", cmid="cm-cam-old",
                          capabilities=["direct_add", "bulk_actions"]).json()["message"]
        self.assertEqual(reply["actions"], [])
        sell = self.assistant.toolbox._help("sell_my_cards", {}, USER_A)
        self.assertIsNone(sell.action)
        self.assertEqual(sell.more_actions, [])
        self.assertIn("NO buttons", sell.content["note"])
        self.assertEqual(sell.content["listings"][0]["listing_text"], "Pikachu ex Surging Sparks 238 Near Mint - $120.00")
        camera = self.assistant.toolbox._help("camera_settings_help", {}, USER_A)
        self.assertIsNone(camera.action)
        self.assertIn("Settings app", camera.content["note"])
        self.assistant.toolbox.handle_lookup = lambda user_id: "ash"
        share = self.assistant.toolbox._help("share_collection_link", {}, USER_A)
        self.assertIsNone(share.action)
        self.assertIn("press and hold", share.content["note"])

    def test_handle_lookup_without_supabase_config_degrades(self) -> None:
        blank = {key: "" for key in ("SUPABASE_URL", "EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL", "SPOTLIGHT_SUPABASE_URL",
                                     "SUPABASE_SERVICE_ROLE_KEY", "SPOTLIGHT_SUPABASE_SERVICE_ROLE_KEY")}
        with mock.patch.dict("os.environ", blank):
            outcome = help_actions.share_collection_link(USER_A, lambda content, **kw: (content, kw))
        content, extra = outcome
        self.assertIsNone(content["has_handle"])
        self.assertNotIn("action", extra)


if __name__ == "__main__":
    unittest.main()
