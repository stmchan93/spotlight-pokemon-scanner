from __future__ import annotations

import importlib.util
import socket
import sys
import threading
import time
import unittest
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

import server  # noqa: E402
from search_gate import BUSY, GONE, RUN, SUPERSEDED, SearchGate  # noqa: E402


class SearchGateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.gate = SearchGate(slots=1, wait_seconds=5.0)
        self.release = threading.Event()
        self.threads: list[threading.Thread] = []
        self.results: dict[str, str] = {}
        self.order: list[str] = []

    def tearDown(self) -> None:
        self.release.set()
        for thread in self.threads:
            thread.join(5)

    def search(self, query, key="me", *, gone=lambda: False, hold=False) -> None:
        def work() -> None:
            with self.gate.admit(key, query, gone=gone) as turn:
                self.results[query] = turn
                self.order.append(query)
                if hold:
                    self.release.wait(5)
        waiting = len(self.gate._line)
        thread = threading.Thread(target=work)
        self.threads.append(thread)
        thread.start()
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline and query not in self.results and len(self.gate._line) <= waiting:
            time.sleep(0.005)

    def finish(self) -> None:
        self.release.set()
        for thread in self.threads:
            thread.join(5)

    def test_typing_on_leaves_only_the_newest_waiting(self) -> None:
        self.search("busy", hold=True)
        for text in ("hea", "heart", "hearthflame", "hearthflame mask"):
            self.search(text)
        self.finish()
        self.assertEqual(self.results, {"busy": RUN, "hea": SUPERSEDED, "heart": SUPERSEDED,
                                        "hearthflame": SUPERSEDED, "hearthflame mask": RUN})

    def test_only_the_same_persons_same_kind_of_search_is_replaced(self) -> None:
        self.search("busy", hold=True)
        self.search("mew", "me")
        self.search("mewtwo", "someone else")
        self.search("pikachu", "me")  # a different card, not a continuation
        self.search("char", None)
        self.search("charizard", None)  # not signed in: never replaces
        self.finish()
        self.assertEqual(set(self.results.values()), {RUN})
        self.assertEqual(self.order, ["busy", "mew", "mewtwo", "pikachu", "char", "charizard"])

    def test_a_search_whose_app_hung_up_never_runs(self) -> None:
        self.search("busy", hold=True)
        self.search("gone", gone=lambda: True)
        time.sleep(0.3)
        self.assertEqual(self.results.get("gone"), GONE)

    def test_a_long_wait_says_busy_and_the_slot_survives_errors(self) -> None:
        gate = SearchGate(slots=1, wait_seconds=0.05)
        with gate.admit("a", "x") as first, gate.admit("b", "y") as second:
            self.assertEqual((first, second), (RUN, BUSY))
        with self.assertRaises(ValueError), gate.admit("a", "x"):
            raise ValueError
        with gate.admit("a", "x") as turn:
            self.assertEqual(turn, RUN)


class HandlerTests(unittest.TestCase):
    def handler(self, **headers):
        handler = server.SpotlightRequestHandler.__new__(server.SpotlightRequestHandler)
        handler.headers = headers
        return handler

    def test_key_is_the_person_and_the_filters_not_the_text(self) -> None:
        me = self.handler(Authorization="Bearer a")
        base = me._search_gate_key({"q": ["mew"], "game": ["all"]})
        self.assertEqual(base, me._search_gate_key({"q": ["mewtwo"], "game": ["all"]}))
        self.assertNotEqual(base, me._search_gate_key({"q": ["mewtwo"], "game": ["all"], "kind": ["sealed"]}))
        self.assertNotEqual(base, me._search_gate_key({"q": ["mewtwo"], "game": ["all"], "offset": ["30"]}))
        self.assertNotEqual(base, self.handler(Authorization="Bearer b")._search_gate_key({"game": ["all"]}))
        self.assertIsNone(self.handler()._search_gate_key({"q": ["mew"]}))
        self.assertNotIn("Bearer a", str(base))

    def test_notices_a_closed_connection(self) -> None:
        ours, theirs = socket.socketpair()
        handler = self.handler()
        handler.connection = ours
        self.assertFalse(handler._client_hung_up())
        theirs.close()
        self.assertTrue(handler._client_hung_up())
        ours.close()


class LivePageCheckTests(unittest.TestCase):
    def setUp(self) -> None:
        path = BACKEND.parent / "tools" / "check_live_pages.py"
        spec = importlib.util.spec_from_file_location("check_live_pages", path)
        self.check = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.check)
        self.clock = 0.0

    def run_check(self, seconds_at) -> tuple[bool, float]:
        def sleep(seconds: float) -> None:
            self.clock += seconds
        ok = self.check.watch("http://x", fetch=lambda url: seconds_at(self.clock), now=lambda: self.clock,
                              sleep=sleep, say=lambda line: None)
        return ok, self.clock

    def test_fast_pages_pass_after_the_warm_up_minute(self) -> None:
        self.assertEqual(self.run_check(lambda at: 0.3), (True, 60.0))

    def test_waits_out_a_slow_stretch(self) -> None:
        ok, at = self.run_check(lambda at: 12.0 if 20 <= at < 150 else 0.3)
        self.assertTrue(ok)
        self.assertGreater(at, 150)

    def test_pages_that_never_settle_fail(self) -> None:
        self.assertFalse(self.run_check(lambda at: None)[0])


if __name__ == "__main__":
    unittest.main()
