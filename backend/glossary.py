"""A reader's own list of names and terms (Phase 4.6): source text -> English.

The list is sent with a translation request. Nothing is stored by the backend.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

MAX_ENTRIES = 100
MAX_SOURCE_CHARS = 40
MAX_TARGET_CHARS = 60
MAX_REQUEST_CHARS = 16_000

Glossary = tuple[tuple[str, str], ...]


class GlossaryError(ValueError):
    """The request's glossary cannot be used as written."""


def _term(value: object, limit: int, what: str) -> str:
    if not isinstance(value, str):
        raise GlossaryError(f"Every glossary {what} must be text.")
    text = " ".join(value.split())
    if not text or len(text) > limit or not text.isprintable():
        raise GlossaryError(f"A glossary {what} must be 1 to {limit} printable characters.")
    return text


def parse_glossary(raw: str | None) -> Glossary:
    """Read the ``glossary`` form field: a JSON array of ``{"source", "target"}``.

    Returns the entries longest source first, so that a full name is matched before a part
    of it. A source listed twice keeps its last target. Empty or absent means no glossary.
    """
    if raw is None or not raw.strip():
        return ()
    if len(raw) > MAX_REQUEST_CHARS:
        raise GlossaryError("The glossary is too large.")
    try:
        data = json.loads(raw)
    except (ValueError, RecursionError) as error:
        raise GlossaryError("The glossary is not valid JSON.") from error
    if not isinstance(data, list) or len(data) > MAX_ENTRIES:
        raise GlossaryError(f"The glossary must be a list of at most {MAX_ENTRIES} entries.")
    entries: dict[str, str] = {}
    for item in data:
        if not isinstance(item, dict):
            raise GlossaryError("Every glossary entry needs a source and a target.")
        entries[_term(item.get("source"), MAX_SOURCE_CHARS, "source")] = _term(
            item.get("target"), MAX_TARGET_CHARS, "target"
        )
    return tuple(sorted(entries.items(), key=lambda pair: (-len(pair[0]), pair[0])))


def _pattern(source: str) -> re.Pattern[str]:
    # OCR puts spaces where a line wrapped, even inside a word of these scripts, so a term
    # also matches with spaces between its characters.
    return re.compile(r"\s*".join(re.escape(c) for c in source if not c.isspace()))


def find_terms(text: str, glossary: Glossary) -> list[tuple[int, int, str]]:
    """Non-overlapping ``(start, end, target)`` matches, longer terms taking precedence."""
    found: list[tuple[int, int, str]] = []
    for source, target in glossary:
        for match in _pattern(source).finditer(text):
            start, end = match.span()
            if all(end <= other or start >= stop for other, stop, _ in found):
                found.append((start, end, target))
    return sorted(found)


def only_a_term(text: str, glossary: Glossary) -> str | None:
    """The English for a region that is nothing but one term and punctuation, else None."""
    found = find_terms(text, glossary)
    if len(found) != 1:
        return None
    start, end, target = found[0]
    rest = text[:start] + text[end:]
    if any(c.isalnum() for c in rest):
        return None
    tail = text[end:].strip()
    marks = tail.translate(str.maketrans("！？。、，．…～", "!?.,,.…~")).replace("…", "...")
    return target + marks


# Stand-ins the translation model carries over unchanged. Swapping the English term straight
# into the source mostly mangles it ("Sorako" came back as "Solako"); these survived on all
# 30 test lines across ja, ko and zh (docs/development/TRANSLATION_MODELS.md).
PLACEHOLDERS = ("ZX", "QV", "KZ", "VQ", "XJ", "ZQ", "JX", "QZ")


def protect(text: str, glossary: Glossary) -> tuple[str, list[tuple[str, str]]]:
    """``text`` with each term replaced by a placeholder, and ``(placeholder, English)`` pairs.

    Terms beyond the available placeholders are left for the model to translate.
    """
    free = [token for token in PLACEHOLDERS if token.casefold() not in text.casefold()]
    tokens: dict[str, str] = {}
    pieces: list[str] = []
    position = 0
    for start, end, target in find_terms(text, glossary):
        if target not in tokens:
            if not free:
                continue
            tokens[target] = free.pop(0)
        pieces += [text[position:start], f" {tokens[target]} "]
        position = end
    if not tokens:
        return text, []
    pieces.append(text[position:])
    return "".join(pieces).strip(), [(token, target) for target, token in tokens.items()]


def restore(output: str, replacements: list[tuple[str, str]]) -> str | None:
    """The translation with the English terms put back, or None if the model lost one."""
    for token, target in replacements:
        pattern = re.compile(re.escape(token), re.IGNORECASE)
        if not pattern.search(output):
            return None
        output = pattern.sub(lambda _: target, output)
    return output


_active: ContextVar[Glossary] = ContextVar("act_glossary", default=())


def active_glossary() -> Glossary:
    return _active.get()


@contextmanager
def use_glossary(glossary: Glossary) -> Iterator[None]:
    """Apply ``glossary`` to translations made inside this block (one request)."""
    token = _active.set(glossary)
    try:
        yield
    finally:
        _active.reset(token)
