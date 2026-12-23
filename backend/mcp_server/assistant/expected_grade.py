"""The grade a user expects ("it's a 5", "I think it would get a 7") and wear words, read from
the question for worth_grading. Statements only: "what are these worth in a PSA 10?" asks for
a price, it isn't a guess at the card's grade."""

from __future__ import annotations

import re
from typing import Any

WORN = "worn"

_GUESS = re.compile(
    r"\b(?:it'?s|it is|this is|that'?s|i'?d say|i would say|say|think|guess|probably|maybe|likely|looks like|"
    r"(?:would|might|could|will|may) (?:probably |maybe |only |likely )?(?:get|grade|be)|gets?|grades?)"
    r"\s+(?:it'?s |it is |it (?:gets|grades|would (?:get|be|grade)|might (?:get|be|grade)) )?"
    r"(?:only |just |like |about |around |probably |maybe |at |as )*(?:(?:a|an)\s+(?:psa\s*)?|psa\s*)"
    r"(10|[1-9](?:\.5)?)(?![\w/$%-]|\.\d|,\d|\s*(?:/|years?\b|yrs?\b|days?\b|months?\b|cards?\b|stars?\b|"
    r"dollars?\b|bucks?\b|out of\b))",
    re.IGNORECASE,
)
_OTHER_GRADER = re.compile(r"\b(?:bgs|cgc|sgc|tag|beckett)\b", re.IGNORECASE)
_WORN = re.compile(
    r"\b(?:worn(?: out)?|beat(?:en)?[- ]?up|banged[- ]?up|roughed[- ]?up|rough shape|heavily played|well[- ]played|"
    r"creased?|creases)\b",
    re.IGNORECASE,
)
_NOT_WORN = re.compile(r"\b(?:not|isn'?t|no|never|without|barely|hardly)\b[^.,;!?]{0,20}$", re.IGNORECASE)


def _plain(question: str) -> str:
    return (question or "").replace("’", "'")


def question_expected_grade(question: str) -> str | None:
    """"I'd say it's a 5" -> "5"; None when no single PSA guess is stated."""
    text = _plain(question)
    if _OTHER_GRADER.search(text):
        return None
    found = {match.group(1) for match in _GUESS.finditer(text)}
    return found.pop() if len(found) == 1 else None


def question_says_worn(question: str) -> bool:
    text = _plain(question)
    return any(not _NOT_WORN.search(text[: match.start()]) for match in _WORN.finditer(text))


def fill_expected_grade(args: dict[str, Any], question: str) -> dict[str, Any]:
    """worth_grading args with the grade / wear the question states but the model dropped."""
    if not args.get("card_ids"):
        return args
    if args.get("expected_grade") is None and (grade := question_expected_grade(question)):
        args = {**args, "expected_grade": grade}
    if args.get("expected_grade") is not None and args.get("raw_condition") is None and question_says_worn(question):
        args = {**args, "raw_condition": WORN}
    return args
