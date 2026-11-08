"""On-disk cache of the sound list's states, so a reopened archive shows them at once.

sound_states.py stores which sounds are missing, empty, hold or loop, with the reasons, how
many tracks the streams have, and the timed sequences' durations. Edited isn't cached since it belongs to the session.

Entries are keyed by the SHA-256 of what the archive holds. For a DS ROM or another
container that's the inner sound archive's bytes. Hashing computes keys on its own thread
while pysar_core opens the file. stamps.json remembers the keys of unchanged files, judged
like git does by place on disk, size, mtime and a hash of the first and last pages. Each
entry also stores sound_states.version(), so a rules change or a new Pysar or pysar_core
build starts over. sound_states.py rechecks whatever depends on files next to the archive.

Each archive gets a small JSON file in the sound-states folder under preferences.config_dir()
(PYSAR_CONFIG_DIR moves it). Only the KEPT_ARCHIVES most recently used are kept, and reading
one touches it. A file that can't be read, is damaged or has another format counts as
missing and gets rewritten later.
"""

import hashlib
import json
import logging
import math
import os
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path
from typing import Any

from pysar_core.sequence.heard_ahead import Ahead
from pysar_core.sequence.loops import Loop
from pysar_core.sounds.timing import Duration

from pysar.ui.common import is_int, write_atomically
from pysar.ui.app.preferences import config_dir

logger = logging.getLogger(__name__)

FORMAT = 2
# Don't name it "cache". macOS file systems ignore case and the web view owns "Cache".
FOLDER = Path("sound-states")
# Entries to keep, and the age at which a crash's leftover .tmp file is removed
KEPT_ARCHIVES = 100
STALE_SECONDS = 3600
# Sanity limit on an entry's sound count
MAX_SOUNDS = 1 << 20
# Bytes read to detect the file kind, and the size of the head and tail samples (_sample())
HEAD = 0x4000
SAMPLE = 0x10000
# A sound's cached sound_states.Facts: missing reason, empty reason, holds, loops, tracks
Kept = tuple[str | None, str | None, bool, bool, int]
NOTHING: Kept = (None, None, False, False, 0)
# Sanity limit on a stream's track count
MAX_TRACKS = 255
_HOLDS, _LOOPS = 1, 2
# A timed sequence's pysar_core Duration. Caching Duration.ahead spares the renderer from
# playing the sequence ahead while the sound plays. Entries written before ahead existed
# lack it.
Timed = Duration


def folder() -> Path:
    return config_dir() / FOLDER


@dataclass(frozen=True)
class Entry:
    """One archive's cached states.

    sounds leaves out sounds equal to NOTHING. surroundings is sound_states._surroundings()
    at the time, and folder is where the archive's file was. unknown lists sounds not worked
    out before the archive closed, so the next open only does those. durations gives the
    player bar the timed sequences' lengths at once.
    """
    count: int
    sounds: dict[int, Kept] = field(default_factory=dict)
    surroundings: Any = None
    folder: str | None = None
    unknown: frozenset[int] = frozenset()
    durations: dict[int, Timed] = field(default_factory=dict)

    def of(self, sound_id: int) -> Kept:
        return self.sounds.get(sound_id, NOTHING)


def load(key: str, version: str, where: Path | None = None) -> Entry | None:
    """Read the entry for key, or None if there's no readable entry for this version.

    Args:
        where: The cache folder. Defaults to folder().
    """
    path = _path_of(key, where)
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return None
    try:
        entry = _decode(json.loads(text), key, version)
    except (ValueError, TypeError, LookupError, AttributeError):
        entry = None
    if entry is None:
        logger.debug("ignoring the cached sound states in %s", path.name)
        return None
    try:
        # Mark it as recently used for _prune()
        os.utime(path)
    except OSError:
        pass
    return entry


def store(key: str, version: str, entry: Entry, where: Path | None = None) -> bool:
    """Write the entry for key, replacing any old one.

    Args:
        where: The cache folder. Defaults to folder().

    Returns:
        Whether it was written. Write errors are logged, not raised.
    """
    path = _path_of(key, where)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        write_atomically(path, json.dumps(_encode(entry, key, version), separators=(",", ":")))
    except OSError as error:
        logger.debug("couldn't write the cached sound states to %s: %s", path, error)
        return False
    _prune(path.parent)
    return True


def _path_of(key: str, where: Path | None) -> Path:
    if not key or not all(character in "0123456789abcdef" for character in key):
        raise ValueError(f"cache key must be lowercase hex, got {key!r}")
    return (where or folder()) / f"{key}.json"


def _prune(where: Path) -> None:
    """Delete all but the KEPT_ARCHIVES most recent entries, and stale .tmp files."""
    try:
        entries, now = [], time.time()
        for each in where.iterdir():
            try:
                changed = each.stat().st_mtime
            except OSError:
                continue
            if each.suffix == ".json" and each.name != STAMPS:
                entries.append((changed, each))
            elif each.suffix == ".tmp" and now - changed > STALE_SECONDS:
                each.unlink(missing_ok=True)
        entries.sort(reverse=True)
        for _, each in entries[KEPT_ARCHIVES:]:
            each.unlink(missing_ok=True)
    except OSError as error:
        logger.debug("couldn't prune the sound state cache: %s", error)


def _encode(entry: Entry, key: str, version: str) -> dict[str, Any]:
    reasons: dict[str, int] = {}

    def reason(text: str | None) -> int:
        return -1 if text is None else reasons.setdefault(text, len(reasons))

    sounds = [[sound_id, (_HOLDS if holds else 0) | (_LOOPS if loops else 0), reason(missing), reason(empty), tracks]
              for sound_id, (missing, empty, holds, loops, tracks) in sorted(entry.sounds.items())
              if (missing, empty, holds, loops, tracks) != NOTHING]
    encoded = {"format": FORMAT, "key": key, "version": version, "count": entry.count, "folder": entry.folder,
               "surroundings": entry.surroundings, "reasons": list(reasons), "sounds": sounds}
    if entry.unknown:
        encoded["unknown"] = _runs(entry.unknown)
    if entry.durations:
        encoded["durations"] = [_timed_row(sound_id, duration) for sound_id, duration in sorted(entry.durations.items())]
    return encoded


def _timed_row(sound_id: int, duration: Duration) -> list[Any]:
    """Encode a duration as [sound_id, seconds, loop start, loop end, holds, heard, ahead?].

    ahead is only there when known (Duration.ahead). It lists its values in order, with a
    Loop written as {"loop": [...]}.
    """
    row = [sound_id, duration.seconds, *(duration.loop or (None, None)), duration.holds, duration.heard]
    ahead = duration.ahead
    if ahead is not None:
        row.append([{"loop": list(_loop_values(value))} if isinstance(value, Loop) else value for value in ahead])
    return row


def _loop_values(loop: Loop) -> tuple[Any, ...]:
    return loop.start_tick, loop.start_time, loop.end_tick, loop.end_time, loop.exact, loop.random


def _ahead(data: Any) -> Ahead | None:
    """Decode a cached Duration.ahead, or None if it doesn't fit this pysar_core's Ahead."""
    if not isinstance(data, list) or len(data) != len(Ahead._fields):
        return None
    values: list[Any] = []
    for value in data:
        if isinstance(value, dict):
            found = value.get("loop")
            if not isinstance(found, list) or len(found) != 6:
                return None
            start_tick, start_time, end_tick, end_time, exact, random = found
            if not (is_int(start_tick) and is_int(end_tick) and _is_time(start_time, None) and _is_time(end_time, None)
                    and isinstance(exact, bool) and isinstance(random, bool)):
                return None
            value = Loop(start_tick, start_time, end_tick, end_time, exact, random)
        elif value is not None and not is_int(value):
            return None
        values.append(value)
    try:
        return Ahead(*values)
    except TypeError:
        return None


def _runs(ids: frozenset[int]) -> list[list[int]]:
    """Encode ids as [start, stop) runs of consecutive ids."""
    runs: list[list[int]] = []
    for each in sorted(ids):
        if runs and runs[-1][1] == each:
            runs[-1][1] = each + 1
        else:
            runs.append([each, each + 1])
    return runs


def _decode(data: Any, key: str, version: str) -> Entry | None:
    if not isinstance(data, dict) or data.get("format") != FORMAT or data.get("key") != key:
        return None
    if data.get("version") != version:
        return None
    count, reasons, sounds = data["count"], data["reasons"], data["sounds"]
    if not is_int(count) or not 0 <= count <= MAX_SOUNDS or not isinstance(reasons, list) or not isinstance(sounds, list):
        return None
    if not all(isinstance(each, str) for each in reasons):
        return None

    def reason(index: Any) -> str | None:
        if not is_int(index) or not -1 <= index < len(reasons):
            raise ValueError(f"reason index must be -1 to {len(reasons) - 1}, got {index!r}")
        return None if index == -1 else reasons[index]

    found: dict[int, Kept] = {}
    for each in sounds:
        sound_id, bits, missing, empty, tracks = each
        if not is_int(sound_id) or not 0 <= sound_id < count or not is_int(bits) or bits & ~(_HOLDS | _LOOPS):
            return None
        if not is_int(tracks) or not 0 <= tracks <= MAX_TRACKS:
            return None
        found[sound_id] = (reason(missing), reason(empty), bool(bits & _HOLDS), bool(bits & _LOOPS), tracks)
    folder = data.get("folder")
    if folder is not None and not isinstance(folder, str):
        return None
    unknown: set[int] = set()
    for start, stop in data.get("unknown", []):
        if not is_int(start) or not is_int(stop) or not 0 <= start < stop <= count:
            return None
        unknown.update(range(start, stop))
    if unknown.intersection(found):
        return None
    durations: dict[int, Timed] = {}
    for row in data.get("durations", []):
        if not isinstance(row, list) or len(row) not in (6, 7):
            return None
        sound_id, seconds, start, end, holds, heard = row[:6]
        if not is_int(sound_id) or not 0 <= sound_id < count or not isinstance(holds, bool) or not isinstance(heard, bool):
            return None
        if not _is_time(seconds, None) or not _is_time(start, None) or not _is_time(end, None) or (start is None) != (end is None):
            return None
        durations[sound_id] = Duration(seconds, None if start is None else (start, end), holds, heard,
                                       ahead=_ahead(row[6]) if len(row) == 7 else None)
    return Entry(count, found, _frozen(data.get("surroundings")), folder, frozenset(unknown), durations)


def _frozen(value: Any) -> Any:
    """Turn JSON lists into tuples so they compare equal to _surroundings() tokens."""
    if isinstance(value, list):
        return tuple(_frozen(each) for each in value)
    return value


def _is_time(value: Any, missing: Any) -> bool:
    """Whether a value is a finite non-negative number of seconds, or is missing."""
    if value is missing:
        return True
    return isinstance(value, int | float) and not isinstance(value, bool) and math.isfinite(value) and value >= 0


class Hashing:
    """Computes a file's cache keys on a background thread.

    The thread mostly waits on the disk and hashlib, so it runs alongside pysar_core opening
    the file. A sound archive has its own key, key(None). A DS ROM or another container also
    has a key per inner sound archive, key(name).
    """

    def __init__(self, path: Path) -> None:
        self.path = path
        # The cache folder as of opening. Later writes use it too, even if a test changes
        # PYSAR_CONFIG_DIR in between.
        self.where = folder()
        self._keys: dict[str | None, str] = {}
        self._done = threading.Event()
        self._lock = threading.Lock()
        self._then: list[Callable[[], None]] = []
        threading.Thread(target=self._run, name="pysar-archive-hash", daemon=True).start()

    def wait(self, timeout: float | None = None) -> bool:
        """Wait up to timeout for the keys. Returns whether they're done."""
        return self._done.wait(timeout)

    def key(self, inner: str | None = None) -> str | None:
        """Get the file's key (inner None) or the key of the inner archive named inner.

        None if not known yet, or at all, e.g. when the file changed while being read.
        """
        return self._keys.get(inner) if self._done.is_set() else None

    def then(self, call: Callable[[], None]) -> None:
        """Run call once the keys are done, on the hashing thread, or now if already done."""
        with self._lock:
            if not self._done.is_set():
                self._then.append(call)
                return
        call()

    def _run(self) -> None:
        try:
            self._keys = _known_keys(self.path, self.where)
        except OSError as error:
            # No keys then. Opening the file reports the problem.
            logger.debug("couldn't read %s: %s", self.path, error)
        except Exception:
            logger.exception("couldn't hash %s", self.path)
        with self._lock:
            self._done.set()
            then, self._then = self._then, []
        for call in then:
            try:
                call()
            except Exception:
                logger.exception("loading the cached sound states of %s failed", self.path)


def _known_keys(path: Path, where: Path) -> dict[str | None, str]:
    """Get a file's keys, reusing stamps.json if the file looks unchanged.

    Like git, unchanged means the same device, inode, size, mtime and a hash of the first
    and last pages. Otherwise the keys are computed and stored. stamps.json keeps the
    KEPT_ARCHIVES files used last.
    """
    resolved = str(path.resolve())
    stamp, sample = _stamp(path), _sample(path)
    with _stamps_lock:
        stamps = _read_stamps(where)
        known = stamps.get(resolved)
        if known is not None and known.get("stamp") == list(stamp) and known.get("sample") == sample:
            keys = known.get("keys")
            if isinstance(keys, dict) and all(isinstance(each, str) for each in [*keys, *keys.values()]):
                known["used"] = time.time()
                _write_stamps(where, stamps)
                return {name or None: key for name, key in keys.items()}
    keys = keys_of(path)
    if keys and _stamp(path) == stamp:
        with _stamps_lock:
            stamps = _read_stamps(where)
            stamps[resolved] = {"stamp": list(stamp), "sample": sample, "keys": {name or "": key for name, key in keys.items()},
                                "used": time.time()}
            for old in sorted(stamps, key=lambda name: stamps[name].get("used", 0))[:-KEPT_ARCHIVES]:
                del stamps[old]
            _write_stamps(where, stamps)
    return keys


_stamps_lock = threading.Lock()
STAMPS = "stamps.json"


def _read_stamps(where: Path) -> dict[str, dict[str, Any]]:
    try:
        data = json.loads((where / STAMPS).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(data, dict) or data.get("format") != FORMAT or not isinstance(data.get("files"), dict):
        return {}
    return {name: each for name, each in data["files"].items() if isinstance(each, dict)}


def _write_stamps(where: Path, stamps: dict[str, dict[str, Any]]) -> None:
    try:
        where.mkdir(parents=True, exist_ok=True)
        write_atomically(where / STAMPS, json.dumps({"format": FORMAT, "files": stamps}, separators=(",", ":")))
    except OSError as error:
        logger.debug("couldn't write %s: %s", STAMPS, error)


def _sample(path: Path) -> str:
    """Hash a file's first and last SAMPLE bytes."""
    with path.open("rb") as file:
        digest = hashlib.sha256(file.read(SAMPLE))
        size = file.seek(0, os.SEEK_END)
        if size > SAMPLE:
            file.seek(max(SAMPLE, size - SAMPLE))
            digest.update(file.read(SAMPLE))
    return digest.hexdigest()


def keys_of(path: Path) -> dict[str | None, str]:
    """Compute a file's keys (see Hashing). Empty if the file changed while being read."""
    before = _stamp(path)
    with path.open("rb") as file:
        head = file.read(HEAD)
        if _is_sound_archive(head):
            file.seek(0)
            keys: dict[str | None, str] = {None: hashlib.file_digest(file, "sha256").hexdigest()}
        else:
            file.seek(0)
            keys = _contained(file.read())
    return keys if _stamp(path) == before else {}


def _contained(data: bytes) -> dict[str | None, str]:
    """Get the keys of the data itself and of each sound archive inside a container."""
    keys: dict[str | None, str] = {None: hashlib.sha256(data).hexdigest()}
    try:
        from pysar_core.containers import Container
        container = Container.read_if_container(data)
        if container is not None:
            for name in container.sound_archives:
                keys[name] = hashlib.sha256(container.data(name)).hexdigest()
    except Exception as error:
        # Nothing to cache for what pysar_core can't open
        logger.debug("found no sound archives to hash: %s", error)
    return keys


def _is_sound_archive(head: bytes) -> bool:
    # Errors aren't caught. Guessing False would read a whole sound archive into memory.
    from pysar_core.containers import kind_of
    from pysar_core.formats import FileKind
    return kind_of(head) is FileKind.SOUND_ARCHIVE


def _stamp(path: Path) -> tuple[int, int, int, int]:
    info = path.stat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


@cache
def pysar_core_build() -> str:
    """Identify the installed pysar_core build.

    Combines the version with a hash of its install record, or of its file list. That hash
    changes with every build.
    """
    import importlib.metadata
    try:
        distribution = importlib.metadata.distribution("pysar_core")
        version = distribution.version
        record = distribution.read_text("direct_url.json") or distribution.read_text("RECORD") or ""
    except Exception:
        import pysar_core
        version, record = getattr(pysar_core, "__version__", "?"), ""
    if not record:
        record = _files_of_pysar_core()
    return f"{version}:{hashlib.sha256(record.encode()).hexdigest()[:16]}"


def _files_of_pysar_core() -> str:
    """List pysar_core's files with sizes and mtimes, for installs without a record."""

    try:
        import pysar_core
        root = Path(pysar_core.__file__).parent
        found = []
        for where, _, files in os.walk(root):
            for name in files:
                if name.endswith((".py", ".so", ".pyd", ".pyc")):
                    info = (Path(where) / name).stat()
                    found.append(f"{Path(where, name).relative_to(root)}:{info.st_size}:{info.st_mtime_ns}")
        return "\n".join(sorted(found))
    except Exception:
        return ""
