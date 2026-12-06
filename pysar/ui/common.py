import math
import os
import threading
from collections import OrderedDict
from collections.abc import Callable, Hashable, Iterable
from pathlib import Path
from typing import Any, Generic, TypeVar

from gui_lib import FileType, Window, calling_window
from pysar_core import Family, PysarCoreError
from pysar_core.handles import SequenceSound, Sound, StreamSound, WaveSound
from pysar_core.importing import AUDIO_EXTENSIONS, WAVE_EXTENSIONS
from pysar_core.model import items as model_items
from pysar_core.model.jaudio2.sounds import set_category

from pysar.ui.wording.errors import UserError
from pysar.ui.wording.words import sound_name

__all__ = [
    "AUDIO_FILES",
    "DECODED_EXTENSIONS",
    "KINDS",
    "KIND_NAMES",
    "SOUND_TYPES",
    "UNREADABLE",
    "SessionCache",
    "UserError",
    "edit_sound",
    "expose_rpcs",
    "index_of",
    "is_int",
    "is_number",
    "rpc",
    "sound_name",
    "sound_ref",
    "type_of",
    "write_atomically",
]

# File picker filter for every audio format pysar_core accepts.
AUDIO_FILES = FileType("Audio files", tuple(extension[1:] for extension in AUDIO_EXTENSIONS))

# Formats that are always decoded rather than stored raw as platform waves.
DECODED_EXTENSIONS = tuple(extension for extension in AUDIO_EXTENSIONS if extension not in WAVE_EXTENSIONS)

SOUND_TYPES = {
    SequenceSound: ("SEQ", 1),
    WaveSound: ("WAVE", 2),
    StreamSound: ("STRM", 4),
}

# Sound types used by the page and their corresponding model classes.
# Archive.paste() and Sound.pasteable_kinds() expect the model classes.
KINDS = {"SEQ": model_items.SequenceSound, "WAVE": model_items.WaveSound, "STRM": model_items.StreamSound}
KIND_NAMES = {kind: name for name, kind in KINDS.items()}

# Exceptions treated as unreadable audio during archive inspection.
UNREADABLE = (PysarCoreError, OSError, ValueError, IndexError)

K = TypeVar("K", bound=Hashable)
V = TypeVar("V")
F = TypeVar("F", bound=Callable[..., Any])


def is_int(value: Any) -> bool:
    """Return True when value is an int (excluding bool)."""
    return isinstance(value, int) and not isinstance(value, bool)


def is_number(value: Any) -> bool:
    """Return True when value is a finite int or float (excluding bool)."""
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def index_of(items: Iterable[Any], item: object) -> int | None:
    """Return the index of the given object in items.

    Objects are compared by identity rather than equality. Return None if the
    object is not present.
    """
    for index, each in enumerate(items):
        if each is item:
            return index

    return None


def type_of(sound: Sound[Any]) -> tuple[str, int]:
    """Return the UI type label ("SEQ", "WAVE", "STRM") and filter bit."""
    for kind, page_type in SOUND_TYPES.items():
        if isinstance(sound, kind):
            return page_type

    raise TypeError(f"expected a sequence, wave or stream sound, got {type(sound).__name__}")


def sound_ref(sound_id: int, sound: Sound[Any]) -> dict[str, Any]:
    """Create a sound reference containing its ID, display name and type.

    The returned dictionary contains soundId, name and type. The type is an
    empty string if the sound list does not support this kind of sound.
    """
    kind = ""
    for sound_type, page_type in SOUND_TYPES.items():
        if isinstance(sound, sound_type):
            kind = page_type[0]
            break

    return {"soundId": sound_id, "name": sound_name(sound_id, sound), "type": kind}


def edit_sound(sound: Sound[Any], values: dict[str, Any]) -> None:
    """Apply setting changes keyed by pysar_core field names to sound.

    For JAudio2, remove "player" from values and apply it as the sound's
    category. Call inside an archive edit with the session's lock held.
    """
    model = sound.archive.model
    player = None
    if model.family is Family.JAUDIO2:
        player = values.pop("player", None)
    if values:
        sound.edit(**values)

    if player is not None:
        # A player may be a handle or the underlying model item.
        item = getattr(player, "item", player)
        if item is not sound.item.player:
            set_category(model, sound.item, item)


def write_atomically(path: Path, data: str | bytes) -> None:
    """Replace path atomically with bytes or UTF-8 text.

    Readers see the old file or the complete new file. Temporary files are
    unique per process and thread and are removed if writing fails.
    """
    temporary = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    if isinstance(data, str):
        data = data.encode("utf-8")

    try:
        temporary.write_bytes(data)
        temporary.replace(path)
    except OSError:
        try:
            temporary.unlink(missing_ok=True)
        except OSError:
            pass
        raise


class SessionCache(Generic[K, V]):
    """A thread-safe cache for values belonging to open archive sessions.

    Each key is a session ID or a tuple whose first element is a session ID.
    Entries may also have a revision to detect values that are no longer
    current. The least recently used entry is removed when the cache exceeds
    its capacity.

    Call drop_session() when an archive closes to remove all of its entries.
    """

    def __init__(self, limit: int) -> None:
        self._limit = limit
        self._lock = threading.Lock()
        self._entries: OrderedDict[K, tuple[object, V]] = OrderedDict()

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)

    def get(self, key: K, revision: object = None) -> V | None:
        """Return the cached value for the given key and revision.

        Return None if the key is absent or its revision does not match.
        Omitting revision skips the revision check.
        """
        with self._lock:
            entry = self._entries.get(key)
            if entry is None or (revision is not None and entry[0] != revision):
                return None

            self._entries.move_to_end(key)
            return entry[1]

    def put(self, key: K, value: V, revision: object = None) -> None:
        """Store value and evict least recently used entries past the limit."""
        with self._lock:
            self._entries[key] = (revision, value)
            self._entries.move_to_end(key)

            while len(self._entries) > self._limit:
                self._entries.popitem(last=False)

    def drop_session(self, session_id: str) -> None:
        """Remove every cached entry belonging to session_id."""
        with self._lock:
            stale = [key for key in self._entries if _belongs_to(key, session_id)]
            for key in stale:
                del self._entries[key]

    def clear(self) -> None:
        """Remove all entries from the cache."""
        with self._lock:
            self._entries.clear()


def _belongs_to(key: object, session_id: str) -> bool:
    if key == session_id:
        return True

    return isinstance(key, tuple) and bool(key) and key[0] == session_id


def rpc(name: str, *, pass_window: bool = False) -> Callable[[F], F]:
    """Declare a service method that the page can call by the given name.

    The method becomes available after expose_rpcs() registers the service
    with a window.

    Args:
        pass_window: Pass the calling window as the keyword argument window.
            If no calling window is available, use the window on which the
            service was registered.
    """
    spec = (name, pass_window)

    def decorator(method: F) -> F:
        specs: list[tuple[str, bool]] = getattr(method, "__pysar_rpcs__", [])
        method.__pysar_rpcs__ = [*specs, spec]  # type: ignore[attr-defined]
        return method

    return decorator


def expose_rpcs(service: object, window: Window) -> None:
    """Register every @rpc-decorated method of service on window.content."""
    expose = window.content.expose

    for attr_name in dir(type(service)):
        attr = getattr(type(service), attr_name, None)
        specs: list[tuple[str, bool]] | None = getattr(attr, "__pysar_rpcs__", None)
        if not specs:
            continue

        bound = getattr(service, attr_name)
        for rpc_name, pass_window in specs:
            if pass_window:
                expose(rpc_name, lambda args, fn=bound, win=window: fn(*args, window=calling_window() or win))
            else:
                expose(rpc_name, lambda args, fn=bound: fn(*args))
