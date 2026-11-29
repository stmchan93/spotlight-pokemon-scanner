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
        response = self.search({"query": "cheap charizard under $50"})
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
        self.assertEqual(self.search({"query": "eevee under $50"}).json()["intent"], "search")
        second = self.search({"query": "pikachu under $10"}).json()
        self.assertEqual(second["intent"], "plain")
        self.assertEqual(len(self.client.messages.calls), 1)
        # Cached interpretations cost nothing, so they still work past the cap.
        self.assertEqual(self.search({"query": "Eevee  under $50"}).json()["intent"], "search")
        self.assertEqual(len(self.client.messages.calls), 1)

    def test_spend_cap_falls_back_to_plain(self) -> None:
        self.build(daily_spend_cap_usd=0.0)
        body = self.search({"query": "eevee alt arts under $50"}).json()
        self.assertEqual(body, {"intent": "plain", "interpretation": None, "chips": [], "results": [], "nextCursor": None})
        self.assertEqual(self.client.messages.calls, [])

    def test_bad_model_output_falls_back(self) -> None:
        self.client.queue(message([text("Sure! Here's a search.")]))
        self.assertEqual(self.search({"query": "eevee alt arts under $50"}).json()["intent"], "plain")
        self.client.queue(RuntimeError("boom"))
        self.assertEqual(self.search({"query": "pikachu promos from 2023"}).json()["intent"], "plain")

    def test_invalid_fields_are_dropped_not_fatal(self) -> None:
        self.client.queue(interpret(
            filter={"text": "Eevee", "rarity_bucket": ["mythic"], "price_min_usd": -5, "scene": ["moon"],
                    "weather_time": ["rain"], "bogus": 1},
            sort="sideways",
        ))
        body = self.search({"query": "eevee in the rain"}).json()
        self.assertEqual(body["interpretation"], {
            "filter": {"text": "Eevee", "weather_time": ["rain"]}, "owned": "any", "sort": "relevance",
        })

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

    def test_art_fields_dropped_outside_pokemon_singles(self) -> None:
        interpretation = sanitize_interpretation({"filter": {"text": "Luffy", "game": "onepiece", "mood": ["cozy"]}})
        self.assertEqual(interpretation["filter"], {"text": "Luffy", "game": "onepiece"})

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
