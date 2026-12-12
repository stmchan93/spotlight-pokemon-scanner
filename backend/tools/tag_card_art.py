"""Offline job: tag each card ARTWORK once with a vision model (Message Batches API).

Flow (never run inside the server):

  --estimate            token + $ estimate for the selected groups, no network
  --dry-run             fetch images, write the batch JSONL + manifest locally
  --submit              same, then POST the batch(es) to Anthropic
  --collect BATCH_ID    fetch results, validate, write groups/members/tags
  --sync-members        rewrite membership of already-tagged groups (no network)
  --build-text-index    (re)build the FTS5 art-description index art_text search
                        uses (also rebuilt after every --collect; no network)

Selection: art groups (art_groups.py) with no tags yet, or tagged under an older
PROMPT_VERSION / VOCAB_VERSION. Narrow with --limit N and --card-ids-file.

--prompt p2-describe is a separate pass over already-tagged groups: per-subject
detail (role, shiny, form, pose, action) + a short factual description, stored
in card_art_descriptions / card_art_subjects. It never touches p1 tags.

Catalog facts (artist, set, rarity, language, types, main Pokémon dex) are never
asked of the model; the palette is computed locally with Pillow.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import os
import json
import re
import sqlite3
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from anthropic_adapter import ANTHROPIC_VERSION, anthropic_api_key  # noqa: E402
from art_groups import ArtGroup, compute_art_groups  # noqa: E402
from art_search import (  # noqa: E402
    ART_FACETS,
    DESCRIBE_TABLES_SQL,
    MIN_CONFIDENCE,
    PALETTE_COLORS,
    POKEMON_ROLES,
    VOCAB_VERSION,
    CHARACTER_SUPERTYPES,
    SEALED_SUPERTYPE,
    build_art_text_index,
    build_character_index,
    build_pokemon_name_index,
    character_names_from_card,
    resolve_character_name,
    resolve_pokemon_name,
)
from catalog_tools import apply_schema, connect, utc_now  # noqa: E402

PROMPT_VERSION = "p1"
DEFAULT_MODEL = "claude-sonnet-5-5"
# List $/MTok (input, output); the Batches API bills half of these.
MODEL_PRICES = {
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-sonnet-5-5": (2.0, 10.0),
    "claude-opus-5-5": (4.0, 20.0),
}
BATCH_DISCOUNT = 0.5
MAX_TOKENS = 4096
MAX_EDGE = 768
JPEG_QUALITY = 85
MAX_OBJECTS = 8
MAX_CHARACTERS = 5
MAX_PER_LIST = 4
# Nominal 63x88mm card at 768px long edge, for --estimate without fetching.
NOMINAL_IMAGE_SIZE = (550, 768)
EST_OUTPUT_TOKENS = 450
DESCRIBE_PROMPT_VERSION = "p2-describe"
# p2 variant: per subject, normal / shiny / observed colors before the verdict.
COLORCHECK_PROMPT_VERSION = "p2-describe-colorcheck"
# Same schema as colorcheck; extra instruction to check every non-main subject
# (toys/prints too) against both palettes. For targeted re-checks only.
SHINYFOCUS_PROMPT_VERSION = "p2-describe-colorcheck-shinyfocus"
DESCRIBE_PROMPTS = (DESCRIBE_PROMPT_VERSION, COLORCHECK_PROMPT_VERSION, SHINYFOCUS_PROMPT_VERSION)
# One-pass tags + description for non-Pokémon games; stored as "g1-<game>".
GAME_PROMPT = "g1"
GAME_LABELS = {
    "onepiece": "One Piece Card Game",
    "lorcana": "Disney Lorcana",
    "gundam": "Gundam Card Game",
    "riftbound": "Riftbound (League of Legends)",
}
PROMPT_CHOICES = (PROMPT_VERSION, *DESCRIBE_PROMPTS, GAME_PROMPT)
GAME_SUBJECT_KINDS = ("character", "other")
# JSON + low-effort thinking. p2: ~3 subjects x ~55 tokens + ~80-token
# description + keys ≈ 300, plus thinking (the shiny check needs some).
EST_OUTPUT_TOKENS_BY_PROMPT = {
    PROMPT_VERSION: EST_OUTPUT_TOKENS,
    DESCRIBE_PROMPT_VERSION: 550,
    COLORCHECK_PROMPT_VERSION: 800,
    SHINYFOCUS_PROMPT_VERSION: 900,
    GAME_PROMPT: 750,
}


def game_prompt_version(game: str) -> str:
    return f"{GAME_PROMPT}-{game}"


def prompt_game(prompt_version: str) -> str | None:
    """The game of a "g1-<game>" prompt version, else None."""
    prefix = f"{GAME_PROMPT}-"
    if prompt_version.startswith(prefix) and prompt_version[len(prefix):] in GAME_LABELS:
        return prompt_version[len(prefix):]
    return None
EFFORT_CHOICES = ("low", "medium", "high", "xhigh", "max")
DEFAULT_EFFORT = "low"
# Rough output multiplier vs low effort (thinking grows with effort); --estimate only.
EST_EFFORT_OUTPUT_FACTOR = {"low": 1.0, "medium": 2.0, "high": 4.0, "xhigh": 6.0, "max": 8.0}
TILE_INSTRUCTION = (
    " The first image is the whole card; the next four are zoomed tiles of the same card "
    "(top-left, top-right, bottom-left, bottom-right), only for spotting small details. "
    "Describe the card once."
)
MAX_SUBJECTS = 10
SHINY_VALUES = ("true", "false", "unknown")
SUBJECT_TEXT_MAX = 80
DESCRIPTION_MAX = 600
DEFAULT_BATCH_SIZE = 1000
ANTHROPIC_BATCHES_URL = "https://api.anthropic.com/v1/messages/batches"
DEFAULT_OUT_DIR = BACKEND_ROOT / "data" / "art_tag_batches"
_CUSTOM_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

MODEL_LIST_FACETS = ("scene", "weather_time", "activity", "mood", "objects")
MODEL_SINGLE_FACETS = ("art_style", "composition")

SYSTEM_PROMPT = f"""You tag the ARTWORK of one Pokémon trading card for a picture search ("Pikachu sleeping", "beach", "rain").

Describe only what is visible in the illustration. Ignore card text, borders, attack boxes, HP, set symbols and rarity marks.

Fields:
- scene, weather_time, activity, mood, objects: pick from the allowed values only; each entry has a confidence from 0 to 1 (how sure you are it is clearly in the picture). Up to {MAX_PER_LIST} entries each ({MAX_OBJECTS} for objects). Use an empty list when nothing fits; never guess to fill a field.
- art_style: the single best rendering style. composition: the single best framing.
- appearing_pokemon: every Pokémon you can identify in the picture, by English species name (for example "Pikachu", "Mr. Mime"), with role main (the card's subject), secondary, background or cameo, and a confidence from 0 to 1. Leave out any creature you cannot name with confidence.
- characters: names of human trainers or characters shown, only if you are sure (at most {MAX_CHARACTERS}); otherwise an empty list.
- alt_text: one plain sentence describing the picture for a screen reader.

Weather "none_visible" means the sky/time cannot be seen. Use "other" only when something is clearly present but no value fits."""


DESCRIBE_SYSTEM_PROMPT = f"""You describe the ARTWORK of one Pokémon trading card in detail for a picture search that answers open questions ("a shiny Pokémon hidden in the background", "two forms of the same Pokémon", "Pokémon with both hands raised").

Describe only what is visible in the illustration. Ignore card text, borders, attack boxes, HP, set symbols and rarity marks, and never read text off the card.

Fields:
- subjects: everyone and everything notable in the picture, at most {MAX_SUBJECTS}, most prominent first. Include Pokémon, people, and Pokémon shown as plush toys, statues, drawings, posters, reflections or prints (say so in holding_doing or pose, e.g. "plush toy on a book cover").
  - name: the English species name only for a Pokémon ("Raichu", not "Alolan Raichu"; "Gardevoir", not "Mega Gardevoir"), the person's name if you are sure, else a short noun ("trainer", "girl").
  - kind: pokemon, person or other.
  - role: main (the card's subject), secondary, background or cameo.
  - shiny: compare its colors with that species' normal coloration. "true" only when the colors clearly match its shiny coloration, "false" when they clearly match the normal coloration, "unknown" when unsure, stylized, lit oddly, too small to tell, or not a Pokémon.
  - form: the regional/alternate form or variant if one is visible ("Alolan", "Galarian", "Hisuian", "Paldean", "Mega", "Gigantamax", "female", "male", "Origin Forme", "Wash Rotom", "Unown letter A"); null for the default form or when unsure.
  - pose: a short phrase for the body pose ("both hands raised toward the viewer", "curled up asleep", "mid-leap").
  - holding_doing: a short phrase for what it holds or does ("holding an umbrella", "eating a berry"); empty string when nothing.
- same_species_multiple_forms: true only when one Pokémon species appears more than once in clearly different forms: regional or alternate forms, Mega and base, male and female, shiny and normal coloration. Several copies of the same form is false.
- description: 2 to 4 short factual sentences: who is shown, what they are doing, where, notable objects and colors. Plain words, no opinions, no card text.

Never guess to fill a field."""


_SHINY_RULE = DESCRIBE_SYSTEM_PROMPT[DESCRIBE_SYSTEM_PROMPT.index("  - shiny:"):DESCRIBE_SYSTEM_PROMPT.index("  - form:")]
COLORCHECK_SYSTEM_PROMPT = DESCRIBE_SYSTEM_PROMPT.replace(_SHINY_RULE, """  - normal_colors: for a Pokémon, its normal (non-shiny) coloration in a few words; empty string otherwise.
  - shiny_colors: for a Pokémon, its shiny coloration in a few words; empty string otherwise.
  - observed_colors: the colors this subject actually has in the picture, in a few words.
  - shiny: decide only after filling the three color fields. "true" when observed_colors match shiny_colors rather than normal_colors. Plush toys, figurines, drawings and prints of a Pokémon are judged by their colors too: a toy in shiny colors is "true". "false" when they match normal_colors, "unknown" only when the colors cannot be made out (too small, strong colored lighting) or it is not a Pokémon. Check every Pokémon, including small ones in the background, on posters, prints or toys.
""")

SHINYFOCUS_SYSTEM_PROMPT = COLORCHECK_SYSTEM_PROMPT + """

Shiny check (this card is being re-checked for a shiny Pokémon that is NOT the main subject):
- List every Pokémon other than the main subject as its own subject, including tiny background ones and any shown as a plush toy, figurine, doll, statue, print, poster, book cover, sticker or drawing.
- For each one, fill normal_colors and shiny_colors from what you know of that species, then observed_colors from the picture, and compare the observed colors against BOTH palettes before deciding.
- "true" only when the observed colors clearly match the shiny palette and clearly differ from the normal one (for example a gold Magikarp, a black Rayquaza, a red Gyarados). Stylized art, unusual lighting, a monochrome or tinted scene, or a palette that is only slightly off is "unknown", not "true".
- Do not call something shiny because it is glossy, sparkly, metallic or holographic: "shiny" here means the species' alternate shiny coloration only."""


def game_system_prompt(game: str) -> str:
    label = GAME_LABELS[game]
    return f"""You tag and describe the ARTWORK of one {label} trading card for a picture search ("character laughing", "beach", "rain", "two characters fighting").

Describe only what is visible in the illustration. Ignore card text, borders, cost/power/stat boxes, set symbols and rarity marks, and never read text off the card.

Fields:
- scene, weather_time, activity, mood, objects: pick from the allowed values only; each entry has a confidence from 0 to 1 (how sure you are it is clearly in the picture). Up to {MAX_PER_LIST} entries each ({MAX_OBJECTS} for objects). Use an empty list when nothing fits; never guess to fill a field.
- art_style: the single best rendering style. composition: the single best framing.
- subjects: everyone and everything notable in the picture, at most {MAX_SUBJECTS}, most prominent first: characters, creatures, robots or mobile suits, and notable vehicles or objects.
  - name: the {label} character's name when you are sure who it is (the card name tells you the card's own character, e.g. a card named "Monkey.D.Luffy" shows Luffy); otherwise a short noun ("pirate", "soldier", "dragon", "mobile suit"). Never guess a name.
  - kind: character for any person, creature, robot or mobile suit; other for objects.
  - role: main (the card's subject), secondary, background or cameo.
  - confidence: 0 to 1, how sure you are of the name.
  - pose: a short phrase for the body pose ("arms crossed", "mid-leap", "kneeling").
  - holding_doing: a short phrase for what it holds or does ("holding a sword", "eating meat"); empty string when nothing.
- alt_text: one plain sentence describing the picture for a screen reader.
- description: 2 to 4 short factual sentences: who is shown, what they are doing, where, notable objects and colors. Plain words, no opinions, no card text.

Weather "none_visible" means the sky/time cannot be seen. Use "other" only when something is clearly present but no value fits."""


def game_output_schema() -> dict[str, Any]:
    schema = output_schema()
    properties = {k: v for k, v in schema["properties"].items() if k not in ("appearing_pokemon", "characters", "alt_text")}
    subject_props: dict[str, Any] = {
        "name": {"type": "string"},
        "kind": {"type": "string", "enum": list(GAME_SUBJECT_KINDS)},
        "role": {"type": "string", "enum": list(POKEMON_ROLES)},
        "confidence": {"type": "number"},
        "pose": {"type": "string"},
        "holding_doing": {"type": "string"},
    }
    properties["subjects"] = {
        "type": "array",
        "items": {"type": "object", "additionalProperties": False, "required": list(subject_props),
                  "properties": subject_props},
    }
    properties["alt_text"] = {"type": "string"}
    properties["description"] = {"type": "string"}
    return {"type": "object", "additionalProperties": False, "required": list(properties), "properties": properties}


def describe_output_schema(*, color_check: bool = False) -> dict[str, Any]:
    nullable_string = {"anyOf": [{"type": "string"}, {"type": "null"}]}
    properties: dict[str, Any] = {
        "name": {"type": "string"},
        "kind": {"type": "string", "enum": ["pokemon", "person", "other"]},
        "role": {"type": "string", "enum": list(POKEMON_ROLES)},
    }
    if color_check:  # written before the verdict, so the model reasons first
        for key in ("normal_colors", "shiny_colors", "observed_colors"):
            properties[key] = {"type": "string"}
    properties.update({
        "shiny": {"type": "string", "enum": list(SHINY_VALUES)},
        "form": nullable_string,
        "pose": {"type": "string"},
        "holding_doing": {"type": "string"},
    })
    subject = {
        "type": "object",
        "additionalProperties": False,
        "required": list(properties),
        "properties": properties,
    }
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["subjects", "same_species_multiple_forms", "description"],
        "properties": {
            "subjects": {"type": "array", "items": subject},
            "same_species_multiple_forms": {"type": "boolean"},
            "description": {"type": "string"},
        },
    }


def prompt_parts(prompt_version: str) -> tuple[str, dict[str, Any], str]:
    """(system prompt, output schema, user instruction) for a prompt version."""
    if prompt_version == DESCRIBE_PROMPT_VERSION:
        return DESCRIBE_SYSTEM_PROMPT, describe_output_schema(), "Describe this artwork."
    if prompt_version == COLORCHECK_PROMPT_VERSION:
        return COLORCHECK_SYSTEM_PROMPT, describe_output_schema(color_check=True), "Describe this artwork."
    if prompt_version == SHINYFOCUS_PROMPT_VERSION:
        return SHINYFOCUS_SYSTEM_PROMPT, describe_output_schema(color_check=True), "Describe this artwork."
    if prompt_version == PROMPT_VERSION:
        return SYSTEM_PROMPT, output_schema(), "Tag this artwork."
    game = prompt_game(prompt_version)
    if game is not None:
        return game_system_prompt(game), game_output_schema(), "Tag and describe this artwork."
    raise ValueError(f"unknown prompt version {prompt_version!r}")


def output_schema() -> dict[str, Any]:
    def scored(values: tuple[str, ...]) -> dict[str, Any]:
        return {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["value", "confidence"],
                "properties": {
                    "value": {"type": "string", "enum": list(values)},
                    "confidence": {"type": "number"},
                },
            },
        }

    properties: dict[str, Any] = {facet: scored(ART_FACETS[facet]) for facet in MODEL_LIST_FACETS}
    for facet in MODEL_SINGLE_FACETS:
        properties[facet] = {"type": "string", "enum": list(ART_FACETS[facet])}
    properties["appearing_pokemon"] = {
        "type": "array",
        "items": {
            "type": "object",
            "additionalProperties": False,
            "required": ["name", "role", "confidence"],
            "properties": {
                "name": {"type": "string"},
                "role": {"type": "string", "enum": list(POKEMON_ROLES)},
                "confidence": {"type": "number"},
            },
        },
    }
    properties["characters"] = {"type": "array", "items": {"type": "string"}}
    properties["alt_text"] = {"type": "string"}
    return {
        "type": "object",
        "additionalProperties": False,
        "required": list(properties),
        "properties": properties,
    }


# --- selection ----------------------------------------------------------------


@dataclass
class Candidate:
    group: ArtGroup
    card_name: str
    image_url: str


def select_groups(
    conn: sqlite3.Connection,
    groups: list[ArtGroup],
    *,
    card_ids: set[str] | None = None,
    limit: int | None = None,
    prompt_version: str = PROMPT_VERSION,
    vocab_version: str = VOCAB_VERSION,
) -> list[Candidate]:
    existing = {
        str(r[0]): (str(r[1]), str(r[2]), str(r[3]))
        for r in conn.execute("SELECT art_group_id, prompt_version, vocab_version, review_state FROM card_art_groups")
    }
    picked: list[Candidate] = []
    for group in groups:
        if card_ids is not None and not card_ids.intersection(group.members):
            continue
        current = existing.get(group.art_group_id)
        # Human-reviewed groups are never overwritten by an automatic re-tag.
        if current is not None and (current[:2] == (prompt_version, vocab_version) or current[2] != "auto"):
            continue
        row = conn.execute(
            "SELECT name, image_url, supertype FROM cards WHERE id = ?", (group.representative_card_id,)
        ).fetchone()
        if row is None or not row[1] or row[2] == SEALED_SUPERTYPE:
            continue
        picked.append(Candidate(group, str(row[0] or ""), str(row[1])))
        if limit is not None and len(picked) >= limit:
            break
    return picked


def select_describe_groups(
    conn: sqlite3.Connection,
    *,
    card_ids: set[str] | None = None,
    limit: int | None = None,
    prompt_version: str = DESCRIBE_PROMPT_VERSION,
    redescribe: bool = False,
) -> list[Candidate]:
    """p2 runs over groups that already have p1 tags (their membership is
    written); skips groups already described under this prompt version unless
    redescribe (experiments re-run described groups)."""
    ensure_describe_tables(conn)
    rows = conn.execute(
        "SELECT g.art_group_id, g.representative_card_id, c.name, c.image_url FROM card_art_groups g "
        "JOIN cards c ON c.id = g.representative_card_id "
        "LEFT JOIN card_art_descriptions d ON d.art_group_id = g.art_group_id AND d.prompt_version = ? "
        "WHERE c.game = 'pokemon' AND (d.art_group_id IS NULL OR ?) ORDER BY g.art_group_id",
        (prompt_version, 1 if redescribe else 0),
    ).fetchall()
    wanted: set[str] | None = None
    if card_ids is not None:
        ids_json = json.dumps(sorted(card_ids))
        wanted = {
            str(r[0])
            for r in conn.execute(
                "SELECT DISTINCT art_group_id FROM card_art_group_members WHERE card_id IN (SELECT value FROM json_each(?))",
                (ids_json,),
            )
        }
    picked: list[Candidate] = []
    for group_id, rep_id, name, image_url in rows:
        if wanted is not None and str(group_id) not in wanted:
            continue
        if not image_url:
            continue
        group = ArtGroup(art_group_id=str(group_id), representative_card_id=str(rep_id), members={})
        picked.append(Candidate(group, str(name or ""), str(image_url)))
        if limit is not None and len(picked) >= limit:
            break
    return picked


# --- images -------------------------------------------------------------------


# Be polite to the image CDN: reuse keep-alive connections (one per worker)
# and cap the request rate. A fresh TCP connection per image got throttled.
FETCH_MAX_PER_SECOND = 3.0
_fetch_local = threading.local()
_fetch_lock = threading.Lock()
_fetch_next_at = [0.0]


def _fetch_session():
    session = getattr(_fetch_local, "session", None)
    if session is None:
        import requests

        session = requests.Session()
        session.headers["User-Agent"] = "spotlight-art-tagger/1"
        _fetch_local.session = session
    return session


def _wait_for_slot() -> None:
    with _fetch_lock:
        now = time.monotonic()
        start = max(now, _fetch_next_at[0])
        _fetch_next_at[0] = start + 1.0 / FETCH_MAX_PER_SECOND
    if start > now:
        time.sleep(start - now)


def fetch_image(url: str, *, timeout: int = 20, attempts: int = 3) -> bytes:
    last_error: Exception | None = None
    for attempt in range(attempts):
        _wait_for_slot()
        try:
            response = _fetch_session().get(url, timeout=timeout)
            if response.status_code == 429 or response.status_code >= 500:
                raise RuntimeError(f"HTTP {response.status_code}")
            response.raise_for_status()
            return response.content
        except Exception as error:  # noqa: BLE001 - retried, then surfaced as an image failure
            last_error = error
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"image fetch failed: {last_error}")


def nearest_palette_color(rgb: tuple[int, int, int]) -> str:
    return min(
        PALETTE_COLORS,
        key=lambda name: sum((a - b) ** 2 for a, b in zip(rgb, PALETTE_COLORS[name])),
    )


def compute_palette(image: Any, *, max_colors: int = 3, min_share: float = 0.08) -> list[dict[str, Any]]:
    """Quantize to 8 colours, snap each to the named palette, keep the top shares."""
    small = image.convert("RGB")
    small.thumbnail((128, 128))
    quantized = small.quantize(colors=8)
    palette = quantized.getpalette() or []
    counts = quantized.getcolors() or []
    total = sum(count for count, _ in counts) or 1
    shares: dict[str, float] = {}
    for count, index in counts:
        rgb = tuple(palette[index * 3 : index * 3 + 3])
        if len(rgb) != 3:
            continue
        name = nearest_palette_color(rgb)  # type: ignore[arg-type]
        shares[name] = shares.get(name, 0.0) + count / total
    ranked = sorted(shares.items(), key=lambda item: -item[1])
    return [{"color": name, "share": round(share, 3)} for name, share in ranked[:max_colors] if share >= min_share]


def _resize_to(image: Any, edge: int, *, upscale: bool = False) -> Any:
    from PIL import Image

    longest = max(image.size)
    if longest == edge or (longest < edge and not upscale):
        return image
    scale = edge / float(longest)
    return image.resize(
        (max(1, round(image.size[0] * scale)), max(1, round(image.size[1] * scale))),
        Image.LANCZOS,
    )


def _jpeg(image: Any) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=JPEG_QUALITY)
    return buffer.getvalue()


def quadrant_tiles(image: Any, edge: int) -> list[bytes]:
    """2x2 crops of the full-resolution source, each enlarged to `edge` (a zoom)."""
    width, height = image.size
    half_w, half_h = width // 2, height // 2
    boxes = [(0, 0, half_w, half_h), (half_w, 0, width, half_h), (0, half_h, half_w, height), (half_w, half_h, width, height)]
    return [_jpeg(_resize_to(image.crop(box), edge, upscale=True)) for box in boxes]


def prepare_image(
    raw: bytes, *, max_edge: int = MAX_EDGE, tiles: bool = False
) -> tuple[bytes, tuple[int, int], list[dict[str, Any]]] | tuple[bytes, tuple[int, int], list[dict[str, Any]], list[bytes]]:
    """(jpeg, size, palette), plus the 4 tile jpegs when tiles. Never upscales the full image."""
    from PIL import Image

    with Image.open(io.BytesIO(raw)) as source:
        original = source.convert("RGB")
    image = _resize_to(original, max_edge)
    if tiles:
        return _jpeg(image), image.size, compute_palette(image), quadrant_tiles(original, max_edge)
    return _jpeg(image), image.size, compute_palette(image)


# --- request building ---------------------------------------------------------


def custom_id_for(art_group_id: str) -> str:
    # Batch custom_ids allow [A-Za-z0-9_-]{1,64}; other ids get a stable hash and
    # the manifest maps it back.
    if _CUSTOM_ID_RE.match(art_group_id):
        return art_group_id
    return "g_" + hashlib.sha1(art_group_id.encode("utf-8")).hexdigest()[:40]


def _image_block(jpeg_bytes: bytes) -> dict[str, Any]:
    return {
        "type": "image",
        "source": {
            "type": "base64",
            "media_type": "image/jpeg",
            "data": base64.standard_b64encode(jpeg_bytes).decode("ascii"),
        },
    }


def build_request(
    candidate: Candidate,
    jpeg_bytes: bytes,
    *,
    model: str,
    prompt_version: str = PROMPT_VERSION,
    effort: str = DEFAULT_EFFORT,
    tiles: list[bytes] | None = None,
) -> dict[str, Any]:
    system_prompt, schema, instruction = prompt_parts(prompt_version)
    if tiles:
        instruction += TILE_INSTRUCTION
    return {
        "custom_id": custom_id_for(candidate.group.art_group_id),
        "params": {
            "model": model,
            "max_tokens": MAX_TOKENS,
            # Same system prompt + schema on every request: cache it (reads ~10% price).
            "system": [{"type": "text", "text": system_prompt, "cache_control": {"type": "ephemeral"}}],
            "messages": [
                {
                    "role": "user",
                    "content": [
                        _image_block(jpeg_bytes),
                        *(_image_block(tile) for tile in tiles or []),
                        {"type": "text", "text": f"Card name: {candidate.card_name}. {instruction}"},
                    ],
                }
            ],
            "output_config": {
                "effort": effort,
                "format": {"type": "json_schema", "schema": schema},
            },
        },
    }


def prepare_batch(
    candidates: list[Candidate],
    *,
    model: str,
    fetcher: Callable[[str], bytes] | None = None,
    workers: int = 2,
    prompt_version: str = PROMPT_VERSION,
    max_edge: int = MAX_EDGE,
    effort: str = DEFAULT_EFFORT,
    tiles: bool = False,
) -> tuple[list[dict[str, Any]], dict[str, Any], list[str]]:
    """(requests, manifest keyed by custom_id, failed art_group_ids)."""
    fetch = fetcher or fetch_image

    def work(candidate: Candidate) -> tuple[Candidate, Any]:
        try:
            return candidate, prepare_image(fetch(candidate.image_url), max_edge=max_edge, tiles=tiles)
        except Exception as error:  # noqa: BLE001
            return candidate, error

    requests: list[dict[str, Any]] = []
    manifest: dict[str, Any] = {}
    failed: list[str] = []
    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        for candidate, result in pool.map(work, candidates):
            if isinstance(result, Exception):
                print(f"[art-tag] image failed {candidate.group.art_group_id}: {result}", file=sys.stderr)
                failed.append(candidate.group.art_group_id)
                continue
            jpeg, size, palette = result[:3]
            request = build_request(
                candidate, jpeg, model=model, prompt_version=prompt_version, effort=effort,
                tiles=result[3] if tiles else None,
            )
            requests.append(request)
            manifest[request["custom_id"]] = {
                **candidate.group.as_dict(),
                "palette": palette,
                "image_size": list(size),
            }
    return requests, manifest, failed


# --- estimate -----------------------------------------------------------------


def estimate_cost(
    n_requests: int,
    *,
    model: str,
    image_sizes: Iterable[tuple[int, int]] | None = None,
    prompt_version: str = PROMPT_VERSION,
    max_edge: int = MAX_EDGE,
    effort: str = DEFAULT_EFFORT,
    tiles: bool = False,
) -> dict[str, Any]:
    price_in, price_out = MODEL_PRICES[model]
    system_prompt, schema, _ = prompt_parts(prompt_version)
    if image_sizes is not None:
        sizes = list(image_sizes)
    else:
        # Scrydex "large" images top out at 1024px: max_edge above that changes nothing.
        edge = min(max_edge, 1024)
        nominal = (round(NOMINAL_IMAGE_SIZE[0] * edge / NOMINAL_IMAGE_SIZE[1]), edge)
        sizes = [nominal] * n_requests
    # Each tile is enlarged to the same long edge as the full image: 5 images.
    image_tokens = sum(w * h / 750.0 for w, h in sizes) * (5 if tiles else 1)
    # Upper bound: billed as if the cached system prompt were never read from cache.
    text_tokens = (len(system_prompt) / 4.0 + len(json.dumps(schema)) / 4.0 + 20) * n_requests
    input_tokens = image_tokens + text_tokens
    base_prompt = GAME_PROMPT if prompt_game(prompt_version) else prompt_version
    output_tokens = EST_OUTPUT_TOKENS_BY_PROMPT[base_prompt] * EST_EFFORT_OUTPUT_FACTOR[effort] * n_requests
    list_cost = input_tokens / 1e6 * price_in + output_tokens / 1e6 * price_out
    return {
        "model": model,
        "prompt_version": prompt_version,
        "effort": effort,
        "max_edge": max_edge,
        "tiles": tiles,
        "requests": n_requests,
        "input_tokens": int(input_tokens),
        "output_tokens": int(output_tokens),
        "list_usd": round(list_cost, 4),
        "batch_usd": round(list_cost * BATCH_DISCOUNT, 4),
    }


# --- HTTP (same raw urllib style as anthropic_adapter) ---------------------------


def _api(method: str, url: str, payload: dict[str, Any] | None = None, *, timeout: int = 120) -> bytes:
    api_key = anthropic_api_key()
    if api_key is None:
        raise ValueError("ANTHROPIC_API_KEY is not configured")
    body = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = Request(url, data=body, method=method)
    request.add_header("x-api-key", api_key)
    request.add_header("anthropic-version", ANTHROPIC_VERSION)
    # Keys not scoped to a workspace must name one per request.
    workspace_id = str(os.environ.get("ANTHROPIC_WORKSPACE_ID") or "").strip()
    if workspace_id:
        request.add_header("anthropic-workspace-id", workspace_id)
    if body is not None:
        request.add_header("content-type", "application/json")
    try:
        with urlopen(request, timeout=timeout) as response:
            return response.read()
    except HTTPError as error:
        detail = error.read()[:300].decode("utf-8", "replace")
        raise RuntimeError(f"Anthropic {method} {url} -> HTTP {error.code}: {detail}") from None
    except URLError as error:
        raise RuntimeError(f"Anthropic {method} {url} failed: {error.reason}") from None


def submit_batch(requests: list[dict[str, Any]]) -> dict[str, Any]:
    # Large multipart-sized bodies on slow uplinks need far more than the default.
    return json.loads(_api("POST", ANTHROPIC_BATCHES_URL, {"requests": requests}, timeout=600))


def retrieve_batch(batch_id: str) -> dict[str, Any]:
    return json.loads(_api("GET", f"{ANTHROPIC_BATCHES_URL}/{batch_id}"))


def fetch_results(batch: dict[str, Any]) -> list[dict[str, Any]]:
    url = batch.get("results_url") or f"{ANTHROPIC_BATCHES_URL}/{batch['id']}/results"
    raw = _api("GET", url, timeout=300).decode("utf-8")
    return [json.loads(line) for line in raw.splitlines() if line.strip()]


def actual_cost(result_lines: list[dict[str, Any]], model: str) -> dict[str, Any]:
    """Billed $ from each succeeded result's usage, at batch rates
    (cache read 0.1x input, cache write 1.25x input)."""
    price_in, price_out = (p * BATCH_DISCOUNT for p in MODEL_PRICES[model])
    totals = {"input_tokens": 0, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0, "output_tokens": 0}
    for line in result_lines:
        usage = ((line.get("result") or {}).get("message") or {}).get("usage") or {}
        for key in totals:
            totals[key] += int(usage.get(key) or 0)
    usd = (
        totals["input_tokens"] * price_in
        + totals["cache_read_input_tokens"] * price_in * 0.1
        + totals["cache_creation_input_tokens"] * price_in * 1.25
        + totals["output_tokens"] * price_out
    ) / 1e6
    return {**totals, "requests": len(result_lines), "usd": round(usd, 4)}


# --- result parsing -----------------------------------------------------------


def _confidence(value: Any) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0.0
    return max(0.0, min(1.0, number))


def parse_result_line(line: dict[str, Any]) -> tuple[str, dict[str, Any] | None, str | None]:
    """(custom_id, model JSON or None, error or None). Errored/expired/canceled
    results and refusals/truncations come back as errors, never as tags."""
    custom_id = str(line.get("custom_id") or "")
    result = line.get("result") or {}
    kind = result.get("type")
    if kind != "succeeded":
        error = result.get("error") or {}
        inner = error.get("error") if isinstance(error.get("error"), dict) else error
        return custom_id, None, f"{kind}: {inner.get('type', '')} {inner.get('message', '')}".strip()
    message = result.get("message") or {}
    stop_reason = message.get("stop_reason")
    if stop_reason not in ("end_turn", "stop_sequence"):
        return custom_id, None, f"stop_reason={stop_reason}"
    text = "".join(b.get("text", "") for b in message.get("content") or [] if b.get("type") == "text")
    try:
        parsed = json.loads(text)
    except (TypeError, ValueError):
        return custom_id, None, "unparseable JSON"
    if not isinstance(parsed, dict):
        return custom_id, None, "JSON is not an object"
    return custom_id, parsed, None


def normalize_tags(
    raw: dict[str, Any],
    *,
    name_index: dict[str, int],
    palette: list[dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], list[tuple[str, str, str | None, float]], str | None]:
    """Validate model output against the v1 vocab.

    Returns (tags_json dict, flat (facet, value, role, confidence) rows, alt_text).
    Out-of-vocab values are dropped; unresolvable Pokémon names are dropped."""
    tags: dict[str, Any] = {}
    flat: dict[tuple[str, str], tuple[str | None, float]] = {}

    def put(facet: str, value: str, role: str | None, confidence: float) -> None:
        key = (facet, value)
        if key not in flat or confidence > flat[key][1]:
            flat[key] = (role, confidence)

    for facet in MODEL_LIST_FACETS:
        allowed = ART_FACETS[facet]
        cap = MAX_OBJECTS if facet == "objects" else MAX_PER_LIST
        items: list[dict[str, Any]] = []
        seen: set[str] = set()
        for entry in raw.get(facet) or []:
            if not isinstance(entry, dict):
                continue
            value = str(entry.get("value") or "").strip().lower()
            if value not in allowed or value in seen:
                continue
            seen.add(value)
            confidence = _confidence(entry.get("confidence"))
            item: dict[str, Any] = {"value": value, "confidence": round(confidence, 3)}
            if confidence < MIN_CONFIDENCE:
                item["low_confidence"] = True
            items.append(item)
            put(facet, value, None, confidence)
            if len(items) >= cap:
                break
        tags[facet] = items

    for facet in MODEL_SINGLE_FACETS:
        value = str(raw.get(facet) or "").strip().lower()
        tags[facet] = value if value in ART_FACETS[facet] else None
        if tags[facet]:
            put(facet, value, None, 1.0)

    pokemon: list[dict[str, Any]] = []
    for entry in raw.get("appearing_pokemon") or []:
        if not isinstance(entry, dict):
            continue
        dex = resolve_pokemon_name(entry.get("name"), name_index)
        if dex is None:
            continue
        role = str(entry.get("role") or "").strip().lower()
        role = role if role in POKEMON_ROLES else "secondary"
        confidence = _confidence(entry.get("confidence"))
        item = {"name": str(entry.get("name")).strip(), "dex": dex, "role": role, "confidence": round(confidence, 3)}
        if confidence < MIN_CONFIDENCE:
            item["low_confidence"] = True
        pokemon.append(item)
        put("pokemon", str(dex), role, confidence)
    tags["appearing_pokemon"] = pokemon

    characters: list[str] = []
    for name in raw.get("characters") or []:
        text = " ".join(str(name or "").split())[:60]
        if text and text.casefold() not in {c.casefold() for c in characters}:
            characters.append(text)
            put("character", text.casefold(), None, 1.0)
        if len(characters) >= MAX_CHARACTERS:
            break
    tags["characters"] = characters

    palette_items = [p for p in palette or [] if p.get("color") in PALETTE_COLORS]
    tags["palette"] = palette_items
    for item in palette_items:
        put("palette", str(item["color"]), None, 1.0)

    alt_text = " ".join(str(raw.get("alt_text") or "").split()) or None
    rows = [(facet, value, role, conf) for (facet, value), (role, conf) in sorted(flat.items())]
    return tags, rows, alt_text


def _short(value: Any, cap: int) -> str:
    return " ".join(str(value or "").split())[:cap]


def normalize_description(
    raw: dict[str, Any], *, name_index: dict[str, int]
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Validate p2 output. Returns (description record, subject rows).

    multiple_forms = the model's flag OR two subjects of one resolved species
    that differ in form or (known) shininess. shiny_in_art = a non-main
    subject flagged shiny "true" (the "hidden shiny"; a shiny MAIN subject is
    what rarity_bucket shiny already answers)."""
    subjects: list[dict[str, Any]] = []
    for entry in raw.get("subjects") or []:
        if not isinstance(entry, dict):
            continue
        name = _short(entry.get("name"), SUBJECT_TEXT_MAX)
        if not name:
            continue
        kind = str(entry.get("kind") or "").strip().lower()
        kind = kind if kind in ("pokemon", "person", "other") else "other"
        role = str(entry.get("role") or "").strip().lower()
        role = role if role in POKEMON_ROLES else "secondary"
        shiny = str(entry.get("shiny") or "").strip().lower()
        shiny = shiny if shiny in SHINY_VALUES else "unknown"
        form = _short(entry.get("form"), SUBJECT_TEXT_MAX) or None
        if form and form.casefold() in {"none", "null", "normal", "default", "base", "regular"}:
            form = None
        dex = resolve_pokemon_name(name, name_index) if kind == "pokemon" else None
        if kind != "pokemon":
            shiny = "unknown"
        subjects.append({
            "position": len(subjects),
            "name": name,
            "kind": kind,
            "dex": dex,
            "role": role,
            "shiny": shiny,
            "form": form,
            "pose": _short(entry.get("pose"), SUBJECT_TEXT_MAX),
            "holding_doing": _short(entry.get("holding_doing"), SUBJECT_TEXT_MAX),
        })
        if len(subjects) >= MAX_SUBJECTS:
            break

    model_flag = raw.get("same_species_multiple_forms") is True
    variants: dict[int, set[tuple[str, str]]] = {}
    for subject in subjects:
        if subject["dex"] is not None:
            variants.setdefault(subject["dex"], set()).add(((subject["form"] or "").casefold(), subject["shiny"]))
    derived = False
    for seen in variants.values():
        forms = {form for form, _ in seen}
        shinies = {shiny for _, shiny in seen if shiny != "unknown"}
        if len(forms) > 1 or len(shinies) > 1:
            derived = True
    record = {
        "description": _short(raw.get("description"), DESCRIPTION_MAX) or None,
        "same_species_multiple_forms": model_flag,
        "multiple_forms": model_flag or derived,
        "shiny_in_art": any(s["shiny"] == "true" and s["role"] != "main" for s in subjects),
    }
    return record, subjects


def ensure_describe_tables(conn: sqlite3.Connection) -> None:
    conn.executescript(DESCRIBE_TABLES_SQL)


def write_descriptions(
    conn: sqlite3.Connection,
    entries: list[dict[str, Any]],
    *,
    model: str,
    prompt_version: str = DESCRIBE_PROMPT_VERSION,
) -> int:
    """entries: {art_group_id, record, subjects}. p1 tables are never touched;
    a group without a p1 row is skipped (its membership is not written)."""
    ensure_describe_tables(conn)
    now = utc_now()
    tagged = {str(r[0]) for r in conn.execute("SELECT art_group_id FROM card_art_groups")}
    written = 0
    with conn:
        for entry in entries:
            group_id = entry["art_group_id"]
            if group_id not in tagged:
                continue
            record, subjects = entry["record"], entry["subjects"]
            conn.execute(
                """
                INSERT INTO card_art_descriptions (
                    art_group_id, description, same_species_multiple_forms, multiple_forms,
                    shiny_in_art, subjects_json, tagger_model, prompt_version, described_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(art_group_id) DO UPDATE SET
                    description = excluded.description,
                    same_species_multiple_forms = excluded.same_species_multiple_forms,
                    multiple_forms = excluded.multiple_forms,
                    shiny_in_art = excluded.shiny_in_art,
                    subjects_json = excluded.subjects_json,
                    tagger_model = excluded.tagger_model,
                    prompt_version = excluded.prompt_version,
                    described_at = excluded.described_at
                """,
                (
                    group_id,
                    record["description"],
                    int(record["same_species_multiple_forms"]),
                    int(record["multiple_forms"]),
                    int(record["shiny_in_art"]),
                    json.dumps(subjects, sort_keys=True),
                    model,
                    prompt_version,
                    now,
                ),
            )
            conn.execute("DELETE FROM card_art_subjects WHERE art_group_id = ?", (group_id,))
            conn.executemany(
                "INSERT INTO card_art_subjects (art_group_id, position, name, kind, dex, role, shiny, form, pose, "
                "holding_doing) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (group_id, s["position"], s["name"], s["kind"], s["dex"], s["role"], s["shiny"], s["form"],
                     s["pose"], s["holding_doing"])
                    for s in subjects
                ],
            )
            written += 1
    return written


def collect_describe_entries(
    conn: sqlite3.Connection,
    result_lines: list[dict[str, Any]],
    manifest: dict[str, Any],
) -> tuple[list[dict[str, Any]], dict[str, str]]:
    name_index = build_pokemon_name_index(conn)
    entries: list[dict[str, Any]] = []
    errors: dict[str, str] = {}
    for line in result_lines:
        custom_id, parsed, error = parse_result_line(line)
        meta = manifest.get(custom_id)
        if meta is None:
            errors[custom_id] = "custom_id not in manifest"
            continue
        if error is not None or parsed is None:
            errors[custom_id] = error or "no output"
            continue
        record, subjects = normalize_description(parsed, name_index=name_index)
        entries.append({"art_group_id": meta["art_group_id"], "record": record, "subjects": subjects})
    return entries, errors


# --- writing ------------------------------------------------------------------


def write_members(conn: sqlite3.Connection, art_group_id: str, members: dict[str, str]) -> None:
    conn.execute("DELETE FROM card_art_group_members WHERE art_group_id = ?", (art_group_id,))
    conn.executemany(
        "INSERT OR REPLACE INTO card_art_group_members (card_id, art_group_id, link_source) VALUES (?, ?, ?)",
        [(card_id, art_group_id, source) for card_id, source in sorted(members.items())],
    )


def write_tagged_groups(
    conn: sqlite3.Connection,
    entries: list[dict[str, Any]],
    *,
    model: str,
    prompt_version: str = PROMPT_VERSION,
    vocab_version: str = VOCAB_VERSION,
) -> int:
    """entries: {art_group_id, representative_card_id, members, tags, rows, alt_text}.
    One transaction for the whole collect: group, then members, then tags."""
    now = utc_now()
    with conn:
        for entry in entries:
            group_id = entry["art_group_id"]
            conn.execute(
                """
                INSERT INTO card_art_groups (
                    art_group_id, representative_card_id, tags_json, alt_text,
                    tagger_model, prompt_version, vocab_version, review_state, tagged_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'auto', ?)
                ON CONFLICT(art_group_id) DO UPDATE SET
                    representative_card_id = excluded.representative_card_id,
                    tags_json = excluded.tags_json,
                    alt_text = excluded.alt_text,
                    tagger_model = excluded.tagger_model,
                    prompt_version = excluded.prompt_version,
                    vocab_version = excluded.vocab_version,
                    review_state = 'auto',
                    tagged_at = excluded.tagged_at
                """,
                (
                    group_id,
                    entry["representative_card_id"],
                    json.dumps(entry["tags"], sort_keys=True),
                    entry["alt_text"],
                    model,
                    prompt_version,
                    vocab_version,
                    now,
                ),
            )
            write_members(conn, group_id, entry["members"])
            conn.execute("DELETE FROM card_art_tags WHERE art_group_id = ?", (group_id,))
            conn.executemany(
                "INSERT INTO card_art_tags (art_group_id, facet, value, role, confidence) VALUES (?, ?, ?, ?, ?)",
                [(group_id, facet, value, role, conf) for facet, value, role, conf in entry["rows"]],
            )
    return len(entries)


def collect_entries(
    conn: sqlite3.Connection,
    result_lines: list[dict[str, Any]],
    manifest: dict[str, Any],
) -> tuple[list[dict[str, Any]], dict[str, str]]:
    """Keyed by custom_id (results arrive in any order). Returns (entries, errors)."""
    name_index = build_pokemon_name_index(conn)
    entries: list[dict[str, Any]] = []
    errors: dict[str, str] = {}
    for line in result_lines:
        custom_id, parsed, error = parse_result_line(line)
        meta = manifest.get(custom_id)
        if meta is None:
            errors[custom_id] = "custom_id not in manifest"
            continue
        if error is not None or parsed is None:
            errors[custom_id] = error or "no output"
            continue
        tags, rows, alt_text = normalize_tags(parsed, name_index=name_index, palette=meta.get("palette"))
        entries.append(
            {
                "art_group_id": meta["art_group_id"],
                "representative_card_id": meta["representative_card_id"],
                "members": meta["members"],
                "tags": tags,
                "rows": rows,
                "alt_text": alt_text,
            }
        )
    return entries, errors


# --- non-Pokémon games (g1 pass) ---------------------------------------------------


def normalize_game_output(
    raw: dict[str, Any], *, character_index: dict[str, str], palette: list[dict[str, Any]] | None = None
) -> tuple[dict[str, Any], list[tuple[str, str, str | None, float]], str | None, dict[str, Any], list[dict[str, Any]]]:
    """g1 output -> (tags_json, tag rows, alt_text, description record, subjects).
    Facets reuse the p1 vocab; resolved character names become `character`
    tags (with role); unresolved names stay plain text in subjects."""
    tags, rows, alt_text = normalize_tags(raw, name_index={}, palette=palette)
    tags.pop("appearing_pokemon", None)
    flat = {(facet, value): (role, conf) for facet, value, role, conf in rows}
    subjects: list[dict[str, Any]] = []
    characters: list[str] = []
    for entry in raw.get("subjects") or []:
        if not isinstance(entry, dict):
            continue
        name = _short(entry.get("name"), SUBJECT_TEXT_MAX)
        if not name:
            continue
        kind = str(entry.get("kind") or "").strip().lower()
        kind = kind if kind in GAME_SUBJECT_KINDS else "other"
        role = str(entry.get("role") or "").strip().lower()
        role = role if role in POKEMON_ROLES else "secondary"
        confidence = _confidence(entry.get("confidence"))
        resolved = resolve_character_name(name, character_index) if kind == "character" else None
        if resolved and confidence >= MIN_CONFIDENCE:
            if resolved not in characters:
                characters.append(resolved)
            key = ("character", resolved.casefold())
            if key not in flat or confidence > flat[key][1]:
                flat[key] = (role, confidence)
        subjects.append({
            "position": len(subjects),
            "name": resolved or name,
            "kind": kind,
            "dex": None,
            "role": role,
            "shiny": "unknown",
            "form": None,
            "pose": _short(entry.get("pose"), SUBJECT_TEXT_MAX),
            "holding_doing": _short(entry.get("holding_doing"), SUBJECT_TEXT_MAX),
        })
        if len(subjects) >= MAX_SUBJECTS:
            break
    tags["characters"] = characters[:MAX_CHARACTERS]
    record = {
        "description": _short(raw.get("description"), DESCRIPTION_MAX) or None,
        "same_species_multiple_forms": False,
        "multiple_forms": False,
        "shiny_in_art": False,
    }
    rows = [(facet, value, role, conf) for (facet, value), (role, conf) in sorted(flat.items())]
    return tags, rows, alt_text, record, subjects


def collect_game_entries(
    conn: sqlite3.Connection, result_lines: list[dict[str, Any]], manifest: dict[str, Any], game: str
) -> tuple[list[dict[str, Any]], dict[str, str]]:
    character_index = build_character_index(conn, game)
    entries: list[dict[str, Any]] = []
    errors: dict[str, str] = {}
    for line in result_lines:
        custom_id, parsed, error = parse_result_line(line)
        meta = manifest.get(custom_id)
        if meta is None:
            errors[custom_id] = "custom_id not in manifest"
            continue
        if error is not None or parsed is None:
            errors[custom_id] = error or "no output"
            continue
        tags, rows, alt_text, record, subjects = normalize_game_output(
            parsed, character_index=character_index, palette=meta.get("palette")
        )
        entries.append({
            "art_group_id": meta["art_group_id"],
            "representative_card_id": meta["representative_card_id"],
            "members": meta["members"],
            "tags": tags,
            "rows": rows,
            "alt_text": alt_text,
            "record": record,
            "subjects": subjects,
        })
    return entries, errors


def write_game_entries(conn: sqlite3.Connection, entries: list[dict[str, Any]], *, model: str, prompt_version: str) -> int:
    """Tags into the p1 tables, description + subjects into the p2 tables, one prompt_version."""
    written = write_tagged_groups(conn, entries, model=model, prompt_version=prompt_version)
    write_descriptions(conn, entries, model=model, prompt_version=prompt_version)
    return written


def sync_members(conn: sqlite3.Connection, groups: list[ArtGroup]) -> int:
    tagged = {str(r[0]) for r in conn.execute("SELECT art_group_id FROM card_art_groups")}
    count = 0
    with conn:
        for group in groups:
            if group.art_group_id in tagged:
                write_members(conn, group.art_group_id, group.members)
                count += 1
    return count


# --- CLI ----------------------------------------------------------------------


def _write_local(
    out_dir: Path, stem: str, requests: list[dict[str, Any]], manifest: dict[str, Any], model: str,
    prompt_version: str = PROMPT_VERSION, options: dict[str, Any] | None = None,
) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    jsonl = out_dir / f"{stem}.requests.jsonl"
    with jsonl.open("w", encoding="utf-8") as handle:
        for request in requests:
            handle.write(json.dumps(request) + "\n")
    (out_dir / f"{stem}.manifest.json").write_text(
        json.dumps({"model": model, "prompt_version": prompt_version, "vocab_version": VOCAB_VERSION,
                    **(options or {}), "groups": manifest})
    )
    return jsonl


def _chunks(items: list[Any], size: int) -> Iterable[list[Any]]:
    for start in range(0, len(items), size):
        yield items[start : start + size]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--database", default=str(BACKEND_ROOT / "data" / "spotlight_scanner.sqlite"))
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--estimate", action="store_true")
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--submit", action="store_true")
    mode.add_argument("--collect", metavar="BATCH_ID")
    mode.add_argument("--sync-members", action="store_true")
    mode.add_argument("--build-text-index", action="store_true")
    parser.add_argument("--model", default=DEFAULT_MODEL, choices=sorted(MODEL_PRICES))
    parser.add_argument("--prompt", default=PROMPT_VERSION, choices=PROMPT_CHOICES,
                        help="p1 = facet tags; p2-describe = subjects + description pass over tagged groups")
    parser.add_argument("--max-edge", type=int, default=MAX_EDGE,
                        help="long edge of the sent image in px (never upscaled; sources are <=1024)")
    parser.add_argument("--effort", default=DEFAULT_EFFORT, choices=EFFORT_CHOICES)
    parser.add_argument("--tiles", action="store_true",
                        help="also send 4 zoomed 2x2 tiles of the card (each enlarged to --max-edge)")
    parser.add_argument("--redescribe", action="store_true",
                        help="p2: include groups already described under this prompt (experiments)")
    parser.add_argument("--game", default="pokemon", choices=("pokemon", *GAME_LABELS),
                        help="non-Pokémon games use the one-pass g1 prompt (stored as g1-<game>)")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--card-ids-file", help="newline-separated card ids (bake-off subset)")
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    parser.add_argument("--out", default=str(DEFAULT_OUT_DIR))
    args = parser.parse_args(argv)

    conn = connect(args.database)
    # Art tables may not exist yet on a DB the server hasn't migrated.
    apply_schema(conn, BACKEND_ROOT / "schema.sql")
    out_dir = Path(args.out)
    try:
        if args.collect:
            manifest_path = out_dir / f"{args.collect}.manifest.json"
            manifest_doc = json.loads(manifest_path.read_text())
            batch = retrieve_batch(args.collect)
            if batch.get("processing_status") != "ended":
                print(f"batch {args.collect} is {batch.get('processing_status')}; counts={batch.get('request_counts')}")
                return 0
            # Keep the raw results: re-collect and spend accounting without refetching.
            results_path = out_dir / f"{args.collect}.results.jsonl"
            if results_path.exists():
                result_lines = [json.loads(line) for line in results_path.read_text().splitlines() if line.strip()]
            else:
                result_lines = fetch_results(batch)
                results_path.write_text("".join(json.dumps(line) + "\n" for line in result_lines))
            cost = actual_cost(result_lines, manifest_doc["model"])
            collected_game = prompt_game(str(manifest_doc.get("prompt_version") or ""))
            if collected_game is not None:
                entries, errors = collect_game_entries(conn, result_lines, manifest_doc["groups"], collected_game)
                written = write_game_entries(
                    conn, entries, model=manifest_doc["model"], prompt_version=manifest_doc["prompt_version"]
                )
            elif manifest_doc.get("prompt_version") in DESCRIBE_PROMPTS:
                entries, errors = collect_describe_entries(conn, result_lines, manifest_doc["groups"])
                written = write_descriptions(
                    conn, entries, model=manifest_doc["model"], prompt_version=manifest_doc["prompt_version"]
                )
            else:
                entries, errors = collect_entries(conn, result_lines, manifest_doc["groups"])
                written = write_tagged_groups(conn, entries, model=manifest_doc["model"])
            for custom_id, error in sorted(errors.items()):
                print(f"[art-tag] {custom_id}: {error}", file=sys.stderr)
            indexed = build_art_text_index(conn)
            print(json.dumps({"written": written, "errors": len(errors), "text_index_rows": indexed, "cost": cost}))
            return 0

        if args.build_text_index:
            print(json.dumps({"text_index_rows": build_art_text_index(conn)}))
            return 0

        prompt = args.prompt
        if args.game != "pokemon":
            prompt = game_prompt_version(args.game)
        elif prompt == GAME_PROMPT:
            parser.error("--prompt g1 needs a non-Pokémon --game")
        if args.sync_members:
            print(json.dumps({"groups_synced": sync_members(conn, compute_art_groups(conn, game=args.game))}))
            return 0

        card_ids = None
        if args.card_ids_file:
            card_ids = {line.strip() for line in Path(args.card_ids_file).read_text().splitlines() if line.strip()}
        options = {"max_edge": args.max_edge, "effort": args.effort, "tiles": args.tiles}
        if prompt in DESCRIBE_PROMPTS:
            candidates = select_describe_groups(
                conn, card_ids=card_ids, limit=args.limit, prompt_version=prompt, redescribe=args.redescribe
            )
        else:
            candidates = select_groups(
                conn, compute_art_groups(conn, game=args.game), card_ids=card_ids, limit=args.limit, prompt_version=prompt
            )
        if args.estimate:
            print(json.dumps(estimate_cost(len(candidates), model=args.model, prompt_version=prompt, **options), indent=2))
            return 0

        if args.dry_run:
            requests, manifest, failed = prepare_batch(candidates, model=args.model, prompt_version=prompt, **options)
            sizes = [tuple(m["image_size"]) for m in manifest.values()]
            print(json.dumps(estimate_cost(len(requests), model=args.model, image_sizes=sizes, prompt_version=prompt, **options)))
            path = _write_local(out_dir, f"dry-run-{int(time.time())}", requests, manifest, args.model, prompt, options)
            print(f"wrote {len(requests)} requests to {path} ({len(failed)} image failures)")
            return 0

        # Fetch + submit one chunk at a time: bounded memory, and a network drop
        # mid-run loses at most one chunk. Groups already in a submitted batch
        # (manifest in --out) are skipped, so a re-run never pays for them twice.
        in_flight: set[str] = set()
        for manifest_path in out_dir.glob("msgbatch_*.manifest.json"):
            doc = json.loads(manifest_path.read_text())
            if doc.get("prompt_version", PROMPT_VERSION) == prompt:
                in_flight.update(doc.get("groups", {}).keys())
        if in_flight:
            before = len(candidates)
            candidates = [c for c in candidates if custom_id_for(c.group.art_group_id) not in in_flight]
            print(f"skipping {before - len(candidates)} groups already in submitted batches", flush=True)
        submitted = failed_total = 0
        for candidate_chunk in _chunks(candidates, max(1, args.batch_size)):
            requests, manifest, failed = prepare_batch(candidate_chunk, model=args.model, prompt_version=prompt, **options)
            failed_total += len(failed)
            if not requests:
                continue
            batch = submit_batch(requests)
            _write_local(out_dir, str(batch["id"]), requests, manifest, args.model, prompt, options)
            submitted += len(requests)
            print(f"submitted {batch['id']} ({len(requests)} requests; {submitted}/{len(candidates)} total, {failed_total} image failures)", flush=True)
        return 0
    finally:
        conn.close()


if __name__ == "__main__":
    sys.exit(main())
