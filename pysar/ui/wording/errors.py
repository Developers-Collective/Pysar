import errno
import logging
import re
import threading
from dataclasses import dataclass
from typing import Any

from pysar_core import PysarCoreError
from pysar_core.errors import (
    ArgumentError,
    EditError,
    FormatError,
    InUseError,
    MmlError,
    NotFoundError,
    RenderError,
    UnsupportedError,
    WriteError,
)

from pysar.ui.wording.words import as_sentence, capital, count, file_kind, format_name

try:
    from pysar_core.errors import error_code as _error_code
except ImportError:
    _error_code = None

logger = logging.getLogger(__name__)

# Win32 ERROR_SHARING_VIOLATION and ERROR_LOCK_VIOLATION when another process
# holds the file open.
IN_USE_ERRORS = (32, 33)

# FormatError codes caused by unsupported versions or features rather than
# corrupt data that repair mode could skip past.
NOT_DAMAGE = ("unknown-version", "unsupported-feature")

_DAMAGE = {
    "truncated": ("{where} ends early", "it's cut off"),
    "bad-offset": ("{where} points outside the file", "an offset in it points outside the file"),
    "bad-count": ("a count in {where} is wrong", "one of its counts is wrong"),
    "bad-magic": ("{where} has the wrong signature", "a signature in it is wrong"),
    "bad-string": ("a name in {where} can't be read", "a name in it can't be read"),
    "bad-value": ("{where} holds a value its format doesn't allow", "it holds a value its format doesn't allow"),
    "bad-reference": ("{where} refers to something that isn't there", "it refers to something that isn't there"),
    "missing-section": ("{where} is missing", "a part of it is missing"),
    "bad-layout": ("parts of {where} overlap or are out of place", "parts of it overlap or are out of place"),
}

NOT_A_SOUND_FILE = "{} isn't a sound file Pysar can read."
IN_USE = "Another program is using the file. Close it there and try again."
NOT_ALLOWED = "Pysar doesn't have permission to use the file."
GONE = "The file was moved or deleted."
GONE_OR_FOLDER = "The file or its folder was moved or deleted."
DISK_FULL = "The disk is full. Free some space and try again."
A_FOLDER = "It's a folder. Open folder… opens folder archives."
UNREADABLE_FILE = "The file can't be read."
FORMAT_LIMIT = "The archive's format can't hold this change."
BUG = "Pysar hit a bug. Its log has the details."

_REFUSALS = (
    (
        re.compile(r"banks for (?P<platform>[\w ]+?) cannot split keys by velocity"),
        "{platform} banks can't split keys by velocity.",
    ),
    (
        re.compile(r"beta banks cannot split keys by velocity"),
        "Beta banks can't split keys by velocity.",
    ),
    (
        re.compile(r"JAudio banks store a pan only for drum keys"),
        "JAudio banks store a pan only for drum keys.",
    ),
    (
        re.compile(r"JAudio banks store no (?P<what>[\w ]+)"),
        "JAudio banks don't store {what}.",
    ),
    (
        re.compile(r"JAudio instruments play at most (?P<count>\d+) oscillators"),
        "JAudio instruments play at most {count} oscillators.",
    ),
    (
        re.compile(r"drum pans must be 0-(?P<top>\d+)"),
        "Drum pans go from 0 to {top}.",
    ),
    (
        re.compile(r"instrument (?P<what>volume|tune) for (?P<platform>[\w ]+?) must be (?P<value>[\d.]+)"),
        "{platform} instruments keep a {what} of {value}.",
    ),
    (
        re.compile(r"zones (?P<first>keys \S+ at velocities \S+) and (?P<second>keys \S+ at velocities \S+) overlap"),
        "Two regions overlap: {first} and {second}. Move one of them.",
    ),
    (
        re.compile(r"wave platform is '(?P<found>[^']+)', expected '(?P<platform>[^']+)'"),
        "That's a {found} wave. This archive takes {platform} waves.",
    ),
    (
        re.compile(r"uses platform '(?P<found>[^']+)', expected '(?P<platform>[^']+)'"),
        "That's a {found} file. This archive takes {platform} files.",
    ),
    (
        re.compile(r"a (?P<kind>[\w ]+?) named (?P<name>'[^']*') already exists"),
        "Another {kind} is named {name} already. Pick another name.",
    ),
    (
        re.compile(r"has no regions (?P<first>\d+) and (?P<second>\d+) to merge"),
        "There are no regions {first} and {second} to merge.",
    ),
    (
        re.compile(r"mod folder '[^']*' overlaps the game's folder"),
        "The mod folder is inside the game's folder. Pick a folder outside the game.",
    ),
    (
        re.compile(r"from label '(?P<label>[^']+)': the label must precede the first item"),
        "{label} has to come before the sequence's first item. Move it to the top.",
    ),
    (
        re.compile(r"wave index (?P<wave>\d+) is outside the bank"),
        "The bank has no wave {wave}. Import one first.",
    ),
    (
        re.compile(r"the bank's wave system has no wave (?P<wave>\d+)"),
        "The bank has no wave {wave}. Import one first.",
    ),
)

# Fallback messages by exception class, ordered from most specific to broadest.
_BY_TYPE: tuple[tuple[type[BaseException], str], ...] = (
    (InUseError, "Other parts of the archive still use it. Remove those first."),
    (MmlError, "The sequence's text has mistakes. The editor marks them."),
    (EditError, "Pysar can't make this change to the archive."),
    (NotFoundError, "That isn't in the archive anymore."),
    (ArgumentError, "Pysar can't use that value here."),
    (PysarCoreError, "Pysar can't do that with this archive."),
    (ValueError, "Pysar can't use that value here."),
)

_QUOTED_PATH = r"(?P<quote>['\"])(?P<path>.+?)(?P=quote)"

_RENDER_ERRORS = (
    (re.compile(rf"cannot find companion {_QUOTED_PATH}"), "the file {path} is missing"),
    (re.compile(rf"is unavailable at {_QUOTED_PATH}"), "the file {path} is missing"),
    (
        re.compile(
            r"no data in the archive or its group files|has no data in the archive"
            r"|without sample data from a group file"
        ),
        "its data isn't in the archive or the group files next to it",
    ),
    (re.compile(r"archive folder is unknown"), "the archive has no folder to find its files in"),
    (re.compile(r"without a bank\b"), "it has no bank"),
    (
        re.compile(
            r"cannot find (a )?wave|no wave (ID|at index)|refers to missing archive|wave archive \d+ is missing"
            r"|without a wave archive|does not name a wave archive"
        ),
        "a wave it plays isn't in the archive",
    ),
    (
        re.compile(rf"the AAC file {_QUOTED_PATH} of .+ is damaged from frame (?P<frame>\d+)"),
        "the file {path} is damaged from frame {frame}",
    ),
    (re.compile(r"cannot decode"), "Pysar can't decode its audio"),
)

_RENDER_GENERIC = "Pysar can't read the data it plays"

# Deduplicate repeated playback warnings so clicking a broken sound does not
# flood the log file.
_logged: set[str] = set()
_logged_lock = threading.Lock()
MAX_LOGGED = 256


class UserError(ValueError):
    """A user-facing ValueError with optional technical details."""

    def __init__(self, message: str, details: str | None = None) -> None:
        super().__init__(message)
        self.details = details


@dataclass(frozen=True)
class Explained:
    """The message and recovery options for a file that failed to open.

    Technical details may be absent. The repairable flag indicates whether the
    page should offer to attempt recovery from damaged file contents.
    """

    message: str
    details: str | None
    repairable: bool


def explain_open(error: BaseException, name: str, recognized: bool | None = None) -> Explained:
    """Explain why an archive or sound file failed to open.

    Args:
        name: File name or archive path inside a ROM, like "revo_kart.brsar".
        recognized: Whether pysar_core recognized the file's magic header, or
            None when not checked.
    """
    if isinstance(error, UserError):
        return Explained(str(error), error.details, False)

    if isinstance(error, OSError):
        return Explained(_os_sentence(error, opening=True), _os_details(error), False)

    if isinstance(error, FormatError | UnsupportedError):
        return _located(error, name, recognized)

    if isinstance(error, NotFoundError):
        return Explained("Pysar found no sound archive in it.", technical(error), False)

    if isinstance(error, PysarCoreError):
        usage = isinstance(error, ArgumentError | EditError)
        return Explained(f"{name} can't be read.", technical(error), not usage)

    return Explained(f"Pysar hit a bug while reading {name}. Its log has the details.", technical(error), False)


def _located(error: FormatError | UnsupportedError, name: str, recognized: bool | None) -> Explained:
    code = error_code(error)
    where = getattr(error, "where", None)
    offset = getattr(error, "offset", None)
    shown = technical(error)

    if code == "unknown-version":
        return Explained(f"Pysar doesn't know this version of {format_name(name)}.", shown, False)

    if code == "unsupported-feature" or isinstance(error, UnsupportedError):
        if where:
            name = capital(_its(where))

        return Explained(f"{name} uses a feature Pysar can't read yet.", shown, False)

    # Treat an unrecognized magic header at byte 0 as a different file type.
    # Do not offer repair for that case.
    if offset in (None, 0) and recognized is not True:
        if code == "bad-magic":
            return Explained(NOT_A_SOUND_FILE.format(name), shown, False)

        if recognized is False and code in ("malformed", "unknown") and not where:
            return Explained(NOT_A_SOUND_FILE.format(name), shown, False)

    message = f"{name} is damaged."
    found = damage_clause(error)
    if found:
        message += f" {capital(found)}."

    return Explained(message, shown, True)


def damage_clause(error: BaseException) -> str | None:
    """Describe the location and kind of damage reported by a format error.

    Returns a clause like "its INFO block ends early", or None when unknown.
    """
    words = _DAMAGE.get(error_code(error))
    if words is None:
        return None

    where = getattr(error, "where", None)
    if where:
        return words[0].format(where=_its(where))

    return words[1]


def error_code(error: BaseException) -> str:
    """Return pysar_core's code for error, like "truncated", or "unknown"."""
    if _error_code is not None:
        return _error_code(error)

    code = getattr(error, "code", None)
    return code if isinstance(code, str) and code else "unknown"


def sentence(error: BaseException) -> str:
    """Turn an exception into a standalone user-facing sentence."""
    if isinstance(error, UserError):
        return str(error)

    if isinstance(error, OSError):
        return _os_sentence(error)

    if isinstance(error, RenderError):
        return user_sentence(error)

    if isinstance(error, EditError | WriteError | UnsupportedError):
        known = _known_refusal(str(error))
        if known is not None:
            return known

    if isinstance(error, FormatError | UnsupportedError):
        return capital(clause(error)) + "."

    if is_ours(error):
        return as_sentence(str(error)) or BUG

    if isinstance(error, MmlError) and error.mistakes:
        return mml_mistake(error.mistakes)

    # Unwrap plain EditError wrappers to reach a specific format cause.
    cause = error.__cause__
    if type(error) is EditError and isinstance(cause, PysarCoreError):
        return sentence(cause)

    if isinstance(error, WriteError):
        return FORMAT_LIMIT

    for kind, words in _BY_TYPE:
        if isinstance(error, kind):
            return words

    return BUG


def failed(error: BaseException, doing: str | None = None) -> dict[str, Any]:
    """Build an RPC error response with optional technical details.

    Pass doing to prefix the message with an action, like "Couldn't export".
    The response has an error key and a details key when details are available.
    """
    shown = details(error)
    result: dict[str, Any] = {"error": worded(error, doing)}
    if shown:
        result["details"] = shown

    return result


def refused(error: BaseException, doing: str | None = None) -> UserError:
    """Wrap error in a UserError with user copy and technical details."""
    return UserError(worded(error, doing), details(error))


def worded(error: BaseException, doing: str | None = None) -> str:
    """Combine an action prefix ("Couldn't add SE_JUMP") with error's reason.

    Omit doing to return only the reason as a complete sentence.
    """
    if doing is None:
        return sentence(error)

    if is_ours(error) or isinstance(error, MmlError):
        return f"{doing}. {sentence(error)}"

    return f"{doing}: {clause(error)}."


def unreadable(error: BaseException, name: str, what: str = "a sound file") -> str:
    """Explain why a chosen input file cannot be used.

    Pass what to name the expected file type, including its article, such as
    "an audio file" or "a DLS file or SoundFont".
    """
    if is_ours(error):
        return sentence(error)

    if isinstance(error, OSError | FormatError | UnsupportedError):
        return f"{name} can't be read: {clause(error)}."

    return f"{name} isn't {what} Pysar can read."


def mml_mistake(mistakes: list[tuple[int, str]] | tuple[tuple[int, str], ...]) -> str:
    """Format the first mistake from a non-empty list of MML errors.

    Show the line and remaining count: "Line 2: Bad note. 3 more follow."
    """
    line, message = mistakes[0]
    more = len(mistakes) - 1
    shown = f"Line {line}: {message.rstrip('.')}."
    if more:
        shown += f" {count(more)} more follow."

    return shown


def clause(error: BaseException) -> str:
    """Format error for use after a colon, preserving proper capitalization."""
    if isinstance(error, FormatError | UnsupportedError):
        code = error_code(error)
        if code == "unknown-version":
            return "Pysar doesn't know this version of the format"

        if code == "unsupported-feature" or isinstance(error, UnsupportedError):
            return "it uses a feature Pysar can't read yet"

        found = damage_clause(error)
        if found:
            return f"the data is damaged. {capital(found)}"

        return "the data is damaged"

    if isinstance(error, RenderError):
        return user_message(error)

    if is_ours(error):
        return str(error) or type(error).__name__

    text = sentence(error).rstrip(".")

    # Keep proper nouns ("Pysar") and acronyms ("MML") capitalized.
    if text.startswith("Pysar") or text[1:2].isupper():
        return text

    return text[:1].lower() + text[1:]


def details(error: BaseException) -> str | None:
    """Return technical text for the expandable Details disclosure, or None."""
    if isinstance(error, UserError):
        return error.details

    if is_ours(error):
        return None

    if isinstance(error, OSError):
        return _os_details(error)

    return technical(error)


def technical(error: BaseException) -> str:
    """Format an exception's class, code, location and cause for logs."""
    facts = []
    code = error_code(error)
    if code != "unknown":
        facts.append(code)

    where = getattr(error, "where", None)
    if isinstance(where, str) and where:
        facts.append(f"in {where}")

    named = type(error).__name__
    if facts:
        named += f" ({', '.join(facts)})"

    message = str(error)
    shown = f"{named}: {message}" if message else named

    cause = error.__cause__
    if isinstance(cause, PysarCoreError):
        return f"{shown}\nCaused by {technical(cause)}"

    return shown


def _os_sentence(error: OSError, opening: bool = False) -> str:
    if getattr(error, "winerror", None) in IN_USE_ERRORS:
        return IN_USE

    if isinstance(error, FileNotFoundError):
        return GONE if opening else GONE_OR_FOLDER

    if isinstance(error, PermissionError):
        return NOT_ALLOWED

    if isinstance(error, IsADirectoryError):
        return A_FOLDER

    if error.errno == errno.ENOSPC:
        return DISK_FULL

    return UNREADABLE_FILE if opening else "Pysar couldn't use the file."


def _os_details(error: OSError) -> str | None:
    if isinstance(error, FileNotFoundError | PermissionError | IsADirectoryError) or error.errno == errno.ENOSPC:
        return None

    return f"{type(error).__name__}: {error}"


def is_ours(error: BaseException) -> bool:
    """Return True when error came from Pysar's UI host with user copy."""
    return isinstance(error, UserError) or type(error).__module__.startswith("pysar.ui.")


def _its(where: str) -> str:
    return f"its {where[4:]}" if where.lower().startswith("the ") else where


def missing_text(missing: dict[str, Any]) -> str:
    """Format a missing external file dict as "missing <kind> <path>"."""
    return f"missing {file_kind(missing['kind'])} {missing['storedPath']}"


def user_message(error: BaseException, missing: dict[str, Any] | None = None, *, log: bool = True) -> str:
    """Explain why a sound cannot play as a clause suitable after a colon.

    Pass log=False during background list scanning so broken sounds are only
    logged when the user tries to play them.
    """
    if missing is not None:
        if log:
            _log_once(error)
        return missing_text(missing)

    if not isinstance(error, RenderError):
        return clause(error)

    if log:
        _log_once(error)

    stored = stored_path(error)
    if stored is not None:
        return f"the file {stored} is missing"

    return _known(str(error)) or _RENDER_GENERIC


def message_text(message: str) -> str:
    """Turn a worker's error string into a playback failure clause."""
    known = _known(message)
    if known is not None:
        return known

    return message if message[:1].isupper() else _RENDER_GENERIC


def _known_refusal(message: str) -> str | None:
    for pattern, text in _REFUSALS:
        found = pattern.search(message)
        if found is not None:
            return text.format(**found.groupdict())

    return None


def _known(message: str) -> str | None:
    for pattern, text in _RENDER_ERRORS:
        found = pattern.search(message)
        if found is not None:
            return text.format(**found.groupdict())

    return None


def user_sentence(error: BaseException, missing: dict[str, Any] | None = None) -> str:
    """Describe a playback failure as a complete user-facing sentence."""
    message = user_message(error, missing).rstrip(".")
    return as_sentence(message)


def stored_path(error: BaseException) -> str | None:
    """Return RenderError.stored_path from error or its chain, if any."""
    for each in chain(error):
        stored = getattr(each, "stored_path", None)
        if isinstance(stored, str) and stored:
            return stored

    return None


def chain(error: BaseException) -> list[BaseException]:
    """Return error and its cause or context chain without cycles."""
    found: list[BaseException] = []
    each: BaseException | None = error

    while each is not None and each not in found:
        found.append(each)
        each = each.__cause__ or each.__context__

    return found


def _log_once(error: BaseException) -> None:
    message = f"{type(error).__name__}: {error}"

    with _logged_lock:
        if message in _logged or len(_logged) >= MAX_LOGGED:
            return

        _logged.add(message)

    logger.warning("sound data can't be read: %s", message, exc_info=not isinstance(error, PysarCoreError))
