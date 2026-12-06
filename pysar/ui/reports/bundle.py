import getpass
import io
import os
import re
import time
import zipfile
from collections.abc import Callable, Iterable
from pathlib import Path

# The end of the log that a report includes, in bytes.
LOG_BYTES = 256 * 1024

# Match every platform's paths, including logs from a previous installation.
PATH_START = r"(?:file:/+|[A-Za-z]:[\\/]|[/\\]|~[\\/]|\.{1,2}[\\/])"
QUOTED_PATH = re.compile(
    rf"""(?P<quote>["'])(?:{PATH_START}|[^"'<>:\r\n]*[/\\])(?:(?!(?P=quote))[^\r\n])*(?P=quote)""",
    re.IGNORECASE,
)

# An unquoted path may contain spaces. Keep redacting to the end of the line
# rather than exposing the rest of a private folder or file name.
BARE_PATH = re.compile(rf"(?<![\w.@:/\\-])(?:{PATH_START}|[\w.@ -]+[/\\])[^\r\n]*", re.IGNORECASE)


def scrubber(user: str | None = None, filenames: Iterable[str] = ()) -> Callable[[str], str]:
    """Return a function that anonymizes paths and known filenames in text.

    Paths become "<Path>" on every platform, including quoted paths and JSON
    backslashes. An unquoted path consumes the rest of its line because spaces
    can belong to a filename. Known filenames become "<File>" even without a
    folder. Pass the open archives' names when collecting a report.

    The username becomes "<user>" when it stands as a word of its own. Omit
    user to use the current login name. Names shorter than three letters stay
    because they also match ordinary words.
    """
    if user is None:
        user = _user_name()

    name = None
    if len(user) > 2:
        name = re.compile(rf"(?<![A-Za-z0-9]){re.escape(user)}(?![A-Za-z0-9])", re.IGNORECASE)
    private = sorted({filename for filename in filenames if filename}, key=len, reverse=True)
    files = None
    if private:
        pattern = "|".join(re.escape(filename) for filename in private)
        files = re.compile(rf"(?<!\w)(?:{pattern})(?!\w)", re.IGNORECASE)

    def scrub(text: str) -> str:
        text = QUOTED_PATH.sub(lambda match: f"{match['quote']}<Path>{match['quote']}", text)
        text = BARE_PATH.sub("<Path>", text)
        if files is not None:
            text = files.sub("<File>", text)

        if name is not None:
            text = name.sub("<user>", text)

        return text

    return scrub


def _user_name() -> str:
    try:
        return getpass.getuser()
    except (OSError, KeyError, ImportError):
        return Path.home().name


def log_tail(path: Path, limit: int = LOG_BYTES) -> str:
    """Read the most recent log text from at most limit bytes.

    If the current log is shorter than the limit, prepend the end of its
    previous rotated file. When the byte limit is reached, omit the first
    line because it may be partial. Unreadable log files are skipped.
    """
    found = b""
    for each in (path, path.with_name(f"{path.name}.1")):
        try:
            with each.open("rb") as file:
                size = file.seek(0, os.SEEK_END)
                remaining = limit - len(found)
                file.seek(max(0, size - remaining))
                found = file.read() + found
        except OSError:
            continue

        if len(found) >= limit:
            break

    text = found.decode("utf-8", errors="replace")
    if len(found) >= limit:
        return text[text.find("\n") + 1 :]

    return text


def zipped(files: dict[str, str]) -> bytes:
    """Pack a report's text files, by name, into a zip."""
    stamp = time.localtime()[:6]
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, text in files.items():
            info = zipfile.ZipInfo(name, date_time=stamp)
            archive.writestr(info, text.encode("utf-8"), zipfile.ZIP_DEFLATED)

    return buffer.getvalue()
