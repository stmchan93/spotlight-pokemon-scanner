"""Find every card in a full photo (a screenshot, a Marketplace listing, a binder
page) and cut each one out as a scanner-sized crop. No ML: OpenCV edges and
rectangles with a card's shape, then two layout rules.

1. Size consistency: cards in one photo are about the same size, so the
   typical card area is the one most candidates agree on. Inner art windows,
   sleeve edges and multi-card blobs fall outside it. Of overlapping boxes the
   OUTER one (the card edge) wins.
2. Grid completion: rows and columns from the cards that were found, extended
   up to three cells past the edges, give the cells that should hold a card.
   Those cells are "inferred": the matcher verifies them (a weak top match
   means the cell is empty, see PHOTO_INFERRED_MIN_SCORE in server.py).

Measured 2026-12-06 on 10 real screenshots (~133 cards): 87 found, 82 named
right. Misses are tilted piles, rainbow foils under glare and shingled vintage.
"""
from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

CARD_W, CARD_H = 630, 880
CARD_ASPECT = CARD_W / CARD_H
DETECT_LONG_SIDE = 1400
# Cap on cards per photo: each costs one matcher call.
MAX_PHOTO_CARDS = 30


@dataclass(frozen=True)
class PhotoCard:
    quad: np.ndarray  # 4x2 float32, original pixels, tl/tr/br/bl
    inferred: bool  # from grid completion, not from a visible edge
    sideways: bool  # the card lies landscape in the photo


def _order(points: np.ndarray) -> np.ndarray:
    sums, diffs = points.sum(1), np.diff(points, axis=1).ravel()
    return np.array(
        [points[np.argmin(sums)], points[np.argmin(diffs)], points[np.argmax(sums)], points[np.argmax(diffs)]],
        dtype=np.float32,
    )


def _edge_cards(bgr: np.ndarray) -> list[np.ndarray]:
    height, width = bgr.shape[:2]
    scale = DETECT_LONG_SIDE / max(height, width)
    small = cv2.resize(bgr, (int(width * scale), int(height * scale)), interpolation=cv2.INTER_AREA)
    gray = cv2.bilateralFilter(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), 7, 50, 50)
    image_area = small.shape[0] * small.shape[1]
    candidates: list[tuple[float, np.ndarray]] = []
    for low, high in ((30, 90), (50, 150), (80, 200)):
        edges = cv2.dilate(cv2.Canny(gray, low, high), np.ones((3, 3), np.uint8), iterations=2)
        contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        for contour in contours:
            area = cv2.contourArea(contour)
            if area < image_area * 0.006 or area > image_area * 0.6:
                continue
            rect = cv2.minAreaRect(contour)
            rect_w, rect_h = rect[1]
            if rect_w == 0 or rect_h == 0:
                continue
            aspect = min(rect_w, rect_h) / max(rect_w, rect_h)
            if abs(aspect - CARD_ASPECT) > 0.09 or area / (rect_w * rect_h) < 0.80:
                continue
            candidates.append((rect_w * rect_h / (scale * scale), _order(cv2.boxPoints(rect) / scale)))
    if not candidates:
        return []
    # Rule 1: the card size most candidates agree on (+-30%), then keep near it.
    areas = np.array([area for area, _ in candidates])
    support = [(np.abs(np.log(areas / area)) < 0.26).sum() for area in areas]
    mode = areas[int(np.argmax(support))]
    card_area = float(np.median(areas[np.abs(np.log(areas / mode)) < 0.26]))
    candidates = [(a, q) for a, q in candidates if 0.55 * card_area <= a <= 1.8 * card_area]
    candidates.sort(key=lambda item: -item[0])
    kept: list[tuple[float, np.ndarray]] = []
    for area, quad in candidates:
        if any(
            cv2.intersectConvexConvex(quad, other)[0] > 0.4 * min(area, other_area)
            for other_area, other in kept
        ):
            continue
        kept.append((area, quad))
    return [quad for _, quad in kept]


def _clusters(values: np.ndarray, gap: float) -> list[float]:
    ordered = np.sort(values)
    groups = [[ordered[0]]]
    for value in ordered[1:]:
        if value - groups[-1][-1] < gap:
            groups[-1].append(value)
        else:
            groups.append([value])
    return [float(np.mean(group)) for group in groups]


def _extend(centers: list[float], size: float, limit: float) -> list[float]:
    pitch = float(np.median(np.diff(centers))) if len(centers) > 1 else size * 1.06
    pitch = min(max(pitch, size * 0.95), size * 1.5)
    out = list(centers)
    for direction in (-1, 1):
        center = centers[0] if direction < 0 else centers[-1]
        for _ in range(3):
            center += direction * pitch
            if (min(center + size / 2, limit) - max(center - size / 2, 0)) / size < 0.7:
                break
            out.append(center)
    return sorted(out)


def _grid_cells(quads: list[np.ndarray], height: int, width: int) -> list[np.ndarray]:
    """Rule 2: empty cells of the row x column layout the found cards imply."""
    if len(quads) < 3:
        return []
    centers = np.array([quad.mean(0) for quad in quads])
    card_w = float(np.median([np.ptp(quad[:, 0]) for quad in quads]))
    card_h = float(np.median([np.ptp(quad[:, 1]) for quad in quads]))
    columns = _clusters(centers[:, 0], card_w * 0.5)
    rows = _clusters(centers[:, 1], card_h * 0.5)
    if len(columns) < 2 and len(rows) < 2:
        return []
    columns, rows = _extend(columns, card_w, width), _extend(rows, card_h, height)
    cells = []
    for cy in rows:
        for cx in columns:
            if np.any((np.abs(centers[:, 0] - cx) < card_w * 0.5) & (np.abs(centers[:, 1] - cy) < card_h * 0.5)):
                continue
            x0, y0, x1, y1 = cx - card_w / 2, cy - card_h / 2, cx + card_w / 2, cy + card_h / 2
            if (min(x1, width) - max(x0, 0)) / card_w < 0.7 or (min(y1, height) - max(y0, 0)) / card_h < 0.7:
                continue
            x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, width - 1), min(y1, height - 1)
            cells.append(np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], dtype=np.float32))
    return cells


def _is_sideways(quad: np.ndarray) -> bool:
    tl, tr, _, bl = quad
    return float(np.linalg.norm(tr - tl)) > float(np.linalg.norm(bl - tl))


def find_photo_cards(bgr: np.ndarray, *, limit: int = MAX_PHOTO_CARDS) -> list[PhotoCard]:
    """Cards in reading order (top to bottom, then left to right), at most `limit`."""
    height, width = bgr.shape[:2]
    found = _edge_cards(bgr)
    cards = [PhotoCard(quad, False, _is_sideways(quad)) for quad in found]
    cards += [PhotoCard(quad, True, _is_sideways(quad)) for quad in _grid_cells(found, height, width)]
    if cards:
        row_height = float(np.median([np.ptp(card.quad[:, 1]) for card in cards])) * 0.5
        cards.sort(key=lambda card: (round(float(card.quad[:, 1].mean()) / row_height), float(card.quad[:, 0].mean())))
    # Edge-found cards outrank inferred ones when the cap bites.
    if len(cards) > limit:
        keep = {id(card) for card in sorted(cards, key=lambda card: card.inferred)[:limit]}
        cards = [card for card in cards if id(card) in keep]
    return cards


def warp_card(rgb: np.ndarray, quad: np.ndarray, *, flip: bool = False) -> np.ndarray:
    """The card cut out to CARD_W x CARD_H, turned portrait; flip = also 180 degrees."""
    tl, tr, br, bl = quad
    source = quad if np.linalg.norm(bl - tl) >= np.linalg.norm(tr - tl) else np.array([tr, br, bl, tl], dtype=np.float32)
    target = np.array([[0, 0], [CARD_W - 1, 0], [CARD_W - 1, CARD_H - 1], [0, CARD_H - 1]], dtype=np.float32)
    out = cv2.warpPerspective(rgb, cv2.getPerspectiveTransform(source, target), (CARD_W, CARD_H))
    return cv2.rotate(out, cv2.ROTATE_180) if flip else out


def normalized_box(quad: np.ndarray, height: int, width: int) -> list[float]:
    """[x0, y0, x1, y1] in 0..1 of the photo."""
    return [
        round(float(quad[:, 0].min()) / width, 4),
        round(float(quad[:, 1].min()) / height, 4),
        round(float(quad[:, 0].max()) / width, 4),
        round(float(quad[:, 1].max()) / height, 4),
    ]
