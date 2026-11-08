"""Small helpers the host services share.

sound_name() is how the sound list names a sound. Views that show sound names should go
through it or sound_ref() so every view shows the list's name. Both take sound handles,
not model items.
"""

import os
import threading
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from pysar_core import Family
from pysar_core.handles import SequenceSound, Sound, StreamSound, WaveSound

# The page's names of the kinds of sounds, and their bits in getSoundPage's types
SOUND_TYPES = {SequenceSound: ("SEQ", 1), WaveSound: ("WAVE", 2), StreamSound: ("STRM", 4)}


class UserError(ValueError):
    """An error whose message the page shows the user as is.

    The message is UI text: a full sentence in the app's wording. Other exceptions follow
    Python's style (lowercase, no period) because they're for logs and bug reports.
    It's a ValueError so the existing `except ValueError` handlers keep catching it.
    """


def is_int(value: Any) -> bool:
    """Whether a value from the page is an int and not a bool."""
    return isinstance(value, int) and not isinstance(value, bool)


def index_of(items: Iterable[Any], item: object) -> int | None:
    """Find an item's position by identity, None if it isn't there."""
    return next((index for index, each in enumerate(items) if each is item), None)


def sound_name(sound_id: int, sound: Sound[Any]) -> str:
    """Name a sound like the sound list does."""
    # pysar_core makes up names for archives that leave them out, so this is for new sounds
    name = sound.name or f"SOUND_{sound_id}"
    # Alto names are resource paths. The list shows the recording's name.
    return name.rsplit("/", 1)[-1] if sound.archive.family is Family.ALTO else name


def type_of(sound: Sound[Any]) -> tuple[str, int]:
    """Get the page's name and type bit for a sound's kind.

    Raises:
        TypeError: If the sound isn't a sequence, wave or stream sound.
    """
    for kind, page_type in SOUND_TYPES.items():
        if isinstance(sound, kind):
            return page_type
    raise TypeError(f"expected a sequence, wave or stream sound, got {type(sound).__name__}")


def sound_ref(sound_id: int, sound: Sound[Any]) -> dict[str, Any]:
    """Describe a sound for the page's lists of sounds that use something.

    The type is "" for a kind the sound list doesn't show.
    """
    kind = next((page_type[0] for each, page_type in SOUND_TYPES.items() if isinstance(sound, each)), "")
    return {"soundId": sound_id, "name": sound_name(sound_id, sound), "type": kind}


def write_atomically(path: Path, data: str | bytes) -> None:
    """Replace a file so readers see either the old file or the new one.

    Text is written as UTF-8.

    The temporary file is unique per process and thread. Callers writing from several
    threads don't have to share a lock for that.

    Raises:
        OSError: If the file can't be written. The temporary file is removed first.
    """
    temporary = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        temporary.write_bytes(data.encode("utf-8") if isinstance(data, str) else data)
        temporary.replace(path)
    except OSError:
        try:
            temporary.unlink(missing_ok=True)
        except OSError:
            pass
        raise
