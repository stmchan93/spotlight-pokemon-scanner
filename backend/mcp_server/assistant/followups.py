"""Short follow-ups and set lookups (prod thread 2026-12-17: "30th gengar" → "ex" → "gengar ex").

1. "ex" after "30th gengar" was answered about a Charizard from two days earlier, read off the
   thread-memory note. A fragment now carries a note that it extends the last question, and the
   older cards stay out of that turn.
2. "gengar ex" after a run of 30th lookups dropped the set. A bare card name now carries the
   recent lookups. They are a hint only (prod 2026-12-24: "raikou ex", a day after 30th Celebration
   questions, was searched as "raikou ex 30th" and opened with not finding one).
3. "30th gengar" never mentioned that set's Gengar ex: plain Gengars filled the search page.
   `set_versions` finds the same Pokémon's ex / V / GX cards in the set the words named.
4. A list introduced as "the most expensive" came out of price order.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

from mcp_server.assistant import mover_pages

MAX_NAME_WORDS = 4
MAX_RECENT_LOOKUPS = 3
MAX_SET_VERSIONS = 3

# Words that narrow a card but name none: "ex", "psa 10", "japanese", "full art".
_FRAGMENT_WORDS = frozenset(
    "ex gx v vmax vstar mega break lv.x star prime holo holofoil reverse foil raw graded slab slabs psa bgs cgc sgc "
    "tag japanese jp english en full alt alternate art rare secret illustration special sir ir sar gold hyper rainbow "
    "promo promos 1st first edition unlimited shadowless nm lp mp hp near mint 10 9.5 9 8 7 the one version".split()
)
# At least one of these: "the one" or "10" alone is a pick or a count, not a narrowing.
_FRAGMENT_CORE = _FRAGMENT_WORDS - frozenset("the one version 10 9.5 9 8 7 first en v tag near mint art".split())
_FRAGMENT_ALONE = frozenset({"v"})
# Any of these makes the message a sentence, an answer or a pointer, not a bare card name.
_NOT_A_NAME = frozenset(
    "what what's whats which how why when where who is are was do does did can could should would will show tell "
    "check find compare add remove delete move create make watch track sell buy trade share grade worth my mine me i "
    "it its that this these those them they one ones same other another all both first second third last more "
    "yes yeah yep no nope ok okay sure thanks thank please hi hello hey stop cancel undo confirm new set sets "
    "trending movers gainers losers price prices value collection watchlist cards deck pack packs box boxes".split()
)
_WORD = re.compile(r"[^\s,;:!?()\[\]\"“”]+")
_PICK_TEXT = re.compile(r"^\s*I mean\b", re.IGNORECASE)


def _words(text: str) -> list[str]:
    return [word.casefold().rstrip(".") for word in _WORD.findall(text or "")]


def is_fragment(question: str) -> bool:
    """ "ex", "psa 10", "japanese": only narrows a card named before."""
    words = _words(question)
    if not words or len(words) > MAX_NAME_WORDS or not all(word in _FRAGMENT_WORDS for word in words):
        return False
    return any(word in _FRAGMENT_CORE for word in words) or set(words) <= _FRAGMENT_ALONE


# A plea or push to go on ("pleaseeee", "come on", "just guess"), spelled with repeated letters collapsed.
# Prod 2026-12-20: "Pleaseeeeeee" read as a card name and got "I'm not sure which card you mean."
_NUDGE = re.compile(
    r"(?:(?:oh|aw|wel|but|bro|dude|man|ok|okay|and|yes|no) )*"
    r"(?:(?:prety )?please|pls|plz|come on|c'?mon|(?:just |take a |have a )?gues|go on|go ahead|kep going"
    r"|(?:just )?try(?: it| again)?|(?:just )?(?:do|say|answer) it)"
    r"(?: (?:please|pls|plz|come on|c'?mon|just gues|gues|bro|dude|man|then|now))*"
)
_REPEATED = re.compile(r"(.)\1+")
_PLAYFUL = re.compile(
    r"\bhow old\b[^.?!]*\b(?:i am|am i|i'm)\b|\b(?:just|take a|have a) guess\b|\bguess (?:how old i|who i|my (?:age|fav\w*|type))\b"
    r"|\b(?:what|which)\b[^.?!]*\b(?:am i|would i be)\s*(?:\?|$)|\bsays? about me\b|\broast (?:me|my)\b"
    r"|\b(?:describe me|my (?:taste|vibe|personality))\b",
    re.IGNORECASE,
)


def is_nudge(question: str) -> bool:
    """ "pleaseeee", "come on", "just guess": asks again for the last thing, names no card."""
    text = " ".join(re.sub(r"[^\w\s']", " ", (question or "").replace("’", "'").casefold()).split())
    return _NUDGE.fullmatch(_REPEATED.sub(r"\1", text)) is not None


def is_playful(question: str, history: list[dict[str, Any]] | None = None) -> bool:
    """ "How old do you think I am?", or a nudge right after one."""
    if _PLAYFUL.search(question or ""):
        return True
    return is_nudge(question) and any(_PLAYFUL.search(text) for text in _nudged_asks(history or []))


def _nudged_asks(history: list[dict[str, Any]]) -> list[str]:
    return [text for text in _asked(history) if not is_nudge(text)][-2:]


def is_bare_name(question: str) -> bool:
    """ "gengar ex": a few words that could only be a card name."""
    words = _words(question)
    if is_nudge(question):
        return False
    if not words or len(words) > MAX_NAME_WORDS or is_fragment(question) or "?" in (question or ""):
        return False
    return not any(word in _NOT_A_NAME or "@" in word for word in words) and any(
        any(ch.isalpha() for ch in word) for word in words
    )


def _asked(history: list[dict[str, Any]]) -> list[str]:
    return [str(item.get("text") or "").strip() for item in history
            if item.get("role") == "user" and str(item.get("text") or "").strip()]


_WORTH_GRADING = re.compile(r"\bworth\s+(?:it\s+to\s+)?(?:grad(?:e|ing)|sending)\b", re.IGNORECASE)
# Only plain wordings: "not", "Japanese", "over $100", "in total" or a grader's name ask for more than the count.
_WORTH_GRADING_WORDS = frozenset(
    "is are any anything my mine the of in which what r cards card collection binder worth grading grade sending to it "
    "be would should i have do own now right today currently if they there tell me show hey pls please psa at for get "
    "getting graded".split()
)


def asks_worth_grading(question: str) -> bool:
    """ "Is my collection worth grading?", "What cards r worth grading": the count is the answer."""
    words = re.findall(r"[\w'’$%]+", (question or "").casefold())
    return (
        bool(_WORTH_GRADING.search(question or "")) and bool({"collection", "cards", "binder", "any", "anything"} & set(words))
        and all(word in _WORTH_GRADING_WORDS for word in words)
    )


_ADD_OFFER = re.compile(r"\b(?:what|which)\s+cards?\b[^.?!]*\b(?:start|begin|add)\b[^.?!]*\?\W*$", re.IGNORECASE)
_WATCH_TOPIC = re.compile(r"\bwatch\s?list|\bwatch(?:ing)?\b|\balert", re.IGNORECASE)
# "nevermind", "maybe later", "by photo": a reply, not a card.
_NOT_A_CARD = frozenset(
    "nevermind never mind nothing none nah nope not now later maybe cool nice great help idk dunno forget skip photo picture "
    "pic scan camera wait hold lol haha good fine bye".split()
)
_ADD_TOPIC = re.compile(r"\badd\b", re.IGNORECASE)


def answers_add_ask(history: list[dict[str, Any]], question: str) -> bool:
    """ "Which card would you like to start with?" -> "shining celebi 1st es": the card to add (prod 2027-01-01)."""
    last = next((item for item in reversed(history or []) if item.get("role") == "assistant"), None)
    text = str((last or {}).get("text") or "")
    words = _words(question)
    return (
        bool(_ADD_OFFER.search(text)) and bool(_ADD_TOPIC.search(text)) and not _WATCH_TOPIC.search(text)
        and not set(words) & _NOT_A_CARD and (is_bare_name(question) or (
            MAX_NAME_WORDS < len(words) <= 8 and "?" not in question and not set(words) & _NOT_A_NAME - {"1st", "first", "set", "my", "i"}))
    )


def followup_note(history: list[dict[str, Any]], question: str) -> str | None:
    """Turn note that ties a fragment or a bare card name to what was just asked; None otherwise."""
    asked = _asked(history)
    if not asked:
        return None
    more = mover_pages.more_note(history, question)
    if more:
        return more
    if is_nudge(question):
        asks = _nudged_asks(history)
        if not asks:
            return None
        return (
            f"The user's message is a nudge, not a card name: they still want what they asked before "
            f"({'; then '.join(_quote(text) for text in asks)}), or what your last answer offered. Do that now. "
            "Don't ask which card they mean, and don't repeat an earlier \"I can't\": give a light-hearted best guess "
            "if it was a playful question."
        )
    if is_fragment(question):
        if is_bare_name(asked[-1]):
            together = f"{asked[-1]} {question.strip()}"
            return (
                f"The user's message only narrows their last question. Read the two together as {_quote(together)}: "
                "search for exactly that now, and answer for that version first, not the plain card and never an "
                "older card."
            )
        return (
            f"The user's message only narrows their last question ({_quote(asked[-1])}). Read the two together as one "
            "request and answer it now, keeping the same Pokémon and set (look it up if your last answer didn't show that "
            "version). It is about that question and your last answer, never an older card."
        )
    if answers_add_ask(history, question):
        return (
            "Your last answer asked which card to add to their collection, and this message names it. Look it up, give its "
            "name, set, printing and price, then end by asking if you should add it to their collection (\"Want me to add "
            "it?\"). If several cards fit, ask which one to add. Don't add it before they say yes."
        )
    if is_bare_name(question):
        recent = [text for text in asked if not _PICK_TEXT.match(text)][-MAX_RECENT_LOOKUPS:]
        if not recent:
            return None
        return (
            f"The user's last questions, oldest first: {'; '.join(_quote(text) for text in recent)}. This message is "
            "a card name on its own. If those questions were about this same card in a set, keep that set. Otherwise "
            "search the name alone: a set they named before is only a hint. If one result is from that set you may lead "
            "with it, saying which set it is and that there are other versions; if none is, don't mention that set."
        )
    return None


OLD_MESSAGE_HOURS = 3


def age_note(history: list[dict[str, Any]], now: datetime | None = None) -> str | None:
    """Turn note when the thread was picked up again hours later (never in the cached history)."""
    try:
        last = datetime.fromisoformat(str(history[-1]["created_at"]).replace("Z", "+00:00"))
        hours = ((now or datetime.now(timezone.utc)) - last).total_seconds() / 3600
    except (IndexError, KeyError, ValueError, TypeError):
        return None
    if hours < OLD_MESSAGE_HOURS:
        return None
    age = f"{round(hours)} hours" if hours < 36 else f"{round(hours / 24)} days"
    return f"Their previous message was about {age} ago, so this may well be a new topic."


def _quote(text: str) -> str:
    return '"' + " ".join(text.replace('"', "'").split())[:120] + '"'


# --- the same Pokémon's other versions in a named set ------------------------

_VERSION = r"(?:ex|gx|v|vmax|vstar|v-union|break|lv\.\s?x|star|☆|δ)"
_HAS_VERSION = re.compile(rf"(?:^mega\s|[\s-]{_VERSION}$)", re.IGNORECASE)


def _version_pattern(name: str) -> re.Pattern[str]:
    return re.compile(rf"^(?:mega\s+)?{re.escape(name)}[\s-]{_VERSION}$", re.IGNORECASE)


def named_set_words(items: list[dict[str, Any]], text: str) -> tuple[str, list[str]] | None:
    """(card name, words naming the set) when the search text is a plain name plus words of the
    top result's set: "gengar 30th" → ("Gengar", ["30th"]). None otherwise."""
    if not items:
        return None
    name = str(items[0].get("name") or "").strip()
    if not name or _HAS_VERSION.search(name):
        return None
    words, name_words = _words(text), _words(name)
    if not name_words or not all(word in words for word in name_words):
        return None
    extra = [word for word in words if word not in name_words]
    set_name = str(items[0].get("set") or "").casefold()
    if not extra or not all(word in set_name for word in extra):
        return None
    return name, extra


def set_version_ids(conn: Any, name: str, set_words: list[str], *, game: str | None = None) -> list[str]:
    """Card ids of `name`'s ex / V / GX ... cards in sets whose name holds every word."""
    sets = " AND ".join("instr(lower(set_name), ?) > 0" for _ in set_words)
    rows = conn.execute(
        f"SELECT id, name FROM cards WHERE (name LIKE ? OR name LIKE ?) AND {sets}"
        + (" AND game = ?" if game else "") + " LIMIT 60",
        (f"{name}%", f"Mega {name}%", *set_words, *((game,) if game else ())),
    ).fetchall()
    pattern = _version_pattern(name)
    return [str(row[0]) for row in rows if pattern.match(str(row[1] or "").strip())]


def pick_versions(items: list[dict[str, Any]], *, seen: set[str]) -> list[dict[str, Any]]:
    """The priciest few not already in the results, English first."""
    fresh = [item for item in items if str(item.get("card_id")) not in seen]
    fresh.sort(key=lambda item: (
        str(item.get("language") or "English").casefold() != "english", -float(item.get("price_usd") or 0),
        str(item.get("card_id")),
    ))
    return fresh[:MAX_SET_VERSIONS]


def versions_note(name: str, items: list[dict[str, Any]]) -> str:
    return (
        f"The set they named also has {', '.join(dict.fromkeys(str(item['name']) for item in items))}. They didn't say "
        f"which version of {name}, so name the priciest one of these too, with its number and price, in one short "
        "clause, and include it in show_cards."
    )


# --- "the most expensive ones are:" in price order ---------------------------

_PRICE_RANKED = re.compile(r"\b(?:most expensive|priciest|most valuable|highest[- ]priced)\b", re.IGNORECASE)
_BULLET = re.compile(r"^\s*[-•*]\s+")
_PRICE = re.compile(r"\$(\d[\d,]*(?:\.\d+)?)")
_GRADED = re.compile(r"\b(?:PSA|BGS|CGC|SGC|TAG)\s*\d", re.IGNORECASE)


def order_price_ranked_bullets(text: str) -> str:
    """A bullet list introduced as the priciest cards, highest price first. Left alone when a
    bullet has no single price, or mixes raw and graded copies."""
    lines = (text or "").split("\n")
    out: list[str] = []
    index = 0
    while index < len(lines):
        end = index
        while end < len(lines) and _BULLET.match(lines[end]):
            end += 1
        block = lines[index:end]
        if len(block) < 2:
            out.append(lines[index])
            index += 1
            continue
        intro = next((line for line in reversed(out) if line.strip()), "")
        prices = [_PRICE.findall(line) for line in block]
        if _PRICE_RANKED.search(intro) and all(len(found) == 1 for found in prices) and not any(
            _GRADED.search(line) for line in block
        ):
            block = [line for _, line in sorted(
                zip(prices, block), key=lambda pair: -float(pair[0][0].replace(",", ""))
            )]
        out.extend(block)
        index = end
    return "\n".join(out)
