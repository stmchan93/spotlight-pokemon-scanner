"""Offline, read-only: card-id lists for the p2-describe pass (tag_card_art.py --prompt p2-describe).

Writes one representative card id per art group (feed to --card-ids-file):

  test50       labeled cards from qa/art-search-eval/themes.json (shiny_in_background and
               multiple_forms_in_art positives/negatives first, then other labeled
               positives and hard negatives) - the paid pilot
  scene_heavy  groups likely to have several subjects (secondary/background/cameo
               Pokémon, group_shot, 2+ Pokémon tags, or an alt_text naming several)
  rest         every other tagged Pokémon art group

Lists are disjoint. No network, no writes to the DB.

    backend/.venv/bin/python backend/tools/build_p2_describe_lists.py \\
        --database backend/data/spotlight_scanner.sqlite
"""

from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
from pathlib import Path
from typing import Any

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
for path in (BACKEND_ROOT, BACKEND_ROOT / "tools"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from art_search import build_pokemon_name_index  # noqa: E402
from eval_art_search import DEFAULT_THEMES, RAINBOW_RARITIES, _label_text, resolve_label  # noqa: E402

DEFAULT_OUT = BACKEND_ROOT / "data" / "art_tag_batches" / "p2-lists"
TEST_TARGET = 50
SPECIFIC_CAP = 2  # groups per label (reprints / EN+JP can be wide), most scene-heavy first
POKEMON_ANY_CAP = 1
HARD_NEGATIVES_EACH = 2
# alt_text naming several subjects. " and a <x>" / "two <x>" count only when x
# is a Pokémon or a person ("a sword and a shield", "two hands" do not).
SCENE_ALT_WORDS = re.compile(
    r"\b(several|multiple|group of|pair of|crowd|together|alongside|trio|duo|three|four|five|many)\b"
)
SUBJECT_AFTER = re.compile(r"\b(?:and an?|and its|and their|two|with an?)\s+([a-z][\w.'-]*(?:\s+[a-z][\w.'-]*)?)")
PERSON_WORDS = {
    "trainer", "trainers", "girl", "girls", "boy", "boys", "man", "woman", "child", "children", "kid", "kids",
    "person", "people", "professor", "friend", "friends", "pokemon", "pokémon",
}
# Main-subject shiny cards: hard negatives for shiny_in_art (rule = non-main shiny only).
SHINY_VAULT_SQL = (
    "SELECT g.art_group_id FROM card_art_groups g JOIN cards c ON c.id = g.representative_card_id "
    "WHERE c.game = 'pokemon' AND c.set_name LIKE '%Shiny Vault%' ORDER BY g.art_group_id LIMIT ?"
)


def pokemon_groups(conn: sqlite3.Connection) -> dict[str, str]:
    """art_group_id -> representative card id, Pokémon only."""
    return {
        str(r[0]): str(r[1])
        for r in conn.execute(
            "SELECT g.art_group_id, g.representative_card_id FROM card_art_groups g "
            "JOIN cards c ON c.id = g.representative_card_id WHERE c.game = 'pokemon'"
        )
    }


def scene_heavy_groups(conn: sqlite3.Connection) -> dict[str, list[str]]:
    """art_group_id -> reasons it counts as scene-heavy."""
    reasons: dict[str, list[str]] = {}

    def add(sql: str, reason: str, params: tuple = ()) -> None:
        for (group_id,) in conn.execute(sql, params):
            reasons.setdefault(str(group_id), []).append(reason)

    add("SELECT DISTINCT art_group_id FROM card_art_tags WHERE facet = 'pokemon' AND role IN "
        "('secondary', 'background', 'cameo')", "non_main_pokemon")
    add("SELECT art_group_id FROM card_art_tags WHERE facet = 'composition' AND value = 'group_shot'", "group_shot")
    add("SELECT art_group_id FROM card_art_tags WHERE facet = 'pokemon' GROUP BY art_group_id "
        "HAVING COUNT(*) >= 2", "2plus_pokemon")
    names = build_pokemon_name_index(conn)
    for group_id, alt_text in conn.execute("SELECT art_group_id, alt_text FROM card_art_groups"):
        if alt_text and alt_text_names_several(str(alt_text), names):
            reasons.setdefault(str(group_id), []).append("alt_text_several")
    return reasons


def alt_text_names_several(alt_text: str, names: dict[str, int]) -> bool:
    text = alt_text.casefold()
    if SCENE_ALT_WORDS.search(text):
        return True
    words = re.findall(r"[\w.'-]+", text)
    dexes = {names[w] for w in words if w in names}
    dexes |= {names[f"{a} {b}"] for a, b in zip(words, words[1:]) if f"{a} {b}" in names}
    if len(dexes) >= 2:
        return True
    for match in SUBJECT_AFTER.finditer(text):
        phrase = match.group(1)
        first = phrase.split()[0]
        if first in PERSON_WORDS or first in names or phrase in names or first.rstrip("s") in names:
            return True
    return False


def build_test_set(conn: sqlite3.Connection, themes: dict[str, Any], heavy: dict[str, list[str]],
                   valid: dict[str, str]) -> tuple[list[str], list[dict[str, Any]]]:
    picked: dict[str, str] = {}  # group -> why
    report: list[dict[str, Any]] = []
    by_id = {t["id"]: t for t in themes["themes"]}

    def take(theme_id: str, kind: str, entry: Any, *, loose: bool) -> None:
        resolved = resolve_label(conn, entry, loose=loose)
        groups = sorted((g for g in resolved["groups"] if g in valid),
                        key=lambda g: (-len(heavy.get(g, [])), g))
        cap = POKEMON_ANY_CAP if kind == "pokemon_any" else SPECIFIC_CAP
        chosen = [g for g in groups if g not in picked][:cap]
        for group in chosen:
            picked[group] = f"{theme_id}:{kind}"
        report.append({"theme": theme_id, "kind": kind, "label": _label_text(entry), "loose": loose,
                       "groups_resolved": len(groups), "picked": chosen,
                       **({"unresolved": resolved["unresolved"]} if resolved.get("unresolved") else {})})

    def theme_labels(theme_id: str, *, borderline: bool) -> None:
        theme = by_id[theme_id]
        for entry in [*(theme.get("positives") or []), *(theme.get("named_in_post") or [])]:
            take(theme_id, "positive", entry, loose=bool(entry.get("ambiguous")))
        for name in [*(theme.get("pokemon_any") or []), *(theme.get("pokemon_mostly") or [])]:
            take(theme_id, "pokemon_any", name, loose=True)
        for entry in theme.get("negatives") or []:
            take(theme_id, "negative", entry, loose=False)
        if borderline:
            for name in theme.get("borderline") or []:
                text = str(name)
                if "(" in text:  # "Wugtrio (Paldean Fates)"
                    base, _, rest = text.partition("(")
                    take(theme_id, "borderline", {"name": base.strip(), "set": rest.rstrip(")").strip()}, loose=False)
                else:
                    take(theme_id, "borderline", text, loose=True)

    # 1. The two themes this pass exists for: every resolvable label.
    theme_labels("shiny_in_background", borderline=True)
    theme_labels("multiple_forms_in_art", borderline=False)

    # 2. Hard negatives: main-subject shinies and Rainbow Rare foils.
    for (group_id,) in conn.execute(SHINY_VAULT_SQL, (HARD_NEGATIVES_EACH,)):
        if str(group_id) in valid:
            picked.setdefault(str(group_id), "hard_negative:shiny_vault_main_subject")
    placeholders = ",".join("?" for _ in RAINBOW_RARITIES)
    for (group_id,) in conn.execute(
        f"SELECT g.art_group_id FROM card_art_groups g JOIN cards c ON c.id = g.representative_card_id "
        f"WHERE c.game = 'pokemon' AND c.rarity IN ({placeholders}) ORDER BY g.art_group_id LIMIT ?",
        (*RAINBOW_RARITIES, HARD_NEGATIVES_EACH),
    ):
        picked.setdefault(str(group_id), "hard_negative:rainbow_rare")

    # 3. Fill with other specific labeled positives until the target.
    for theme_id in ("rainbow_in_art", "gluttony_eating_food", "nu_metal_hands_pose", "kanto_illustration_rares"):
        theme = by_id[theme_id]
        for entry in [*(theme.get("positives") or []), *(theme.get("named_in_post") or [])]:
            if len(picked) >= TEST_TARGET:
                break
            if not entry.get("ambiguous"):
                take(theme_id, "fill_positive", entry, loose=False)
    return [valid[g] for g in picked], [{"group": g, "why": why} for g, why in picked.items()] + report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--database", default=str(BACKEND_ROOT / "data" / "spotlight_scanner.sqlite"))
    parser.add_argument("--themes", default=str(DEFAULT_THEMES))
    parser.add_argument("--out", default=str(DEFAULT_OUT))
    args = parser.parse_args(argv)

    conn = sqlite3.connect(f"file:{args.database}?mode=ro", uri=True)
    try:
        valid = pokemon_groups(conn)
        heavy = {g: r for g, r in scene_heavy_groups(conn).items() if g in valid}
        themes = json.loads(Path(args.themes).read_text())
        test_ids, test_report = build_test_set(conn, themes, heavy, valid)
    finally:
        conn.close()

    rep_to_group = {rep: group for group, rep in valid.items()}
    test_groups = {rep_to_group[rep] for rep in test_ids}
    scene_ids = sorted(valid[g] for g in heavy if g not in test_groups)
    rest_ids = sorted(valid[g] for g in valid if g not in heavy and g not in test_groups)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for name, ids in (("test50", test_ids), ("scene_heavy", scene_ids), ("rest", rest_ids)):
        (out / f"{name}.card_ids.txt").write_text("".join(f"{card_id}\n" for card_id in ids))
    (out / "test50.labels.json").write_text(json.dumps(test_report, indent=2, ensure_ascii=False))
    reason_counts: dict[str, int] = {}
    for g, reasons in heavy.items():
        if g not in test_groups:
            for reason in reasons:
                reason_counts[reason] = reason_counts.get(reason, 0) + 1
    print(json.dumps({
        "pokemon_groups": len(valid),
        "test50": len(test_ids),
        "scene_heavy": len(scene_ids),
        "scene_heavy_reasons": reason_counts,
        "rest": len(rest_ids),
        "out": str(out),
    }, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
