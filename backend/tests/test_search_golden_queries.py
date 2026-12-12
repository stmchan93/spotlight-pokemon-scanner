"""Golden queries for the smart search box's rules parser (search_rules.parse_search_query).

One row per query a collector would really type, with the exact parse expected.
None means the rules must NOT answer (open questions, rankings, sets, typos):
the model handles those. Add a row here for every search bug before fixing it.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from mcp_server.assistant.search_rules import normalize_words, parse_search_query  # noqa: E402

# Realistic catalog names, incl. names holding art / game / rarity / price words.
CARD_NAMES = (
    "Charizard", "Charizard ex", "Dark Charizard", "Pikachu", "Pikachu ex", "Pikachu VMAX", "Pikachu with Grey Felt Hat",
    "Pikachu & Zekrom GX", "Eevee", "Umbreon VMAX", "Umbreon ex", "Gengar", "Mew ex", "Mewtwo", "Team Rocket's Mewtwo ex",
    "Lillie's Clefairy ex", "Snorlax", "Exeggcute", "Sylveon", "Rayquaza VMAX", "Lugia V", "Gardevoir ex", "Blastoise",
    "Mimikyu", "Psyduck", "Mr. Mime", "Farfetch'd", "Ho-Oh", "Iono", "Professor's Research", "Boss's Orders",
    "Pokémon Catcher", "Pokémon Center Lady", "Night Stretcher", "Rainbow Energy", "Beach Court", "Lost City",
    "Trainers' Mail", "20 Damage Boost", "Under the Sea", "Monkey.D.Luffy", "Roronoa Zoro", "Nami",
    "Mickey Mouse - Brave Little Tailor", "Elsa - Snow Queen", "Stitch - Rock Star", "Sir Hiss - Aimless",
    # Real name that makes "pikachus" a gram: a plural query must still read "Pikachu".
    "Pikachu's Summer Vacation",
    # "eevee on the" is a gram here: "eevee on the beach" must not take it as the name.
    "Eevee on the Ball",
)


def _grams() -> frozenset[tuple[str, ...]]:
    grams: set[tuple[str, ...]] = set()
    for name in CARD_NAMES:
        tokens = normalize_words(name)
        for size in range(1, min(5, len(tokens)) + 1):
            for start in range(len(tokens) - size + 1):
                grams.add(tuple(tokens[start:start + size]))
    return frozenset(grams)


GRAMS = _grams()


def P(text: str) -> tuple[str, dict[str, Any], str]:
    """A plain name search."""
    return "plain", {"text": text}, "relevance"


def S(sort: str = "relevance", **card_filter: Any) -> tuple[str, dict[str, Any], str]:
    """A structured search."""
    return "search", card_filter, sort


ALT = ["sir", "illustration"]
# V / VMAX / VSTAR / GX alt arts are printed as Rare Ultra / Rare Rainbow / Rare Secret.
SWSH_ALT = ["sir", "illustration", "ultra", "secret"]
JP = "Japanese"

GOLDEN: list[tuple[str, Any]] = [
    # --- plain names -------------------------------------------------------------
    ("charizard", P("Charizard")),
    ("Charizard", P("Charizard")),
    ("pikachu", P("Pikachu")),
    ("charizard ex", P("Charizard ex")),
    ("umbreon vmax", P("Umbreon VMAX")),
    ("lugia v", P("Lugia V")),
    ("dark charizard", P("Dark Charizard")),
    ("pikachu & zekrom gx", P("Pikachu Zekrom GX")),
    ("mr. mime", P("Mr Mime")),
    ("mr mime", P("Mr Mime")),
    ("farfetch'd", P("Farfetchd")),
    ("ho-oh", P("Ho Oh")),
    ("professor's research", P("Professors Research")),
    ("boss's orders", P("Bosss Orders")),
    ("iono", P("Iono")),
    ("exeggcute", P("Exeggcute")),
    ("luffy", P("Luffy")),
    ("monkey d luffy", P("Monkey D Luffy")),
    ("Monkey.D.Luffy", P("Monkey D Luffy")),
    ("roronoa zoro", P("Roronoa Zoro")),
    ("mickey mouse", P("Mickey Mouse")),
    ("mickey mouse brave little tailor", P("Mickey Mouse Brave Little Tailor")),
    ("team rocket's mewtwo ex", P("Team Rockets Mewtwo ex")),
    ("pikachu with grey felt hat", P("Pikachu With Grey Felt Hat")),
    ("sylveon cards", P("Sylveon")),
    ("charizard card", P("Charizard")),
    ("charizard price", P("Charizard")),
    ("show me charizard", P("Charizard")),
    ("find me a pikachu", P("Pikachu")),
    # Names made of art / game / rarity / filler words stay names.
    ("night stretcher", P("Night Stretcher")),
    ("rainbow energy", P("Rainbow Energy")),
    ("beach court", P("Beach Court")),
    ("lost city", P("Lost City")),
    ("under the sea", P("Under The Sea")),
    ("pokemon catcher", P("Pokemon Catcher")),
    ("pokémon center lady", P("Pokemon Center Lady")),
    ("elsa snow queen", P("Elsa Snow Queen")),
    ("sir hiss", P("Sir Hiss")),
    ("20 damage boost", P("20 Damage Boost")),
    ("trainers mail", P("Trainers Mail")),
    # --- names + collector numbers (plain; the catalog search reads the number) ---
    ("charizard 4/102", P("Charizard 4 102")),
    ("pikachu 25", P("Pikachu 25")),
    ("charizard 199", P("Charizard 199")),
    ("charizard ex 223/197", P("Charizard ex 223 197")),
    ("pikachu 025/165", P("Pikachu 025 165")),
    ("blastoise 9/102", P("Blastoise 9 102")),
    # --- plurals --------------------------------------------------------------------
    ("pikachus", P("Pikachu")),
    ("charizards", P("Charizard")),
    ("eevees", P("Eevee")),
    ("snorlaxes", P("Snorlax")),
    ("dark charizards", P("Dark Charizard")),
    ("pikachu's", P("Pikachu")),
    ("Pikachus more than 10000", S(text="Pikachu", price_min_usd=10000.0)),
    ("japanese pikachus under 50", S(text="Pikachu", language=JP, price_max_usd=50.0)),
    ("cheapest gengars", S("price_asc", text="Gengar")),
    ("pikachu's summer vacation", P("Pikachus Summer Vacation")),
    # --- price caps -------------------------------------------------------------
    ("pikachu under 20", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu under $20", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu below 20", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu less than $20", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu cheaper than 20", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu up to 20 dollars", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu at most $20", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu max $20", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu no more than 20", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu $20 or less", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu $20 and under", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu 20 dollars or less", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu for under 20 bucks", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu <20", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu under20", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu under $20.", S(text="Pikachu", price_max_usd=20.0)),
    ("under 20", S(price_max_usd=20.0)),
    ("cards under $5", S(price_max_usd=5.0)),
    ("under $20 pikachu", S(text="Pikachu", price_max_usd=20.0)),
    ("pikachu under $1.50", S(text="Pikachu", price_max_usd=1.5)),
    # --- price floors ------------------------------------------------------------
    ("charizard over 100", S(text="Charizard", price_min_usd=100.0)),
    ("charizard above $100", S(text="Charizard", price_min_usd=100.0)),
    ("charizard more than $100", S(text="Charizard", price_min_usd=100.0)),
    ("charizard greater than 100", S(text="Charizard", price_min_usd=100.0)),
    ("charizard at least $100", S(text="Charizard", price_min_usd=100.0)),
    ("charizard min 100", S(text="Charizard", price_min_usd=100.0)),
    ("charizard $100 or more", S(text="Charizard", price_min_usd=100.0)),
    ("charizard $100 and up", S(text="Charizard", price_min_usd=100.0)),
    ("charizard $100+", S(text="Charizard", price_min_usd=100.0)),
    ("charizard 100+", S(text="Charizard", price_min_usd=100.0)),
    ("charizard over $1k", S(text="Charizard", price_min_usd=1000.0)),
    ("charizard over 10k", S(text="Charizard", price_min_usd=10000.0)),
    ("charizard over $1,000", S(text="Charizard", price_min_usd=1000.0)),
    ("charizard over 1.5k", S(text="Charizard", price_min_usd=1500.0)),
    ("charizard worth over $500", S(text="Charizard", price_min_usd=500.0)),
    ("cards worth more than 1000", S(price_min_usd=1000.0)),
    ("pikachu cards worth under $10", S(text="Pikachu", price_max_usd=10.0)),
    # --- price ranges ------------------------------------------------------------
    ("pikachu between 10 and 30", S(text="Pikachu", price_min_usd=10.0, price_max_usd=30.0)),
    ("pikachu between $10 and $30", S(text="Pikachu", price_min_usd=10.0, price_max_usd=30.0)),
    ("pikachu $10-$30", S(text="Pikachu", price_min_usd=10.0, price_max_usd=30.0)),
    ("pikachu $10-30", S(text="Pikachu", price_min_usd=10.0, price_max_usd=30.0)),
    ("pikachu 10-30 dollars", S(text="Pikachu", price_min_usd=10.0, price_max_usd=30.0)),
    ("pikachu 10 to 30 bucks", S(text="Pikachu", price_min_usd=10.0, price_max_usd=30.0)),
    ("pikachu from $10 to $30", S(text="Pikachu", price_min_usd=10.0, price_max_usd=30.0)),
    ("pikachu over 5 under 20", S(text="Pikachu", price_min_usd=5.0, price_max_usd=20.0)),
    ("charizard $1k-$5k", S(text="Charizard", price_min_usd=1000.0, price_max_usd=5000.0)),
    # --- sorting -----------------------------------------------------------------
    ("cheapest charizard", S("price_asc", text="Charizard")),
    ("cheap charizard ex", S("price_asc", text="Charizard ex")),
    ("budget eevee", S("price_asc", text="Eevee")),
    ("least expensive pikachu", S("price_asc", text="Pikachu")),
    ("affordable umbreon", S("price_asc", text="Umbreon")),
    ("most expensive pikachu", S("price_desc", text="Pikachu")),
    ("priciest umbreon", S("price_desc", text="Umbreon")),
    ("most valuable charizard", S("price_desc", text="Charizard")),
    ("expensive gengar", S("price_desc", text="Gengar")),
    ("pikachu highest price", S("price_desc", text="Pikachu")),
    ("charizard price high to low", S("price_desc", text="Charizard")),
    ("charizard price low to high", S("price_asc", text="Charizard")),
    ("newest pikachu", S("newest", text="Pikachu")),
    ("latest charizard cards", S("newest", text="Charizard")),
    ("most expensive cards", S("price_desc")),
    ("cheapest", S("price_asc")),
    ("cheapest charizard under $50", S("price_asc", text="Charizard", price_max_usd=50.0)),
    # --- rarities ----------------------------------------------------------------
    ("alt arts", S(rarity_bucket=ALT)),
    ("umbreon alt art", S(text="Umbreon", rarity_bucket=ALT)),
    ("umbreon vmax alternate art", S(text="Umbreon VMAX", rarity_bucket=SWSH_ALT)),
    ("pikachu sir", S(text="Pikachu", rarity_bucket=["sir"])),
    ("charizard SIRs", S(text="Charizard", rarity_bucket=["sir"])),
    ("special illustration rares", S(rarity_bucket=["sir"])),
    ("gengar sar", S(text="Gengar", rarity_bucket=["sir"])),
    ("pikachu ir", S(text="Pikachu", rarity_bucket=["illustration"])),
    ("illustration rares under 10", S(rarity_bucket=["illustration"], price_max_usd=10.0)),
    ("full art pikachu", S(text="Pikachu", rarity_bucket=["ultra"])),
    ("full arts under 20", S(rarity_bucket=["ultra"], price_max_usd=20.0)),
    ("secret rare charizard", S(text="Charizard", rarity_bucket=["secret"])),
    ("charizard secret", S(text="Charizard", rarity_bucket=["secret"])),
    ("rainbow rare pikachu", S(text="Pikachu", rarity_bucket=["secret"])),
    ("hyper rares", S(rarity_bucket=["secret"])),
    ("shiny charizard", S(text="Charizard", rarity_bucket=["shiny"])),
    ("shinies under 5", S(rarity_bucket=["shiny"], price_max_usd=5.0)),
    ("pikachu promo", S(text="Pikachu", rarity_bucket=["promo"])),
    ("most expensive sirs", S("price_desc", rarity_bucket=["sir"])),
    # --- languages ---------------------------------------------------------------
    ("japanese pikachu", S(text="Pikachu", language=JP)),
    ("jp charizard ex", S(text="Charizard ex", language=JP)),
    ("pikachu jpn", S(text="Pikachu", language=JP)),
    ("english umbreon vmax", S(text="Umbreon VMAX", language="English")),
    ("japanese cards under 10", S(language=JP, price_max_usd=10.0)),
    ("japanese and english pikachu", None),  # two languages: model
    # --- games -------------------------------------------------------------------
    ("one piece alt arts", S(game="onepiece", rarity_bucket=ALT)),
    ("cheapest one piece cards", S("price_asc", game="onepiece")),
    ("lorcana under 5", S(game="lorcana", price_max_usd=5.0)),
    ("disney lorcana elsa", S(game="lorcana", text="Elsa")),
    ("pokemon cards over $500", S(game="pokemon", price_min_usd=500.0)),
    ("pokémon charizard", S(game="pokemon", text="Charizard")),
    ("one piece luffy", S(game="onepiece", text="Luffy")),
    ("gundam", S(game="gundam")),
    ("riftbound cards", S(game="riftbound")),
    ("pokemon vs one piece", None),  # two games: model
    # --- art descriptions --------------------------------------------------------
    ("cute", S(mood=["cute"])),
    ("cute cards", S(mood=["cute"])),
    ("cute pokemon", S(mood=["cute"], game="pokemon")),
    ("cute eevee", S(mood=["cute"], text="Eevee")),
    ("cute exeggcute", S(mood=["cute"], text="Exeggcute")),
    ("cozy cards under 10", S(mood=["cozy"], price_max_usd=10.0)),
    ("sleeping snorlax", S(activity=["sleeping"], text="Snorlax")),
    ("sleepy pokemon", S(activity=["sleeping"], game="pokemon")),
    ("pikachu in the rain", S(weather_time=["rain"], text="Pikachu")),
    ("pikachu at night", S(weather_time=["night"], text="Pikachu")),
    ("eevee in the snow", S(weather_time=["snow"], text="Eevee")),
    ("cards at the beach", S(scene=["beach"])),
    ("underwater pokemon", S(scene=["ocean_underwater"], game="pokemon")),
    ("spooky cards", S(mood=["spooky"])),
    ("halloween pikachu", S(mood=["spooky"], text="Pikachu")),
    ("christmas cards", S(mood=["festive"])),
    ("sad pokemon", S(mood=["melancholy"], game="pokemon")),
    ("pikachu sunset", S(weather_time=["sunset_sunrise"], text="Pikachu")),
    ("cute cozy cards", S(mood=["cute", "cozy"])),
    ("pokemon eating food", S(activity=["eating"], objects=["food"], game="pokemon")),
    # --- names with art / rarity / game words plus a filter ----------------------
    ("rainbow energy under 5", S(text="Rainbow Energy", price_max_usd=5.0)),
    ("cheapest night stretcher", S("price_asc", text="Night Stretcher")),
    ("beach court under $2", S(text="Beach Court", price_max_usd=2.0)),
    ("under the sea under 5", S(text="Under The Sea", price_max_usd=5.0)),
    ("pokemon catcher under 5", S(text="Pokemon Catcher", price_max_usd=5.0)),
    ("cheapest pokemon center lady", S("price_asc", text="Pokemon Center Lady")),
    ("sir hiss under 5", S(text="Sir Hiss", price_max_usd=5.0)),
    ("japanese rainbow energy", S(text="Rainbow Energy", language=JP)),
    ("elsa snow queen under 10", S(text="Elsa Snow Queen", price_max_usd=10.0)),
    ("pokemon catchers under 5", S(text="Pokemon Catcher", price_max_usd=5.0)),
    ("cute under the sea", S(mood=["cute"], text="Under The Sea")),
    ("eevee on the ball", P("Eevee On The Ball")),
    ("eevee on the beach", S(scene=["beach"], text="Eevee")),
    # --- combos ------------------------------------------------------------------
    ("japanese pikachu alt arts under $50", S(text="Pikachu", language=JP, rarity_bucket=ALT, price_max_usd=50.0)),
    ("cheapest one piece alt arts", S("price_asc", game="onepiece", rarity_bucket=ALT)),
    ("english charizard ex sir over $100", S(text="Charizard ex", language="English", rarity_bucket=["sir"],
                                              price_min_usd=100.0)),
    ("most expensive japanese sirs", S("price_desc", language=JP, rarity_bucket=["sir"])),
    ("cute japanese pokemon under 10", S(mood=["cute"], language=JP, game="pokemon", price_max_usd=10.0)),
    ("sleeping snorlax under 20", S(activity=["sleeping"], text="Snorlax", price_max_usd=20.0)),
    ("umbreon vmax alt art under $1k", S(text="Umbreon VMAX", rarity_bucket=SWSH_ALT, price_max_usd=1000.0)),
    ("show me cheap cute eevee cards", S("price_asc", mood=["cute"], text="Eevee")),
    ("shiny japanese charizard between $20 and $80", S(text="Charizard", language=JP, rarity_bucket=["shiny"],
                                                       price_min_usd=20.0, price_max_usd=80.0)),
    # --- casing / punctuation / spacing ------------------------------------------
    ("  PIKACHU   under $20  ", S(text="Pikachu", price_max_usd=20.0)),
    ("Charizard!!", P("Charizard")),
    ("pikachu, under 20", S(text="Pikachu", price_max_usd=20.0)),
    ("CHEAPEST Japanese Umbreon VMAX", S("price_asc", text="Umbreon VMAX", language=JP)),
    ("Cute Cards Under $20", S(mood=["cute"], price_max_usd=20.0)),
    # --- model only: questions ---------------------------------------------------
    ("is charizard a good investment?", None),
    ("what is the most expensive pikachu", None),
    ("how much is charizard worth", None),
    ("should i grade my umbreon", None),
    ("charizard?", None),
    ("which eevee is cheapest", None),
    ("who drew pikachu with grey felt hat", None),
    # --- model only: shapes the rules can't express --------------------------------
    ("top 10 pikachu", None),
    ("best charizard to buy", None),
    ("my cards under 20", None),
    ("psa 10 charizard", None),
    ("base set charizard", None),
    ("evolving skies alt arts", None),
    ("charizard gainers this week", None),
    ("sealed under 100", S(product="sealed", price_max_usd=100.0)),
    ("pikachu or eevee", None),
    ("charizard vs blastoise", None),
    ("cards by mitsuhiro arita", None),
    ("pikachu with a hat", None),
    ("korean pikachu", None),
    ("charizard over a grand", None),  # "a grand" is slang, not a number
    ("pikachu around $20", None),  # approximate price
    ("pikachu $20", None),  # price with no direction
    ("pikachu 10-30", None),  # may be a card number
    ("charizard 4/102 under 50", None),  # name+number with a filter: model
    ("cute dogs", None),
    ("moonbreon", S(text="Umbreon VMAX 215", set="Evolving Skies")),
    ("team rocket mewtwo", None),  # possessive dropped: not a catalog phrase
    # --- model only: typos -------------------------------------------------------
    ("charzard", None),
    ("pikachuu under 20", None),
    ("japenese pikachu", None),
    # --- nothing to search -------------------------------------------------------
    ("", None),
    ("   ", None),
    ("cards", None),
    ("show me cards", None),
]


def _parse(query: str) -> Any:
    parsed = parse_search_query(query, is_name=lambda words: tuple(words) in GRAMS)
    if parsed is None:
        return None
    intent, raw = parsed
    return intent, raw["filter"], raw.get("sort", "relevance")


def test_golden_queries_are_unique() -> None:
    queries = [query for query, _ in GOLDEN]
    assert len(queries) == len(set(queries))


@pytest.mark.parametrize(("query", "expected"), GOLDEN, ids=[repr(query) for query, _ in GOLDEN])
def test_golden_query(query: str, expected: Any) -> None:
    assert _parse(query) == expected
