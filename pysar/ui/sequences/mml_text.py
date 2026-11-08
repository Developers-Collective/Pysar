"""Text helpers shared by the SEQ MML and JaiSeq editors and scores.

This module splits text into the editor's lines, finds labels, reads text through
pysar_core with a small cache (read()) and turns mistakes into editor diagnostics. It also
stores labels for drafts that start at a local label (stored_label()) and builds the
Reading a score ties its notes to (reading_of()). Flow lives in sequence_flow.py.
"""

import re
import threading
from bisect import bisect_right
from collections import OrderedDict
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

from pysar_core import Family
from pysar_core.errors import MmlError
from pysar_core.sequence.commands import Command
from pysar_core.sequence.languages import language_of
from pysar_core.sequence.mml import ReadListing

from pysar.ui.common import UserError

# The editor enforces MAX_SOURCE too. TOO_LONG is UI text.
MAX_SOURCE = 1_000_000
TOO_LONG = "Sequence exceeds the editor's 1,000,000-character limit."
MAX_DIAGNOSTICS = 200
# MML allows expressions like TRACK_1 | TRACK_2 and Python ints are unbounded. A huge shift
# exhausts memory in pysar_core. Deep parentheses or overlong numbers crash its reader.
# Such lines are rejected before pysar_core sees the text.
MAX_LINE = 4096
MAX_NESTING = 32
LARGE_SHIFT = re.compile(r"<<\s*(?!\d{1,2}\b(?!\s*[-+*/%(]))")
# Comments and labels as pysar_core reads them (sequence/mml/reading.py). A comment starts
# with ";", or with "#" at line start or after whitespace (c#4 is a note). A label is a line
# of its own. It's local if it starts with "_", unless a "::" prefix forces it stored.
COMMENT = re.compile(r";|(?:^|\s)#")
LABEL = re.compile(r"(::)?([^\s:,]+):")
# The editor's line breaks, and the other breaks splitlines() knows
LINE_BREAK = re.compile(r"\r\n|\r|\n")
OTHER_BREAKS = re.compile("[\x0b\x0c\x1c\x1d\x1e\x85]")
# MML is plain ASCII outside comments. pysar_core would read non-ASCII digits as numbers
# (int() accepts "１００"). Non-ASCII label names would only fail on apply.
NOT_MML = re.compile(r"[^\t\x20-\x7e]")
TEXT_NOT_MML = re.compile(r"[^\t\n\r\x20-\x7e]")
# read() cache size. The page rechecks with another focus and then plays or applies the
# text it just checked.
MAX_READ = 4
# Words in pysar_core's messages that never name the offending token
FILLER = frozenset({"a", "an", "the", "is", "of", "to", "not", "no", "and", "or", "at", "in", "on", "it", "be"})
# Stored label for a draft that starts at a local label
PREVIEW_LABEL = "PYSAR_PREVIEW"


@dataclass(frozen=True, slots=True)
class Label:
    """A label of MML text."""

    name: str
    # Stored labels use their name. Local ones are qualified like SEQ_MAIN::_loop because
    # several stored labels can have locals of the same name.
    symbol: str
    line: int
    stored: bool


def labels(text: str) -> Iterator[Label]:
    """Yield the labels of MML text in order, numbered by the editor's lines."""
    scope = ""
    for number, line in enumerate(lines(text), start=1):
        code = COMMENT.split(line, maxsplit=1)[0].strip()
        match = LABEL.fullmatch(code) if code else None
        if match is None:
            continue
        forced, name = match.groups()
        stored = forced is not None or not name.startswith("_")
        if stored:
            scope = name
        yield Label(name, name if stored else f"{scope}::{name}", number, stored)


def lines(text: str) -> list[str]:
    """Split text into the editor's lines (see sequences.py's module docstring)."""
    return LINE_BREAK.split(text)


def readable(text: str) -> str:
    """Replace line breaks the editor doesn't know with spaces before pysar_core reads text.

    Keeps pysar_core's line numbers in step with the editor's. _unreadable_lines() rejects
    these characters outside comments.
    """
    return OTHER_BREAKS.sub(" ", text)


class Mistake(tuple[int, str]):
    """A (line, message) mistake like pysar_core's, with an optional 0-based column span."""

    span: tuple[int, int] | None

    def __new__(cls, line: int, message: str, span: tuple[int, int] | None = None) -> "Mistake":
        mistake = super().__new__(cls, (line, message))
        mistake.span = span
        return mistake


_READ: OrderedDict[tuple[Family, str], tuple[ReadListing | None, list[tuple[int, str]]]] = OrderedDict()
_READ_LOCK = threading.Lock()


def read(text: str, family: Family) -> tuple[ReadListing | None, list[tuple[int, str]]]:
    """Read MML text in a family's dialect, by the editor's lines.

    Uses the same reader as Archive.mml_mistakes(). The last MAX_READ results are cached.
    Results are shared between callers and must not be mutated.

    Returns:
        The listing with each command's line, or None and the mistakes as (line, message).
    """
    key = (family, text)
    with _READ_LOCK:
        known = _READ.get(key)
        if known is not None:
            _READ.move_to_end(key)
            return known
    found = _read_now(text, family)
    with _READ_LOCK:
        _READ[key] = found
        while len(_READ) > MAX_READ:
            _READ.popitem(last=False)
    return found


def read_listing(text: str, family: Family) -> ReadListing:
    """Read text as the family's language, SEQ MML or JaiSeq.

    Raises:
        MmlError: With the text's mistakes.
    """
    found: ReadListing = language_of(family).read_listing(text)
    return found


def _read_now(text: str, family: Family) -> tuple[ReadListing | None, list[tuple[int, str]]]:
    rows = lines(text)
    own = [] if _plainly_readable(text, rows) else list(_unreadable_lines(rows))
    if own:
        # Blank the rejected lines so pysar_core still reports mistakes in the others
        unread = {line for line, _ in own}
        rows = ["" if number in unread else row for number, row in enumerate(rows, start=1)]
    try:
        found, mistakes = read_listing(readable("\n".join(rows)), family), []
    except MmlError as error:
        found, mistakes = None, list(error.mistakes)
    except (ValueError, RecursionError, MemoryError, OverflowError) as error:
        # Something _unreadable_lines() missed. There's no line to report it at.
        found, mistakes = None, [(1, f"pysar_core couldn't read the text: {error}")]
    if own:
        return None, sorted([*own, *mistakes], key=lambda mistake: mistake[0])
    return found, mistakes


def _plainly_readable(text: str, rows: list[str]) -> bool:
    """Quick whole-text check that _unreadable_lines() would find nothing.

    True for most texts: plain ASCII, no large shift, too few parentheses to nest too deep
    and no overlong line.
    """
    return (TEXT_NOT_MML.search(text) is None and LARGE_SHIFT.search(text) is None
            and text.count("(") <= MAX_NESTING and max(map(len, rows), default=0) <= MAX_LINE)


def _unreadable_lines(rows: list[str]) -> Iterator[Mistake]:
    """Yield mistakes for lines pysar_core must not read (see MAX_LINE and NOT_MML).

    The messages mention no tokens, since diagnostic() would search the line for them.
    """
    for number, line in enumerate(rows, start=1):
        code = COMMENT.split(line, maxsplit=1)[0]
        if len(code) > MAX_LINE:
            yield Mistake(number, "The line is too long, split it up")
        elif LARGE_SHIFT.search(code):
            yield Mistake(number, "Shift by a plain number below a hundred")
        elif _nesting(code) > MAX_NESTING:
            yield Mistake(number, "The parentheses are nested too deep")
        elif (found := NOT_MML.search(code)) is not None:
            character = found.group()
            shown = f"“{character}”" if character.isprintable() else f"U+{ord(character):04X}"
            yield Mistake(number, f"MML has only plain ASCII outside comments, not {shown}", found.span())


def _nesting(code: str) -> int:
    depth = deepest = 0
    for character in code:
        if character == "(":
            depth += 1
            deepest = max(deepest, depth)
        elif character == ")":
            depth -= 1
    return deepest


def diagnostic(rows: list[str], line: int, message: str, span: tuple[int, int] | None = None) -> dict[str, Any]:
    """Turn a mistake into a SequenceDiagnostic.

    The marked range is span if given, else the first word of the message found in the
    line (an unknown command or label, say), else the line's whole code. Columns are
    1-based UTF-16 code units like the editor's.
    """
    text = rows[line - 1] if 0 < line <= len(rows) else ""
    code = COMMENT.split(text, maxsplit=1)[0]
    start, end = span if span is not None else (len(code) - len(code.lstrip()), len(code.rstrip()))
    for word in message.split() if span is None else ():
        word = word.strip(".,;'\"()")
        if not word or word.lower() in FILLER:
            continue
        found = re.search(rf"(?<![^\s,(]){re.escape(word)}(?![^\s,):])", code)
        if found is not None:
            start, end = found.span()
            break
    return {"line": line, "column": _utf16(text, start) + 1, "endColumn": _utf16(text, end) + 1, "message": message,
            "severity": "error"}


def _utf16(text: str, index: int) -> int:
    """Convert a str index into a UTF-16 code unit offset."""
    return len(text[:index].encode("utf-16-le", "surrogatepass")) // 2


def free_label(sequence: Any, name: str) -> str:
    while name in sequence.labels:
        name += "_"
    return name


def stored_label(sequence: Any, lines: list[int], label: Label) -> tuple[str, Any]:
    """Add a stored label at a local label's command for a draft to start at.

    Variations can only start at stored labels.

    Returns:
        The new label's name and a copy of the SEQ or JaiSeq sequence with it.

    Raises:
        UserError: If no command comes after the label.
    """
    place = bisect_right(lines, label.line)
    commands = sequence.commands
    if place >= len(commands) or not isinstance(commands[place], Command):
        raise UserError(f"Line {label.line}: No command comes after the label {label.name}.")
    name = free_label(sequence, PREVIEW_LABEL)
    return name, type(sequence)(commands, {**sequence.labels, name: commands[place]}, sequence.dialect)


@dataclass(frozen=True, slots=True)
class Reading:
    """The line information a score ties its notes and marks to.

    lines has each command's line by index. labels maps a labelled command's index to its
    first label and that label's line. entry is the pass's start label and line. text is
    the MML whose lines the events refer to.
    """

    lines: list[int]
    labels: dict[int, tuple[str, int]]
    entry: tuple[str, int] | None
    text: str = ""


def reading_of(found: list[Any], lines: list[int], symbol: str, text: str) -> Reading:
    """Build the Reading of MML text whose pass starts at the label of symbol.

    Args:
        found: The text's labels from labels().
        lines: Each command's line.
    """
    named: dict[int, tuple[str, int]] = {}
    entry = None
    for label in found:
        # A label names the first command after it, as in sequence_flow.flow()
        place = bisect_right(lines, label.line)
        if place < len(lines):
            named.setdefault(place, (label.name, label.line))
        if entry is None and label.symbol == symbol:
            entry = (label.name, label.line)
    return Reading(lines, named, entry, text)
