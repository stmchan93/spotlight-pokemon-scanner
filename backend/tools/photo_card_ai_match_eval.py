"""Offline: AI boxes + names, our raw visual matcher for the printing.

Reads the saved answers of chat_photo_reader_eval.py (no model calls), cuts every AI
box out of the photo, runs the real RawVisualMatcher on it and compares ways to pick
the card: scanner alone, scanner limited to cards with the AI's name, and a three-way
outcome (confirmed / ask / unreadable). Also runs today's OpenCV finder as the baseline,
and "calibrate" measures how far to trust the printing on labelled scans shrunk to the
size a card has in a many-card photo.

  P=backend/tools/photo_card_ai_match_eval.py
  A="--index-npz I.npz --index-manifest M.json --pool-npz P.npz --pool-manifest P.json"
  backend/.venv/bin/python $P check --check-images CATALOG_IMAGES $A --out check.json
  backend/.venv/bin/python $P match --results R.json --photos DIR $A --out features.json
  backend/.venv/bin/python $P calibrate --holdout DIR --tags T.tsv $A --out calibration.json

The index must be built with the active adapter; "check" matches catalog images to
themselves and fails when it is not. Writes only to --out.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from photo_card_detector import CARD_ASPECT, find_photo_cards, normalized_box, warp_card  # noqa: E402
from photo_card_choice import NameLookup, species_key  # noqa: E402, F401
from photo_card_reader import box_quad, cut  # noqa: E402

# Production's matcher settings (backend/.env.production, 2026-12-25).
PRODUCTION_ENV = {
    "SPOTLIGHT_VISUAL_MODEL_ID": "google/siglip2-base-patch16-384",
    "SPOTLIGHT_VISUAL_USER_PHOTO_RERANK_THRESHOLD": "0.50",
    "SPOTLIGHT_VISUAL_USER_PHOTO_RERANK_ALPHA": "0.10",
}
INFERRED_MIN_SCORE = 0.55  # PHOTO_INFERRED_MIN_SCORE in server.py
CROP_MARGIN = 0.03
REFINE_MARGIN = 0.12
KEEP = 10

def card_names(card: dict[str, Any]) -> list[str]:
    return [str(card[key]) for key in ("name", "name_english") if card.get(key)]


# --- crops -------------------------------------------------------------------------


def orientations(box: list[float], width: int, height: int) -> tuple[int, ...]:
    """Quarter turns to try. A near-square box is a tilted or half-hidden card: try all four."""
    aspect = (box[2] - box[0]) * width / max((box[3] - box[1]) * height, 1e-6)
    if 0.85 < aspect < 1.18:
        return (0, 1, 2, 3)
    return (0, 2) if aspect <= 0.85 else (1, 3)


def slab_card_box(box: list[float]) -> list[float]:
    """Where the card sits inside a grading case (label on top)."""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    return [x0 + 0.09 * w, y0 + 0.27 * h, x1 - 0.09 * w, y1 - 0.045 * h]


def refine_quad(rgb: np.ndarray, box: list[float]) -> np.ndarray | None:
    """The card's own edge near the AI box: the card-shaped contour that fits best."""
    height, width = rgb.shape[:2]
    outer = box_quad(box, width, height, REFINE_MARGIN)
    x0, y0 = outer[0].astype(int)
    x1, y1 = np.ceil(outer[2]).astype(int)
    crop = rgb[y0:y1, x0:x1]
    if min(crop.shape[:2]) < 12:
        return None
    scale = 400 / max(crop.shape[:2])
    small = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    gray = cv2.bilateralFilter(cv2.cvtColor(small, cv2.COLOR_RGB2GRAY), 7, 50, 50)
    box_area = (box[2] - box[0]) * width * (box[3] - box[1]) * height * scale * scale
    best: tuple[float, np.ndarray] | None = None
    for low, high in ((20, 60), (40, 120), (80, 200)):
        edges = cv2.dilate(cv2.Canny(gray, low, high), np.ones((3, 3), np.uint8), iterations=1)
        for contour in cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)[0]:
            rect = cv2.minAreaRect(contour)
            rect_w, rect_h = rect[1]
            area = rect_w * rect_h
            if area < 0.6 * box_area or area > 1.2 * box_area:
                continue
            fill = cv2.contourArea(contour) / area
            off_shape = abs(min(rect_w, rect_h) / max(rect_w, rect_h) - CARD_ASPECT)
            if fill < 0.8 or off_shape > 0.07:
                continue
            score = fill - 3 * off_shape
            if best is None or score > best[0]:
                best = (score, cv2.boxPoints(rect))
    if best is None:
        return None
    points = best[1] / scale + np.array([x0, y0])
    sums, diffs = points.sum(1), np.diff(points, axis=1).ravel()
    order = [int(np.argmin(sums)), int(np.argmin(diffs)), int(np.argmax(sums)), int(np.argmax(diffs))]
    return points[order].astype(np.float32) if len(set(order)) == 4 else None


def card_crops(rgb: np.ndarray, card: dict[str, Any]) -> list[tuple[str, int, np.ndarray]]:
    height, width = rgb.shape[:2]
    box = card["box"]
    if (box[2] - box[0]) * width < 8 or (box[3] - box[1]) * height < 8:
        return []
    turns = orientations(box, width, height)
    quads = {"tight": box_quad(box, width, height, 0.0), "margin": box_quad(box, width, height, CROP_MARGIN)}
    refined = refine_quad(rgb, box)
    if refined is not None:
        quads["refined"] = refined
    if card.get("graded_slab"):
        quads["slab"] = box_quad(slab_card_box(box), width, height, 0.0)
    return [(kind, turn, cut(rgb, quad, turn)) for kind, quad in quads.items() for turn in turns]


# --- choosing ----------------------------------------------------------------------


@dataclass(frozen=True)
class Thresholds:
    min_score: float  # the picked card must look at least this much like the photo
    min_margin: float  # and beat the next printing with that name by this much
    unreadable_score: float  # under this the scanner's own pick is worth nothing
    min_card_width: float = 0.0  # smaller cards are never confirmed
    min_ai_confidence: float = 0.0  # a less sure name needs the scanner's support


def best_variant(variants: list[dict[str, Any]], key: str) -> dict[str, Any] | None:
    """The crop whose best card scores highest, as the app does for a sideways card."""
    usable = [variant for variant in variants if variant.get(key)]
    return max(usable, key=lambda variant: variant[key][0][1], default=None)


def margin(rows: list[list[Any]]) -> float:
    return rows[0][1] - rows[1][1] if len(rows) > 1 else 1.0


def decide(
    variants: list[dict[str, Any]],
    names_known: set[str],
    thresholds: Thresholds,
    *,
    ai_confidence: float = 1.0,
    card_width: float = 1e9,
) -> dict[str, Any]:
    """confirmed: the scanner on its own picked a card with the AI's name, clearly ahead of
    every other printing. ask: something to show, not sure. unreadable: neither knows.
    names_known = ids of the catalog cards that carry the AI's name; card_width in photo pixels."""
    free = best_variant(variants, "top")
    if free is None:
        return {"outcome": "unreadable", "card_id": None, "reason": "no_crop"}
    top_id, top_score = free["top"][0]
    named = best_variant(variants, "named")
    if named is None:
        if top_score < thresholds.unreadable_score:
            return {"outcome": "unreadable", "card_id": None, "reason": "name_not_in_catalog"}
        return {"outcome": "ask", "card_id": top_id, "reason": "name_not_in_catalog"}
    named_id = named["named"][0][0]
    if top_id not in names_known:
        # The scanner is blind on small cards while the AI still reads the name, so a weak
        # scanner alone is no reason to give up; an unsure AI on top of it is.
        if top_score < thresholds.unreadable_score and ai_confidence < thresholds.min_ai_confidence:
            return {"outcome": "unreadable", "card_id": None, "reason": "both_weak"}
        return {"outcome": "ask", "card_id": named_id, "reason": "disagree"}
    if top_score < thresholds.min_score or card_width < thresholds.min_card_width:
        return {"outcome": "ask", "card_id": named_id, "reason": "low_score"}
    if named_id != top_id or margin(named["named"]) < thresholds.min_margin:
        return {"outcome": "ask", "card_id": named_id, "reason": "printing_close"}
    return {"outcome": "confirmed", "card_id": named_id, "reason": "agree"}


# --- the matcher --------------------------------------------------------------------


class Scanner:
    def __init__(self, args: argparse.Namespace) -> None:
        os.environ.update(PRODUCTION_ENV)
        os.environ["SPOTLIGHT_VISUAL_ENCODER_BACKEND"] = args.encoder
        from raw_visual_matcher import RawVisualMatcher  # noqa: PLC0415

        self.matcher = RawVisualMatcher(
            repo_root=REPO_ROOT,
            index_npz_path=args.index_npz,
            index_manifest_path=args.index_manifest,
            user_photo_rerank_npz_path=args.pool_npz,
            user_photo_rerank_manifest_path=args.pool_manifest,
        )
        self.matcher._ensure_runtime()
        self.entries = self.matcher.index.entries
        self.names = NameLookup.build(self.entries)
        self.row_by_id: dict[str, int] = {}
        for row, entry in enumerate(self.entries):
            self.row_by_id.setdefault(str(entry["providerCardId"]), row)

    def embed(self, images: list[np.ndarray]) -> list[Any]:
        from PIL import Image  # noqa: PLC0415

        payloads = []
        for image in images:
            out = io.BytesIO()
            Image.fromarray(image).save(out, format="JPEG", quality=85)  # what the server stores
            payloads.append({"image": {"jpegBase64": base64.b64encode(out.getvalue()).decode("ascii")}})
        return self.matcher.prepare_queries_batch(payloads)[0]

    def top(self, prepared: Any, language: str | None = None) -> list[list[Any]]:
        payload = {"cardLanguage": language} if language else {}
        matches, _ = self.matcher.match_payload(payload, top_k=30, prepared=prepared)
        return self._compact(matches)

    def among(self, prepared: Any, rows: list[int], language: str | None = None) -> list[list[Any]]:
        """The scanner's own score, but only for these rows."""
        from raw_visual_index import RawVisualSearchMatch  # noqa: PLC0415

        denied = self.matcher.index.denylist_ids
        rows = [row for row in rows if str(self.entries[row]["providerCardId"]) not in denied]
        if not rows:
            return []
        query = prepared.base_embedding
        scores = np.sum(self.matcher.index.matrix[rows] * query[None, :], axis=1, dtype=np.float64)
        matches = [RawVisualSearchMatch(row, float(score), self.entries[row]) for row, score in zip(rows, scores)]
        confidence = 0.99
        if language is None:
            language, confidence = self.matcher._predict_language(query)
        matches = self.matcher._apply_language_adjustments(
            matches,
            preferred_language=language,
            preferred_language_confidence=float(confidence or 0.0),
            apply_language_bias=language is not None and float(confidence or 0.0) >= 0.65,
            variant_name="base",
            variant_inset_ratio=0.0,
            alt_reference_penalty=self.matcher.alt_reference_penalty,
            language_bonus=self.matcher.language_bonus,
            language_penalty=self.matcher.language_penalty,
        )
        matches = self.matcher._merge_variant_matches([matches], top_k=50)
        matches, _ = self.matcher._apply_user_photo_rerank(matches, query_embedding=query, top_k=30)
        return self._compact(matches)

    @staticmethod
    def _compact(matches: list[Any]) -> list[list[Any]]:
        return [[str(match.entry["providerCardId"]), round(match.similarity, 4)] for match in matches[:KEEP]]

    def check(self, folder: Path) -> dict[str, Any]:
        """Catalog images (<card id>.<ext>) must find themselves with a score near 1."""
        from PIL import Image  # noqa: PLC0415

        rows = []
        for path in sorted(folder.iterdir()):
            if path.stem not in self.row_by_id:
                continue
            prepared = self.embed([np.asarray(Image.open(path).convert("RGB"))])[0]
            own = float(self.matcher.index.matrix[self.row_by_id[path.stem]] @ prepared.base_embedding)
            rows.append({"id": path.stem, "own": round(own, 4), "top": self.top(prepared)[0]})
        right = sum(row["top"][0] == row["id"] for row in rows)
        mean = float(np.mean([row["own"] for row in rows])) if rows else 0.0
        return {"checked": len(rows), "right": right, "mean_own_similarity": round(mean, 4), "rows": rows}


# --- commands ------------------------------------------------------------------------


def match_card(scanner: Scanner, rgb: np.ndarray, card: dict[str, Any]) -> dict[str, Any]:
    crops = card_crops(rgb, card)
    language = card.get("language") if card.get("language") in ("English", "Japanese") else None
    exact, species = scanner.names.rows(card_names(card))
    variants = []
    for (kind, turns, _), prepared in zip(crops, scanner.embed([crop for *_, crop in crops]) if crops else []):
        variants.append(
            {
                "crop": kind,
                "turns": turns,
                "top": scanner.top(prepared),
                "named": scanner.among(prepared, exact),
                "named_language": scanner.among(prepared, exact, language),
                "species": scanner.among(prepared, species),
            }
        )
    known = sorted({str(scanner.entries[row]["providerCardId"]) for row in exact})
    return {**card, "names_known": known, "species_rows": len(species), "variants": variants}


def baseline_cards(scanner: Scanner, rgb: np.ndarray) -> tuple[list[dict[str, Any]], float]:
    """Today: OpenCV boxes, one crop (two when sideways), the best score wins, weak
    inferred and sideways boxes dropped."""
    started = time.perf_counter()
    found = find_photo_cards(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
    seconds = time.perf_counter() - started
    out = []
    for card in found:
        flips = (False, True) if card.sideways and not card.inferred else (False,)
        tops = [scanner.top(item) for item in scanner.embed([warp_card(rgb, card.quad, flip=flip) for flip in flips])]
        top = max(tops, key=lambda rows: rows[0][1])
        out.append(
            {
                "box": normalized_box(card.quad, *rgb.shape[:2]),
                "inferred": card.inferred,
                "sideways": card.sideways,
                "crops": len(flips),
                "top": top,
                "dropped": (card.inferred or card.sideways) and top[0][1] < INFERRED_MIN_SCORE,
            }
        )
    return out, seconds


def run_match(scanner: Scanner, args: argparse.Namespace) -> dict[str, Any]:
    from PIL import Image  # noqa: PLC0415

    skip = set(args.skip.split(","))
    photos = []
    for photo in json.loads(args.results.read_text())["photos"]:
        if photo["photo"] in skip:
            continue
        rgb = np.asarray(Image.open(args.photos / photo["photo"]).convert("RGB"))
        baseline, finder_seconds = baseline_cards(scanner, rgb)
        models = {}
        for model, answer in photo["models"].items():
            models[model] = {
                "seconds": answer.get("seconds"),
                "usd": answer.get("usd"),
                "cards": [match_card(scanner, rgb, card) for card in answer.get("cards", [])],
            }
        photos.append(
            {"photo": photo["photo"], "baseline": baseline, "finder_seconds": finder_seconds, "models": models}
        )
        print(photo["photo"], len(baseline), [len(model["cards"]) for model in models.values()], flush=True)
    return {"photos": photos}


def shrink(rgb: np.ndarray, card_width: int) -> np.ndarray:
    """What a card looks like when it is card_width pixels wide in a saved photo."""
    height = round(rgb.shape[0] * card_width / rgb.shape[1])
    small = cv2.resize(rgb, (card_width, height), interpolation=cv2.INTER_AREA)
    _, data = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 75])
    return cv2.resize(cv2.imdecode(data, cv2.IMREAD_COLOR), (630, 880), interpolation=cv2.INTER_LINEAR)


def run_calibrate(scanner: Scanner, args: argparse.Namespace) -> dict[str, Any]:
    """Labelled user scans at several card widths; the true name stands in for the AI's."""
    lines = [line.split("\t") for line in args.tags.read_text().splitlines()]
    rows = [dict(zip(lines[0], line)) for line in lines[1:]]
    rows = [row for row in rows if row["game"] == "pokemon" and row["truth_card_id"] in scanner.row_by_id]
    out: dict[str, list[dict[str, Any]]] = {}
    for width in args.widths.split(","):
        out[width] = []
        for start in range(0, len(rows), 32):
            chunk = rows[start : start + 32]
            images = [
                shrink(cv2.imread(str(args.holdout / row["fixture"] / "runtime_normalized.jpg"))[:, :, ::-1], int(width))
                for row in chunk
            ]
            for row, prepared in zip(chunk, scanner.embed(images)):
                truth = row["truth_card_id"]
                entry = scanner.entries[scanner.row_by_id[truth]]
                exact, _ = scanner.names.rows([str(entry["name"])])
                out[width].append(
                    {
                        "fixture": row["fixture"],
                        "truth": truth,
                        "tag": row["tag"],
                        "names_known": sorted({str(scanner.entries[item]["providerCardId"]) for item in exact}),
                        "variants": [
                            {
                                "top": scanner.top(prepared),
                                "named": scanner.among(prepared, exact),
                                "named_language": scanner.among(prepared, exact, entry.get("language")),
                            }
                        ],
                    }
                )
        print("width", width, len(out[width]), flush=True)
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("check", "match", "calibrate"))
    for name in ("index-npz", "index-manifest", "pool-npz", "pool-manifest", "out"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    for name in ("results", "photos", "holdout", "tags", "check-images"):
        parser.add_argument(f"--{name}", type=Path)
    parser.add_argument("--widths", default="60,90,130,250")
    parser.add_argument("--skip", default="", help="photo file names to leave out, comma separated")
    parser.add_argument("--encoder", choices=("torch", "onnx"), default="torch")
    args = parser.parse_args()
    scanner = Scanner(args)
    if args.command == "check":
        data = scanner.check(args.check_images)
        args.out.write_text(json.dumps(data))
        if not data["checked"] or data["right"] < 0.8 * data["checked"] or data["mean_own_similarity"] < 0.95:
            raise SystemExit(f"The index does not match the adapter: {data}")
        return
    data = run_match(scanner, args) if args.command == "match" else run_calibrate(scanner, args)
    args.out.write_text(json.dumps(data))


if __name__ == "__main__":
    main()
