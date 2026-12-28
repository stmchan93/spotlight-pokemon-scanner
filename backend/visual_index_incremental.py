"""Incremental refresh of the raw-visual reference index.

The catalog DB syncs new Scrydex cards daily, but the visual matcher only sees
cards that have an embedding in the active `.npz` index. This module embeds ONLY
the cards that are in the DB but missing from the index, appends them to the
active artifacts via an atomic temp+rename swap, and hot-reloads the in-memory
index — so new sets become scannable the same day with no VM downtime and
without a 45-minute full rebuild.

Design notes for safety (never take the VM down):
  * Additions-only. Existing rows are never reordered or re-embedded, so the
    existing index is provably unchanged (the full-rebuild parity check on
    2026-06-15 showed re-embedding is identical anyway).
  * `append_missing_alt_art` (off unless SPOTLIGHT_VISUAL_INDEX_ALT_ART_GAMES
    names the game) also appends rows for other artworks of a card.
  * The one exception is `prune_excluded_rows`: rows whose card a per-game
    exclusion (VISUAL_INDEX_EXCLUSIONS, e.g. One Piece DON!!) now keeps out of
    the scanner are dropped; every other row keeps its exact embedding, and
    the art-crop sidecar is remapped in the same publish.
  * The live in-memory index is only swapped by `RawVisualIndex.reload()`, which
    validates the new files BEFORE swapping; a bad/half-written refresh raises
    and the previous index keeps serving.
  * The write is atomic (`os.replace`) with a `.pre-append.bak` of the prior
    active, so a crash mid-write can't corrupt the active artifacts.
  * A safety guard refuses to publish an index that would SHRINK (e.g. a Scrydex
    image-CDN outage skipping everything), so a transient failure is a no-op.

The embedding + image download are injected so the core logic is unit-testable
without loading the SigLIP2 model or hitting the network.
"""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import threading
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping

import numpy as np

from raw_visual_art_version import (
    ART_COVERAGE_ALL_CARDS,
    art_crop_path_for_index,
    crop_art_region,
    edge_structure_map,
    prepare_art_reference,
    reference_is_tcgplayer_image,
)
from raw_visual_index import PLACEHOLDER_DENYLIST_FILENAME, RawVisualIndex, is_alt_reference_entry
from visual_index_placeholders import (
    KNOWN_CARD_BACK_SHA256,
    ReferenceImageHashes,
    ReferenceImageVerdict,
    add_to_denylist,
    check_reference_image,
    encode_reference_png,
    is_card_back_image,
    learned_placeholder_hashes,
    placeholder_reason,
    read_denylist,
    remove_from_denylist,
    sha256_hex,
)

try:  # reuse the canonical alias derivation when available
    from catalog_tools import derive_card_title_aliases
except Exception:  # pragma: no cover - fallback keeps the module importable
    derive_card_title_aliases = None  # type: ignore[assignment]

# Supertypes that belong in the visual index (mirrors the full build's defaults).
DEFAULT_ELIGIBLE_SUPERTYPES: tuple[str, ...] = ("pokémon", "pokemon", "trainer", "energy")

POKEMON_GAME = "pokemon"
ONE_PIECE_GAME = "onepiece"
_SEALED_ID_PREFIX = "tcgp-sealed-"
# catalog_tools.TCGPLAYER_ONLY_SOURCE_PROVIDER (this module avoids a hard import).
TCGPLAYER_ONLY_SOURCE_PROVIDER = "tcgplayer"

_IMAGE_USER_AGENT = "Ekalight/0.1 (+https://local.ekalight.app)"
_DOWNLOAD_TIMEOUT_SECONDS = 30

# A pruned index may shrink by at most this fraction in one run; a predicate
# bug that matches most rows must fail loudly instead of emptying the index.
MAX_PRUNE_FRACTION = 0.25

EmbedImagesFn = Callable[[list[Any]], np.ndarray]
DownloadImageFn = Callable[[str], Any]
LogFn = Callable[[str, str], None]

# Serializes refreshes so an overlapping trigger (e.g. a manual call during the
# nightly sync hook) can't double-embed / double-write.
_REFRESH_LOCK = threading.Lock()


def _utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _log(logger: LogFn | None, severity: str, message: str) -> None:
    if logger is not None:
        logger(severity, message)


def _scrydex_reference_url(card_id: str | None, image_url: str | None) -> str | None:
    # Return only a REAL catalog image_url. We intentionally do NOT fabricate a
    # `https://images.scrydex.com/pokemon/{id}/large` fallback: cards with a NULL
    # image_url are exactly the front-less cards for which Scrydex serves a generic
    # card-back placeholder, and fabricating that URL is one of the two paths that
    # pulled placeholders into the index (see visual_index_placeholders.py).
    return (image_url or "").strip() or None


def _default_download_image(url: str) -> Any:
    from PIL import Image

    request = urllib.request.Request(
        url, headers={"Accept": "image/*", "User-Agent": _IMAGE_USER_AGENT}
    )
    with urllib.request.urlopen(request, timeout=_DOWNLOAD_TIMEOUT_SECONDS) as response:
        data = response.read()
    return Image.open(io.BytesIO(data)).convert("RGB")


def _is_one_piece_don_card(card: Mapping[str, Any]) -> bool:
    # DON!! cards are resource tokens nobody scans for value, yet their near-
    # identical art attracts blurry One Piece scans. Only TCGplayer-only rows
    # exist (supertype = TCGplayer's CardType "DON!!"); the name check mirrors
    # tcgplayer_only_catalog.product_class for rows without a card type.
    supertype = str(card.get("supertype") or "").strip().casefold()
    name = str(card.get("name") or "").strip().casefold()
    return supertype == "don!!" or name.startswith("don!!")


# Per-game cards kept in the catalog/search but out of the scanner. Each
# predicate reads `name`/`supertype`, keys shared by `cards` rows and manifest
# entries, so the same rule filters the diff and prunes already-indexed rows.
VISUAL_INDEX_EXCLUSIONS: dict[str, Callable[[Mapping[str, Any]], bool]] = {
    ONE_PIECE_GAME: _is_one_piece_don_card,
}


def is_excluded_from_visual_index(card: Mapping[str, Any], game: str | None) -> bool:
    predicate = VISUAL_INDEX_EXCLUSIONS.get(game or POKEMON_GAME)
    return bool(predicate and predicate(card))


def _eligible_card_rows(connection: Any, supertypes: Iterable[str]) -> list[dict[str, Any]]:
    """All catalog cards whose supertype belongs in the visual index, as dicts
    (works regardless of the connection's row_factory)."""
    allowed = {str(s).strip().lower() for s in supertypes}
    cursor = connection.execute("SELECT * FROM cards")
    columns = [col[0] for col in cursor.description]
    out: list[dict[str, Any]] = []
    for row in cursor:
        card = dict(zip(columns, row))
        supertype = str(card.get("supertype") or "").strip().lower()
        if supertype in allowed:
            out.append(card)
    return out


def _game_card_rows(connection: Any, game: str) -> list[dict[str, Any]]:
    """Index-able catalog cards for one non-Pokémon game. Mirrors the per-game
    full build (tools/build_raw_visual_index.py): that game's rows minus sealed
    product. Supertypes differ per game (Character, Leader, ...), so the Pokémon
    supertype filter must not apply here."""
    try:
        cursor = connection.execute("SELECT * FROM cards WHERE game = ?", (game,))
    except Exception:
        # Pre-multi-game catalog: no `game` column, so no rows for this game.
        return []
    columns = [col[0] for col in cursor.description]
    out: list[dict[str, Any]] = []
    for row in cursor:
        card = dict(zip(columns, row))
        if str(card.get("supertype") or "").strip().lower() == "sealed":
            continue
        if str(card.get("id") or "").startswith(_SEALED_ID_PREFIX):
            continue
        out.append(card)
    return out


def _candidate_rows(
    connection: Any, supertypes: Iterable[str], game: str | None
) -> list[dict[str, Any]]:
    if game is None or game == POKEMON_GAME:
        rows = _eligible_card_rows(connection, supertypes)
    else:
        rows = _game_card_rows(connection, game)
    return [row for row in rows if not is_excluded_from_visual_index(row, game)]


def _base_indexed_ids(entries: Iterable[dict[str, Any]]) -> set[Any]:
    # A card counts as indexed only via its base (Scrydex) row; alt-art rows
    # (TCGplayer products) ride along untouched and never stand in for it.
    return {entry.get("providerCardId") for entry in entries if not is_alt_reference_entry(entry)}


def diff_missing_ids(
    index: RawVisualIndex,
    connection: Any,
    *,
    eligible_supertypes: Iterable[str] = DEFAULT_ELIGIBLE_SUPERTYPES,
    game: str | None = None,
) -> list[str]:
    """Catalog card IDs that belong in the index but have no embedding yet."""
    index.load()
    indexed = _base_indexed_ids(index.entries)
    rows = _candidate_rows(connection, eligible_supertypes, game)
    return [str(r.get("id")) for r in rows if r.get("id") not in indexed]


def _title_aliases(card: dict[str, Any]) -> list[str]:
    name = card.get("name")
    if derive_card_title_aliases is None:
        return [name] if name else []
    source_payload: dict[str, Any] = {}
    raw_payload = card.get("source_payload_json") or card.get("source_payload")
    if isinstance(raw_payload, str) and raw_payload.strip():
        try:
            parsed = json.loads(raw_payload)
            if isinstance(parsed, dict):
                source_payload = parsed
        except Exception:
            source_payload = {}
    elif isinstance(raw_payload, dict):
        source_payload = raw_payload
    try:
        return [
            alias["alias"]
            for alias in derive_card_title_aliases(
                name=name, language=card.get("language"), source_payload=source_payload
            )
        ]
    except Exception:
        return [name] if name else []


def _manifest_entry(
    row_index: int,
    card: dict[str, Any],
    reference_path: Path,
    model_id: str,
    artifact_version: str,
    game: str | None = None,
) -> dict[str, Any]:
    cid = card.get("id")
    entry = {
        "rowIndex": row_index,
        "providerCardId": cid,
        "sourceProvider": card.get("source_provider") or "scrydex",
        "sourceRecordID": cid,
        "name": card.get("name"),
        "titleAliases": _title_aliases(card),
        "collectorNumber": card.get("number"),
        "supertype": card.get("supertype"),
        "language": card.get("language"),
        "setId": card.get("set_id"),
        "setName": card.get("set_name"),
        "setSeries": card.get("set_series"),
        "setPtcgoCode": card.get("set_ptcgo_code"),
        "setReleaseDate": card.get("set_release_date"),
        "imageUrl": _scrydex_reference_url(cid, card.get("image_url")),
        "referenceImagePath": str(reference_path),
        "embeddingModel": model_id,
        "artifactVersion": artifact_version,
        "indexSource": "incremental_append",
    }
    # Same shape as the full build: only non-Pokémon entries carry `game`.
    if game and game != POKEMON_GAME:
        entry["game"] = game
    # A TCGplayer-only card's row IS its base row: metadata only, never
    # `referenceSource` (that tags alt-art rows, which _base_indexed_ids skips).
    if card.get("source_provider") == TCGPLAYER_ONLY_SOURCE_PROVIDER:
        entry["catalogSource"] = TCGPLAYER_ONLY_SOURCE_PROVIDER
    return entry


def _atomic_publish(
    index: RawVisualIndex,
    matrix: np.ndarray,
    entries: list[dict[str, Any]],
    manifest_updates: Mapping[str, Any],
    backup_suffix: str = ".pre-append.bak",
) -> None:
    npz_path = index.npz_path
    manifest_path = index.manifest_path
    npz_tmp = Path(str(npz_path) + ".tmp")
    manifest_tmp = Path(str(manifest_path) + ".tmp")

    # Write via a file handle so numpy doesn't auto-append ".npz" to the temp path.
    with open(npz_tmp, "wb") as handle:
        np.savez_compressed(handle, embeddings=matrix.astype(np.float32))

    # Preserve the existing manifest's top-level provenance (adapter paths, model
    # id, etc.); only the entries + count (+ the caller's stamps) change.
    base_manifest: dict[str, Any] = {}
    try:
        base_manifest = json.loads(manifest_path.read_text())
    except Exception:
        base_manifest = {}
    base_manifest["entries"] = entries
    base_manifest["entryCount"] = len(entries)
    base_manifest.update(manifest_updates)
    manifest_tmp.write_text(json.dumps(base_manifest))

    # Validate the temp pair loads + aligns before we swap anything in place.
    check = np.load(npz_tmp)["embeddings"]
    if check.ndim != 2 or check.shape[0] != len(entries):
        npz_tmp.unlink(missing_ok=True)
        manifest_tmp.unlink(missing_ok=True)
        raise RuntimeError(
            f"refusing to publish: temp npz rows {getattr(check, 'shape', None)} != {len(entries)} entries"
        )

    # Back up the current active (single rolling backup), then atomically swap.
    if npz_path.exists():
        shutil.copy2(npz_path, Path(str(npz_path) + backup_suffix))
    if manifest_path.exists():
        shutil.copy2(manifest_path, Path(str(manifest_path) + backup_suffix))
    os.replace(npz_tmp, npz_path)
    os.replace(manifest_tmp, manifest_path)


def excluded_row_positions(entries: Iterable[Mapping[str, Any]], game: str | None) -> list[int]:
    """Manifest positions whose card is excluded from this game's scanner."""
    return [i for i, entry in enumerate(entries) if is_excluded_from_visual_index(entry, game)]


def _remapped_art_crop_payload(
    art_path: Path,
    *,
    current_index_version: str,
    old_to_new: Mapping[int, int],
    new_index_version: str,
) -> tuple[dict[str, np.ndarray] | None, str]:
    """The art-crop sidecar rewritten for the pruned index (rows renumbered,
    dropped rows removed, stamped with the new index version), or None + why.
    A sidecar that is missing, unreadable or already built for a different index
    version is left alone: the matcher disables it by version mismatch and
    tools/build_visual_artcrop_index.py must be re-run."""
    if not art_path.exists():
        return None, "missing"
    try:
        with np.load(str(art_path), allow_pickle=False) as archive:
            payload = {key: np.asarray(archive[key]) for key in archive.files}
        rows = payload["rows"].reshape(-1)
        file_version = str(payload["index_artifact_version"].item())
    except Exception:  # noqa: BLE001 - a bad sidecar must not block the prune
        return None, "unreadable_left_disabled"
    if file_version != current_index_version:
        return None, "stale_left_disabled"
    keep = [position for position, row in enumerate(rows.tolist()) if int(row) in old_to_new]
    payload["rows"] = np.asarray([old_to_new[int(rows[p])] for p in keep], dtype=rows.dtype)
    for key in _ART_PER_ROW_KEYS:
        if key in payload:
            payload[key] = payload[key][keep]
    payload["index_artifact_version"] = np.array(new_index_version)
    return payload, "remapped"


def _sidecar_region(values: Any) -> tuple[float, ...]:
    # float32 0.9 reads back as 0.89999998, which moves the int() crop edge by a
    # pixel from what the builder and the matcher use. Same rounding as the matcher.
    return tuple(round(float(value), 6) for value in np.asarray(values).reshape(-1))


# Per-row arrays of the art-crop sidecar (aligned with "rows").
_ART_PER_ROW_KEYS = ("embeddings", "edge_maps")


def append_art_crop_rows(
    *,
    index: RawVisualIndex,
    game: str | None,
    new_rows: list[tuple[int, dict[str, Any], Any]],
    embed_images_fn: EmbedImagesFn,
    logger: LogFn | None = None,
) -> str:
    """Extend an ALL-CARDS art sidecar with freshly appended index rows
    (row, manifest entry, reference image) so the card rerank keeps covering
    every card. Anything else (Pokémon, no sidecar, a version-only sidecar, a
    stale one) is left alone; the matcher simply skips uncovered cards."""
    if not new_rows or (game or POKEMON_GAME) == POKEMON_GAME:
        return "skipped"
    art_path = art_crop_path_for_index(index.npz_path, game)
    if not art_path.exists():
        return "missing"
    try:
        with np.load(str(art_path), allow_pickle=False) as archive:
            payload = {key: np.asarray(archive[key]) for key in archive.files}
        coverage = str(payload["coverage"].item()) if "coverage" in payload else ""
        file_version = str(payload["index_artifact_version"].item())
        region = _sidecar_region(payload["region"])
    except Exception:  # noqa: BLE001 - a bad sidecar must not block the append
        return "unreadable_left_alone"
    if coverage != ART_COVERAGE_ALL_CARDS or "edge_maps" not in payload:
        return "not_all_cards"
    if file_version != str(index.artifact_version or ""):
        return "stale_left_disabled"
    crops = [
        crop_art_region(prepare_art_reference(image, trim_margin=reference_is_tcgplayer_image(entry)), region)
        for _, entry, image in new_rows
    ]
    vectors = np.asarray(embed_images_fn(crops), dtype=np.float32)
    if vectors.ndim != 2 or vectors.shape != (len(crops), payload["embeddings"].shape[1]):
        raise RuntimeError(f"art-crop embed returned {vectors.shape} for {len(crops)} crops")
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    edges = np.stack([edge_structure_map(crop) for crop in crops]).astype(np.int8)
    if edges.shape[1] != payload["edge_maps"].shape[1]:
        raise RuntimeError("art-crop edge map size changed; rebuild the sidecar")
    payload["rows"] = np.concatenate([payload["rows"], np.asarray([row for row, _, _ in new_rows], dtype=payload["rows"].dtype)])
    payload["embeddings"] = np.concatenate([payload["embeddings"], (vectors / norms).astype(payload["embeddings"].dtype)])
    payload["edge_maps"] = np.concatenate([payload["edge_maps"], edges])
    _atomic_write_art_crop(art_path, payload, ".pre-append.bak")
    _log(logger, "INFO", f"visual_index_append art-crop game={game} addedRows={len(new_rows)}")
    return "appended"


def _atomic_write_art_crop(art_path: Path, payload: Mapping[str, np.ndarray], backup_suffix: str) -> None:
    tmp = Path(str(art_path) + ".tmp")
    with open(tmp, "wb") as handle:
        np.savez(handle, **payload)
    with np.load(str(tmp), allow_pickle=False) as check:
        if check["rows"].shape[0] != check["embeddings"].shape[0]:
            tmp.unlink(missing_ok=True)
            raise RuntimeError("refusing to publish art-crop sidecar: rows/embeddings mismatch")
    shutil.copy2(art_path, Path(str(art_path) + backup_suffix))
    os.replace(tmp, art_path)


def prune_excluded_rows(
    *,
    index: RawVisualIndex,
    game: str | None,
    logger: LogFn | None = None,
) -> dict[str, Any]:
    """Remove index rows whose card is now excluded (VISUAL_INDEX_EXCLUSIONS),
    e.g. One Piece DON!! rows embedded before the exclusion existed.

    Every other row keeps its exact embedding bytes and manifest entry; only
    `rowIndex` is renumbered to stay equal to the npz position. Removing rows
    shifts row numbers, so the art-crop sidecar (keyed by row number) is
    remapped in the same publish, and the manifest artifactVersion gets a
    `+pruned-<ts>` suffix that the remapped sidecar is stamped with: a process
    still holding the old index (or an old sidecar) sees a version mismatch and
    skips the art rule instead of reading shifted rows.
    """
    index.load()
    entries = list(index.entries)
    remove = excluded_row_positions(entries, game)
    if not remove:
        return {"pruned": 0}
    if len(remove) > MAX_PRUNE_FRACTION * len(entries):
        raise RuntimeError(
            f"refusing to prune {len(remove)} of {len(entries)} rows (> {MAX_PRUNE_FRACTION:.0%}); aborting"
        )

    raw_existing = np.asarray(np.load(index.npz_path)["embeddings"], dtype=np.float32)
    if raw_existing.shape[0] != len(entries):
        raise RuntimeError(
            f"active npz/manifest mismatch ({raw_existing.shape[0]} rows vs {len(entries)} entries); aborting"
        )
    removed = set(remove)
    keep = [i for i in range(len(entries)) if i not in removed]
    old_to_new = {old: new for new, old in enumerate(keep)}
    new_matrix = raw_existing[keep]
    new_entries = []
    for old in keep:
        entry = dict(entries[old])
        entry["rowIndex"] = old_to_new[old]
        new_entries.append(entry)

    current_version = str(index.artifact_version or "")
    stamp = _utc_now().replace("-", "").replace(":", "")
    new_version = f"{current_version or 'unversioned'}+pruned-{stamp}"

    # Build the sidecar in memory first so only file writes remain after the
    # index swap. Index first, sidecar second: in between, the sidecar's old
    # version mismatches the new manifest, so the art rule pauses, never misreads.
    art_path = art_crop_path_for_index(index.npz_path, game or POKEMON_GAME)
    art_payload, art_status = _remapped_art_crop_payload(
        art_path, current_index_version=current_version, old_to_new=old_to_new, new_index_version=new_version
    )

    _atomic_publish(
        index,
        new_matrix,
        new_entries,
        {
            "artifactVersion": new_version,
            "lastPruneAt": _utc_now(),
            "lastPruneRemovedCount": len(remove),
            "lastPruneBaseArtifactVersion": current_version,
        },
        backup_suffix=".pre-prune.bak",
    )
    if art_payload is not None:
        try:
            _atomic_write_art_crop(art_path, art_payload, ".pre-prune.bak")
        except Exception as exc:  # noqa: BLE001 - the index prune already landed
            art_status = "write_failed_left_disabled"
            _log(logger, "WARNING", f"visual_index_prune art-crop write failed game={game} error={exc}")
    new_count = index.reload()
    _log(
        logger,
        "INFO",
        f"visual_index_prune game={game or POKEMON_GAME} pruned={len(remove)} entryCount={new_count} "
        f"artCrop={art_status}",
    )
    return {"pruned": len(remove), "entryCount": new_count, "artCrop": art_status, "artifactVersion": new_version}


def _default_cache_root(index: RawVisualIndex) -> Path:
    return index.npz_path.parent / ".cache" / "reference_images"


def _denylist_path(index: RawVisualIndex) -> Path:
    # Same file the runtime search reads (RawVisualIndex.denylist_ids).
    return index.manifest_path.parent / PLACEHOLDER_DENYLIST_FILENAME


def _card_name_lookup(connection: Any) -> Callable[[list[str]], dict[str, Any]]:
    def lookup(card_ids: list[str]) -> dict[str, Any]:
        out: dict[str, Any] = {}
        ids = [str(cid) for cid in dict.fromkeys(card_ids) if cid]
        for start in range(0, len(ids), 500):
            chunk = ids[start : start + 500]
            placeholders = ",".join("?" * len(chunk))
            for row in connection.execute(f"SELECT id, name FROM cards WHERE id IN ({placeholders})", chunk):
                out[str(row[0])] = row[1]
        return out

    return lookup


def _guard_and_cache(
    *,
    card_id: str,
    image: Any,
    ref_path: Path,
    hashes: ReferenceImageHashes,
    names: Callable[[list[str]], Mapping[str, Any]],
    learned: Iterable[str],
    logger: LogFn | None,
    write: bool = True,
) -> ReferenceImageVerdict | None:
    """Hash the would-be cached PNG, run the duplicate/card-back guard, and
    cache it only if accepted. None = the image can't be serialized (stubs),
    so no byte-level check was possible."""
    data = encode_reference_png(image)
    if data is None:
        if write:
            try:
                image.save(ref_path)
            except OSError as exc:
                _log(logger, "WARNING", f"visual_index_append reference save failed id={card_id} error={exc}")
        return None
    verdict = check_reference_image(
        card_id=card_id, sha=sha256_hex(data), hashes=hashes, card_names=names, learned_hashes=learned
    )
    if not verdict.accepted or not write:
        return verdict
    try:
        ref_path.write_bytes(data)
    except OSError as exc:
        _log(logger, "WARNING", f"visual_index_append reference save failed id={card_id} error={exc}")
        ref_path = None  # type: ignore[assignment]
    # Recorded even when the write failed so later cards in this run still dedupe against it.
    hashes.record(card_id, verdict.sha256, ref_path)
    return verdict


def _log_rejection(logger: LogFn | None, prefix: str, game: str | None, verdict: ReferenceImageVerdict) -> None:
    _log(
        logger,
        "WARNING",
        f"{prefix} reference_rejected game={game or POKEMON_GAME} id={verdict.card_id} "
        f"reason={verdict.reason} sha256={verdict.sha256} sharedWith={','.join(verdict.shared_with) or '-'}",
    )


def flag_placeholder_references(
    *,
    index: RawVisualIndex,
    connection: Any,
    hashes: ReferenceImageHashes,
    rejections: Iterable[ReferenceImageVerdict] = (),
    logger: LogFn | None = None,
    game: str | None = None,
) -> list[dict[str, Any]]:
    """Denylist already-indexed cards whose cached reference image is a
    placeholder (known/learned card back, or a duplicate only placeholders
    produce), plus the cached partners of anything rejected this run. Their
    hashes are learned so the same image is rejected for every future card.
    Rows are left in place (the search skips denylisted ids); fix them with
    tools/reembed_index_cards.py once real art exists."""
    indexed = {str(cid) for cid in _base_indexed_ids(index.entries) if cid}
    denylist_path = _denylist_path(index)
    payload = read_denylist(denylist_path)
    learned = learned_placeholder_hashes(payload)
    already = {str(cid) for cid in payload.get("cardIds") or []}
    known = KNOWN_CARD_BACK_SHA256 | learned

    groups = {
        sha: ids
        for sha, ids in hashes.groups().items()
        if any(cid in indexed for cid in ids) and (len(ids) >= 2 or sha in known)
    }
    names = _card_name_lookup(connection)(sorted({cid for ids in groups.values() if len(ids) >= 2 for cid in ids}))
    flagged: dict[str, dict[str, Any]] = {}
    learn: set[str] = set()
    for sha, ids in groups.items():
        reason = placeholder_reason(sha, ids, names, learned)
        if reason is None:
            continue
        learn.add(sha)
        for cid in ids:
            if cid in indexed:
                flagged[cid] = {"cardId": cid, "sha256": sha, "reason": reason, "sharedWith": [i for i in ids if i != cid]}
    for verdict in rejections:
        learn.add(verdict.sha256)
        for cid in verdict.shared_with:
            if cid in indexed:
                flagged.setdefault(
                    cid,
                    {
                        "cardId": cid,
                        "sha256": verdict.sha256,
                        "reason": verdict.reason,
                        "sharedWith": [verdict.card_id, *(i for i in verdict.shared_with if i != cid)],
                    },
                )

    fresh = [item for cid, item in sorted(flagged.items()) if cid not in already]
    new_hashes = learn - learned
    if not fresh and not new_hashes:
        return []
    added = add_to_denylist(denylist_path, fresh, learned_hashes=new_hashes, flagged_at=_utc_now())
    index.reload_denylist()
    for item in fresh:
        _log(
            logger,
            "WARNING",
            f"visual_index_placeholder_flagged game={game or POKEMON_GAME} id={item['cardId']} "
            f"reason={item['reason']} sha256={item['sha256']} sharedWith={','.join(item['sharedWith']) or '-'}",
        )
    return [item for item in fresh if item["cardId"] in set(added)]


def append_missing_cards(
    *,
    index: RawVisualIndex,
    connection: Any,
    embed_images_fn: EmbedImagesFn,
    model_id: str,
    artifact_version: str = "incremental",
    eligible_supertypes: Iterable[str] = DEFAULT_ELIGIBLE_SUPERTYPES,
    download_image_fn: DownloadImageFn | None = None,
    image_cache_root: Path | None = None,
    max_cards: int | None = None,
    logger: LogFn | None = None,
    game: str | None = None,
) -> dict[str, Any]:
    """Prune now-excluded rows, then embed catalog cards missing from the index,
    append them, and hot-reload.

    `game` None/pokemon keeps the Pokémon supertype eligibility; any other game
    diffs that game's catalog rows against its own per-game index.

    Returns a summary dict. A no-op (nothing to prune, nothing missing, or
    everything skipped) does not touch the active artifacts.
    """
    prune = prune_excluded_rows(index=index, game=game, logger=logger)
    cache_root = image_cache_root or _default_cache_root(index)
    cache_root.mkdir(parents=True, exist_ok=True)
    hashes = ReferenceImageHashes.load(cache_root)
    result = _append_missing_cards(
        index=index,
        connection=connection,
        embed_images_fn=embed_images_fn,
        model_id=model_id,
        artifact_version=artifact_version,
        eligible_supertypes=eligible_supertypes,
        download_image_fn=download_image_fn,
        cache_root=cache_root,
        hashes=hashes,
        max_cards=max_cards,
        logger=logger,
        game=game,
    )
    # Never let the audit step fail an append that already landed.
    try:
        result["flagged"] = flag_placeholder_references(
            index=index,
            connection=connection,
            hashes=hashes,
            rejections=result.pop("rejections", []),
            logger=logger,
            game=game,
        )
    except Exception as exc:  # noqa: BLE001
        result.pop("rejections", None)
        result["flagged"] = []
        _log(logger, "WARNING", f"visual_index_placeholder_flag failed game={game or POKEMON_GAME} error={exc}")
    try:
        hashes.save()
    except OSError as exc:
        _log(logger, "WARNING", f"visual_index_reference_hashes save failed error={exc}")
    result["pruned"] = prune["pruned"]
    if prune["pruned"]:
        result["changed"] = True
        result["artCrop"] = prune["artCrop"]
    return result


def _append_missing_cards(
    *,
    index: RawVisualIndex,
    connection: Any,
    embed_images_fn: EmbedImagesFn,
    model_id: str,
    artifact_version: str,
    eligible_supertypes: Iterable[str],
    download_image_fn: DownloadImageFn | None,
    cache_root: Path,
    hashes: ReferenceImageHashes,
    max_cards: int | None,
    logger: LogFn | None,
    game: str | None,
) -> dict[str, Any]:
    download = download_image_fn or _default_download_image

    index.load()
    entries = list(index.entries)
    old_count = len(entries)
    embedding_dim = int(index.matrix.shape[1])

    rows = _candidate_rows(connection, eligible_supertypes, game)
    indexed_ids = _base_indexed_ids(entries)
    missing = [r for r in rows if r.get("id") not in indexed_ids]
    if max_cards is not None:
        missing = missing[: max(0, int(max_cards))]

    if not missing:
        return {"changed": False, "added": 0, "skipped": 0, "entryCount": old_count, "skippedIds": [], "rejections": []}

    learned = learned_placeholder_hashes(read_denylist(_denylist_path(index)))
    names = _card_name_lookup(connection)

    images: list[Any] = []
    kept: list[tuple[dict[str, Any], Path]] = []
    skipped_ids: list[str] = []
    rejections: list[ReferenceImageVerdict] = []
    for card in missing:
        cid = str(card.get("id") or "")
        url = _scrydex_reference_url(cid, card.get("image_url"))
        if not cid or not url:
            skipped_ids.append(cid)
            continue
        try:
            image = download(url)
        except Exception:
            # Brand-new sets can lag on Scrydex's image CDN; skip + retry next run.
            skipped_ids.append(cid)
            continue
        ref_path = cache_root / f"{cid}.png"
        verdict = _guard_and_cache(
            card_id=cid, image=image, ref_path=ref_path, hashes=hashes, names=names, learned=learned, logger=logger
        )
        if verdict is not None and not verdict.accepted:
            # Not cached, not embedded: it stays "missing" and is retried every
            # run until the URL serves real (unique) art.
            skipped_ids.append(cid)
            rejections.append(verdict)
            _log_rejection(logger, "visual_index_append", game, verdict)
            continue
        if verdict is None and is_card_back_image(ref_path):
            skipped_ids.append(cid)
            continue
        images.append(image)
        kept.append((card, ref_path))

    if not images:
        _log(
            logger,
            "INFO",
            f"visual_index_append no-op game={game or POKEMON_GAME} added=0 skipped={len(skipped_ids)}",
        )
        return {
            "changed": False,
            "added": 0,
            "skipped": len(skipped_ids),
            "entryCount": old_count,
            "skippedIds": skipped_ids,
            "rejections": rejections,
        }

    new_embeddings = np.asarray(embed_images_fn(images), dtype=np.float32)
    if new_embeddings.ndim != 2 or new_embeddings.shape[0] != len(kept):
        raise RuntimeError(
            f"embed returned {new_embeddings.shape} for {len(kept)} images; aborting append"
        )
    if new_embeddings.shape[1] != embedding_dim:
        raise RuntimeError(
            f"embedding dim mismatch: index {embedding_dim} vs new {new_embeddings.shape[1]}"
        )

    # Read the RAW existing rows from disk (the npz stores raw; the loader
    # normalizes). Append the new rows; never reorder existing rows.
    raw_existing = np.asarray(np.load(index.npz_path)["embeddings"], dtype=np.float32)
    if raw_existing.shape[0] != old_count:
        raise RuntimeError(
            f"active npz/manifest mismatch ({raw_existing.shape[0]} rows vs {old_count} entries); aborting"
        )
    new_matrix = np.vstack([raw_existing, new_embeddings])

    new_entries = list(entries)
    for offset, (card, ref_path) in enumerate(kept):
        new_entries.append(
            _manifest_entry(old_count + offset, card, ref_path, model_id, artifact_version, game)
        )

    if new_matrix.shape[0] != len(new_entries):
        raise RuntimeError("row/entry count mismatch after append; aborting")
    # Safety guard: never publish a smaller index than we started with.
    if len(new_entries) < old_count:
        raise RuntimeError("refusing to publish a shrunken index; aborting")

    _atomic_publish(
        index,
        new_matrix,
        new_entries,
        {"lastIncrementalAppendAt": _utc_now(), "lastIncrementalArtifactVersion": artifact_version},
    )
    new_count = index.reload()

    # Index first, sidecar second (same order as the prune): until the art rows
    # land, the new cards are simply uncovered and the card rerank skips them.
    try:
        art_status = append_art_crop_rows(
            index=index,
            game=game,
            new_rows=[(old_count + offset, new_entries[old_count + offset], image) for offset, image in enumerate(images)],
            embed_images_fn=embed_images_fn,
            logger=logger,
        )
    except Exception as exc:  # noqa: BLE001 - the index append already landed
        art_status = "append_failed"
        _log(logger, "WARNING", f"visual_index_append art-crop failed game={game} error={exc}")

    _log(
        logger,
        "INFO",
        f"visual_index_append game={game or POKEMON_GAME} added={len(kept)} "
        f"skipped={len(skipped_ids)} entryCount={new_count}",
    )
    return {
        "changed": True,
        "added": len(kept),
        "skipped": len(skipped_ids),
        "entryCount": new_count,
        "skippedIds": skipped_ids,
        "artCropAppend": art_status,
        "rejections": rejections,
    }


# --- alternate artwork from the catalog's own Scrydex variant images ---

# A row for another ARTWORK of a card that already has a base row. It keeps the
# real card id, so the matcher's per-card max-collapse lets either art win. Any
# value but "scrydex" makes is_alt_reference_entry() treat it as an alt row.
SCRYDEX_VARIANT_REFERENCE_SOURCE = "scrydex_variant"
# Comma-separated games whose nightly refresh also adds new alternate art. Unset = off.
ALT_ART_GAMES_ENV = "SPOTLIGHT_VISUAL_INDEX_ALT_ART_GAMES"
# Same filter values as tools/build_tcgplayer_altart_index.py, which imports them.
ALT_ART_SAME_ART_THRESHOLD = 0.97
ALT_ART_MIN_WIDTH = 400
# Upper-art edge maps correlating at/above this are the same picture. A stamp moves
# the whole-card cosine to 0.90-0.97 because the SAMPLE watermark moves with it, but
# its edges still read ~0.99; other artworks read ~0.05 and full-art frames ~0.45.
ALT_ART_SAME_PICTURE_EDGES = 0.80
# Labels that can never change the art, so their images are not even downloaded.
ALT_ART_FINISH_ONLY_LABELS = (
    "Normal",
    "Foil",
    "Holofoil",
    "Cold Foil",
    "Reverse Holofoil",
    "Jolly Roger Foil",
    "Textured Foil",
    "Reprint",
)
# Images embedded per game per run; the rest wait for the next night.
DEFAULT_ALT_ART_MAX_PER_RUN = 40
_ALT_ART_REJECT_RETRY_DAYS = 30
_ALT_ART_MAX_DOWNLOAD_FAILURES = 20


def alt_art_enabled_games() -> frozenset[str]:
    raw = os.environ.get(ALT_ART_GAMES_ENV) or ""
    return frozenset(part.strip().lower() for part in raw.split(",") if part.strip())


def alt_art_ledger_path(index: RawVisualIndex, game: str) -> Path:
    """Images already checked and not added (mostly stamps and reprints of the
    same art), so a nightly run never downloads and embeds them again."""
    return index.manifest_path.parent / f"visual_index_active_{game}_altart_checked.json"


def _variant_label(name: Any) -> str:
    # "mangaAltArt" -> "Manga Alt Art", the style of card_tcgplayer_products.variant_label.
    spaced = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", str(name or "").strip())
    return (spaced[:1].upper() + spaced[1:]) or "Unknown"


def _is_finish_only_label(label: str) -> bool:
    return label.casefold() in {value.casefold() for value in ALT_ART_FINISH_ONLY_LABELS}


def missing_alt_art(index: RawVisualIndex, connection: Any, *, game: str) -> list[dict[str, Any]]:
    """Variant images stored in cards.source_payload_json that no index row
    covers yet: not the card's base image, not a URL or TCGplayer product that
    already has a row (an alt-art row, or a TCGplayer-only card of its own, which
    has its own price), not a finish-only label. No network, no provider calls."""
    index.load()
    covered_urls: set[str] = set()
    covered_products: set[tuple[str, str]] = set()
    base_ids = _base_indexed_ids(index.entries)
    for entry in index.entries:
        covered_urls.add(str(entry.get("altReferenceImageUrl") or ""))
        product_id = str(entry.get("tcgplayerProductId") or "").strip()
        if product_id:
            covered_products.add((str(entry.get("providerCardId")), product_id))
    out: list[dict[str, Any]] = []
    for card in sorted(_candidate_rows(connection, (), game), key=lambda row: str(row.get("id"))):
        card_id = str(card.get("id") or "")
        if card_id not in base_ids:
            continue
        try:
            payload = json.loads(card.get("source_payload_json") or "{}")
        except ValueError:
            continue
        variants = payload.get("variants") if isinstance(payload, dict) else None
        base_url = str(card.get("image_url") or "").strip()
        for variant in variants if isinstance(variants, list) else []:
            if not isinstance(variant, dict):
                continue
            label = _variant_label(variant.get("name"))
            if _is_finish_only_label(label):
                continue
            product_ids = [
                str(market.get("product_id"))
                for market in variant.get("marketplaces") or []
                if isinstance(market, dict) and market.get("name") == "tcgplayer" and market.get("product_id")
            ]
            if any(
                (card_id, product_id) in covered_products
                or f"tcgplayer-{product_id}" in base_ids
                or f"{game}~tcgplayer-{product_id}" in base_ids
                for product_id in product_ids
            ):
                continue
            for image in variant.get("images") or []:
                url = str((image or {}).get("large") or "").strip()
                if not url or url == base_url or url in covered_urls or (image.get("type") or "front") != "front":
                    continue
                covered_urls.add(url)
                out.append(
                    {
                        "cardId": card_id,
                        "url": url,
                        "variant": str(variant.get("name") or ""),
                        "label": label,
                        "productId": product_ids[0] if len(product_ids) == 1 else None,
                    }
                )
    return out


def _read_alt_art_ledger(path: Path) -> dict[str, dict[str, Any]]:
    try:
        checked = json.loads(path.read_text()).get("checked")
    except (OSError, ValueError, AttributeError):
        return {}
    return checked if isinstance(checked, dict) else {}


def _ledger_still_applies(record: Mapping[str, Any] | None, now: datetime) -> bool:
    if not isinstance(record, Mapping):
        return False
    if record.get("outcome") in ("same_art", "duplicate_art"):
        return True
    # A placeholder or thumbnail can be replaced by real art later: look again.
    try:
        checked_at = datetime.fromisoformat(str(record.get("checkedAt")).replace("Z", "+00:00"))
        return (now - checked_at).days < _ALT_ART_REJECT_RETRY_DAYS
    except (TypeError, ValueError):
        return False


class _ArtEdges:
    """Edge maps of the rows already in an all-cards art sidecar (empty without a
    usable one, which leaves the cosine check alone to decide)."""

    def __init__(self, index: RawVisualIndex, game: str) -> None:
        self.region: tuple[float, ...] | None = None
        self.by_row: dict[int, np.ndarray] = {}
        try:
            with np.load(str(art_crop_path_for_index(index.npz_path, game)), allow_pickle=False) as archive:
                if str(archive["index_artifact_version"].item()) != str(index.artifact_version or ""):
                    return
                rows, maps = archive["rows"].reshape(-1).tolist(), archive["edge_maps"].astype(np.float32)
                region = _sidecar_region(archive["region"])
        except Exception:  # noqa: BLE001 - missing, version-only or unreadable
            return
        self.region = region
        self.by_row = {int(row): maps[position] for position, row in enumerate(rows)}

    def of(self, image: Any) -> np.ndarray | None:
        if self.region is None:
            return None
        crop = crop_art_region(prepare_art_reference(image, trim_margin=False), self.region)
        return edge_structure_map(crop).astype(np.float32)


def _same_picture(a: np.ndarray | None, b: np.ndarray | None) -> bool:
    if a is None or b is None or a.shape != b.shape:
        return False
    scale = float(np.linalg.norm(a) * np.linalg.norm(b))
    return scale > 0 and float(a @ b) / scale >= ALT_ART_SAME_PICTURE_EDGES


def append_missing_alt_art(
    *,
    index: RawVisualIndex,
    connection: Any,
    game: str,
    embed_images_fn: EmbedImagesFn,
    model_id: str,
    download_image_fn: DownloadImageFn | None = None,
    image_cache_root: Path | None = None,
    max_images: int = DEFAULT_ALT_ART_MAX_PER_RUN,
    same_art_threshold: float = ALT_ART_SAME_ART_THRESHOLD,
    min_width: int = ALT_ART_MIN_WIDTH,
    backup_suffix: str = ".pre-altart.bak",
    logger: LogFn | None = None,
) -> dict[str, Any]:
    """Append a row for each alternate artwork the catalog knows and the index
    lacks. Additions only: existing rows, their order and the manifest version
    are unchanged, and an all-cards art sidecar is extended with the new rows.

    An image is not added when it is a placeholder / card back, landscape,
    narrower than `min_width`, the picture of a card with another name (a wrong
    variant in the catalog: OP12-040's points at OP12-041), or the SAME ART (cosine >=
    `same_art_threshold`, or the same edges) as any row the card already has,
    which is where stamps and reprints land. Those answers are kept in the ledger."""
    if game == POKEMON_GAME:
        raise ValueError("alternate art rows are not supported for Pokémon")
    download = download_image_fn or _default_download_image
    index.load()
    entries = list(index.entries)
    old_count = len(entries)
    ledger_path = alt_art_ledger_path(index, game)
    checked = _read_alt_art_ledger(ledger_path)
    now = datetime.now(timezone.utc)
    pending = [
        item for item in missing_alt_art(index, connection, game=game)
        if not _ledger_still_applies(checked.get(item["url"]), now)
    ]
    outcomes: dict[str, int] = {}
    summary: dict[str, Any] = {
        "changed": False, "added": 0, "pending": len(pending), "outcomes": outcomes, "entryCount": old_count,
    }

    def settle(item: Mapping[str, Any], outcome: str, similarity: float | None = None) -> None:
        outcomes[outcome] = outcomes.get(outcome, 0) + 1
        if outcome not in ("added", "download_failed"):
            checked[item["url"]] = {
                "cardId": item["cardId"], "label": item["label"], "outcome": outcome,
                "similarity": None if similarity is None else round(similarity, 4), "checkedAt": _utc_now(),
            }

    cache_root = image_cache_root or _default_cache_root(index)
    hashes = ReferenceImageHashes.load(cache_root)
    names = _card_name_lookup(connection)
    learned = learned_placeholder_hashes(read_denylist(_denylist_path(index)))
    cards_by_sha: dict[str, set[str]] = {}
    for entry in entries:
        if entry.get("referenceImageSha256"):
            cards_by_sha.setdefault(str(entry["referenceImageSha256"]), set()).add(str(entry.get("providerCardId")))

    ready: list[tuple[dict[str, Any], Any, str | None]] = []
    for item in pending:
        # Failed downloads don't use up the run's budget, but an outage stops it.
        if len(ready) >= max_images or outcomes.get("download_failed", 0) >= _ALT_ART_MAX_DOWNLOAD_FAILURES:
            break
        try:
            image = download(item["url"])
        except Exception:  # noqa: BLE001 - retried on the next run
            settle(item, "download_failed")
            continue
        width, height = image.size
        if width > height:
            settle(item, "placeholder")
            continue
        if width < min_width:
            settle(item, "low_res")
            continue
        data = encode_reference_png(image)
        sha = sha256_hex(data) if data else None
        if sha is not None:
            verdict = check_reference_image(
                card_id=item["cardId"], sha=sha, hashes=hashes, card_names=names, learned_hashes=learned
            )
            if not verdict.accepted:
                settle(item, "placeholder")
                continue
            cards_by_sha.setdefault(sha, set()).add(item["cardId"])
        ready.append((item, image, sha))
    # One picture under several cards is a placeholder, whichever came first.
    unique = []
    for item, image, sha in ready:
        if sha is not None and len(cards_by_sha[sha]) > 1:
            settle(item, "placeholder")
        else:
            unique.append((item, image, sha))

    accepted: list[tuple[dict[str, Any], Any, str | None, np.ndarray]] = []
    if unique:
        raw = np.asarray(embed_images_fn([image for _, image, _ in unique]), dtype=np.float32)
        if raw.shape != (len(unique), int(index.matrix.shape[1])):
            raise RuntimeError(f"embed returned {raw.shape} for {len(unique)} alt-art images; aborting append")
        norms = np.linalg.norm(raw, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        vectors = raw / norms
        rows_by_card: dict[str, list[int]] = {}
        for position, entry in enumerate(entries):
            rows_by_card.setdefault(str(entry.get("providerCardId")), []).append(position)
        edges = _ArtEdges(index, game)
        accepted_by_card: dict[str, list[tuple[np.ndarray, np.ndarray | None]]] = {}
        for offset, (item, image, sha) in enumerate(unique):
            card_rows = rows_by_card[item["cardId"]]
            similarity = float(np.max(index.matrix[card_rows] @ vectors[offset]))
            edge_map = edges.of(image)
            if similarity >= same_art_threshold or any(_same_picture(edges.by_row.get(row), edge_map) for row in card_rows):
                settle(item, "same_art", similarity)
                continue
            own_name = str(entries[card_rows[0]].get("name") or "").casefold()
            lookalikes = np.flatnonzero(index.matrix @ vectors[offset] >= same_art_threshold)
            if any(str(entries[row].get("name") or "").casefold() != own_name for row in lookalikes):
                settle(item, "other_card_art", similarity)
                continue
            earlier = accepted_by_card.setdefault(item["cardId"], [])
            if any(
                float(vector @ vectors[offset]) >= same_art_threshold or _same_picture(other_map, edge_map)
                for vector, other_map in earlier
            ):
                settle(item, "duplicate_art", similarity)
                continue
            earlier.append((vectors[offset], edge_map))
            settle(item, "added", similarity)
            accepted.append((item, image, sha, vectors[offset]))

    if accepted:
        existing = np.asarray(np.load(index.npz_path)["embeddings"], dtype=np.float32)
        if existing.shape[0] != old_count:
            raise RuntimeError(f"active npz/manifest mismatch ({existing.shape[0]} rows vs {old_count} entries); aborting")
        base_entry_by_card = {
            str(entry.get("providerCardId")): entry for entry in entries if not is_alt_reference_entry(entry)
        }
        new_entries = list(entries)
        for item, _, sha, _ in accepted:
            entry = dict(base_entry_by_card[item["cardId"]])
            # imageUrl stays the card's own picture: candidate lists show it.
            entry.update(
                rowIndex=len(new_entries),
                referenceSource=SCRYDEX_VARIANT_REFERENCE_SOURCE,
                scrydexVariant=item["variant"],
                variantLabel=item["label"],
                altReferenceImageUrl=item["url"],
                referenceImagePath=None,
                referenceImageSha256=sha,
                embeddingModel=model_id,
                indexSource="incremental_alt_art",
            )
            if item["productId"]:
                entry["tcgplayerProductId"] = item["productId"]
            new_entries.append(entry)
        _atomic_publish(
            index,
            np.vstack([existing, np.stack([vector for *_, vector in accepted])]),
            new_entries,
            {"lastAltArtAppendAt": _utc_now(), "lastAltArtAddedCount": len(accepted)},
            backup_suffix=backup_suffix,
        )
        summary.update(changed=True, added=len(accepted), entryCount=index.reload())
        try:
            summary["artCropAppend"] = append_art_crop_rows(
                index=index,
                game=game,
                new_rows=[
                    (old_count + offset, new_entries[old_count + offset], image)
                    for offset, (_, image, _, _) in enumerate(accepted)
                ],
                embed_images_fn=embed_images_fn,
                logger=logger,
            )
        except Exception as exc:  # noqa: BLE001 - the index append already landed
            summary["artCropAppend"] = "append_failed"
            _log(logger, "WARNING", f"visual_index_alt_art art-crop failed game={game} error={exc}")

    if any(outcome not in ("added", "download_failed") for outcome in outcomes):
        tmp = ledger_path.with_name(ledger_path.name + ".tmp")
        tmp.write_text(json.dumps({"version": 1, "checked": checked}, indent=1, sort_keys=True))
        os.replace(tmp, ledger_path)
    summary["remaining"] = max(0, len(pending) - sum(outcomes.values()))
    _log(
        logger, "INFO",
        f"visual_index_alt_art game={game} added={summary['added']} outcomes={json.dumps(outcomes, sort_keys=True)} "
        f"remaining={summary['remaining']} entryCount={summary['entryCount']}",
    )
    return summary


def run_refresh(
    *,
    index: RawVisualIndex,
    connection: Any,
    embed_images_fn: EmbedImagesFn,
    model_id: str,
    dry_run: bool = False,
    max_cards: int | None = None,
    eligible_supertypes: Iterable[str] = DEFAULT_ELIGIBLE_SUPERTYPES,
    download_image_fn: DownloadImageFn | None = None,
    logger: LogFn | None = None,
    game_indexes: Mapping[str, RawVisualIndex | None] | None = None,
) -> dict[str, Any]:
    """Lock-guarded entry point used by the ops endpoint / sync hook.

    `index` is the Pokémon index; its result stays at the top level. Each
    non-Pokémon index in `game_indexes` (None = not built on this box) is
    refreshed against its own game's catalog rows and reported under
    ``games[<game>]``. `max_cards` caps each index separately.

    Games named in SPOTLIGHT_VISUAL_INDEX_ALT_ART_GAMES also get rows for new
    alternate artwork (``games[<game>]["altArt"]``, append_missing_alt_art).

    `dry_run` reports how many cards are missing without embedding anything. A
    concurrent refresh returns ``{"busy": True}`` instead of overlapping.
    """
    games = {g: gi for g, gi in (game_indexes or {}).items() if gi is not None and g != POKEMON_GAME}
    alt_art_games = alt_art_enabled_games()
    if dry_run:
        missing = diff_missing_ids(index, connection, eligible_supertypes=eligible_supertypes)
        result: dict[str, Any] = {
            "dryRun": True,
            "missing": len(missing),
            "missingSample": missing[:20],
            "wouldPrune": len(excluded_row_positions(index.entries, POKEMON_GAME)),
        }
        if games:
            result["games"] = {}
            for game, game_index in games.items():
                try:
                    game_missing = diff_missing_ids(game_index, connection, game=game)
                    result["games"][game] = {
                        "missing": len(game_missing),
                        "missingSample": game_missing[:20],
                        "wouldPrune": len(excluded_row_positions(game_index.entries, game)),
                    }
                    if game in alt_art_games:
                        result["games"][game]["missingAltArt"] = len(missing_alt_art(game_index, connection, game=game))
                except Exception as exc:  # noqa: BLE001 - one bad game must not hide the rest
                    result["games"][game] = {"error": str(exc)}
        return result
    if not _REFRESH_LOCK.acquire(blocking=False):
        return {"busy": True, "changed": False}
    try:
        pokemon_error: Exception | None = None
        try:
            result = append_missing_cards(
                index=index,
                connection=connection,
                embed_images_fn=embed_images_fn,
                model_id=model_id,
                eligible_supertypes=eligible_supertypes,
                download_image_fn=download_image_fn,
                max_cards=max_cards,
                logger=logger,
            )
        except Exception as exc:
            # Still refresh the other games; the Pokémon failure re-raises below.
            pokemon_error = exc
            result = {}
        if games:
            result["games"] = {}
            for game, game_index in games.items():
                try:
                    result["games"][game] = append_missing_cards(
                        index=game_index,
                        connection=connection,
                        embed_images_fn=embed_images_fn,
                        model_id=model_id,
                        download_image_fn=download_image_fn,
                        max_cards=max_cards,
                        logger=logger,
                        game=game,
                    )
                except Exception as exc:  # noqa: BLE001 - a failed game keeps its old index
                    _log(logger, "WARNING", f"visual_index_append failed game={game} error={exc}")
                    result["games"][game] = {"changed": False, "error": str(exc)}
                    continue
                if game not in alt_art_games:
                    continue
                try:
                    result["games"][game]["altArt"] = append_missing_alt_art(
                        index=game_index,
                        connection=connection,
                        game=game,
                        embed_images_fn=embed_images_fn,
                        model_id=model_id,
                        download_image_fn=download_image_fn,
                        max_images=DEFAULT_ALT_ART_MAX_PER_RUN if max_cards is None else min(max_cards, DEFAULT_ALT_ART_MAX_PER_RUN),
                        logger=logger,
                    )
                except Exception as exc:  # noqa: BLE001 - the base rows already landed
                    _log(logger, "WARNING", f"visual_index_alt_art failed game={game} error={exc}")
                    result["games"][game]["altArt"] = {"changed": False, "error": str(exc)}
        if pokemon_error is not None:
            raise pokemon_error
        return result
    finally:
        _REFRESH_LOCK.release()


def _replace_art_crop_rows(
    *,
    index: RawVisualIndex,
    game: str | None,
    replaced: list[tuple[int, dict[str, Any], Any]],
    embed_images_fn: EmbedImagesFn,
    backup_suffix: str,
) -> str:
    """Overwrite the art-crop rows of re-embedded index rows in place (same
    row numbers, same index version). Pokémon has no sidecar."""
    if not replaced or (game or POKEMON_GAME) == POKEMON_GAME:
        return "skipped"
    art_path = art_crop_path_for_index(index.npz_path, game)
    if not art_path.exists():
        return "missing"
    try:
        with np.load(str(art_path), allow_pickle=False) as archive:
            payload = {key: np.asarray(archive[key]) for key in archive.files}
        file_version = str(payload["index_artifact_version"].item())
        region = _sidecar_region(payload["region"])
    except Exception:  # noqa: BLE001 - a bad sidecar must not block the re-embed
        return "unreadable_left_alone"
    if file_version != str(index.artifact_version or ""):
        return "stale_left_disabled"
    position_by_row = {int(row): pos for pos, row in enumerate(payload["rows"].reshape(-1).tolist())}
    covered = [(position_by_row[row], entry, image) for row, entry, image in replaced if row in position_by_row]
    if not covered:
        return "not_covered"
    crops = [
        crop_art_region(prepare_art_reference(image, trim_margin=reference_is_tcgplayer_image(entry)), region)
        for _, entry, image in covered
    ]
    vectors = np.asarray(embed_images_fn(crops), dtype=np.float32)
    if vectors.shape != (len(crops), payload["embeddings"].shape[1]):
        raise RuntimeError(f"art-crop embed returned {vectors.shape} for {len(crops)} crops")
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    for offset, (pos, _, _) in enumerate(covered):
        payload["embeddings"][pos] = (vectors[offset] / norms[offset]).astype(payload["embeddings"].dtype)
        if "edge_maps" in payload:
            payload["edge_maps"][pos] = edge_structure_map(crops[offset]).astype(payload["edge_maps"].dtype)
    _atomic_write_art_crop(art_path, payload, backup_suffix)
    return "replaced"


def reembed_cards(
    *,
    index: RawVisualIndex,
    connection: Any,
    card_ids: Iterable[str],
    embed_images_fn: EmbedImagesFn,
    model_id: str,
    game: str | None = None,
    download_image_fn: DownloadImageFn | None = None,
    image_cache_root: Path | None = None,
    dry_run: bool = False,
    remove_from_denylist_on_success: bool = False,
    backup_suffix: str = ".pre-reembed.bak",
    logger: LogFn | None = None,
) -> dict[str, Any]:
    """Re-download, guard, and re-embed specific cards' BASE rows in place.

    Fixes rows embedded from a bad reference (e.g. a card back cached before
    Scrydex published the front), which the additions-only append never
    revisits. Row order, row count, other rows' bytes, and the manifest
    artifactVersion are unchanged (sidecars stay valid); the prior active
    files are kept under `backup_suffix`. A card whose new image fails the
    guard keeps its old row (and stays denylisted).
    """
    download = download_image_fn or _default_download_image
    index.load()
    entries = list(index.entries)
    old_count = len(entries)
    embedding_dim = int(index.matrix.shape[1])
    cache_root = image_cache_root or _default_cache_root(index)
    hashes = ReferenceImageHashes.load(cache_root)
    denylist_path = _denylist_path(index)
    learned = learned_placeholder_hashes(read_denylist(denylist_path))
    names = _card_name_lookup(connection)

    rows_by_id: dict[str, list[int]] = {}
    for position, entry in enumerate(entries):
        if not is_alt_reference_entry(entry):
            rows_by_id.setdefault(str(entry.get("providerCardId") or ""), []).append(position)

    reports: list[dict[str, Any]] = []
    accepted: list[tuple[str, dict[str, Any], Any, list[int], Path]] = []
    for cid in dict.fromkeys(str(c).strip() for c in card_ids if str(c).strip()):
        ref_path = cache_root / f"{cid}.png"
        report: dict[str, Any] = {"cardId": cid, "oldSha256": hashes.sha_for(cid), "newSha256": None}
        reports.append(report)
        rows = rows_by_id.get(cid)
        if not rows:
            report["status"] = "not_in_index"
            continue
        cursor = connection.execute("SELECT * FROM cards WHERE id = ?", (cid,))
        columns = [col[0] for col in cursor.description]
        row = cursor.fetchone()
        card = dict(zip(columns, row)) if row is not None else None
        url = _scrydex_reference_url(cid, (card or {}).get("image_url"))
        if card is None or not url:
            report["status"] = "no_catalog_image_url"
            continue
        try:
            image = download(url)
        except Exception as exc:  # noqa: BLE001
            report["status"] = "download_failed"
            report["error"] = str(exc)
            continue
        verdict = _guard_and_cache(
            card_id=cid,
            image=image,
            ref_path=ref_path,
            hashes=hashes,
            names=names,
            learned=learned,
            logger=logger,
            write=not dry_run,
        )
        if verdict is None:
            report["status"] = "unhashable_image"
            continue
        report["newSha256"] = verdict.sha256
        report["sharedWith"] = list(verdict.shared_with)
        if not verdict.accepted:
            report["status"] = "rejected"
            report["reason"] = verdict.reason
            _log_rejection(logger, "visual_index_reembed", game, verdict)
            continue
        if dry_run:
            # Later cards in this dry run must still dedupe against this one.
            hashes.record(cid, verdict.sha256)
        report["status"] = "would_replace" if dry_run else "replaced"
        report["rows"] = rows
        accepted.append((cid, card, image, rows, ref_path))

    summary: dict[str, Any] = {
        "dryRun": dry_run,
        "game": game or POKEMON_GAME,
        "cards": reports,
        "replaced": 0,
        "entryCount": old_count,
        "denylistRemoved": [],
    }
    if dry_run or not accepted:
        if not dry_run:
            hashes.save()
        return summary

    vectors = np.asarray(embed_images_fn([image for _, _, image, _, _ in accepted]), dtype=np.float32)
    if vectors.ndim != 2 or vectors.shape != (len(accepted), embedding_dim):
        raise RuntimeError(f"embed returned {vectors.shape} for {len(accepted)} images (dim {embedding_dim}); aborting")

    # Raw on-disk rows (adapter-projected, unnormalized) — same space as the append.
    matrix = np.asarray(np.load(index.npz_path)["embeddings"], dtype=np.float32).copy()
    if matrix.shape[0] != old_count:
        raise RuntimeError(f"active npz/manifest mismatch ({matrix.shape[0]} rows vs {old_count} entries); aborting")
    new_entries = [dict(entry) for entry in entries]
    stamp = _utc_now()
    replaced_rows: list[tuple[int, dict[str, Any], Any]] = []
    for offset, (cid, card, image, rows, ref_path) in enumerate(accepted):
        for position in rows:
            matrix[position] = vectors[offset]
            entry = new_entries[position]
            entry["imageUrl"] = _scrydex_reference_url(cid, card.get("image_url"))
            entry["referenceImagePath"] = str(ref_path)
            entry["embeddingModel"] = model_id
            entry["reembeddedAt"] = stamp
            replaced_rows.append((position, entry, image))

    _atomic_publish(
        index,
        matrix,
        new_entries,
        {"lastReembedAt": stamp, "lastReembedCardIds": [cid for cid, *_ in accepted]},
        backup_suffix=backup_suffix,
    )
    new_count = index.reload()
    if new_count != old_count:
        raise RuntimeError(f"re-embed changed the entry count {old_count} -> {new_count}; restore {backup_suffix}")
    try:
        summary["artCrop"] = _replace_art_crop_rows(
            index=index, game=game, replaced=replaced_rows, embed_images_fn=embed_images_fn, backup_suffix=backup_suffix
        )
    except Exception as exc:  # noqa: BLE001 - the index rows already landed
        summary["artCrop"] = "replace_failed"
        _log(logger, "WARNING", f"visual_index_reembed art-crop failed game={game} error={exc}")
    hashes.save()
    if remove_from_denylist_on_success:
        summary["denylistRemoved"] = remove_from_denylist(denylist_path, [cid for cid, *_ in accepted])
        index.reload_denylist()
    summary["replaced"] = len(accepted)
    summary["entryCount"] = new_count
    _log(
        logger,
        "INFO",
        f"visual_index_reembed game={game or POKEMON_GAME} replaced={len(accepted)} "
        f"ids={','.join(cid for cid, *_ in accepted)} entryCount={new_count}",
    )
    return summary
