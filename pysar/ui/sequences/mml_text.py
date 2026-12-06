import re
import threading
from bisect import bisect_right
from collections import OrderedDict
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

from pysar_core.errors import MmlError
from pysar_core.handles import Archive
from pysar_core.model.families import language_of_archive
from pysar_core.sequence.commands import Command
from pysar_core.sequence.languages import Language
from pysar_core.sequence.mml import ReadListing

from pysar.ui.common import UserError

MAX_SOURCE = 4_000_000
TOO_LONG = "Sequence exceeds the editor's 4_000_000-character limit."
MAX_DIAGNOSTICS = 200

# MML allows bit shifts on unbounded Python ints. A huge shift exhausts memory
# in pysar_core, and deep parentheses or overlong numbers crash its reader.
# Reject those lines before pysar_core sees the text.
MAX_LINE = 4096
MAX_NESTING = 32
LARGE_SHIFT = re.compile(r"<<\s*(?!\d{1,2}\b(?!\s*[-+*/%(]))")

COMMENT = re.compile(r";|(?:^|\s)#")
LABEL = re.compile(r"(::)?([^\s:,]+):")

LINE_BREAK = re.compile(r"\r\n|\r|\n")
OTHER_BREAKS = re.compile("[\x0b\x0c\x1c\x1d\x1e\x85]")

# MML is plain ASCII outside comments. int() accepts full-width digits and
# non-ASCII label names would fail only on apply.
NOT_MML = re.compile(r"[^\t\x20-\x7e]")
TEXT_NOT_MML = re.compile(r"[^\t\n\r\x20-\x7e]")

# read() cache size. Re-checking with another focus reuses the last parse.
MAX_READ = 4

# Ignore common words when locating an offending token in an error message.
FILLER = frozenset({"a", "an", "the", "is", "of", "to", "not", "no", "and", "or", "at", "in", "on", "it", "be"})

# Give local-label drafts a stored entry point for preview playback.
PREVIEW_LABEL = "PYSAR_PREVIEW"


@dataclass(frozen=True, slots=True)
class Label:
    """A label parsed from MML text with its scope and editor line number.

    Stored labels retain their name as the symbol. Local labels include the
    enclosing stored label, such as "SEQ_MAIN::_loop", to distinguish equal
    names in different sections. Line numbers start at 1.
    """

    name: str
    symbol: str
    line: int
    stored: bool


def labels(text: str) -> Iterator[Label]:
    """Yield the labels of text in order, numbered by editor line."""
    scope = ""
    for number, line in enumerate(lines(text), start=1):
        code = COMMENT.split(line, maxsplit=1)[0].strip()
        match = LABEL.fullmatch(code)
        if match is None:
            continue

        forced, name = match.groups()
        stored = forced is not None or not name.startswith("_")
        symbol = name
        if stored:
            scope = name
        else:
            symbol = f"{scope}::{name}"

        yield Label(name, symbol, number, stored)


def lines(text: str) -> list[str]:
    """Split text on CR, LF and CRLF to match the editor's line numbering."""
    return LINE_BREAK.split(text)


def readable(text: str) -> str:
    """Replace non-editor line breaks with spaces before pysar_core reads text.

    This keeps pysar_core's line numbers aligned with the editor's. Validation
    still rejects these characters outside comments.
    """
    return OTHER_BREAKS.sub(" ", text)


class Mistake(tuple[int, str]):
    """A syntax error represented by its editor line and message.

    The optional span identifies the affected characters within that line
    using zero-based Python string indices. Its end index is exclusive.
    """

    span: tuple[int, int] | None

    def __new__(cls, line: int, message: str, span: tuple[int, int] | None = None) -> "Mistake":
        mistake = super().__new__(cls, (line, message))
        mistake.span = span
        return mistake


_READ: OrderedDict[tuple[Language[Any], str], tuple[ReadListing | None, list[tuple[int, str]]]] = OrderedDict()
_READ_LOCK = threading.Lock()


def language_of(archive: Archive) -> Language[Any]:
    """Return the sequence language used by the archive's game.

    Uses the game's own dialect rather than the family default. Pikmin 2, for
    example, defines commands absent from the default GameCube dialect.
    """
    found: Language[Any] = language_of_archive(archive.model)
    return found


def read(text: str, language: Language[Any]) -> tuple[ReadListing | None, list[tuple[int, str]]]:
    """Read MML text in language using the editor's line numbering.

    Caches the last MAX_READ parses. Returned values are shared across callers
    and must not be mutated.

    Returns:
        (ReadListing, []) on success, or (None, mistakes) where each mistake is
        (line, message).
    """
    key = (language, text)
    with _READ_LOCK:
        known = _READ.get(key)
        if known is not None:
            _READ.move_to_end(key)
            return known

    found = _read_now(text, language)
    with _READ_LOCK:
        _READ[key] = found
        while len(_READ) > MAX_READ:
            _READ.popitem(last=False)

    return found


def read_listing(text: str, language: Language[Any]) -> ReadListing:
    """Parse text with language into a ReadListing.

    Raises:
        MmlError: With the text's mistakes.
    """
    found: ReadListing = language.read_listing(text)
    return found


def _read_now(text: str, language: Language[Any]) -> tuple[ReadListing | None, list[tuple[int, str]]]:
    rows = lines(text)
    own = []
    if not _plainly_readable(text, rows):
        own = list(_unreadable_lines(rows))
    if own:
        # Blank the rejected lines so pysar_core still checks the other lines.
        for number, _ in own:
            rows[number - 1] = ""

    try:
        source = "\n".join(rows)
        source = readable(source)
        found, mistakes = read_listing(source, language), []
    except MmlError as error:
        found, mistakes = None, list(error.mistakes)
    except (ValueError, RecursionError, MemoryError, OverflowError) as error:
        # Catch what _unreadable_lines() missed. No line number is known here.
        found, mistakes = None, [(1, f"pysar_core couldn't read the text: {error}")]

    if own:
        return None, sorted([*own, *mistakes], key=lambda mistake: mistake[0])

    return found, mistakes


def _plainly_readable(text: str, rows: list[str]) -> bool:
    """Check that text is ASCII with safe line lengths and expressions."""
    return (
        TEXT_NOT_MML.search(text) is None
        and LARGE_SHIFT.search(text) is None
        and text.count("(") <= MAX_NESTING
        and max(map(len, rows), default=0) <= MAX_LINE
    )


def _unreadable_lines(rows: list[str]) -> Iterator[Mistake]:
    """Yield mistakes for lines unsafe to hand to pysar_core.

    Messages without an explicit span avoid quoting tokens because diagnostic()
    searches the line for words in the message.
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
            if character.isprintable():
                shown = f"“{character}”"
            else:
                shown = f"U+{ord(character):04X}"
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


def diagnostic(
    rows: list[str],
    line: int,
    message: str,
    span: tuple[int, int] | None = None,
) -> dict[str, Any]:
    """Convert a mistake on line into a SequenceDiagnostic dict.

    Highlights span when given. Otherwise highlights the first non-filler word
    from message found on the line, or the whole code portion of the line.
    Columns use 1-based UTF-16 code units to match the editor.

    Args:
        span: Zero-based Python string indices within the affected line, with
            an exclusive end. Omit to locate the highlight from message.
    """
    text = rows[line - 1] if 0 < line <= len(rows) else ""
    code = COMMENT.split(text, maxsplit=1)[0]
    if span is not None:
        start, end = span
    else:
        start = len(code) - len(code.lstrip())
        end = len(code.rstrip())
        for word in message.split():
            word = word.strip(".,;'\"()")
            if not word or word.lower() in FILLER:
                continue

            found = re.search(rf"(?<![^\s,(]){re.escape(word)}(?![^\s,):])", code)
            if found is not None:
                start, end = found.span()
                break

    return {
        "line": line,
        "column": _utf16(text, start) + 1,
        "endColumn": _utf16(text, end) + 1,
        "message": message,
        "severity": "error",
    }


def _utf16(text: str, index: int) -> int:
    """Convert a Python str index into a UTF-16 code unit offset."""
    return len(text[:index].encode("utf-16-le", "surrogatepass")) // 2


def free_label(sequence: Any, name: str) -> str:
    """Append underscores to name until it does not collide in sequence."""
    while name in sequence.labels:
        name += "_"

    return name


def stored_label(sequence: Any, lines: list[int], label: Label) -> tuple[str, Any]:
    """Add a stored label at label's command so a Variation can start there.

    Returns:
        The new stored label name and a copy of sequence containing it.

    Raises:
        UserError: If no command follows label.
    """
    place = bisect_right(lines, label.line)
    commands = sequence.commands
    if place >= len(commands) or not isinstance(commands[place], Command):
        raise UserError(f"Line {label.line}: No command comes after the label {label.name}.")

    name = free_label(sequence, PREVIEW_LABEL)
    labels = dict(sequence.labels)
    labels[name] = commands[place]
    stored = type(sequence)(commands, labels, sequence.dialect)
    return name, stored


@dataclass(frozen=True, slots=True)
class Reading:
    """Source information connecting score events to the editor's MML text.

    The lines list contains each command's editor line number. The labels
    dictionary maps command indices to (label name, line) pairs. The entry
    identifies the playback start in the same form, or is None if no matching
    label was found.
    """

    lines: list[int]
    labels: dict[int, tuple[str, int]]
    entry: tuple[str, int] | None
    text: str = ""


def reading_of(found: list[Label], lines: list[int], symbol: str, text: str) -> Reading:
    """Map command indices to text's labels and identify the playback start.

    The start label matches symbol, including its scope for a local label.
    The returned Reading has no entry if symbol matches no label.

    Args:
        found: Parsed labels from labels().
        lines: Editor line number of each command.
    """
    named: dict[int, tuple[str, int]] = {}
    entry = None
    for label in found:
        # A label names the first command after it, as in sequence_flow.flow().
        place = bisect_right(lines, label.line)
        if place < len(lines):
            named.setdefault(place, (label.name, label.line))

        if entry is None and label.symbol == symbol:
            entry = (label.name, label.line)

    return Reading(lines, named, entry, text)
