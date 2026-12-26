"""Compare Claude models at reading every trading card in a full photo.

Each photo goes once to each model, and once through the current OpenCV finder
(photo_card_detector.find_photo_cards) as the baseline. Reads are looked up in a
local catalog DB when there is one, and scored when labels exist.

Makes REAL Anthropic calls unless --dry-run (needs ANTHROPIC_API_KEY, read from the
environment or backend/.env).

  backend/.venv/bin/python backend/tools/chat_photo_reader_eval.py \\
      --photos ~/chat-photos --out ~/chat-photo-eval --dry-run
  (then the same without --dry-run)

--production sends each photo through the server's own reader (photo_card_reader.py: its
prompt, low effort, streaming, time limit) to measure what users would get:

  ... --production --models claude-sonnet-5-6 --timeout-seconds 12 --max-usd 2

Optional labels: <photos>/labels.json
  {"shot1.png": [{"name": "Magikarp", "number": "203/193", "set": "Paldea Evolved"}]}

Writes results.json and report.md. Neither ever holds image data or keys.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any, Callable
from urllib.error import HTTPError

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from anthropic_adapter import (  # noqa: E402  (importing it also turns on HEIC support)
    AnthropicResponseError,
    anthropic_api_key,
    anthropic_messages_request,
)
import photo_card_reader  # noqa: E402
from photo_card_choice import normalize_name, same_number  # noqa: E402
from photo_card_reader import (  # noqa: E402
    MAX_EDGE,  # noqa: F401 - part of this tool's own API
    MAX_IMAGE_TOKENS,  # noqa: F401
    PRICES,
    cost_usd,
    fitted_size,
    image_tokens,
)

DEFAULT_MODELS = "claude-sonnet-5-6,claude-opus-5-6"
# Thinking counts toward this too.
MAX_OUTPUT_TOKENS = 16000
# Guesses for the estimate only; real usage is what gets reported.
PROMPT_TOKENS_GUESS = 1800
OUTPUT_TOKENS_GUESS = 3000
REQUEST_TIMEOUT_SECONDS = 300
# anthropic_messages_request tries this many times, and a timed-out try may still be billed.
REQUEST_ATTEMPTS = 3

PHOTO_SUFFIXES = {".jpg", ".jpeg", ".png", ".heic"}
DEFAULT_CATALOG = BACKEND_ROOT / "data" / "spotlight_scanner.sqlite"
GAMES = ("pokemon", "onepiece", "lorcana", "gundam", "riftbound", "other")

_NULLABLE_TEXT = {"type": ["string", "null"]}
_CARD_PROPERTIES: dict[str, Any] = {
    "name": {"type": "string", "description": "Name exactly as printed on the card"},
    "name_english": {
        "anyOf": [{"type": "string"}, {"type": "null"}],
        "description": "Official English name when the printed name is not English, else null",
    },
    "number": {**_NULLABLE_TEXT, "description": "Collector number as printed, e.g. 063/193 or OP05-074"},
    "set": {**_NULLABLE_TEXT, "description": "Set name or code, only if readable"},
    "game": {"type": "string", "enum": list(GAMES)},
    "language": {"type": "string", "description": "Language of the card, e.g. English"},
    "graded_slab": {"type": "boolean", "description": "True in a grading company's case, false when raw"},
    "box": {
        "type": "object",
        "description": "Outer edge of the card in pixels",
        "properties": {key: {"type": "integer"} for key in ("x0", "y0", "x1", "y1")},
        "required": ["x0", "y0", "x1", "y1"],
        "additionalProperties": False,
    },
    "confidence": {"type": "number", "description": "0 to 1, that name and number are right"},
    "partly_hidden": {"type": "boolean"},
}
RESPONSE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "cards": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": _CARD_PROPERTIES,
                "required": list(_CARD_PROPERTIES),
                "additionalProperties": False,
            },
        }
    },
    "required": ["cards"],
    "additionalProperties": False,
}


def reader_prompt(width: int, height: int) -> str:
    # Pixels, not 0..1: the docs say Claude does poorly with normalized coordinates.
    return (
        "List every trading card in this photo. It may be a phone screenshot, a marketplace "
        "listing, a binder page or a pile of cards.\n"
        "- List each separate physical card once, including sideways, upside-down, small and partly "
        "hidden ones. Two copies of a card are two entries.\n"
        "- A card's artwork window, a grading label or a button on the screen is part of something "
        "else, never a card of its own.\n"
        "- Copy the name and collector number as printed. If you cannot read the number, give null. "
        "Never guess a number or work it out from memory. The same goes for the set.\n"
        f"- The image is {width}x{height} pixels. Give each box as the card's outer edge in pixel "
        "coordinates, x0,y0 top left and x1,y1 bottom right.\n"
        "- If there are no cards, return an empty list."
    )


# --- image size and cost -------------------------------------------------------


def estimate_usd(model: str, width: int, height: int) -> float:
    tokens = image_tokens(*fitted_size(width, height)) + PROMPT_TOKENS_GUESS
    return cost_usd(model, tokens, OUTPUT_TOKENS_GUESS)


def worst_case_usd(model: str, width: int, height: int) -> float:
    """What one call could cost at most: the full output limit, input guess doubled."""
    tokens = image_tokens(*fitted_size(width, height)) + 2 * PROMPT_TOKENS_GUESS
    return cost_usd(model, tokens, MAX_OUTPUT_TOKENS)


class Budget:
    def __init__(self, limit_usd: float) -> None:
        self.limit_usd = limit_usd
        self.spent_usd = 0.0

    def allows(self, worst_case: float) -> bool:
        return self.spent_usd + worst_case <= self.limit_usd

    def add(self, amount: float) -> None:
        self.spent_usd += amount


# --- photos and labels -----------------------------------------------------------


def list_photos(folder: Path) -> list[Path]:
    return sorted(
        path for path in folder.iterdir() if path.is_file() and path.suffix.lower() in PHOTO_SUFFIXES
    )


def open_photo(path: Path) -> Any:
    from PIL import Image, ImageOps  # noqa: PLC0415

    with Image.open(path) as image:
        return ImageOps.exif_transpose(image).convert("RGB")


def load_labels(folder: Path) -> dict[str, list[dict[str, Any]]]:
    path = folder / "labels.json"
    if not path.exists():
        return {}
    labels = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(labels, dict) or not all(isinstance(cards, list) for cards in labels.values()):
        raise SystemExit("labels.json must map each file name to a list of cards")
    return labels


# --- one model call ----------------------------------------------------------------


def build_request(model: str, jpeg: bytes, width: int, height: int, effort: str) -> dict[str, Any]:
    return {
        "model": model,
        "max_tokens": MAX_OUTPUT_TOKENS,
        "output_config": {
            "effort": effort,
            "format": {"type": "json_schema", "schema": RESPONSE_SCHEMA},
        },
        "messages": [
            {
                "role": "user",
                "content": [
                    {
                        "type": "image",
                        "source": {
                            "type": "base64",
                            "media_type": "image/jpeg",
                            "data": base64.b64encode(jpeg).decode("ascii"),
                        },
                    },
                    {"type": "text", "text": reader_prompt(width, height)},
                ],
            }
        ],
    }


def usage_tokens(response: dict[str, Any]) -> tuple[int, int]:
    usage = response.get("usage") or {}
    tokens_in = sum(
        int(usage.get(key) or 0)
        for key in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
    )
    return tokens_in, int(usage.get("output_tokens") or 0)


def parse_cards(response: dict[str, Any], width: int, height: int) -> list[dict[str, Any]]:
    """The cards from one response, boxes turned into 0..1 of the image."""
    stop_reason = response.get("stop_reason")
    if stop_reason != "end_turn":
        raise AnthropicResponseError(f"stopped with {stop_reason}")
    text = "".join(
        str(block.get("text") or "")
        for block in response.get("content") or []
        if isinstance(block, dict) and block.get("type") == "text"
    )
    try:
        cards = json.loads(text)["cards"]
        out = []
        for card in cards:
            box = card["box"]
            scaled = (box["x0"] / width, box["y0"] / height, box["x1"] / width, box["y1"] / height)
            out.append(
                {
                    **{key: card[key] for key in _CARD_PROPERTIES if key != "box"},
                    # Claude 5.5 models may change an enum value's capitals.
                    "game": str(card["game"]).lower(),
                    "box": [round(min(1.0, max(0.0, value)), 4) for value in scaled],
                }
            )
        return out
    except (KeyError, TypeError, ValueError) as error:
        raise AnthropicResponseError("the answer did not follow the schema") from error


def safe_error(error: Exception) -> str:
    text = f"{type(error).__name__}: {error}"
    detail = getattr(error, "anthropic_error_detail", None)
    if detail:
        text += f" {detail}"
    key = anthropic_api_key()
    return (text.replace(key, "[key]") if key else text)[:400]


# --- scoring -------------------------------------------------------------------------


def read_names(card: dict[str, Any]) -> set[str]:
    return {name for name in (normalize_name(card.get("name")), normalize_name(card.get("name_english"))) if name}


def score_cards(read: list[dict[str, Any]], labels: list[dict[str, Any]]) -> dict[str, int]:
    """right = name and number (name alone when the label has no number);
    name_only = right name, wrong or missing number; missed = no read has that name;
    extra = reads left over. Each read is used once."""
    open_reads = list(read)
    left: list[dict[str, Any]] = []
    right = name_only = 0
    for label in labels:
        match = next(
            (
                card
                for card in open_reads
                if normalize_name(label.get("name")) in read_names(card)
                and (not label.get("number") or same_number(label["number"], card.get("number")))
            ),
            None,
        )
        if match is None:
            left.append(label)
        else:
            right += 1
            open_reads.remove(match)
    missed = 0
    for label in left:
        match = next((card for card in open_reads if normalize_name(label.get("name")) in read_names(card)), None)
        if match is None:
            missed += 1
        else:
            name_only += 1
            open_reads.remove(match)
    return {"right": right, "name_only": name_only, "missed": missed, "extra": len(open_reads)}


class Catalog:
    """Card names and numbers per game from a local DB, opened read-only."""

    def __init__(self, path: Path) -> None:
        self._connection = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
        self._games: dict[str, dict[str, list[str]]] = {}

    def _numbers_by_name(self, game: str) -> dict[str, list[str]]:
        if game not in self._games:
            by_name: dict[str, list[str]] = {}
            for name, number in self._connection.execute(
                "SELECT name, number FROM cards WHERE game = ?", (game,)
            ):
                by_name.setdefault(normalize_name(name), []).append(str(number or ""))
            self._games[game] = by_name
        return self._games[game]

    def match(self, card: dict[str, Any]) -> str:
        by_name = self._numbers_by_name(str(card.get("game") or ""))
        numbers = [number for name in read_names(card) for number in by_name.get(name, [])]
        if any(same_number(number, card.get("number")) for number in numbers):
            return "exact"
        return "name_only" if numbers else "none"

    def close(self) -> None:
        self._connection.close()


# --- the run ----------------------------------------------------------------------------


def opencv_baseline(image: Any) -> dict[str, Any]:
    import numpy as np  # noqa: PLC0415

    from photo_card_detector import find_photo_cards  # noqa: PLC0415

    started = time.perf_counter()
    found = find_photo_cards(np.asarray(image)[:, :, ::-1].copy())
    return {
        "cards": len(found),
        "inferred": sum(1 for card in found if card.inferred),
        "sideways": sum(1 for card in found if card.sideways),
        "seconds": round(time.perf_counter() - started, 2),
    }


def add_scores(entry: dict[str, Any], catalog: Catalog | None, labels: list[dict[str, Any]] | None) -> None:
    cards = entry["cards"]
    if catalog is not None:
        for card in cards:
            card["catalog"] = catalog.match(card)
        entry["catalog"] = {
            kind: sum(1 for card in cards if card["catalog"] == kind) for kind in ("exact", "name_only", "none")
        }
    if labels is not None:
        entry["score"] = score_cards(cards, labels)


_LANGUAGE_NAMES = {"en": "English", "ja": "Japanese"}


def production_entry(
    image: Any, settings: photo_card_reader.ReaderSettings, client_factory: Callable[[], Any]
) -> tuple[dict[str, Any], float]:
    """(result row, dollars to count) of one photo through the server's reader."""
    import numpy as np  # noqa: PLC0415

    read = photo_card_reader.PhotoRead(
        np.asarray(image), settings, deadline=time.monotonic() + settings.timeout_seconds, client_factory=client_factory
    )
    result = read.start().result()
    entry: dict[str, Any] = {"seconds": result.seconds, "outcome": result.outcome}
    spent = result.usd
    if result.exact_cost:
        entry["usd"] = round(spent, 5)
    else:
        # Cut off before the final count: assume the most it could have cost.
        spent = photo_card_reader.worst_case_usd(str(settings.model), *image.size)
        entry["usd_maybe_billed"] = round(spent, 5)
    if result.error:
        entry["reader_error"] = result.error
    if result.outcome in ("error", "timeout"):
        entry["error"] = result.error or result.outcome
        return entry, spent
    # The shape of the other readers' cards. The reader does not say the game; chat scans as Pokémon.
    entry["cards"] = [
        {
            "name": card["name"] or "", "name_english": card["english"], "number": card["number"], "set": None,
            "game": "pokemon", "language": _LANGUAGE_NAMES.get(card["language"] or "", card["language"]),
            "graded_slab": False, "box": card["box"], "confidence": card["confidence"], "partly_hidden": False,
            "top": card["top"], "finish": (card["finish"] or "") + ("?" if card["finishUnsure"] else "") or None,
        }
        for card in photo_card_reader.pick_cards(result.cards, *image.size)
    ]
    return entry, spent


def run_eval(
    photos: list[Path],
    *,
    models: list[str],
    labels: dict[str, list[dict[str, Any]]],
    max_usd: float,
    effort: str = "medium",
    catalog: Catalog | None = None,
    client: Callable[..., dict[str, Any]] = anthropic_messages_request,
    baseline: Callable[[Any], dict[str, Any]] = opencv_baseline,
    production_timeout: float | None = None,
    production_client: Callable[[], Any] = photo_card_reader.default_client,
) -> dict[str, Any]:
    from PIL import Image  # noqa: PLC0415

    budget = Budget(max_usd)
    stopped = False
    results: list[dict[str, Any]] = []
    for path in photos:
        row: dict[str, Any] = {"photo": path.name, "models": {}}
        results.append(row)
        try:
            image = open_photo(path)
        except Exception as error:  # noqa: BLE001 - one bad file must not end the run
            row["error"] = f"could not open: {type(error).__name__}"
            continue
        row["width"], row["height"] = image.size
        row["opencv"] = baseline(image)
        if path.name in labels:
            row["labeled_cards"] = len(labels[path.name])
        if stopped:
            continue
        width, height = fitted_size(*image.size)
        sent = image if (width, height) == image.size else image.resize((width, height), Image.LANCZOS)
        buffer = io.BytesIO()
        sent.save(buffer, format="JPEG", quality=92)
        row["sent_width"], row["sent_height"] = width, height
        for model in models:
            production = production_timeout is not None
            worst_case = (photo_card_reader.worst_case_usd if production else worst_case_usd)(model, width, height)
            if not budget.allows(worst_case):
                stopped = True
                break
            entry: dict[str, Any] = {}
            row["models"][model] = entry
            if production_timeout is not None:
                settings = photo_card_reader.ReaderSettings(model, production_timeout, effort=effort)
                result, spent = production_entry(image, settings, production_client)
                entry.update(result)
                budget.add(spent)
                if "cards" in entry:
                    add_scores(entry, catalog, labels.get(path.name))
                continue
            started = time.perf_counter()
            try:
                response = client(
                    build_request(model, buffer.getvalue(), width, height, effort),
                    timeout=REQUEST_TIMEOUT_SECONDS,
                )
            except Exception as error:  # noqa: BLE001 - record it and go on
                entry["seconds"] = round(time.perf_counter() - started, 2)
                entry["error"] = safe_error(error)
                if not isinstance(error, HTTPError):
                    # A timeout may have been billed: count it as fully spent.
                    entry["usd_maybe_billed"] = round(worst_case * REQUEST_ATTEMPTS, 5)
                    budget.add(worst_case * REQUEST_ATTEMPTS)
                continue
            entry["seconds"] = round(time.perf_counter() - started, 2)
            entry["input_tokens"], entry["output_tokens"] = usage_tokens(response)
            spent = cost_usd(model, entry["input_tokens"], entry["output_tokens"])
            entry["usd"] = round(spent, 5)
            budget.add(spent)
            try:
                cards = parse_cards(response, width, height)
            except AnthropicResponseError as error:
                entry["error"] = safe_error(error)
                continue
            entry["cards"] = cards
            add_scores(entry, catalog, labels.get(path.name))
    return {
        "models": models,
        "production_timeout": production_timeout,
        "effort": effort,
        "max_usd": max_usd,
        "counted_usd": round(budget.spent_usd, 5),
        "stopped_by_budget": stopped,
        "photos": results,
        "totals": totals(results, models),
    }


def totals(results: list[dict[str, Any]], models: list[str]) -> dict[str, Any]:
    out: dict[str, Any] = {
        "opencv": {
            "photos": sum(1 for row in results if row.get("opencv")),
            "cards": sum(row["opencv"]["cards"] for row in results if row.get("opencv")),
        }
    }
    for model in models:
        entries = [row["models"][model] for row in results if model in row["models"]]
        read = [entry for entry in entries if "cards" in entry]
        total: dict[str, Any] = {
            "photos": len(read),
            "errors": sum(1 for entry in entries if "error" in entry),
            "cards": sum(len(entry["cards"]) for entry in read),
            "seconds": round(sum(entry["seconds"] for entry in entries), 2),
            "input_tokens": sum(entry.get("input_tokens", 0) for entry in entries),
            "output_tokens": sum(entry.get("output_tokens", 0) for entry in entries),
            "usd": round(sum(entry.get("usd", 0.0) for entry in entries), 5),
        }
        for group in ("score", "catalog"):
            rows = [entry[group] for entry in read if group in entry]
            if rows:
                total[group] = {key: sum(item[key] for item in rows) for key in rows[0]}
        out[model] = total
    return out


# --- report --------------------------------------------------------------------------------


def _cell(value: Any) -> str:
    return re.sub(r"\s+", " ", str("-" if value is None else value)).replace("|", "/")


def _table(header: list[str], rows: list[list[Any]]) -> list[str]:
    return [
        "| " + " | ".join(header) + " |",
        "|" + "---|" * len(header),
        *("| " + " | ".join(_cell(value) for value in row) + " |" for row in rows),
        "",
    ]


_COLUMNS = [
    "Reader", "Cards", "Right", "Name only", "Missed", "Extra",
    "Catalog exact", "Catalog name only", "Catalog none", "Seconds", "Tokens in/out", "USD",
]


def _summary_row(name: str, entry: dict[str, Any], cards: int | None) -> list[Any]:
    score, catalog = entry.get("score") or {}, entry.get("catalog") or {}
    tokens = f"{entry['input_tokens']}/{entry['output_tokens']}" if "input_tokens" in entry else None
    usd = f"{entry['usd']:.4f}" if "usd" in entry else None
    return [
        name, cards, *(score.get(key) for key in ("right", "name_only", "missed", "extra")),
        *(catalog.get(key) for key in ("exact", "name_only", "none")), entry.get("seconds"), tokens, usd,
    ]


def render_report(result: dict[str, Any]) -> str:
    lines = ["# Chat photo reader comparison", ""]
    lines += [
        f"Effort {result['effort']}. Counted spend ${result['counted_usd']:.4f} of a ${result['max_usd']:.2f} limit.",
        "",
    ]
    if result["stopped_by_budget"]:
        lines += [
            "**Stopped early: the next call could have gone over the limit.** Models may have read "
            "different photos, so compare them per photo.",
            "",
        ]
    all_totals = result["totals"]
    rows = [_summary_row("OpenCV finder", {}, all_totals["opencv"]["cards"])]
    rows += [
        _summary_row(
            f"{model} ({all_totals[model]['photos']} photos, {all_totals[model]['errors']} errors)",
            all_totals[model],
            all_totals[model]["cards"],
        )
        for model in result["models"]
    ]
    lines += ["## Totals", "", *_table(_COLUMNS, rows)]
    lines += [
        "Right = name and number match a label. Name only = right name, wrong or missing number. "
        "OpenCV only finds boxes, so it has no names to score.",
        "",
    ]
    for row in result["photos"]:
        lines += [f"## {_cell(row['photo'])}", ""]
        if row.get("error"):
            lines += [row["error"], ""]
            continue
        size = f"{row['width']}x{row['height']}"
        labeled = row.get("labeled_cards")
        lines += [size + (f", {labeled} labeled cards" if labeled is not None else ", no labels"), ""]
        opencv = row["opencv"]
        name = f"OpenCV finder ({opencv.get('inferred', 0)} inferred, {opencv.get('sideways', 0)} sideways)"
        rows = [_summary_row(name, {"seconds": opencv.get("seconds")}, opencv["cards"])]
        rows += [
            _summary_row(
                model + (" (cut off)" if entry.get("outcome") == "partial" else ""),
                entry,
                len(entry["cards"]) if "cards" in entry else None,
            )
            for model, entry in row["models"].items()
        ]
        lines += _table(_COLUMNS, rows)
        for model, entry in row["models"].items():
            if entry.get("error"):
                lines += [f"{model} failed: {_cell(entry['error'])}", ""]
            elif entry["cards"]:
                lines += [f"### {model}", ""]
                lines += _table(
                    ["Name", "Number", "Set", "Language", "Finish", "Slab", "Hidden", "Confidence", "Catalog"],
                    [
                        [
                            card["name"], card["number"], card["set"], card["language"], card.get("finish"),
                            "yes" if card["graded_slab"] else "no",
                            "yes" if card["partly_hidden"] else "no",
                            card["confidence"], card.get("catalog"),
                        ]
                        for card in entry["cards"]
                    ],
                )
    return "\n".join(lines)


def print_plan(photos: list[Path], models: list[str], max_usd: float) -> None:
    expected = dict.fromkeys(models, 0.0)
    worst = 0.0
    for path in photos:
        try:
            width, height = open_photo(path).size
        except Exception as error:  # noqa: BLE001
            print(f"{path.name}: could not open ({type(error).__name__})")
            continue
        fitted = fitted_size(width, height)
        print(f"{path.name}: {width}x{height}, sent as {fitted[0]}x{fitted[1]}, {image_tokens(*fitted)} image tokens")
        for model in models:
            expected[model] += estimate_usd(model, width, height)
            worst = max(worst, worst_case_usd(model, width, height))
    for model, amount in expected.items():
        print(f"{model}: about ${amount:.4f}")
    print(f"Total about ${sum(expected.values()):.4f}; limit ${max_usd:.2f}.")
    print(f"The run stops once less than ${worst:.2f} (one worst-case call) is left. No API call was made.")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--photos", type=Path, required=True)
    parser.add_argument("--models", default=DEFAULT_MODELS, help=f"comma separated; known: {', '.join(PRICES)}")
    parser.add_argument("--out", type=Path, help="folder for results.json and report.md")
    parser.add_argument("--max-usd", type=float, default=2.00)
    parser.add_argument("--effort", choices=("low", "medium", "high", "xhigh", "max"), help="default medium, or low with --production")
    parser.add_argument("--production", action="store_true", help="use the server's reader (photo_card_reader.py)")
    parser.add_argument("--timeout-seconds", type=float, default=photo_card_reader.MAX_TIMEOUT_SECONDS, help="with --production")
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    args.models = list(dict.fromkeys(model.strip() for model in args.models.split(",") if model.strip()))
    args.effort = args.effort or ("low" if args.production else "medium")
    unknown = [model for model in args.models if model not in PRICES]
    if unknown or not args.models:
        parser.error(f"unknown model: {', '.join(unknown) or '(none given)'}")
    if not args.dry_run and args.out is None:
        parser.error("--out is required unless --dry-run")
    return args


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    folder = args.photos.expanduser()
    if not folder.is_dir():
        raise SystemExit(f"not a folder: {folder}")
    photos = list_photos(folder)
    if not photos:
        raise SystemExit(f"no jpg, png or heic photos in {folder}")
    if args.dry_run:
        print_plan(photos, args.models, args.max_usd)
        return 0

    from env_loader import load_backend_env_file  # noqa: PLC0415

    load_backend_env_file(BACKEND_ROOT / ".env")
    if not os.environ.get("ANTHROPIC_API_KEY"):
        raise SystemExit("ANTHROPIC_API_KEY is not set")
    out = args.out.expanduser()
    out.mkdir(parents=True, exist_ok=True)
    catalog = Catalog(args.catalog) if args.catalog.exists() else None
    try:
        result = run_eval(
            photos,
            models=args.models,
            labels=load_labels(folder),
            max_usd=args.max_usd,
            effort=args.effort,
            catalog=catalog,
            production_timeout=args.timeout_seconds if args.production else None,
        )
    finally:
        if catalog is not None:
            catalog.close()
    (out / "results.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    (out / "report.md").write_text(render_report(result), encoding="utf-8")
    print(f"Counted spend ${result['counted_usd']:.4f}. Wrote {out / 'results.json'} and {out / 'report.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
