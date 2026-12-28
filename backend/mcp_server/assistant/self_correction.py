"""An answer that corrects itself ("... Togepi, Holofoil: $424.15 ... Correction: Togepi is Holofoil, not Reverse
Holofoil.") becomes one answer: the correction is applied to the text it corrects, then dropped.

Corrections of something the user said, or of an earlier answer, stay as written.
Pure string work, no LLM call.
"""

from __future__ import annotations

import re

from mcp_server.assistant import length_guard

_GAP = r"[\s*_]*(?:[:;,.!—–]|\s-(?=\s)|$)[\s*_]*"
# Always a correction, whatever follows.
_STRONG = re.compile(
    r"^[\s*_(]*(?:"
    r"(?:(?:a|one)\s+)?(?:quick\s+|small\s+|minor\s+)?correction(?:\s+(?:to|on)\s+[^:.!?]{1,40})?[\s*_]*(?::|[—–]|\s-(?=\s))[\s*_]*"
    r"|(?:(?:let\s+me|i\s+(?:need|have|want|should)\s+to|i\s+must|to)\s+correct|correcting)\s+"
    r"(?:myself|that|this|the|my|one)\b[^:,.!?—–]{0,60}" + _GAP
    + r"|(?P<retract>(?:scratch|strike|disregard|ignore)\s+that)" + _GAP
    + r"|(?:oops|whoops|my\s+(?:mistake|bad|error)|i\s+misspoke|i\s+made\s+an?\s+(?:mistake|error)|i\s+stand\s+corrected"
    r"|on\s+second\s+thought|wait|edit)" + _GAP
    + r"|(?:sorry|apologies|my\s+apologies)[\s,:;—–-]+(?=i\s+meant|make\s+that|(?:it|that|this)\s+should\b)"
    r")",
    re.IGNORECASE,
)
# "Actually, ..." also opens ordinary sentences: a correction only when it contradicts the text before it.
_WEAK = re.compile(r"^[\s*_(]*actually\b[\s*_]*,?[\s*_]*", re.IGNORECASE)
_LEAD_IN = re.compile(
    r"^(?:i\s+meant(?:\s+to\s+say)?|make\s+that|(?:it|that|this)\s+should\s+(?:be|say|read|have\s+been))\s+", re.IGNORECASE
)
_EARLIER_TURN = re.compile(
    r"\b(?:earlier|previous(?:ly)?|last\s+(?:answer|message|reply|response|time)|i\s+(?:told|said|gave|quoted))\b", re.IGNORECASE
)
_APOLOGY = re.compile(r"^\W*(?:sorry|apologies|my\s+apologies)\b[^.!?]*\b(?:that|confusion|mix-?up|error|mistake)\b", re.IGNORECASE)
_NOT = re.compile(r"^(?P<right>.+?),?\s+(?:not|rather\s+than|instead\s+of)\s+(?P<wrong>.+)$", re.IGNORECASE | re.DOTALL)
_NOT_BUT = re.compile(
    r"^.*?\b(?:is|was|are|were)(?:n['’]t|\s+not)\s+(?P<wrong>.+?)(?:[,;]\s*(?:but\s+)?|\s+but\s+)"
    r"(?:(?:it|that|they)(?:['’]s|['’]re|\s+is|\s+was|\s+are)\s+)?(?P<right>.+)$",
    re.IGNORECASE | re.DOTALL,
)
_COPULA = re.compile(r"(?:\b(?:is|are|was|were|be|costs?)|\b(?:it|that)['’]s)\s+", re.IGNORECASE)
_FIGURES = (re.compile(r"\$\d+(?:,\d{3})*(?:\.\d+)?"), re.compile(r"\d+(?:\.\d+)?%"))
_WORD = re.compile(r"[^\W\d_][\w'’-]*")
_SMALL_WORDS = frozenset(
    "a an the it its it's that that's this is are was were be at of for in on to and or now up down worth price priced "
    "costs cost about around really only just".split()
)


def _plain(text: str) -> str:
    return " ".join(text.replace("**", "").split())


def _value(text: str) -> str:
    """'the Holofoil.' -> 'Holofoil'."""
    text = re.sub(r"^(?:the|an?)\s+", "", _plain(text).strip(" .!?\"'“”"), flags=re.IGNORECASE)
    return text.strip(" .!?\"'“”")


def _has(value: str, text: str) -> bool:
    return bool(value) and re.search(r"(?<!\w)" + re.escape(value) + r"(?!\w)", _plain(text), re.IGNORECASE) is not None


def _is_figure(value: str) -> bool:
    return any(pattern.fullmatch(value) for pattern in _FIGURES)


def _contrast(claim: str) -> tuple[str | None, str, str] | None:
    """(right value or None, wrong value, the claim without its 'not ...' half)."""
    match = _NOT_BUT.match(claim)
    if match is not None:
        return _value(match["right"]), _value(match["wrong"]), claim
    match = _NOT.match(claim)
    if match is None:
        return None
    wrong = _value(re.split(r"[,;]\s|\s(?:but|and|so)\s", match["wrong"])[0])
    parts = _COPULA.split(match["right"])
    right = _value(parts[-1])
    # Without "is"/"costs" the right half is a whole statement, unless it is just a figure.
    known = right if len(parts) > 1 or _is_figure(right) else None
    return known, wrong, match["right"].rstrip(" ,;:") + "."


def _swap(sentence: str, wrong: str, right: str) -> str:
    """wrong -> right; a longer phrase holding the other one ("Reverse Holofoil") is read whole."""
    both = "|".join(re.escape(value) for value in sorted((wrong, right), key=len, reverse=True))
    return re.sub(
        r"(?<!\w)(?:" + both + r")(?!\w)",
        lambda m: right if m[0].casefold() == wrong.casefold() else m[0], sentence, flags=re.IGNORECASE,
    )


def _words(text: str, names: set[str]) -> set[str]:
    text = _plain(text).casefold()
    for name in names:
        text = text.replace(name, " ")
    return {re.sub(r"['’]s$", "", word) for word in _WORD.findall(text)} - _SMALL_WORDS - {"s", ""}


def _fix_figures(sentence: str, claim: str, names: set[str], question: str, backed: set[float]) -> str | None:
    """The sentence with the claim's figures; None when the claim isn't clearly the same statement."""
    if not _words(claim, names) <= _words(sentence, names):
        return None  # "its PSA 10 is $3,000" is not the raw price corrected
    fixed = sentence
    for pattern in _FIGURES:
        new, old = set(pattern.findall(claim)), set(pattern.findall(sentence))
        if not new or new == old:
            continue
        if len(new) != 1 or len(old) != 1:
            return None
        before, after = old.pop(), new.pop()
        if before in question:
            return None  # the user's own figure, answered
        if length_guard.numbers_in(before) <= backed and not length_guard.numbers_in(after) <= backed:
            continue  # the lookup backs the first figure, not the "corrected" one
        fixed = fixed.replace(before, after)
    return fixed


def _sentence(claim: str) -> str:
    claim = claim.strip()
    if claim.count("**") % 2:
        claim = claim.replace("**", "", 1)
    first = re.match(r"[*_\"'“‘]*", claim).end()
    return claim[:first] + claim[first : first + 1].upper() + claim[first + 1 :]


def resolve(
    text: str, question: str, *, names: list[str] | tuple[str, ...] = (), backed: set[float] | None = None,
    has_history: bool = False,
) -> str:
    """The text with each self-correction applied where it belongs and its sentence dropped. The caller
    skips this when the user disputed an answer (a correction is then the reply)."""
    paragraphs = [length_guard._sentences(p) for p in length_guard._paragraphs(text)]
    flat = [[index, sentence] for index, sentences in enumerate(paragraphs) for sentence in sentences]
    changed = False
    position = 1  # a first sentence corrects nothing in this answer (strip_correction_prefix)
    while position < len(flat):
        paragraph, sentence = flat[position]
        strong = _STRONG.match(sentence)
        marker = strong or _WEAK.match(sentence)
        if marker is None or (has_history and _EARLIER_TURN.search(sentence)):
            position += 1
            continue
        claim = _LEAD_IN.sub("", sentence[marker.end():].strip())
        width = 1
        if not re.search(r"\w", claim) and position + 1 < len(flat):
            claim, width = flat[position + 1][1], 2  # "Scratch that." + the new statement
        body = flat[:position]
        result = _apply(claim, body, question, names, backed or set(), strong=strong is not None,
                        retract=strong is not None and strong["retract"] is not None)
        if result is None:
            position += 1
            continue
        body, kept = result
        tail = flat[position + width:]
        while tail and _APOLOGY.match(tail[0][1]):
            tail = tail[1:]
        flat = body + ([[paragraph, _sentence(kept)]] if kept else []) + tail
        position = len(body) + (1 if kept else 0)
        changed = True
    if not changed:
        return text
    out: dict[int, list[str]] = {}
    for paragraph, sentence in flat:
        out.setdefault(paragraph, []).append(sentence)
    return length_guard._join([" ".join(sentences) for sentences in out.values()])


def _apply(
    claim: str, body: list[list], question: str, names: list[str] | tuple[str, ...], backed: set[float], *,
    strong: bool, retract: bool,
) -> tuple[list[list], str | None] | None:
    """(corrected body, the sentence still worth saying or None); None = not a self-correction, leave it."""
    body = [list(item) for item in body]
    if not re.search(r"\w", claim):
        return body, None
    named = length_guard._names_in(claim, names)
    # What the claim is about: the sentences naming its card, else the one right before it.
    about = [i for i, (_, s) in enumerate(body) if named & length_guard._names_in(s, names)] if named else [len(body) - 1]
    contrast = _contrast(claim)
    if contrast is not None:
        right, wrong, positive = contrast
        if _has(wrong, question):
            return None  # corrects what the user said
        hits = [i for i in about if _has(wrong, _swap(body[i][1], right, right) if right else body[i][1])]
        if right:
            hits = [i for i in hits if _swap(body[i][1], wrong, right) != body[i][1]]
        if not strong and not hits:
            return None
        if wrong.casefold() in {str(name).casefold() for name in names}:
            # Another card: its figures are its own, so the wrong statement goes and the right one stays.
            if hits and not length_guard._BULLET.match(body[hits[-1]][1]):
                del body[hits[-1]]
                return body, positive
            return body, claim
        if right and hits and _is_figure(right) == _is_figure(wrong):
            for i in hits:
                body[i][1] = _swap(body[i][1], wrong, right)
            return body, None
        if not hits and right and any(_has(right, body[i][1]) for i in about):
            return body, None  # the answer already says it
        return body, positive if not hits else claim
    if about:
        i = about[-1]
        fixed = _fix_figures(body[i][1], claim, named, question, backed)
        if fixed is not None and any(pattern.search(claim) for pattern in _FIGURES):
            if fixed == body[i][1] and not strong:
                return None
            body[i][1] = fixed
            return body, None
    if not strong:
        return None
    if retract and not length_guard._BULLET.match(body[-1][1]):
        body.pop()
    return body, claim


def has_self_correction(text: str) -> bool:
    """A sentence after the first one that still opens as a correction (review flag)."""
    return any(_STRONG.match(sentence) for sentence in length_guard.split_sentences(text)[1:])
