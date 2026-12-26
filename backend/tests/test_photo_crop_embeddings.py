"""Chat photo crops are embedded while the AI still reads, and the match uses that embedding."""

from __future__ import annotations

import sys
import threading
import time
import unittest
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for path in (BACKEND_ROOT, BACKEND_ROOT / "tests"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import photo_crop_embeddings as early  # noqa: E402
import server as server_module  # noqa: E402
from test_photo_card_reader import NamedMatcher, ServerCase, ai_card, entry, events, raw_payload  # noqa: E402


@contextmanager
def free_slot():
    yield True


class CropEmbedderTests(unittest.TestCase):
    def test_a_finished_job_hands_over_its_embedding(self) -> None:
        embedder = early.CropEmbedder(lambda jpeg: jpeg.upper(), free_slot, workers=2)
        embedder.add("a", lambda: b"one")
        embedder.add("a", lambda: b"again")
        embedder.close()
        self.assertEqual(embedder.get("a").take(), b"ONE")
        self.assertIsNone(embedder.get("b"))

    def test_a_job_waiting_for_a_slot_never_holds_up_the_request_that_has_it(self) -> None:
        slot = threading.BoundedSemaphore(1)

        @contextmanager
        def one_slot():
            with slot:
                yield True

        calls: list[bytes] = []
        embedder = early.CropEmbedder(lambda jpeg: calls.append(jpeg), one_slot, workers=1)
        with slot:  # the request
            embedder.add("a", lambda: b"one")
            time.sleep(0.05)
            started = time.monotonic()
            self.assertIsNone(embedder.get("a").take())
            self.assertLess(time.monotonic() - started, 0.5)
        embedder.close()
        for thread in embedder._threads:
            thread.join(2)
        self.assertEqual(calls, [])  # not done twice

    def test_failures_busy_slots_and_old_photos_leave_it_to_the_request(self) -> None:
        def broken(_jpeg: bytes):
            raise RuntimeError("no")

        @contextmanager
        def busy():
            yield False

        for embed, slot, age in ((broken, free_slot, 0.0), (bytes.upper, busy, 0.0), (bytes.upper, free_slot, 100.0)):
            now = [0.0]
            embedder = early.CropEmbedder(embed, slot, workers=1, clock=lambda now=now: now[0])
            now[0] = age
            embedder.add("a", lambda: b"one")
            embedder.close()
            embedder._threads[0].join(2)
            self.assertIsNone(embedder.get("a").take(0.1))


class CountingMatcher(NamedMatcher):
    _runtime_ready = True

    def __init__(self, scores, entries) -> None:
        super().__init__(scores, entries)
        self.embedded: list[str] = []
        self.reused: list[str] = []

    def prepare_queries_batch(self, payloads, **_kwargs):
        self.embedded += [payload["image"]["jpegBase64"] for payload in payloads]
        return [SimpleNamespace(base_embedding=[1.0], embedding_timing={"embeddingMs": 5.0}) for _ in payloads], {}

    def prepared_query(self, payload, embedding, timing):
        self.reused.append(payload["image"]["jpegBase64"])
        return SimpleNamespace(base_embedding=embedding, embedding_timing=timing)


class PhotoScanTests(ServerCase):
    def scan(self, matcher: CountingMatcher) -> list[dict]:
        self.service._raw_visual_matcher = matcher
        self.answer(events([ai_card(), ai_card("Mew", box=[270, 40, 470, 320], top=None)]))
        prepared = self.prepare()
        out = []
        for index in range(prepared["pocketCount"]):
            payload = raw_payload(scan_id=f"scan-{index}", jpeg_base64=None)
            payload["binderPage"] = {"pageToken": prepared["pageToken"], "pocketIndex": index}
            out.append(self.service.visual_match_scan(payload))
        return out

    def test_each_crop_is_embedded_once_from_the_same_bytes(self) -> None:
        entries = [entry("mew-1", "Mew", "1/10")]
        matcher = CountingMatcher({"mew-1": 0.8}, entries)
        early_ids = [response["topCandidates"][0]["candidate"]["id"] for response in self.scan(matcher)]
        self.assertEqual(len(matcher.embedded), 3)
        self.assertEqual(sorted(set(matcher.embedded)), sorted(matcher.embedded))
        self.assertTrue(set(matcher.reused) <= set(matcher.embedded))
        self.assertEqual(server_module._scan_inference_slots_held(), 0)
        late = CountingMatcher({"mew-1": 0.8}, entries)
        late._runtime_ready = False  # not loaded: as before
        self.assertEqual([r["topCandidates"][0]["candidate"]["id"] for r in self.scan(late)], early_ids)
        self.assertEqual((len(late.embedded), late.reused), (3, []))
        self.assertEqual(sorted(late.embedded), sorted(matcher.embedded))

    def test_a_broken_early_embedding_changes_nothing(self) -> None:
        matcher = CountingMatcher({"mew-1": 0.8}, [entry("mew-1", "Mew", "1/10")])
        with patch.object(early.CropJob, "take", return_value=None):
            self.assertEqual(len(self.scan(matcher)), 3)
        self.assertEqual(matcher.reused, [])


if __name__ == "__main__":
    unittest.main()
