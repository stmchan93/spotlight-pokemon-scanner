#!/usr/bin/env python3
"""Add the catalog's missing alternate artwork to a COPY of a game's scanner index.

The nightly refresh does the same for new cards (append_missing_alt_art in
backend/visual_index_incremental.py, off unless SPOTLIGHT_VISUAL_INDEX_ALT_ART_GAMES
names the game). This is for the first bulk fill, which is too much embedding for
the server. It uses the same code, so both apply the same filters.

    backend/.venv/bin/python tools/append_scrydex_altart.py \\
        --game onepiece --index-dir <copy of the VM's three index files> \\
        --catalog <sqlite with the VM's cards rows> \\
        --adapter <the VM's raw_visual_adapter_active.pt> --image-dir <cache>

It changes the files in --index-dir, so never point it at live files. Images come
from the Scrydex image CDN (no API calls, no credits). Runs until nothing is left.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sqlite3
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np

REPO_ROOT = Path(__file__).resolve().parent.parent
for entry in (REPO_ROOT / "backend", REPO_ROOT / "tools"):
    if str(entry) not in sys.path:
        sys.path.insert(0, str(entry))

from build_visual_artcrop_index import adapter_artifact_version  # noqa: E402
from raw_visual_art_version import art_crop_path_for_index, load_art_crop_index  # noqa: E402
from raw_visual_index import RawVisualIndex  # noqa: E402
from visual_index_incremental import _default_download_image, append_missing_alt_art, missing_alt_art  # noqa: E402

MODEL_ID = "google/siglip2-base-patch16-384"


class CachedDownloads:
    """Each image once, kept as fetched; `workers` at a time with a pause between."""

    def __init__(self, root: Path, workers: int, pause: float) -> None:
        self.root, self.workers, self.pause = root, workers, pause
        root.mkdir(parents=True, exist_ok=True)

    def path(self, url: str) -> Path:
        return self.root / f"{hashlib.sha256(url.encode()).hexdigest()[:24]}.png"

    def __call__(self, url: str) -> Any:
        from PIL import Image

        path = self.path(url)
        if not path.exists():
            image = _default_download_image(url)
            tmp = path.with_suffix(f".{threading.get_ident()}.tmp")
            image.save(tmp, format="PNG", compress_level=1)
            tmp.replace(path)
            time.sleep(self.pause)
        with Image.open(path) as image:
            return image.convert("RGB")

    def prefetch(self, urls: list[str]) -> None:
        def fetch(url: str) -> None:
            try:
                if not self.path(url).exists():
                    self(url)
            except Exception as exc:  # noqa: BLE001 - the append reports it as download_failed
                print(f"[download] {url}: {exc}", flush=True)

        with ThreadPoolExecutor(self.workers) as pool:
            list(pool.map(fetch, urls))


def make_embedder(adapter_path: Path):
    from raw_visual_model import RawVisualFrozenEncoder, load_projection_adapter, project_embeddings_numpy

    encoder = RawVisualFrozenEncoder(model_id=MODEL_ID, device="cpu", backend="onnx")
    adapter = load_projection_adapter(adapter_path, embedding_dim=768, device=encoder.device)

    def embed(images: list[Any]) -> np.ndarray:
        raw = encoder.embed_images(images, batch_size=16)
        return np.asarray(project_embeddings_numpy(adapter, raw, device=encoder.device, batch_size=64), dtype=np.float32)

    return embed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--game", required=True)
    parser.add_argument("--index-dir", type=Path, required=True)
    parser.add_argument("--catalog", type=Path, required=True)
    parser.add_argument("--adapter", type=Path, required=True)
    parser.add_argument("--adapter-metadata", type=Path, default=None)
    parser.add_argument("--image-dir", type=Path, required=True)
    parser.add_argument("--batch", type=int, default=128)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--pause", type=float, default=0.25)
    args = parser.parse_args(argv)

    index = RawVisualIndex(
        npz_path=args.index_dir / f"visual_index_active_{args.game}_siglip2-base-patch16-384.npz",
        manifest_path=args.index_dir / f"visual_index_active_{args.game}_manifest.json",
    )
    index.load()
    # New art rows would be mixed into a file the matcher rejects: stop first.
    art = load_art_crop_index(
        art_crop_path_for_index(index.npz_path, args.game),
        index_artifact_version=index.artifact_version,
        adapter_version=adapter_artifact_version(args.adapter, args.adapter_metadata),
        entries=index.entries,
        log=lambda _severity, event, **fields: print(f"[artcrop] {event} {fields}", flush=True),
        game=args.game,
    )
    if art is None or not art.supports_card_rerank:
        raise SystemExit("The art-crop file does not match this index and adapter; fix that first.")

    connection = sqlite3.connect(f"file:{args.catalog}?mode=ro", uri=True)
    before = index.matrix.copy()
    downloads = CachedDownloads(args.image_dir, args.workers, args.pause)
    items = missing_alt_art(index, connection, game=args.game)
    print(f"[altart] {len(items)} candidate images", flush=True)
    downloads.prefetch([item["url"] for item in items])
    embed = make_embedder(args.adapter)
    totals: dict[str, int] = {}
    while True:
        result = append_missing_alt_art(
            index=index, connection=connection, game=args.game, embed_images_fn=embed, model_id=MODEL_ID,
            download_image_fn=downloads, image_cache_root=args.image_dir / "none", max_images=args.batch,
            logger=lambda severity, message: print(f"[{severity}] {message}", flush=True),
        )
        settled = {key: value for key, value in result["outcomes"].items() if key != "download_failed"}
        for key, value in settled.items():
            totals[key] = totals.get(key, 0) + value
        if result["changed"] and result.get("artCropAppend") != "appended":
            raise SystemExit(f"art-crop rows were not added: {result.get('artCropAppend')}")
        if not settled or not result["remaining"]:
            break
    if not np.array_equal(before, index.matrix[: len(before)]):
        raise SystemExit("existing rows changed; do not ship these files")
    print(json.dumps({"rowsBefore": len(before), "rowsAfter": len(index.entries), "outcomes": totals,
                      "downloadFailed": result["outcomes"].get("download_failed", 0)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
