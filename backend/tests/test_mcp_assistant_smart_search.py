"""Natural-language search (POST /api/v1/assistant/search): model interpretation -> validated
filter -> search_cards rows shaped like /api/v1/cards/search, server-built chips, the
no-LLM direct path, flag/cap/fallback behavior. Fake Anthropic client, no network."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import (  # noqa: E402
    GUEST, HAVE_DEPS, USER_A, AssistantCase, bearer, message, text, tool_use,
)

if HAVE_DEPS:
    from mcp_server.assistant.smart_search import (
        TOOL_NAME, build_chips, effective_intent, sanitize_interpretation,
    )
    from mcp_server.assistant.store import utc_day
    from catalog_tools import utc_now


def interpret(intent: str = "search", **fields):
    return message([tool_use(TOOL_NAME, {"intent": intent, **fields})], stop_reason="tool_use",
                   input_tokens=600, output_tokens=40)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class SmartSearchTests(AssistantCase):
    def build(self, **overrides):
        overrides.setdefault("search_enabled", True)
        super().build(**overrides)

    def search(self, body: dict, *, user: str = USER_A, **token_kwargs):
        return self.http.post("/api/v1/assistant/search", json={"game": "pokemon", "limit": 10, **body},
                              headers=bearer(user, **token_kwargs))

    def test_query_is_interpreted_searched_and_chipped(self) -> None:
        self.client.queue(interpret(filter={"text": "Charizard", "price_max_usd": 50}, sort="price_asc"))
        # A typo ("charizads") is beyond the rules parser, so the model interprets it.
        response = self.search({"query": "cheap charizads under $50"})
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["intent"], "search")
        self.assertEqual(body["interpretation"], {
            "filter": {"text": "Charizard", "price_max_usd": 50.0}, "owned": "any", "sort": "price_asc",
        })
        self.assertEqual([chip["label"] for chip in body["chips"]], ["Charizard", "Under $50", "Cheapest first"])
        self.assertEqual([chip["field"] for chip in body["chips"]], ["text", "price_max_usd", "sort"])
        # Same row shape as /api/v1/cards/search: catalog fields + attached pricing.
        self.assertEqual([row["id"] for row in body["results"]], ["ssp-2"])
        self.assertEqual(body["results"][0]["name"], "Charizard ex")
        self.assertIn("pricing", body["results"][0])
        call = self.client.messages.calls[0]
        self.assertEqual(call["tool_choice"], {"type": "tool", "name": TOOL_NAME})
        self.assertEqual(call["model"], "claude-haiku-5-5")
        # The LLM cost lands in the spend-cap ledger without counting a chat question.
        used, cost = self.assistant.store.usage_row(USER_A, utc_day())
        self.assertEqual(used, 0)
        self.assertGreater(cost, 0)

    def test_direct_interpretation_makes_no_llm_call(self) -> None:
        response = self.search({"interpretation": {"filter": {"text": "Pikachu"}, "owned": "owned", "sort": "relevance"}})
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["intent"], "search")
        self.assertEqual([row["id"] for row in body["results"]], ["ssp-1"])
        self.assertEqual([chip["id"] for chip in body["chips"]], ["text", "owned"])
        self.assertEqual(self.client.messages.calls, [])

    def test_flag_off_is_404(self) -> None:
        self.build(search_enabled=False)
        response = self.search({"query": "eevee alt arts under $50"})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.client.messages.calls, [])

    def test_unauthenticated_is_401(self) -> None:
        self.assertEqual(self.http.post("/api/v1/assistant/search", json={"query": "x"}).status_code, 401)

    def test_daily_limit_falls_back_to_plain(self) -> None:
        self.build(search_daily_limit=1)
        self.client.queue(interpret(filter={"text": "Eevee", "price_max_usd": 50}))
        self.assertEqual(self.search({"query": "eevee drawn by sowsow under $50"}).json()["intent"], "search")
        second = self.search({"query": "pikachu drawn by sowsow under $10"}).json()
        self.assertEqual(second["intent"], "plain")
        self.assertEqual(len(self.client.messages.calls), 1)
        # Cached interpretations cost nothing, so they still work past the cap.
        self.assertEqual(self.search({"query": "Eevee  drawn by sowsow under $50"}).json()["intent"], "search")
        self.assertEqual(len(self.client.messages.calls), 1)

    def test_spend_cap_falls_back_to_plain(self) -> None:
        self.build(daily_spend_cap_usd=0.0)
        body = self.search({"query": "eevee alt arts drawn by sowsow under $50"}).json()
        self.assertEqual(body, {"intent": "plain", "interpretation": None, "chips": [], "results": [], "nextCursor": None})
        self.assertEqual(self.client.messages.calls, [])

    def test_pro_search_uses_the_pro_pool(self) -> None:
        import pro_entitlements

        pro_entitlements.ensure_schema(self.conn)
        pro_entitlements.set_paywall(self.conn, enabled=True)
        pro_entitlements.grant(self.conn, USER_A, days=None)
        self.build(daily_spend_cap_usd=0.0)
        self.client.queue(interpret(filter={"text": "Eevee", "price_max_usd": 50}))
        self.assertEqual(self.search({"query": "eevee drawn by sowsow under $50"}).json()["intent"], "search")
        store = self.assistant.store
        self.assertGreater(store.spend_today(utc_day(), pro=True), 0)
        self.assertEqual(store.spend_today(utc_day()), 0)

    def test_bad_model_output_falls_back(self) -> None:
        self.client.queue(message([text("Sure! Here's a search.")]))
        self.assertEqual(self.search({"query": "eevee alt arts drawn by sowsow under $50"}).json()["intent"], "plain")
        self.client.queue(RuntimeError("boom"))
        self.assertEqual(self.search({"query": "pikachu promos from 2023"}).json()["intent"], "plain")

    def test_invalid_fields_are_dropped_not_fatal(self) -> None:
        self.client.queue(interpret(
            filter={"text": "Eevee", "rarity_bucket": ["mythic"], "price_min_usd": -5, "scene": ["moon"],
                    "weather_time": ["rain"], "bogus": 1},
            sort="sideways",
        ))
        body = self.search({"query": "eevee in the rain"}).json()
        # Only the valid fields survive; no rain-tagged Eevee exists, so the search then relaxes weather_time.
        self.assertEqual(body["relaxed"]["dropped"], ["weather_time"])
        self.assertEqual(body["interpretation"], {"filter": {"text": "Eevee"}, "owned": "any", "sort": "relevance"})

    def test_question_and_plain_intents_pass_through(self) -> None:
        self.client.queue(interpret("question"))
        body = self.search({"query": "what are my best cards to grade right now"}).json()
        self.assertEqual((body["intent"], body["results"]), ("question", []))
        # A bare name is plain even if the model called it a search.
        self.client.queue(interpret(filter={"text": "Umbreon VMAX"}))
        self.assertEqual(self.search({"query": "the umbreon vmax card"}).json()["intent"], "plain")

    def test_guest_owned_filter_is_dropped(self) -> None:
        body = self.search(
            {"interpretation": {"filter": {"text": "Eevee"}, "owned": "owned", "sort": "price_asc"}},
            user=GUEST, anonymous=True,
        ).json()
        self.assertEqual(body["interpretation"]["owned"], "any")
        self.assertNotIn("owned", [chip["field"] for chip in body["chips"]])

    def _tag_art(self) -> None:
        # The name -> dex index reads the catalog's dex numbers.
        self.conn.execute("UPDATE cards SET national_pokedex_numbers_json = '[133]' WHERE id = 'ssp-3'")
        self.conn.execute("UPDATE cards SET national_pokedex_numbers_json = '[25]' WHERE id = 'ssp-1'")
        self.conn.execute(
            "INSERT INTO card_art_groups (art_group_id, representative_card_id, tags_json, alt_text, tagger_model, "
            "prompt_version, vocab_version, tagged_at) VALUES "
            "('ssp-3', 'ssp-3', '{}', 'Eevee munches a green leaf beside a picnic basket of berries.', 'm', 'p1', 'v1.1', ?), "
            "('ssp-1', 'ssp-1', '{}', 'Pikachu nibbles a green leaf on a picnic blanket.', 'm', 'p1', 'v1.1', ?)",
            (utc_now(), utc_now()),
        )
        self.conn.executemany(
            "INSERT INTO card_art_group_members (card_id, art_group_id, link_source) VALUES (?, ?, 'self')",
            [("ssp-3", "ssp-3"), ("ssp-1", "ssp-1")],
        )
        self.conn.executemany(
            "INSERT INTO card_art_tags (art_group_id, facet, value, role, confidence) VALUES (?, ?, ?, ?, ?)",
            [("ssp-3", "objects", "food", None, 0.9), ("ssp-3", "activity", "eating", None, 0.9),
             ("ssp-3", "pokemon", "133", "main", 0.95), ("ssp-1", "activity", "eating", None, 0.8),
             ("ssp-1", "pokemon", "25", "main", 0.95)],
        )
        self.conn.commit()

    def test_objects_and_art_text_search_with_price(self) -> None:
        import art_search

        self._tag_art()
        for indexed in (False, True):
            if indexed:
                art_search.build_art_text_index(self.conn)
            body = self.search({"interpretation": {"filter": {"objects": ["food"], "activity": ["eating"]}}}).json()
            self.assertEqual([row["id"] for row in body["results"]], ["ssp-3"])
            self.assertEqual([chip["label"] for chip in body["chips"]], ["Eating", "Food"])
            body = self.search({"interpretation": {"filter": {"art_text": "green leaf"}}}).json()
            self.assertEqual(sorted(row["id"] for row in body["results"]), ["ssp-1", "ssp-3"])
            self.assertEqual(body["chips"], [{"id": "art_text", "label": "“green leaf”", "field": "art_text"}])
            # Unpriced Eevee drops out; Pikachu ($120) is under $200.
            body = self.search({"interpretation": {"filter": {"art_text": "leaf", "price_max_usd": 200}}}).json()
            self.assertEqual([row["id"] for row in body["results"]], ["ssp-1"])
            body = self.search({"interpretation": {"filter": {"art_text": "leaf", "generation": [1]}}}).json()
            self.assertEqual(sorted(row["id"] for row in body["results"]), ["ssp-1", "ssp-3"])
            self.assertEqual([chip["label"] for chip in body["chips"]], ["Kanto", "“leaf”"])
            body = self.search({"interpretation": {"filter": {"art_text": "leaf", "generation": [2]}}}).json()
            self.assertEqual(body["results"], [])
            body = self.search({"interpretation": {"filter": {"art_text": "leaf", "pokemon": ["Eevee"]}}}).json()
            self.assertEqual([row["id"] for row in body["results"]], ["ssp-3"])

    def test_art_search_filters_on_the_price_it_shows(self) -> None:
        # Staging 2026-12-22: a $10.00 main price that went stale still matched "under 10", shown at $11.09.
        self._tag_art()
        self.conn.execute(
            "UPDATE card_price_snapshots SET main_raw_market_price = 10.0, main_raw_updated_at = '2020-01-01T00:00:00+00:00' "
            "WHERE card_id = 'ssp-1'"
        )
        self.conn.commit()
        body = self.search({"interpretation": {"filter": {"art_text": "leaf", "price_max_usd": 50}}}).json()
        # No exact match, so the search relaxes; before, ssp-1 ($120 shown) came back as under $50.
        self.assertTrue(body["relaxed"]["dropped"])

    def test_model_art_text_runs_through_interpreter(self) -> None:
        self._tag_art()
        self.client.queue(interpret(filter={"pokemon": ["Eevee"], "art_text": "green leaf", "objects": ["food", "laser"]}))
        body = self.search({"query": "eevee with a green leaf"}).json()
        self.assertEqual(body["intent"], "search")
        self.assertEqual(body["interpretation"]["filter"], {"art_text": "green leaf", "pokemon": ["Eevee"], "objects": ["food"]})
        self.assertEqual([row["id"] for row in body["results"]], ["ssp-3"])

    def test_description_flags_search_with_and_without_p2_rows(self) -> None:
        self._tag_art()
        body = self.search({"interpretation": {"filter": {"multiple_forms": True}}}).json()
        self.assertEqual((body["intent"], body["results"]), ("search", []))
        self.conn.execute(
            "INSERT INTO card_art_descriptions (art_group_id, description, same_species_multiple_forms, multiple_forms, "
            "shiny_in_art, subjects_json, tagger_model, prompt_version, described_at) "
            "VALUES ('ssp-1', 'Pikachu and Alolan Pikachu, with a shiny Raichu behind.', 1, 1, 1, '[]', 'm', "
            "'p2-describe', ?)", (utc_now(),))
        self.conn.execute(
            "INSERT INTO card_art_subjects (art_group_id, position, name, kind, dex, role, shiny) "
            "VALUES ('ssp-1', 0, 'Raichu', 'pokemon', 26, 'background', 'true')")
        self.conn.commit()
        body = self.search({"interpretation": {"filter": {"multiple_forms": True}}}).json()
        self.assertEqual([row["id"] for row in body["results"]], ["ssp-1"])
        self.assertEqual(body["chips"], [{"id": "multiple_forms", "label": "Multiple forms", "field": "multiple_forms"}])
        self.client.queue(interpret(filter={"shiny_in_art": True}))
        body = self.search({"query": "cards with a shiny pokemon hidden in the background"}).json()
        self.assertEqual([row["id"] for row in body["results"]], ["ssp-1"])
        for table in ("card_art_subjects", "card_art_descriptions"):
            self.conn.execute(f"DROP TABLE {table}")
        self.conn.commit()
        body = self.search({"interpretation": {"filter": {"shiny_in_art": True}}}).json()
        self.assertEqual((body["intent"], body["results"]), ("search", []))  # alt_text fallback, no error

    def test_missing_art_tables_fall_back_to_plain(self) -> None:
        for table in ("card_art_tags", "card_art_group_members", "card_art_groups"):
            self.conn.execute(f"DROP TABLE {table}")
        self.conn.commit()
        body = self.search({"interpretation": {"filter": {"art_text": "green leaf"}}}).json()
        self.assertEqual((body["intent"], body["results"]), ("plain", []))
        self.client.queue(interpret(filter={"objects": ["food"]}))
        self.assertEqual(self.search({"query": "pokemon with food"}).json()["intent"], "plain")

    def test_bad_requests(self) -> None:
        self.assertEqual(self.search({"limit": 10}).status_code, 400)
        self.assertEqual(self.search({"query": "x", "limit": 99}).status_code, 400)
        self.assertEqual(self.search({"query": "x", "game": "mtg"}).status_code, 400)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class ChangeRankingTests(AssistantCase):
    """Rankings by % change: market_card_trends rows (already junk-filtered by the analytics job)."""

    def build(self, **overrides):
        overrides.setdefault("search_enabled", True)
        super().build(**overrides)

    search = SmartSearchTests.search

    def _seed(self) -> None:
        super()._seed()
        import market_analytics

        self.card("ssp-4", "Mew", number="4")
        self.card("ssp-5", "Mewtwo", number="5")
        market_analytics.ensure_schema(self.conn)
        self.conn.executemany(
            "INSERT INTO market_card_trends (card_id, window_days, game, change_pct, price_usd, then_price_usd) "
            "VALUES (?, ?, 'pokemon', ?, ?, ?)",
            [
                ("ssp-1", 30, 20.0, 120.0, 100.0), ("ssp-2", 30, 60.0, 8.0, 5.0), ("ssp-3", 30, -10.0, 9.0, 10.0),
                ("ssp-4", 30, 5.0, 21.0, 20.0), ("ssp-5", 30, 40.0, 14.0, 10.0),
                ("ssp-2", 90, 100.0, 10.0, 5.0), ("ssp-1", 90, -40.0, 120.0, 200.0),
                ("ssp-3", 7, -25.0, 7.5, 10.0),
            ],
        )
        self.conn.commit()

    def ids(self, body: dict) -> list[str]:
        return [row["id"] for row in body["results"]]

    def test_movers_lists_gainers_then_losers(self) -> None:
        body = self.search({"interpretation": {"filter": {}, "sort": "change_movers"}}).json()
        self.assertEqual(self.ids(body), ["ssp-2", "ssp-5", "ssp-1", "ssp-4", "ssp-3"])
        self.assertEqual(body["results"][-1]["trend"]["changePct"], -10.0)
        self.assertEqual([c["label"] for c in body["chips"]], ["Biggest movers · 30 days"])

    def test_gainers_and_losers_with_trend_rows_and_chips(self) -> None:
        body = self.search({"interpretation": {"filter": {}, "owned": "any", "sort": "change_desc"}}).json()
        self.assertEqual(body["intent"], "search")
        self.assertEqual(self.ids(body), ["ssp-2", "ssp-5", "ssp-1", "ssp-4"])  # gainers only, biggest first
        self.assertEqual(body["results"][0]["trend"],
                         {"window": "30d", "changePct": 60.0, "priceThenUsd": 5.0, "priceNowUsd": 8.0,
                          "spark": []})  # no stored history: no line
        self.assertEqual(body["interpretation"]["window"], "30d")
        self.assertEqual([c["label"] for c in body["chips"]], ["Biggest gainers · 30 days"])
        losers = self.search({"interpretation": {"filter": {}, "sort": "change_asc", "window": "90d"}}).json()
        self.assertEqual(self.ids(losers), ["ssp-1"])
        self.assertEqual(losers["results"][0]["trend"]["changePct"], -40.0)
        self.assertEqual([c["label"] for c in losers["chips"]], ["Biggest losers · 90 days"])
        # Other sorts carry no trend.
        plain = self.search({"interpretation": {"filter": {"text": "Charizard"}, "sort": "price_asc"}}).json()
        self.assertNotIn("trend", plain["results"][0])
        self.assertNotIn("window", plain["interpretation"])

    def _history(self, card_id: str, points: list[tuple[int, float]], *, variant: str = "Holofoil") -> None:
        from datetime import datetime, timedelta, timezone

        today = datetime.now(timezone.utc).date()
        self.conn.executemany(
            "INSERT OR REPLACE INTO card_price_history_daily (card_id, provider, price_date, display_currency_code, "
            "main_raw_market_price, main_raw_variant, updated_at) VALUES (?, 'scrydex', ?, 'USD', ?, ?, ?)",
            [(card_id, (today - timedelta(days=d)).isoformat(), v, variant, "2026-01-01T00:00:00Z") for d, v in points],
        )
        self.conn.commit()

    def test_plain_name_ranking_is_direct_with_a_window_spark(self) -> None:
        # The Market tab sends this for every plain name typed: no model call.
        self.conn.execute(
            "UPDATE market_card_trends SET source = 'main_raw', variant = 'Holofoil' WHERE card_id = 'ssp-2'"
        )
        self._history("ssp-2", [(95, 5.0), (60, 6.0), (30, 12.0), (0, 10.0)])
        self._history("ssp-2", [(45, 99.0)], variant="Reverse Holofoil")  # another printing: not this line
        interpretation = {"filter": {"name": "charizard"}, "owned": "any", "sort": "change_desc", "window": "90d"}
        self.assertEqual(effective_intent("search", sanitize_interpretation(interpretation)), "search")
        body = self.search({"interpretation": interpretation}).json()
        self.assertEqual(self.client.messages.calls, [])
        self.assertEqual((body["intent"], self.ids(body)), ("search", ["ssp-2"]))
        self.assertEqual(body["interpretation"]["filter"], {"text": "charizard"})
        trend = body["results"][0]["trend"]
        self.assertEqual((trend["window"], trend["changePct"]), ("90d", 100.0))
        spark = trend["spark"]
        self.assertLessEqual(len(spark), 30)
        # Starts at the window-start price, ends at now, carries the main printing's points between.
        self.assertEqual((spark[0], spark[-1]), (5.0, 10.0))
        self.assertIn(6.0, spark)
        self.assertIn(12.0, spark)
        self.assertNotIn(99.0, spark)
        losers = self.search({"interpretation": {**interpretation, "sort": "change_asc"}}).json()
        self.assertEqual(self.ids(losers), [])  # Charizard rose: no loser row
        self.assertEqual(self.client.messages.calls, [])

    def test_name_matches_word_prefixes_and_count_caps_paging(self) -> None:
        mew = self.search({"interpretation": {"filter": {"text": "Mew"}, "sort": "change_desc"}}).json()
        self.assertEqual(sorted(self.ids(mew)), ["ssp-4", "ssp-5"])  # Mew and Mewtwo: typed text is a prefix
        partial = self.search({"interpretation": {"filter": {"text": "mewt"}, "sort": "change_desc"}}).json()
        self.assertEqual(self.ids(partial), ["ssp-5"])
        seen: list[str] = []
        cursor = None
        while True:
            body = self.search({"interpretation": {"filter": {}, "sort": "change_desc", "count": 3},
                                "limit": 2, **({"cursor": cursor} if cursor else {})}).json()
            seen.extend(self.ids(body))
            cursor = body["nextCursor"]
            if not cursor:
                break
        self.assertEqual(seen, ["ssp-2", "ssp-5", "ssp-1"])
        self.assertEqual([c["label"] for c in body["chips"]], ["Biggest gainers · 30 days", "Top 3"])

    def test_model_interpretation_with_window_and_count(self) -> None:
        self.client.queue(interpret(filter={"text": "Charizard"}, sort="change_desc", window="90d", count=50))
        body = self.search({"query": "top 50 charizads gainers 90 days"}).json()
        self.assertEqual(body["intent"], "search")
        self.assertEqual(body["interpretation"], {
            "filter": {"text": "Charizard"}, "owned": "any", "sort": "change_desc", "window": "90d", "count": 50,
        })
        self.assertEqual(self.ids(body), ["ssp-2"])
        self.assertEqual(body["results"][0]["trend"]["window"], "90d")
        self.assertEqual([c["label"] for c in body["chips"]], ["Charizard", "Biggest gainers · 90 days", "Top 50"])
        self.client.queue(interpret(sort="change_asc", window="7d"))
        week = self.search({"query": "what's dropping this week"}).json()
        self.assertEqual((week["intent"], self.ids(week)), ("search", ["ssp-3"]))

    def test_owned_and_price_filters_apply(self) -> None:
        owned = self.search({"interpretation": {"filter": {}, "owned": "owned", "sort": "change_desc"}}).json()
        self.assertEqual(self.ids(owned), ["ssp-2", "ssp-1"])
        priced = self.search({"interpretation": {"filter": {"price_min_usd": 10}, "sort": "change_desc"}}).json()
        self.assertEqual(self.ids(priced), ["ssp-5", "ssp-1", "ssp-4"])


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class SmartSearchUnitTests(unittest.TestCase):
    def test_change_sort_fields_are_validated(self) -> None:
        clean = sanitize_interpretation({"sort": "change_desc", "window": "2y", "count": 500})
        self.assertEqual(clean, {"filter": {}, "owned": "any", "sort": "change_desc", "window": "30d"})
        clean = sanitize_interpretation({"sort": "change_asc", "window": "1y", "count": 25.0})
        self.assertEqual((clean["window"], clean["count"]), ("1y", 25))
        self.assertNotIn("count", sanitize_interpretation({"sort": "change_asc", "count": True}))
        self.assertEqual(sanitize_interpretation({"sort": "newest", "window": "7d", "count": 5}),
                         {"filter": {}, "owned": "any", "sort": "newest"})
        # A ranking with no filter is still a real search ("biggest movers this week").
        self.assertEqual(effective_intent("search", sanitize_interpretation({"sort": "change_desc"})), "search")
        self.assertEqual(effective_intent("search", sanitize_interpretation({"window": "7d"})), "plain")
    def test_chip_labels(self) -> None:
        interpretation = sanitize_interpretation({
            "filter": {"text": "Eevee", "rarity_bucket": ["illustration", "sir"], "language": "japanese",
                       "artist": "Mitsuhiro Arita", "price_min_usd": 20, "price_max_usd": 49.5, "game": "onepiece"},
            "owned": "not_owned", "sort": "price_desc",
        })
        labels = [chip["label"] for chip in build_chips(interpretation, request_game="pokemon")]
        self.assertEqual(labels, [
            "Eevee", "Alt art", "by Mitsuhiro Arita", "Japanese", "One Piece", "Over $20", "Under $49.50",
            "Not owned", "Priciest first",
        ])
        # The scoped game is not a chip; the app's game chips already show it.
        self.assertNotIn("game", [c["field"] for c in build_chips(interpretation, request_game="onepiece")])

    def test_new_art_fields_are_validated_and_chipped(self) -> None:
        interpretation = sanitize_interpretation({"filter": {
            "objects": ["food", "spaceship"], "art_text": "  green leaf ", "generation": ["Kanto", 9, "gen 42"],
        }})
        # A bad generation value drops the whole field, never the search.
        self.assertEqual(interpretation["filter"], {"art_text": "green leaf", "objects": ["food"]})
        self.assertEqual(effective_intent("search", interpretation), "search")
        interpretation = sanitize_interpretation({"filter": {"generation": ["Kanto", 9], "art_text": "the a an"}})
        self.assertEqual(interpretation["filter"], {"generation": [1, 9]})
        self.assertEqual([c["label"] for c in build_chips(interpretation, request_game="pokemon")], ["Kanto, Paldea"])
        too_long = sanitize_interpretation({"filter": {"art_text": "leaf " * 20}})
        self.assertEqual(too_long["filter"], {})
        chips = build_chips(sanitize_interpretation({"filter": {"objects": ["water_splash"], "art_text": "leaf"}}),
                            request_game=None)
        self.assertEqual([(c["field"], c["label"]) for c in chips], [("objects", "Water splash"), ("art_text", "“leaf”")])
        other_game = sanitize_interpretation({"filter": {"text": "Luffy", "game": "onepiece", "art_text": "sword"}})
        self.assertEqual(other_game["filter"], {"text": "Luffy", "game": "onepiece", "art_text": "sword"})

    def test_description_flags_are_validated_and_chipped(self) -> None:
        from mcp_server.assistant.smart_search import INTERPRET_TOOL, SYSTEM_PROMPT
        from mcp_server.filters import ToolInputError, normalize_card_filter

        props = INTERPRET_TOOL["input_schema"]["properties"]["filter"]["properties"]
        self.assertEqual(props["shiny_in_art"]["type"], "boolean")
        self.assertEqual(props["multiple_forms"]["type"], "boolean")
        self.assertIn("shiny_in_art true", SYSTEM_PROMPT)
        self.assertIn("multiple_forms true", SYSTEM_PROMPT)
        interpretation = sanitize_interpretation({"filter": {"shiny_in_art": True, "multiple_forms": "true"}})
        self.assertEqual(interpretation["filter"], {"shiny_in_art": True, "multiple_forms": True})
        self.assertEqual(effective_intent("search", interpretation), "search")
        self.assertEqual([c["label"] for c in build_chips(interpretation, request_game="pokemon")],
                         ["Shiny in art", "Multiple forms"])
        # false = no filter; junk drops the field, never the search.
        self.assertEqual(sanitize_interpretation({"filter": {"shiny_in_art": False, "text": "Mew"}})["filter"], {"text": "Mew"})
        self.assertEqual(sanitize_interpretation({"filter": {"multiple_forms": "lots", "text": "Mew"}})["filter"], {"text": "Mew"})
        self.assertEqual(sanitize_interpretation({"filter": {"shiny_in_art": True, "game": "lorcana"}})["filter"], {"game": "lorcana"})
        with self.assertRaises(ToolInputError):
            normalize_card_filter({"shiny_in_art": 1})
        self.assertEqual(normalize_card_filter({"multiple_forms": False}), {})

    def test_art_fields_are_game_aware(self) -> None:
        # Shared art facets run for every game; Pokémon-only fields drop elsewhere.
        interpretation = sanitize_interpretation({"filter": {
            "game": "onepiece", "mood": ["cozy"], "pokemon": ["Pikachu"], "generation": [1], "multiple_forms": True,
            "character": ["Luffy"], "character_role": "main",
        }})
        self.assertEqual(interpretation["filter"], {
            "game": "onepiece", "mood": ["cozy"], "character": ["Luffy"], "character_role": "main",
        })
        self.assertEqual([c["label"] for c in build_chips(interpretation, request_game=None)],
                         ["Luffy", "Main subject", "Cozy", "One Piece"])
        self.assertEqual(effective_intent("search", interpretation), "search")
        # character means nothing for Pokémon; sealed drops every art field.
        self.assertEqual(sanitize_interpretation({"filter": {"game": "pokemon", "character": ["Luffy"], "mood": ["cute"]}})["filter"],
                         {"game": "pokemon", "mood": ["cute"]})
        self.assertEqual(sanitize_interpretation({"filter": {"product": "sealed", "mood": ["cute"]}})["filter"],
                         {"product": "sealed"})
        # Only Pokémon-only fields on another game -> nothing art-wise left -> plain search.
        only = sanitize_interpretation({"filter": {"game": "lorcana", "pokemon": ["Pikachu"]}})
        self.assertEqual(effective_intent("search", only), "plain")

    def test_parser_schema_and_prompt_cover_other_games(self) -> None:
        from mcp_server.assistant.smart_search import INTERPRET_TOOL, SYSTEM_PROMPT

        props = INTERPRET_TOOL["input_schema"]["properties"]["filter"]["properties"]
        self.assertEqual(props["character"]["type"], "array")
        self.assertEqual(props["character_role"]["enum"], ["any", "main", "background_or_cameo"])
        self.assertNotIn("Pokémon single cards only", props["mood"]["description"])
        for example in (
            '"luffy eating" -> search, game onepiece, character [Luffy], activity [eating].',
            '"cute lorcana cards" -> search, game lorcana, mood [cute].',
            '"mickey with a sword" -> search, game lorcana, character [Mickey], art_text "sword".',
        ):
            self.assertIn(example, SYSTEM_PROMPT)
        # The examples' filters survive sanitizing intact.
        for raw in (
            {"game": "onepiece", "character": ["Luffy"], "activity": ["eating"]},
            {"game": "lorcana", "mood": ["cute"]},
            {"game": "lorcana", "character": ["Mickey"], "art_text": "sword"},
        ):
            interpretation = sanitize_interpretation({"intent": "search", "filter": raw})
            self.assertEqual(interpretation["filter"], raw)
            self.assertEqual(effective_intent("search", interpretation), "search")

    def test_min_over_max_drops_the_range(self) -> None:
        interpretation = sanitize_interpretation({"filter": {"text": "Mew", "price_min_usd": 90, "price_max_usd": 10}})
        self.assertEqual(interpretation["filter"], {"text": "Mew"})

    def test_effective_intent(self) -> None:
        self.assertEqual(effective_intent("nonsense", sanitize_interpretation({})), "plain")
        self.assertEqual(effective_intent("search", sanitize_interpretation({"filter": {"language": "Japanese"}})), "plain")
        self.assertEqual(effective_intent("search", sanitize_interpretation({"sort": "price_desc",
                                                                             "filter": {"text": "Charizard"}})), "search")


if __name__ == "__main__":
    unittest.main()
