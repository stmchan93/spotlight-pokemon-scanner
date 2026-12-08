"""tools/search_eval.py: the hard checks (pure), the query loader, the real SmartSearch
pipeline over a tiny temp catalog, and the judge with a mocked client. No network."""

from __future__ import annotations

import asyncio
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for path in (BACKEND_ROOT, BACKEND_ROOT / "tools"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import search_eval as se  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card, utc_now  # noqa: E402


def row(name: str, price: float | None = 10.0, *, game: str = "pokemon", card_id: str | None = None,
        supertype: str = "Pokémon") -> dict:
    pricing = {"currencyCode": "USD", "market": price} if price is not None else None
    return {"id": card_id or name.lower().replace(" ", "-"), "name": name, "game": game, "supertype": supertype,
            "setName": "Set", "number": "1", "pricing": pricing}


def statuses(checks: list[dict]) -> dict[str, str]:
    return {check["check"]: check["status"] for check in checks}


class NameMatchTests(unittest.TestCase):
    def test_word_start_substring_missing(self) -> None:
        self.assertEqual(se.name_match("luffy", "Fluffy Berry"), "substring")
        self.assertEqual(se.name_match("Luffy", "Monkey.D.Luffy"), "word_start")
        self.assertEqual(se.name_match("Pikachu", "Pikachu's Summer Vacation"), "word_start")
        self.assertEqual(se.name_match("Pikachu Zekrom GX", "Pikachu & Zekrom-GX"), "word_start")
        self.assertEqual(se.name_match("Charizard 4 102", "Charizard"), "word_start")  # numbers aren't name words
        self.assertEqual(se.name_match("Eevee", "Snorlax"), "missing")

    def test_fluffy_is_a_hard_failure(self) -> None:
        check = se.check_name([row("Monkey.D.Luffy", game="onepiece"), row("Fluffy Berry")], "Luffy")
        self.assertEqual(check["status"], se.FAIL)
        self.assertIn("Fluffy Berry", check["reason"])
        self.assertNotIn("Monkey", check["reason"])

    def test_name_absent_is_only_a_warning_and_typo_correction_skips(self) -> None:
        self.assertEqual(se.check_name([row("Snorlax")], "Eevee")["status"], se.WARN)
        self.assertEqual(se.check_name([row("Fluffy Berry")], "luffy", corrected=True)["status"], se.SKIP)
        self.assertEqual(se.check_name([row("Pikachu ex")], "Pikachu")["status"], se.PASS)
        self.assertEqual(se.check_name([row("Pikachu ex")], None)["status"], se.SKIP)


class HardCheckTests(unittest.TestCase):
    def test_price_bounds(self) -> None:
        rows = [row("Pikachu ex", 1200.0), row("Pikachu", 999.99)]
        check = se.check_price(rows, {"text": "Pikachu", "price_min_usd": 1000.0})
        self.assertEqual(check["status"], se.FAIL)
        self.assertIn("$999.99 < $1,000.00", check["reason"])
        self.assertEqual(se.check_price(rows[:1], {"price_min_usd": 1000.0})["status"], se.PASS)
        self.assertEqual(se.check_price([row("Eevee", 21.0)], {"price_max_usd": 20.0})["status"], se.FAIL)
        self.assertEqual(se.check_price([row("Eevee", None)], {"price_max_usd": 20.0})["status"], se.FAIL)
        self.assertEqual(se.check_price(rows, {"text": "Pikachu"})["status"], se.SKIP)
        # The tile's displayPrice wins when present (plain catalog search rows carry it).
        self.assertEqual(se.row_price_usd({"displayPrice": {"amountUsd": 5.5}, "pricing": None}), 5.5)

    def test_game(self) -> None:
        rows = [row("Monkey.D.Luffy", game="onepiece"), row("Fluffy Berry", game="pokemon")]
        check = se.check_game(rows, "onepiece")
        self.assertEqual(check["status"], se.FAIL)
        self.assertIn("Fluffy Berry", check["reason"])
        self.assertEqual(se.check_game(rows[:1], "onepiece")["status"], se.PASS)
        self.assertEqual(se.check_game(rows, None)["status"], se.SKIP)

    def test_sealed(self) -> None:
        rows = [row("Pikachu"), row("Pikachu Booster Box", supertype="Sealed")]
        self.assertEqual(se.check_sealed(rows, "pikachu over 100")["status"], se.FAIL)
        for query in ("pikachu booster box", "evolving skies etb", "151 booster bundle", "sealed under 100"):
            self.assertEqual(se.check_sealed(rows, query)["status"], se.SKIP, query)
        self.assertEqual(se.check_sealed(rows[:1], "pikachu")["status"], se.PASS)

    def test_empty_and_latency(self) -> None:
        self.assertEqual(se.check_empty([], None)["status"], se.FAIL)
        self.assertEqual(se.check_empty([], {"dropped": ["price_min_usd"]})["status"], se.PASS)
        self.assertEqual(se.check_empty([], None, owned="owned")["status"], se.SKIP)
        self.assertEqual(se.check_latency(3500)["status"], se.WARN)
        self.assertEqual(se.check_latency(120)["status"], se.PASS)

    def test_expectations(self) -> None:
        rows = [row("Fluffy Berry"), row("Monkey.D.Luffy", game="onepiece")]
        got = statuses(se.check_expectations(rows, {
            "game": "onepiece", "must_not_contain_names": ["Fluffy"], "min_results": 3, "name_contains": "luffy",
            "intent": "search",
        }, "plain"))
        self.assertEqual(got, {"expect_intent": se.FAIL, "expect_game": se.FAIL, "expect_name_contains": se.FAIL,
                               "expect_min_results": se.FAIL, "expect_must_not_contain": se.FAIL})
        good = statuses(se.check_expectations(rows[1:], {"game": "onepiece", "name_contains": "Luffy",
                                                          "min_results": 1}, "plain"))
        self.assertEqual(set(good.values()), {se.PASS})


class PriceFloorTests(unittest.TestCase):
    def test_card_missing_from_the_lower_floor(self) -> None:
        ooyama = row("Ooyama's Pikachu", 1500.0, card_id="ooyama")
        check = se.check_price_floor(
            "pikachu", 500, 1000, low_rows=[row("Pikachu ex", 600.0)], low_relaxed=False, low_complete=True,
            high_rows=[ooyama], high_relaxed=False,
        )
        self.assertEqual(check["status"], se.FAIL)
        self.assertIn("Ooyama's Pikachu", check["reason"])

    def test_card_over_the_high_floor_hidden_by_it(self) -> None:
        # "over $500" shows a $1,200 card, "over $1000" relaxed to nothing: a violation.
        check = se.check_price_floor(
            "pikachu", 500, 1000, low_rows=[row("Pikachu ex", 600.0), row("Gold Pikachu", 1200.0)],
            low_relaxed=False, low_complete=True, high_rows=[row("Pikachu", 30.0)], high_relaxed=True,
        )
        self.assertEqual(check["status"], se.FAIL)
        self.assertIn("Gold Pikachu", check["reason"])

    def test_lower_floor_relaxed_while_higher_has_results(self) -> None:
        check = se.check_price_floor(
            "pikachu", 500, 1000, low_rows=[row("Pikachu", 30.0)], low_relaxed=True, low_complete=True,
            high_rows=[row("Gold Pikachu", 1200.0)], high_relaxed=False,
        )
        self.assertEqual(check["status"], se.FAIL)

    def test_consistent_pair_passes(self) -> None:
        gold = row("Gold Pikachu", 1200.0)
        check = se.check_price_floor(
            "pikachu", 500, 1000, low_rows=[row("Pikachu ex", 600.0), gold], low_relaxed=False, low_complete=True,
            high_rows=[gold], high_relaxed=False,
        )
        self.assertEqual(check["status"], se.PASS)


class LoaderTests(unittest.TestCase):
    def test_golden_strings_and_yaml_expectations(self) -> None:
        golden = se.golden_queries()
        self.assertGreater(len(golden), 200)
        self.assertNotIn("", golden)
        entries = se.load_queries(se.DEFAULT_QUERIES_FILE)
        by_query = {entry["query"]: entry for entry in entries}
        self.assertGreaterEqual(len(entries), 250)
        self.assertEqual(len(by_query), len(entries))
        for query in ("luffy eating", "pikachus over 1000", "pikachu over 1000 dollars", "black colored pokemon",
                      "cute cards under 20", "charizard 4/102", "umbreon vmax", "evolving skies",
                      "japanese pikachu alt arts under $50", "eevee on the beach", "sleeping snorlax",
                      "zoro with swords", "mickey mouse cute", "most expensive pikachu", "cheapest charizard ex",
                      "pikachu booster box"):
            self.assertIn(query, by_query)
        self.assertEqual(by_query["luffy eating"]["expect"]["game"], "onepiece")
        # A YAML row repeating a golden query keeps one entry and adds the expectation.
        self.assertEqual(by_query["umbreon vmax"]["origin"], "golden")
        self.assertEqual(by_query["umbreon vmax"]["expect"]["name_contains"], "Umbreon")


class FakeJudgeMessages:
    def __init__(self, replies: list[str]) -> None:
        self.replies = list(replies)
        self.calls: list[dict] = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        reply = self.replies.pop(0) if self.replies else '{"score": 5, "wrong_result_indexes": [], "reason": "ok"}'
        return SimpleNamespace(
            content=[SimpleNamespace(type="text", text=reply)], stop_reason="end_turn",
            usage=SimpleNamespace(input_tokens=600, output_tokens=40, cache_read_input_tokens=0,
                                  cache_creation_input_tokens=0),
        )


class CatalogCase(unittest.TestCase):
    """The real pipeline (ReadOnlySpotlightService -> CollectionTools -> SmartSearch) on a temp catalog."""

    def setUp(self) -> None:
        from mcp_server.assistant.config import AssistantConfig
        from mcp_server.assistant.smart_search import SmartSearch
        from mcp_server.readonly_service import ReadOnlySpotlightService
        from mcp_server.tools import CollectionTools

        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tempdir.name) / "catalog.sqlite"
        conn = connect(self.db_path)
        apply_schema(conn, BACKEND_ROOT / "schema.sql")
        conn.close()
        self.service = ReadOnlySpotlightService(self.db_path, BACKEND_ROOT.parent)
        self.conn = self.service.connection
        self.card("p1", "Pikachu ex", price=120.0)
        self.card("p2", "Pikachu", price=30.0)
        self.card("c1", "Charizard ex", price=40.0)
        self.card("fb", "Fluffy Berry", supertype="Trainer", price=1.0)
        self.card("op1", "Monkey.D.Luffy", game="onepiece", supertype="Character", price=5.0)
        self.card("bb", "Pikachu Booster Box", supertype="Sealed", price=200.0)
        self.conn.commit()
        self.smart = SmartSearch(AssistantConfig(search_enabled=True), se._EvalStore(),
                                 CollectionTools(self.service), None)
        self.evaluator = se.SearchEvaluator(self.smart, self.service)

    def tearDown(self) -> None:
        self.service.connection.close()
        self.tempdir.cleanup()

    def card(self, card_id: str, name: str, *, game: str = "pokemon", supertype: str = "Pokémon",
             price: float | None = None) -> None:
        upsert_card(
            self.conn, card_id=card_id, name=name, set_name="Set", number="1", rarity="Common", variant="Raw",
            language="English", game=game, source_provider="scrydex", source_record_id=card_id, set_id="s",
            supertype=supertype, image_url=f"https://img.example/{card_id}.png", source_payload={"id": card_id},
        )
        if price is not None:
            self.conn.execute(
                "INSERT INTO card_price_snapshots (card_id, provider, display_currency_code, "
                "default_raw_market_price, updated_at) VALUES (?, 'scrydex', 'USD', ?, ?)",
                (card_id, price, utc_now()),
            )

    def run_query(self, query: str, expect: dict | None = None) -> dict:
        return asyncio.run(self.evaluator.run_query(query, expect))


class PipelineTests(CatalogCase):
    def test_price_search_runs_through_smart_search(self) -> None:
        record = self.run_query("pikachu over 100")
        self.assertEqual((record["source"], record["intent"]), ("rules", "search"))
        self.assertEqual([r["name"] for r in record["results"]], ["Pikachu ex"])
        self.assertEqual(record["results"][0]["price_usd"], 120.0)
        self.assertEqual(statuses(record["checks"])["price"], se.PASS)
        self.assertTrue(all(c["status"] in (se.PASS, se.SKIP) for c in record["checks"]), record["checks"])

    def test_relaxed_search_skips_the_dropped_bound(self) -> None:
        record = self.run_query("pikachu over 10000")
        self.assertEqual(record["relaxed"]["dropped"], ["price_min_usd"])
        self.assertEqual(statuses(record["checks"])["price"], se.SKIP)
        self.assertEqual(statuses(record["checks"])["empty"], se.PASS)

    def test_plain_name_uses_the_catalog_search_and_flags_substring_names(self) -> None:
        record = self.run_query("luffy", {"game": "onepiece", "must_not_contain_names": ["Fluffy"]})
        self.assertEqual(record["intent"], "plain")
        got = statuses(record["checks"])
        if any(r["name"] == "Fluffy Berry" for r in record["results"]):
            self.assertEqual(got["name"], se.FAIL)
            self.assertEqual(got["expect_must_not_contain"], se.FAIL)
        else:
            self.assertEqual(got["name"], se.PASS)

    def test_typo_needs_the_model_without_judge(self) -> None:
        record = self.run_query("charzard")
        self.assertEqual((record["source"], record["checks"]), ("needs_model", []))

    def test_floor_pair_and_full_run_with_mocked_judge(self) -> None:
        from mcp_server.assistant.config import cost_usd

        client = SimpleNamespace(messages=FakeJudgeMessages([
            '{"score": 2, "wrong_result_indexes": [0], "reason": "Fluffy Berry is not Luffy"}',
        ]))
        judge = se.Judge(client, cost_fn=cost_usd)
        entries = [{"query": "luffy", "expect": {}}, {"query": "pikachu", "expect": {}},
                   {"query": "charzard", "expect": {}}]
        records, floors = asyncio.run(se.run_eval(self.evaluator, entries, judge=judge, floor_pairs=((20, 100),)))
        by_pair = {f["pair"]: f["status"] for f in floors}
        self.assertEqual(by_pair["pikachu: over $20 vs over $100"], se.PASS)
        judged = [r for r in records if "judge" in r]
        self.assertEqual({r["query"] for r in judged}, {"luffy", "pikachu"})
        self.assertGreater(judge.spent_usd, 0)
        call = client.messages.calls[0]
        self.assertEqual(call["model"], "claude-haiku-5-5")
        self.assertEqual(call["output_config"]["format"]["type"], "json_schema")
        self.assertIn("Search box:", call["messages"][0]["content"])
        summary = se.summarize(records, floors, cost={"judge": judge.spent_usd})
        self.assertEqual(summary["needs_model"], ["charzard"])
        self.assertEqual(summary["judge"]["judged"], 2)

    def test_judge_bad_json_is_recorded_not_raised(self) -> None:
        judge = se.Judge(SimpleNamespace(messages=FakeJudgeMessages(["not json"])))
        self.assertEqual(judge.grade("Search box: x"), {"error": "bad_json"})


class CliTests(CatalogCase):
    def test_main_writes_a_report_and_exit_code_follows_fail_on_hard(self) -> None:
        queries = Path(self.tempdir.name) / "q.yaml"
        queries.write_text("queries:\n  - q: pikachu under 50\n  - q: nobodyhasthisname\n", encoding="utf-8")
        out = Path(self.tempdir.name) / "report.json"
        args = ["--db", str(self.db_path), "--queries", str(queries), "--no-golden", "--out", str(out)]
        self.service.connection.commit()
        self.assertEqual(se.main(args), 0)
        report = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(report["summary"]["queries"], 2)
        by_query = {r["query"]: r for r in report["queries"]}
        self.assertEqual(statuses(by_query["pikachu under 50"]["checks"])["price"], se.PASS)
        hard = report["summary"]["hard_failures"]
        self.assertEqual(se.main([*args, "--fail-on-hard"]), 1 if hard else 0)


if __name__ == "__main__":
    unittest.main()


def test_find_regressions_only_flags_checks_that_used_to_pass():
    from tools.search_eval import find_regressions  # noqa: PLC0415

    baseline = [
        {"query": "mew ex", "checks": [{"check": "name", "status": "pass"}, {"check": "game", "status": "fail"}]},
        {"query": "nami", "checks": [{"check": "name", "status": "pass"}]},
    ]
    current = [
        {"query": "mew ex", "checks": [{"check": "name", "status": "fail", "reason": "Kuma"},
                                       {"check": "game", "status": "fail", "reason": "known"}]},
        {"query": "nami", "checks": [{"check": "name", "status": "pass"}]},
        {"query": "brand new", "checks": [{"check": "name", "status": "fail", "reason": "new query"}]},
    ]
    assert find_regressions(baseline, current) == [("mew ex", "name", "Kuma")]
