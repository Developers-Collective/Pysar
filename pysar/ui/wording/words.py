from pathlib import Path, PurePosixPath
from typing import Any

from pysar_core import Family
from pysar_core.handles import Sound

FILE_KINDS = {
    "stream": "stream file",
    "waveArchive": "wave archive",
    "bank": "bank file",
    "sequence": "sequence file",
    "waveSound": "wave sound file",
    "file": "file",
}


def sound_name(sound_id: int, sound: Sound[Any]) -> str:
    """Return the sound's display name, using SOUND_<id> for unnamed sounds.

    Alto resource paths show only their final component, such as SE_JUMP.
    """
    name = sound.name or f"SOUND_{sound_id}"

    # Alto sound names are slash-separated resource paths. Show only the leaf.
    if sound.archive.family is Family.ALTO:
        return name.rsplit("/", 1)[-1]

    return name


def count(value: int) -> str:
    """Format an integer with thousands separators, like "6,775"."""
    return f"{value:,}"


def plural(value: int, one: str, many: str | None = None) -> str:
    """Format a count and noun, like "1 sound" or "6,775 sounds"."""
    noun = one
    if value != 1:
        noun = many or f"{one}s"

    return f"{count(value)} {noun}"


def sound_label(sound_id: int, name: str) -> str:
    """Format a sound ID and name together, like "#117 STRM_N_CIRCUIT1_N"."""
    return f"#{sound_id} {name}"


def labelled(sound_id: int, sound: Sound[Any]) -> str:
    """Format a sound handle as "#<id> <display name>"."""
    return sound_label(sound_id, sound_name(sound_id, sound))


def file_name(path: str | Path) -> str:
    """Return the trailing file name from a forward- or backslash path."""
    normalized = str(path).replace("\\", "/")
    return PurePosixPath(normalized).name or str(path)


def format_name(name: str) -> str:
    """Return a format label from a file name, like "BRSAR".

    Use "this format" if the extension is absent or not alphanumeric.
    """
    path = PurePosixPath(name.replace("\\", "/"))
    suffix = path.suffix[1:]
    return suffix.upper() if suffix.isalnum() else "this format"


def file_kind(kind: str, value: int = 1) -> str:
    """Return a file kind such as "stream file" or "stream files"."""
    one = FILE_KINDS.get(kind, "file")
    return one if value == 1 else f"{one}s"


def capital(text: str) -> str:
    """Uppercase the first character of text without altering the rest."""
    return text[:1].upper() + text[1:]


def as_sentence(text: str) -> str:
    """Capitalize text and add a period unless it ends with "." or "?"."""
    stripped = text.strip()
    if not stripped:
        return stripped

    titled = capital(stripped)
    return titled if titled.endswith((".", "?")) else f"{titled}."


def quoted(name: str) -> str:
    """Wrap a name in curly quotes for native OS dialogs that lack monospace."""
    return f"\u201c{name}\u201d"


def name_of(path: Path, inner: str | None = None) -> str:
    """Return the file name from inner if given, or from path otherwise."""
    if inner:
        return file_name(inner)

    return path.name
