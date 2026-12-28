"""Alternate artwork in the nightly refresh, and the art-crop adapter label checks."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
from PIL import Image

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
for root in (BACKEND_ROOT, REPO_ROOT / "tools"):
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))

import build_visual_artcrop_index as artcrop  # noqa: E402
import check_artcrop_adapter_labels as labels  # noqa: E402
import reproject_visual_index_adapter as reproject  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card  # noqa: E402
from raw_visual_art_version import (  # noqa: E402
    crop_art_region,
    edge_structure_map,
    load_art_crop_index,
    prepare_art_reference,
)
from raw_visual_index import RawVisualIndex, is_alt_reference_entry, matched_variant_for_entry  # noqa: E402
from visual_index_incremental import (  # noqa: E402
    ALT_ART_GAMES_ENV,
    alt_art_ledger_path,
    append_missing_alt_art,
    diff_missing_ids,
    missing_alt_art,
    run_refresh,
)

CDN = "https://images.scrydex.com/onepiece"
VERSION = "onepiece-v1"
ADAPTER = "adapter-new"
LUFFY = "onepiece~OP01-003"
ZORO = "onepiece~OP01-001"


def _variant(name: str, image_id: str, product_id: str) -> dict:
    return {
        "name": name,
        "images": [{"type": "front", "large": f"{CDN}/{image_id}/large"}],
        "marketplaces": [{"name": "tcgplayer", "product_id": product_id}],
    }


class AltArtRefreshTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.npz = self.dir / "visual_index_active_onepiece_test.npz"
        self.manifest = self.dir / "visual_index_active_onepiece_manifest.json"
        self.art = self.dir / "visual_index_active_onepiece_artcrop.npz"
        self.base = np.asarray([[1, 0, 0, 0, 0], [0, 1, 0, 0, 0], [0, 0, 0, 0, 1]], dtype=np.float32)
        np.savez(self.npz, embeddings=self.base)
        self.manifest.write_text(json.dumps({
            "artifactVersion": VERSION,
            "entries": [
                {"rowIndex": 0, "providerCardId": LUFFY, "name": "Luffy", "imageUrl": f"{CDN}/OP01-003/large"},
                {"rowIndex": 1, "providerCardId": ZORO, "name": "Zoro", "imageUrl": f"{CDN}/OP01-001/large"},
                {"rowIndex": 2, "providerCardId": ZORO, "name": "Zoro", "imageUrl": f"{CDN}/OP01-001/large",
                 "referenceSource": "tcgplayer", "tcgplayerProductId": "11", "variantLabel": "Alt Art"},
            ],
        }))
        np.savez(
            self.art, rows=np.arange(3, dtype=np.int32), embeddings=self.base.astype(np.float16),
            region=np.asarray([0.1, 0.1, 0.9, 0.5], dtype=np.float32), adapter=np.array(ADAPTER),
            index_artifact_version=np.array(VERSION), coverage=np.array("all_cards"),
            edge_maps=np.zeros((3, 1536), dtype=np.int8),
        )
        self.index = RawVisualIndex(npz_path=self.npz, manifest_path=self.manifest)
        self.conn = connect(self.dir / "catalog.sqlite")
        self.addCleanup(self.conn.close)
        apply_schema(self.conn, BACKEND_ROOT / "schema.sql")
        self._card(LUFFY, "Luffy", "OP01-003", [
            _variant("normal", "OP01-003", "1"),
            _variant("altArt", "OP01-003A", "2"),  # new art
            _variant("winnerStamp", "OP01-003B", "3"),  # same art with a stamp
            _variant("specialAltArt", "OP01-003C", "4"),  # a second product with the new art
            _variant("jollyRogerFoil", "OP01-003D", "5"),  # finish only
        ])
        self._card(ZORO, "Zoro", "OP01-001", [
            _variant("normal", "OP01-001", "10"),
            _variant("altArt", "OP01-001A", "11"),  # already covered by the TCGplayer row
        ])
        # Red channel -> embedding, so each test image has a known vector.
        self.reds = {"OP01-003A": 10, "OP01-003B": 20, "OP01-003C": 30}
        self.vectors = {10: [0, 0, 1, 0, 0], 20: [1, 0.1, 0, 0, 0], 30: [0, 0, 1, 0.05, 0]}
        self.sizes: dict[str, tuple[int, int]] = {}
        self.fetched: list[str] = []

    def _card(self, card_id, name, number, variants) -> None:
        upsert_card(
            self.conn, card_id=card_id, game="onepiece", name=name, set_name="Set", number=number, rarity="L",
            variant="Raw", language="English", supertype="Leader", image_url=f"{CDN}/{number}/large",
            source_payload={"variants": variants},
        )
        self.conn.commit()

    def _download(self, url: str):
        image_id = url.split("/")[-2]
        self.fetched.append(image_id)
        return Image.new("RGB", self.sizes.get(image_id, (733, 1024)), (self.reds[image_id], 0, 0))

    def _embed(self, images) -> np.ndarray:
        return np.asarray([self.vectors[image.getpixel((5, 5))[0]] for image in images], dtype=np.float32)

    def _append(self, **kwargs):
        return append_missing_alt_art(
            index=self.index, connection=self.conn, game="onepiece", embed_images_fn=self._embed, model_id="m",
            download_image_fn=self._download, image_cache_root=self.dir / "refs", **kwargs,
        )

    def test_adds_only_new_art_under_the_real_card_id(self) -> None:
        result = self._append()
        self.assertEqual(result["outcomes"], {"added": 1, "same_art": 1, "duplicate_art": 1})
        self.assertEqual(result["artCropAppend"], "appended")
        entry = self.index.entries[3]
        self.assertEqual((entry["providerCardId"], entry["variantLabel"]), (LUFFY, "Alt Art"))
        self.assertEqual(entry["altReferenceImageUrl"], f"{CDN}/OP01-003A/large")
        self.assertEqual(entry["imageUrl"], f"{CDN}/OP01-003/large")
        self.assertTrue(is_alt_reference_entry(entry))
        self.assertIsNone(matched_variant_for_entry(entry))
        # Existing rows are the same bytes, and the card still counts as indexed once.
        self.assertEqual(np.load(self.npz)["embeddings"][:3].tobytes(), self.base.tobytes())
        self.assertEqual(diff_missing_ids(self.index, self.conn, game="onepiece"), [])
        # Never downloaded: the base image, the finish, and the product that has a row.
        self.assertEqual(sorted(self.fetched), ["OP01-003A", "OP01-003B", "OP01-003C"])
        art = load_art_crop_index(
            self.art, index_artifact_version=self.index.artifact_version, adapter_version=ADAPTER,
            entries=self.index.entries, log=lambda *a, **k: None, game="onepiece",
        )
        self.assertEqual(art.rows_by_card[LUFFY], [0, 3])

    def test_second_run_downloads_nothing(self) -> None:
        self._append()
        before = self.npz.read_bytes()
        self.fetched.clear()
        result = self._append()
        self.assertFalse(result["changed"])
        self.assertEqual((result["pending"], self.fetched), (0, []))
        self.assertEqual(self.npz.read_bytes(), before)

    def test_picture_guards(self) -> None:
        self.sizes = {"OP01-003A": (1024, 733), "OP01-003C": (200, 280)}
        result = self._append()
        self.assertEqual(result["outcomes"], {"placeholder": 1, "low_res": 1, "same_art": 1})
        self.assertEqual(len(self.index.entries), 3)
        # Real art may replace a thumbnail later: checked again after the retry window.
        self.sizes = {}
        self.assertEqual(self._append()["pending"], 0)
        ledger = alt_art_ledger_path(self.index, "onepiece")
        payload = json.loads(ledger.read_text())
        for record in payload["checked"].values():
            record["checkedAt"] = "2026-01-01T00:00:00Z"
        ledger.write_text(json.dumps(payload))
        self.assertEqual(self._append()["outcomes"], {"added": 1, "duplicate_art": 1})

    def test_one_picture_under_two_cards_is_a_placeholder(self) -> None:
        self._card(ZORO, "Zoro", "OP01-001", [_variant("mangaAltArt", "OP01-001B", "12")])
        self.reds["OP01-001B"] = 10  # byte-identical to Luffy's alt art
        result = self._append()
        self.assertEqual(result["outcomes"], {"placeholder": 2, "same_art": 1, "added": 1})
        self.assertEqual(self.index.entries[3]["scrydexVariant"], "specialAltArt")

    def test_a_stamp_with_the_same_edges_is_the_same_art(self) -> None:
        # Cosine 0.93, below the threshold, but the drawing's edges are identical.
        self.vectors[10] = [1, 0.4, 0, 0, 0]
        picture = Image.new("RGB", (733, 1024), (0, 0, 0))
        picture.paste((255, 255, 255), (200, 200, 500, 420))
        crop = crop_art_region(prepare_art_reference(picture, trim_margin=False), (0.1, 0.1, 0.9, 0.5))
        with np.load(self.art) as art:
            payload = {key: art[key] for key in art.files}
        payload["edge_maps"][0] = edge_structure_map(crop)
        np.savez(self.art, **payload)
        plain = self._download

        def download(url: str):
            image = plain(url)
            if "OP01-003A" in url:
                image.paste((255, 255, 255), (200, 200, 500, 420))
            return image

        self._download = download
        result = self._append()
        self.assertEqual(result["outcomes"], {"same_art": 2, "added": 1})
        self.assertEqual(self.index.entries[3]["scrydexVariant"], "specialAltArt")

    def test_another_cards_picture_is_not_added(self) -> None:
        self.vectors[10] = self.vectors[30] = [0, 1, 0.02, 0, 0]  # Zoro's own art listed under Luffy
        self.assertEqual(self._append()["outcomes"], {"same_art": 1, "other_card_art": 2})

    def test_a_tcgplayer_only_card_already_covers_its_product(self) -> None:
        payload = json.loads(self.manifest.read_text())
        payload["entries"][2] = {"rowIndex": 2, "providerCardId": "onepiece~tcgplayer-2", "name": "Luffy"}
        self.manifest.write_text(json.dumps(payload))
        found = [item["variant"] for item in missing_alt_art(self.index, self.conn, game="onepiece")]
        self.assertEqual(found, ["altArt", "winnerStamp", "specialAltArt"])
        urls = [item["url"].split("/")[-2] for item in missing_alt_art(self.index, self.conn, game="onepiece")]
        self.assertEqual(urls, ["OP01-001A", "OP01-003B", "OP01-003C"])  # not OP01-003A (product 2)

    def test_run_limit_and_download_failures(self) -> None:
        first = self._append(max_images=1)
        self.assertEqual((first["added"], first["remaining"]), (1, 2))
        self.reds.pop("OP01-003B")  # its download fails: not remembered, retried
        second = self._append()
        self.assertEqual(second["outcomes"], {"download_failed": 1, "same_art": 1})
        self.assertEqual([item["url"] for item in missing_alt_art(self.index, self.conn, game="onepiece")],
                         [f"{CDN}/OP01-003B/large", f"{CDN}/OP01-003C/large"])
        self.assertEqual(self._append()["pending"], 1)

    def _refresh(self, **kwargs):
        poke_npz, poke_manifest = self.dir / "poke.npz", self.dir / "poke.json"
        np.savez(poke_npz, embeddings=np.eye(1, 5, dtype=np.float32))
        poke_manifest.write_text(json.dumps({"entries": [{"rowIndex": 0, "providerCardId": "p-1"}]}))
        return run_refresh(
            index=RawVisualIndex(npz_path=poke_npz, manifest_path=poke_manifest), connection=self.conn,
            embed_images_fn=self._embed, model_id="m", download_image_fn=self._download,
            game_indexes={"onepiece": self.index}, **kwargs,
        )

    def test_nightly_refresh_is_off_unless_the_game_is_named(self) -> None:
        with mock.patch.dict(os.environ):
            os.environ.pop(ALT_ART_GAMES_ENV, None)
            self.assertNotIn("altArt", self._refresh()["games"]["onepiece"])
            self.assertEqual((len(self.index.entries), self.fetched), (3, []))
            os.environ[ALT_ART_GAMES_ENV] = "gundam, OnePiece"
            self.assertEqual(self._refresh(dry_run=True)["games"]["onepiece"]["missingAltArt"], 3)
            self.assertEqual(self._refresh()["games"]["onepiece"]["altArt"]["added"], 1)

    def test_alt_art_failure_keeps_the_refresh_result(self) -> None:
        with mock.patch.dict(os.environ, {ALT_ART_GAMES_ENV: "onepiece"}):
            with mock.patch("visual_index_incremental.append_missing_alt_art", side_effect=RuntimeError("boom")):
                result = self._refresh()["games"]["onepiece"]
        self.assertEqual((result["added"], result["altArt"]["error"]), (0, "boom"))

    def test_artcrop_builder_reads_the_variant_image(self) -> None:
        self._append()
        base, alt = self.index.entries[0], self.index.entries[3]
        self.assertNotEqual(artcrop.reference_key(base), artcrop.reference_key(alt))
        images = artcrop.ReferenceImages(game="onepiece", images_dirs=[], scrydex_cache=self.dir / "c", download=False)
        self.assertEqual(images.scrydex_path(alt).name, "variant-OP01-003A.img")


class ReprojectLabelTests(unittest.TestCase):
    def setUp(self) -> None:
        import torch

        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        rng = np.random.default_rng(0)
        for name in ("old", "new"):
            weight = np.eye(4) + 0.1 * rng.normal(size=(4, 4))
            torch.save({"projection.weight": torch.tensor(weight)}, self.dir / f"{name}.pt")
            (self.dir / f"{name}_metadata.json").write_text(json.dumps({"artifactVersion": f"adapter-{name}"}))
        self.source = self.dir / "visual_index_active_g_artcrop.npz"
        self._write(self.source, "adapter-old")

    def _write(self, path: Path, label: str | None) -> None:
        payload = {"embeddings": np.eye(4, dtype=np.float16), "rows": np.arange(4)}
        if label:
            payload["adapter"] = np.array(label)
        np.savez(path, **payload)

    def _run(self, *extra: str) -> Path:
        out = self.dir / "out.npz"
        self.assertEqual(reproject.main([
            "--index-npz", str(self.source), "--from-adapter", str(self.dir / "old.pt"),
            "--to-adapter", str(self.dir / "new.pt"), "--out-npz", str(out), *extra,
        ]), 0)
        return out

    def test_output_carries_the_target_label(self) -> None:
        with np.load(self._run()) as out:
            self.assertEqual(str(out["adapter"].item()), "adapter-new")
            self.assertEqual(out["embeddings"].dtype, np.float16)
            self.assertFalse(np.array_equal(out["embeddings"], np.eye(4)))

    def test_refuses_an_unknown_target_or_a_stale_source_label(self) -> None:
        (self.dir / "new_metadata.json").unlink()
        with self.assertRaisesRegex(SystemExit, "--to-adapter-version"):
            self._run()
        with np.load(self._run("--to-adapter-version", "adapter-x")) as out:
            self.assertEqual(str(out["adapter"].item()), "adapter-x")
        self._write(self.source, "adapter-older")
        with self.assertRaisesRegex(SystemExit, "label is stale"):
            self._run("--to-adapter-version", "adapter-x")

    def test_main_index_has_no_label(self) -> None:
        self._write(self.source, None)
        with np.load(self._run()) as out:
            self.assertNotIn("adapter", out.files)


class DeployLabelCheckTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        (self.dir / "visual-models").mkdir()
        self.index_dir = self.dir / "visual-index"
        self.index_dir.mkdir()
        (self.dir / "visual-models" / "raw_visual_adapter_active_metadata.json").write_text(
            json.dumps({"artifactVersion": ADAPTER})
        )
        (self.index_dir / "visual_index_active_manifest.json").write_text("{}")  # Pokémon: no art-crop file
        for game in ("gundam", "onepiece"):
            self._game(game)

    def _game(self, game: str, *, adapter: str = ADAPTER, built_for: str = VERSION) -> None:
        (self.index_dir / f"visual_index_active_{game}_manifest.json").write_text(json.dumps({"artifactVersion": VERSION}))
        np.savez(
            self.index_dir / f"visual_index_active_{game}_artcrop.npz",
            adapter=np.array(adapter), index_artifact_version=np.array(built_for), rows=np.arange(2),
        )

    def _check(self) -> tuple[int, str]:
        # As a separate process, the way the VM runs it.
        done = subprocess.run(
            [sys.executable, "-", str(self.dir)], input=Path(labels.__file__).read_text(), capture_output=True, text=True,
        )
        return done.returncode, done.stdout.strip().splitlines()[-1]

    def test_all_matching(self) -> None:
        self.assertEqual(self._check(), (0, f"OK|active adapter {ADAPTER}; matching: gundam, onepiece"))

    def test_one_stale_label_fails(self) -> None:
        self._game("gundam", adapter="adapter-old")
        code, line = self._check()
        self.assertEqual(code, 1)
        self.assertIn("MISMATCH|", line)
        self.assertIn("gundam art-crop file is labelled adapter-old", line)
        self.assertNotIn("onepiece", line)

    def test_wrong_index_version_unreadable_and_missing(self) -> None:
        self._game("gundam", built_for="other")
        (self.index_dir / "visual_index_active_onepiece_artcrop.npz").write_bytes(b"junk")
        code, line = self._check()
        self.assertEqual(code, 1)
        self.assertIn("gundam art-crop file was built for index other", line)
        self.assertIn("onepiece is unreadable", line)
        self._game("gundam")
        (self.index_dir / "visual_index_active_onepiece_artcrop.npz").unlink()
        self.assertEqual(self._check(), (0, f"WARN|active adapter {ADAPTER}; onepiece has no art-crop file"))

    def test_deploy_script_runs_the_check_and_stops_on_a_mismatch(self) -> None:
        script = (REPO_ROOT / "tools" / "deploy_backend.sh").read_text()
        guard = script[script.index("guard_artcrop_labels() {"):]
        guard = guard[: guard.index("\n}\n") + 3]
        harness = (
            f'set -euo pipefail\nREPO_ROOT="{REPO_ROOT}"\nINSTANCE=vm\nREMOTE_DIR="{self.dir}"\n'
            f'remote_probe() {{ printf "%s" "$1" | "{sys.executable}" - | tail -1; }}\n{guard}\nguard_artcrop_labels\necho deployed\n'
        )
        (self.dir / "data").symlink_to(self.dir)
        run = lambda: subprocess.run(["bash", "-c", harness], capture_output=True, text=True)  # noqa: E731
        self.assertIn("deployed", run().stdout)
        self._game("onepiece", adapter="adapter-old")
        blocked = run()
        self.assertEqual(blocked.returncode, 1)
        self.assertNotIn("deployed", blocked.stdout)
        self.assertIn("ABORT", blocked.stderr)
        self.assertIn("\nguard_artcrop_labels\n", script[script.index("guard_rerank_pool\nguard_adapter_drift"):])


if __name__ == "__main__":
    unittest.main()
