from __future__ import annotations

import json
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np


@dataclass(frozen=True)
class RawVisualSearchMatch:
    row_index: int
    similarity: float
    entry: dict[str, Any]


PLACEHOLDER_DENYLIST_FILENAME = "placeholder_card_ids.json"

# Extra rows for a card's alternate art (e.g. a TCGplayer "Manga Alt Art"
# product) keep the real card id as providerCardId and tag referenceSource.
# Base rows carry no referenceSource.
BASE_REFERENCE_SOURCE = "scrydex"
TCGPLAYER_REFERENCE_SOURCE = "tcgplayer"
# Alternate art embedded from a variant picture in the Scrydex payload.
SCRYDEX_VARIANT_REFERENCE_SOURCE = "scrydex_variant"


def entry_reference_source(entry: dict[str, Any]) -> str:
    return str(entry.get("referenceSource") or "").strip().lower() or BASE_REFERENCE_SOURCE


def is_alt_reference_entry(entry: dict[str, Any]) -> bool:
    return entry_reference_source(entry) != BASE_REFERENCE_SOURCE


def tcgplayer_product_image_url(product_id: str) -> str:
    return f"https://tcgplayer-cdn.tcgplayer.com/product/{product_id}_in_1000x1000.jpg"


def matched_variant_for_entry(entry: dict[str, Any] | None) -> dict[str, Any] | None:
    """The art version a winning TCGplayer row stands for; None for base rows.

    Scrydex variant rows also answer None here: naming one needs the card's
    prices, which SpotlightScanService._matched_variant_for_entry checks."""
    if not isinstance(entry, dict) or entry_reference_source(entry) != TCGPLAYER_REFERENCE_SOURCE:
        return None
    product_id = str(entry.get("tcgplayerProductId") or "").strip()
    if not product_id:
        return None
    return {
        "label": str(entry.get("variantLabel") or "").strip() or None,
        "tcgplayerProductId": product_id,
        "imageUrl": tcgplayer_product_image_url(product_id),
        "source": TCGPLAYER_REFERENCE_SOURCE,
    }


class RawVisualIndex:
    def __init__(self, npz_path: Path, manifest_path: Path) -> None:
        self.npz_path = npz_path
        self.manifest_path = manifest_path
        self._matrix: np.ndarray | None = None
        self._entries: list[dict[str, Any]] | None = None
        self._load_lock = threading.Lock()
        self._denylist_ids: frozenset[str] | None = None
        # Manifest-level artifactVersion + a counter bumped on every (re)load, so
        # sidecar artifacts keyed to this index (art crops) can revalidate.
        self._artifact_version: str | None = None
        self.generation = 0

    @property
    def denylist_ids(self) -> frozenset[str]:
        """Cached set of placeholder ``providerCardId``s to exclude from results.

        Resolved relative to the active index dir (the manifest's parent). Missing
        or unparseable denylist files are treated as an EMPTY set — this loader
        never throws and is a no-op when the file is absent.
        """
        if self._denylist_ids is None:
            self._denylist_ids = self._read_denylist_from_disk()
        return self._denylist_ids

    def reload_denylist(self) -> int:
        """Re-read the denylist (written by the incremental appender or the
        re-embed tool) without a restart. Returns the new id count."""
        self._denylist_ids = self._read_denylist_from_disk()
        return len(self._denylist_ids)

    def _read_denylist_from_disk(self) -> frozenset[str]:
        path = self.manifest_path.parent / PLACEHOLDER_DENYLIST_FILENAME
        try:
            payload = json.loads(path.read_text())
            card_ids = payload.get("cardIds", [])
            return frozenset(str(card_id) for card_id in card_ids if card_id)
        except (OSError, ValueError, AttributeError, TypeError):
            return frozenset()

    def is_available(self) -> bool:
        return self.npz_path.exists() and self.manifest_path.exists()

    def _read_from_disk(self) -> tuple[np.ndarray, list[dict[str, Any]], str | None]:
        manifest = json.loads(self.manifest_path.read_text())
        entries = [entry for entry in manifest.get("entries", []) if isinstance(entry, dict)]
        matrix = np.load(self.npz_path)["embeddings"].astype(np.float32)
        if matrix.ndim != 2:
            raise ValueError(f"Expected 2D embeddings matrix in {self.npz_path}, got {matrix.shape}")
        if matrix.shape[0] != len(entries):
            raise ValueError(
                f"Visual index row mismatch: matrix has {matrix.shape[0]} rows but manifest has {len(entries)} entries"
            )
        matrix = np.nan_to_num(matrix, nan=0.0, posinf=0.0, neginf=0.0)
        norms = np.linalg.norm(matrix, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        artifact_version = str(manifest.get("artifactVersion") or "").strip() or None
        return matrix / norms, entries, artifact_version

    def load(self) -> None:
        if self._matrix is not None and self._entries is not None:
            return
        with self._load_lock:
            if self._matrix is not None and self._entries is not None:
                return
            self._matrix, self._entries, self._artifact_version = self._read_from_disk()
            self.generation += 1

    def reload(self) -> int:
        """Re-read the npz + manifest from disk and atomically swap them in.

        The new matrix/entries are read and validated BEFORE the swap, so a
        malformed or half-written file raises without ever clobbering the live
        in-memory index — the matcher keeps serving the previous data, so a bad
        refresh is a no-op rather than downtime. In-flight searches already hold
        their own array reference and are unaffected by the swap. Returns the new
        entry count.
        """
        matrix, entries, artifact_version = self._read_from_disk()
        denylist = self._read_denylist_from_disk()
        with self._load_lock:
            self._matrix = matrix
            self._entries = entries
            self._artifact_version = artifact_version
            self._denylist_ids = denylist
            self.generation += 1
        return len(entries)

    @property
    def matrix(self) -> np.ndarray:
        self.load()
        assert self._matrix is not None
        return self._matrix

    @property
    def artifact_version(self) -> str | None:
        self.load()
        return self._artifact_version

    @property
    def entries(self) -> list[dict[str, Any]]:
        self.load()
        assert self._entries is not None
        return self._entries

    def search(self, query_embedding: np.ndarray, top_k: int = 10) -> list[RawVisualSearchMatch]:
        matrix = self.matrix
        entries = self.entries
        query = np.asarray(query_embedding, dtype=np.float32)
        query = np.nan_to_num(query, nan=0.0, posinf=0.0, neginf=0.0)
        norm = np.linalg.norm(query)
        if norm == 0:
            raise ValueError("Query embedding has zero norm.")
        query = query / norm

        scores = np.sum(matrix * query[None, :], axis=1, dtype=np.float64)
        # Over-fetch by the denylist size so that, after dropping placeholder
        # card-back entries, we still have up to top_k REAL candidates to return.
        denylist = self.denylist_ids
        fetch_k = top_k + len(denylist)
        if fetch_k >= len(scores):
            top_indices = np.argsort(scores)[::-1]
        else:
            top_indices = np.argpartition(scores, -fetch_k)[-fetch_k:]
            top_indices = top_indices[np.argsort(scores[top_indices])[::-1]]

        matches: list[RawVisualSearchMatch] = []
        for index in top_indices:
            entry = entries[int(index)]
            if denylist and str(entry.get("providerCardId") or "") in denylist:
                continue
            matches.append(
                RawVisualSearchMatch(
                    row_index=int(index),
                    similarity=float(scores[index]),
                    entry=entry,
                )
            )
            if len(matches) >= top_k:
                break
        return matches
