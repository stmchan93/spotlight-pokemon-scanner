"""Chat photos are saved privately for 90 days, only on the Google Cloud store,
without ever failing the request, and go away on expiry and account deletion."""

from __future__ import annotations

import base64
import io
import json
import sys
import threading
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from PIL import Image

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for folder in (BACKEND_ROOT, BACKEND_ROOT / "tests"):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))

from scan_artifact_store import FilesystemScanArtifactStore, GoogleCloudScanArtifactStore  # noqa: E402
from server import CHAT_PHOTO_MAX_CONCURRENT_SAVES, SpotlightScanService  # noqa: E402
from test_account_deletion_storage import (  # noqa: E402
    OTHER_OWNER_ID,
    OWNER_ID,
    FakeSupabase,
    _AccountDeletionTestCase,
)
from test_photo_cards_prepare import _photo  # noqa: E402
from request_auth import RequestIdentity  # noqa: E402


class ChatPhotoTestCase(_AccountDeletionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.root = Path(self.tempdir.name) / "artifacts"
        self.service.artifact_store = FilesystemScanArtifactStore(self.root)
        self.service.save_chat_photos_on_any_store = True
        self.service.set_scan_artifact_uploads_mode(enabled=True)
        self.logs: list[dict] = []
        patcher = patch.object(
            SpotlightScanService, "_emit_structured_log", lambda _self, payload: self.logs.append(payload)
        )
        patcher.start()
        self.addCleanup(patcher.stop)

    def prepare(self, jpeg: bytes | None = None, *, wait: bool = True) -> dict:
        body = {
            "detectCards": True,
            "pageImage": {"jpegBase64": base64.b64encode(jpeg or _photo()).decode("ascii")},
        }
        with self.service.request_identity_context(RequestIdentity(user_id=OWNER_ID, auth_source="test")):
            response = self.service.prepare_binder_page(body)
        if wait:
            self.wait_for_saves()
        return response

    def wait_for_saves(self) -> None:
        for thread in threading.enumerate():
            if thread.name == "chat-photo-save":
                thread.join(10)
                self.assertFalse(thread.is_alive())

    def rows(self) -> list[dict]:
        return [dict(row) for row in self.service.connection.execute("SELECT * FROM assistant_chat_photos")]

    def files(self) -> list[Path]:
        return [path for path in self.root.rglob("*") if path.is_file()]

    def insert_photo(self, photo_id: str, *, owner: str = OWNER_ID, expires_at: str = "2026-01-01T00:00:00+00:00") -> str:
        path = self.service.artifact_store.store_chat_photo(
            photo_id=photo_id, photo_bytes=b"jpeg", year="2026", month="01", day="01"
        )
        self.service.connection.execute(
            "INSERT INTO assistant_chat_photos (id, owner_user_id, object_path, width, height, card_count, "
            "created_at, expires_at) VALUES (?, ?, ?, 1, 1, 0, ?, ?)",
            (photo_id, owner, path, self.CREATED, expires_at),
        )
        self.service.connection.commit()
        return path

    CREATED = "2025-10-03T00:00:00+00:00"


class ChatPhotoSaveTests(ChatPhotoTestCase):
    def test_saves_the_photo_and_a_row(self) -> None:
        jpeg = _photo()
        response = self.prepare(jpeg)
        (row,) = self.rows()
        self.assertRegex(row["object_path"], r"^chat-photos/\d{4}/\d{2}/\d{2}/[0-9a-f]{32}\.jpg$")
        self.assertEqual((self.root / row["object_path"]).read_bytes(), jpeg)
        self.assertEqual((row["owner_user_id"], row["width"], row["height"]), (OWNER_ID, 760, 1000))
        self.assertEqual(row["card_count"], len(response["cards"]))
        boxes = json.loads(row["boxes_json"])
        self.assertEqual([box["box"] for box in boxes], [card["box"] for card in response["cards"]])
        kept = datetime.fromisoformat(row["expires_at"]) - datetime.fromisoformat(row["created_at"])
        self.assertEqual(kept, timedelta(days=90))

    def test_photo_metadata_such_as_location_is_not_saved(self) -> None:
        exif = Image.Exif()
        exif[0x010E] = "taken at home"
        out = io.BytesIO()
        with Image.open(io.BytesIO(_photo())) as image:
            image.save(out, format="JPEG", exif=exif)
        self.prepare(out.getvalue())
        with Image.open(self.root / self.rows()[0]["object_path"]) as saved:
            self.assertEqual((saved.format, saved.size), ("JPEG", (760, 1000)))
            self.assertFalse(saved.getexif())

    def test_a_png_is_saved_as_jpeg(self) -> None:
        out = io.BytesIO()
        with Image.open(io.BytesIO(_photo())) as image:
            image.save(out, format="PNG")
        self.prepare(out.getvalue())
        with Image.open(self.root / self.rows()[0]["object_path"]) as saved:
            self.assertEqual(saved.format, "JPEG")

    def test_not_saved_when_uploads_are_off(self) -> None:
        self.service.set_scan_artifact_uploads_mode(enabled=False)
        self.assertEqual(self.prepare()["pocketCount"], 9)
        self.assertEqual((self.rows(), self.files()), ([], []))

    def test_a_local_store_collects_nothing_by_default(self) -> None:
        self.service.save_chat_photos_on_any_store = False
        self.prepare()
        self.assertEqual((self.rows(), self.files()), ([], []))

    def test_the_google_cloud_store_saves_without_the_test_flag(self) -> None:
        self.wire_gcs_stores()
        self.service.save_chat_photos_on_any_store = False
        self.prepare()
        self.assertEqual({row["object_path"] for row in self.rows()}, self.artifacts.existing)

    def test_a_failed_upload_does_not_fail_the_request(self) -> None:
        with patch.object(self.service.artifact_store, "store_chat_photo", side_effect=RuntimeError("secret")):
            self.assertEqual(self.prepare()["pocketCount"], 9)
        self.assertEqual(self.rows(), [])
        (event,) = [log for log in self.logs if log["event"] == "chat_photo_save_failed"]
        self.assertNotIn("secret", json.dumps(event))

    def test_a_failed_row_removes_the_uploaded_object(self) -> None:
        self.service.connection.execute("DROP TABLE assistant_chat_photos")
        self.service.connection.commit()
        self.assertEqual(self.prepare()["pocketCount"], 9)
        self.assertEqual(self.files(), [])

    def test_a_slow_upload_does_not_hold_the_request_and_extra_saves_are_skipped(self) -> None:
        release = threading.Event()
        self.addCleanup(release.set)
        store = self.service.artifact_store.store_chat_photo

        def slow(**kwargs):
            release.wait(10)
            return store(**kwargs)

        with patch.object(self.service.artifact_store, "store_chat_photo", side_effect=slow):
            for _ in range(CHAT_PHOTO_MAX_CONCURRENT_SAVES + 1):
                self.assertEqual(self.prepare(wait=False)["pocketCount"], 9)
            self.assertEqual(self.rows(), [])
            release.set()
            self.wait_for_saves()
        self.assertEqual(len(self.rows()), CHAT_PHOTO_MAX_CONCURRENT_SAVES)
        self.assertTrue(any(log["event"] == "chat_photo_save_skipped" for log in self.logs))

    def test_logs_never_name_the_owner_or_hold_image_data(self) -> None:
        self.prepare()
        self.service.purge_expired_chat_photos(now=datetime.now(timezone.utc) + timedelta(days=91))
        text = json.dumps([log for log in self.logs if "photo" in log["event"]], default=str)
        self.assertNotIn(OWNER_ID, text)
        self.assertNotIn(base64.b64encode(_photo()).decode("ascii")[:40], text)

    def test_saved_photos_stay_out_of_scan_and_labeling_tables(self) -> None:
        self.prepare()
        for table in ("scan_events", "scan_artifacts", "labeling_session_artifacts"):
            count = self.service.connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            self.assertEqual(count, 0, table)


class ChatPhotoExpiryTests(ChatPhotoTestCase):
    NOW = datetime(2026, 1, 2, tzinfo=timezone.utc)

    def test_only_expired_photos_are_deleted(self) -> None:
        old = self.insert_photo("old")
        new = self.insert_photo("new", expires_at="2026-03-01T00:00:00+00:00")
        result = self.service.purge_expired_chat_photos(now=self.NOW)
        self.assertEqual((result["deleted"], result["failed"]), (1, 0))
        self.assertEqual([row["id"] for row in self.rows()], ["new"])
        self.assertFalse((self.root / old).exists())
        self.assertTrue((self.root / new).exists())

    def test_a_failed_object_delete_keeps_the_row_and_does_not_block_others(self) -> None:
        self.wire_gcs_stores()
        stuck, _fine = self.insert_photo("a-stuck"), self.insert_photo("b-fine")
        self.artifacts.errors[stuck] = RuntimeError("permission denied")
        with patch("server.CHAT_PHOTO_PURGE_PAGE_SIZE", 1):
            result = self.service.purge_expired_chat_photos(now=self.NOW)
        self.assertEqual((result["deleted"], result["failed"]), (1, 1))
        self.assertEqual([row["id"] for row in self.rows()], ["a-stuck"])
        del self.artifacts.errors[stuck]
        self.service.purge_expired_chat_photos(now=self.NOW)
        self.assertEqual((self.rows(), self.artifacts.existing), ([], set()))

    def test_one_run_is_bounded(self) -> None:
        for index in range(5):
            self.insert_photo(f"photo-{index}")
        with patch("server.CHAT_PHOTO_PURGE_MAX_PER_RUN", 3), patch("server.CHAT_PHOTO_PURGE_PAGE_SIZE", 2):
            self.assertEqual(self.service.purge_expired_chat_photos(now=self.NOW)["deleted"], 3)
        self.assertEqual(len(self.rows()), 2)

    def test_the_daily_job_runs_the_purge(self) -> None:
        source = (BACKEND_ROOT / "server.py").read_text(encoding="utf-8")
        block = source.split('if parsed.path == "/api/v1/ops/prewarm-portfolio":')[1].split("if parsed.path ==")[0]
        self.assertIn("self.service.purge_expired_chat_photos", block)


class ChatPhotoAccountDeletionTests(ChatPhotoTestCase):
    def test_deleting_the_account_deletes_its_chat_photos_only(self) -> None:
        self.wire_gcs_stores()
        mine = self.insert_photo("mine")
        theirs = self.insert_photo("theirs", owner=OTHER_OWNER_ID)
        result = self.delete_account(supabase=FakeSupabase())
        self.assertTrue(result["deleted"], result)
        self.assertEqual(result["database"]["deletedRows"]["assistant_chat_photos"], 1)
        self.assertEqual(self.artifacts.deleted, [mine])
        self.assertEqual(self.artifacts.existing, {theirs})
        self.assertEqual([row["id"] for row in self.rows()], ["theirs"])

    def test_a_failed_object_delete_keeps_the_row_for_the_retry(self) -> None:
        self.wire_gcs_stores()
        path = self.insert_photo("mine")
        self.artifacts.errors[path] = RuntimeError("permission denied")
        self.assertFalse(self.delete_account(supabase=FakeSupabase())["deleted"])
        self.assertEqual(len(self.rows()), 1)
        del self.artifacts.errors[path]
        self.assertTrue(self.delete_account(supabase=FakeSupabase())["deleted"])
        self.assertEqual((self.rows(), self.artifacts.existing), ([], set()))

    def test_a_save_still_running_when_the_account_goes_leaves_nothing(self) -> None:
        uploading, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        store = self.service.artifact_store.store_chat_photo

        def slow(**kwargs):
            uploading.set()
            release.wait(10)
            return store(**kwargs)

        with patch.object(self.service.artifact_store, "store_chat_photo", side_effect=slow):
            self.prepare(wait=False)
            self.assertTrue(uploading.wait(10))
            self.assertTrue(self.delete_account(supabase=FakeSupabase())["deleted"])
            release.set()
            self.wait_for_saves()
        self.assertEqual((self.rows(), self.files()), ([], []))


if __name__ == "__main__":
    unittest.main()
