import hashlib
import json
import logging
import os
import threading
import time
from collections.abc import Callable, Iterable
from functools import cache
from pathlib import Path
from typing import Any

from pysar.ui.app.preferences import config_dir
from pysar.ui.common import write_atomically
from pysar.ui.sounds.cache_format import (
    FORMAT,
    MAX_OVERVIEWS,
    Entry,
    Overview,
    decode,
    encode,
    is_overview,
)

logger = logging.getLogger(__name__)

# Avoid "cache": macOS ignores case and the web view already owns "Cache".
FOLDER = Path("sound-states")

# Limit retained entries and remove abandoned temporary files after an hour.
KEPT_ARCHIVES = 100
STALE_SECONDS = 3600

# Byte counts for format detection and for each head or tail hash sample.
HEAD = 0x4000
SAMPLE = 0x10000

# Total JSON size budget for an archive's cached overviews, in bytes.
OVERVIEW_BYTES = 128 * 1024


def folder() -> Path:
    """Return the sound cache folder in the app's configuration directory."""
    return config_dir() / FOLDER


def fitting(overviews: Iterable[tuple[int, Overview]]) -> dict[int, Overview]:
    """Select overviews within the cache's count and size limits.

    Pass the most recently used overview first. Input order is preserved.
    Errors and overviews that exceed the remaining size budget are omitted.
    """
    kept: dict[int, Overview] = {}
    left = OVERVIEW_BYTES
    for sound_id, overview in overviews:
        if len(kept) >= MAX_OVERVIEWS:
            break

        if sound_id in kept or not is_overview(overview):
            continue

        try:
            encoded = json.dumps(overview, separators=(",", ":"))
        except (TypeError, ValueError):
            continue

        size = len(encoded)
        if size <= left:
            kept[sound_id] = overview
            left -= size

    return kept


def load(key: str, version: str, where: Path | None = None) -> Entry | None:
    """Read the entry for key.

    The result is None if there's no readable entry for this version.

    Args:
        where: The cache folder. Defaults to folder().
    """
    path = _path_of(key, where)
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return None

    try:
        data = json.loads(text)
        entry = decode(data, key, version)
    except (ValueError, TypeError, LookupError, AttributeError):
        entry = None
    if entry is None:
        logger.debug("ignoring the cached sound states in %s", path.name)
        return None

    try:
        # Mark the entry as recently used, so pruning keeps it.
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
        encoded = encode(entry, key, version)
        text = json.dumps(encoded, separators=(",", ":"))
        write_atomically(path, text)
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
    """Keep the KEPT_ARCHIVES entries most recently read or written.

    Delete .tmp files older than STALE_SECONDS too.
    """
    try:
        entries = []
        now = time.time()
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


class Hashing:
    """Calculate an archive file's cache keys on a background thread.

    The thread mostly waits on the disk and hashlib, so it runs alongside
    pysar_core opening the file. key(None) identifies the complete file.
    For a DS ROM or another container, key(name) identifies a contained sound
    archive by its entry name.
    """

    def __init__(self, path: Path) -> None:
        self.path = path

        # Keep reads and writes in the same cache directory throughout this
        # hashing operation, even if the configured directory changes.
        self.where = folder()
        self._keys: dict[str | None, str] = {}
        self._done = threading.Event()
        self._lock = threading.Lock()
        self._then: list[Callable[[], None]] = []
        threading.Thread(target=self._run, name="pysar-archive-hash", daemon=True).start()

    def wait(self, timeout: float | None = None) -> bool:
        """Wait for hashing to finish, up to timeout seconds.

        Return True when the operation has finished, including failed reads.
        If timeout is None, wait without a time limit.
        """
        return self._done.wait(timeout)

    def key(self, inner: str | None = None) -> str | None:
        """Return the file's cache key or the key of a contained archive.

        Pass inner=None for the complete file. Return None if hashing has not
        finished or no key could be calculated, such as when the file changed
        during the read.
        """
        if not self._done.is_set():
            return None

        return self._keys.get(inner)

    def then(self, call: Callable[[], None]) -> None:
        """Run the callback when hashing finishes, even if reading failed.

        Pending callbacks run on the hashing thread. If hashing has already
        finished, invoke the callback immediately on the calling thread.
        """
        with self._lock:
            if not self._done.is_set():
                self._then.append(call)
                return

        call()

    def _run(self) -> None:
        try:
            self._keys = _known_keys(self.path, self.where)
        except OSError as error:
            # Opening the file reports read failures to the user.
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

    Unchanged means the same device and inode, size and mtime. A hash of the
    first and last pages has to match too. Otherwise the keys are computed
    and stored. stamps.json keeps the KEPT_ARCHIVES files used last.
    """
    resolved = str(path.resolve())
    stamp = _stamp(path)
    sample = _sample(path)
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
            stamps[resolved] = {
                "stamp": list(stamp),
                "sample": sample,
                "keys": {name or "": key for name, key in keys.items()},
                "used": time.time(),
            }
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
        data = {"format": FORMAT, "files": stamps}
        text = json.dumps(data, separators=(",", ":"))
        write_atomically(where / STAMPS, text)
    except OSError as error:
        logger.debug("couldn't write %s: %s", STAMPS, error)


def _sample(path: Path) -> str:
    """Hash up to SAMPLE bytes at each end without reading any bytes twice."""
    with path.open("rb") as file:
        digest = hashlib.sha256(file.read(SAMPLE))
        size = file.seek(0, os.SEEK_END)
        if size > SAMPLE:
            file.seek(max(SAMPLE, size - SAMPLE))
            digest.update(file.read(SAMPLE))

    return digest.hexdigest()


def keys_of(path: Path) -> dict[str | None, str]:
    """Compute SHA-256 cache keys for a file and its contained sound archives.

    The None key identifies the complete file. Container entry names identify
    individual archives. Return an empty dictionary if the file changed
    during the read.
    """
    before = _stamp(path)
    with path.open("rb") as file:
        head = file.read(HEAD)
        file.seek(0)
        if _is_sound_archive(head):
            digest = hashlib.file_digest(file, "sha256")
            keys: dict[str | None, str] = {None: digest.hexdigest()}
        else:
            keys = _contained(file.read())

    if _stamp(path) != before:
        return {}

    return keys


def _contained(data: bytes) -> dict[str | None, str]:
    """Hash the whole file and any readable sound archives inside it.

    The None key holds the whole-file hash. Container entry names map to the
    hashes of contained archives.
    """
    digest = hashlib.sha256(data)
    keys: dict[str | None, str] = {None: digest.hexdigest()}
    try:
        from pysar_core.containers import Container

        container = Container.read_if_container(data)
        if container is not None:
            for name in container.sound_archives:
                archive = container.data(name)
                digest = hashlib.sha256(archive)
                keys[name] = digest.hexdigest()
    except Exception as error:
        # The whole-file key remains useful if a contained archive cannot be
        # read.
        logger.debug("found no sound archives to hash: %s", error)

    return keys


def _is_sound_archive(head: bytes) -> bool:
    # Propagate detection errors. Returning False would load the whole archive
    # into memory as a possible container.
    from pysar_core.containers import kind_of
    from pysar_core.formats import FileKind

    return kind_of(head) is FileKind.SOUND_ARCHIVE


def _stamp(path: Path) -> tuple[int, int, int, int]:
    info = path.stat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


@cache
def pysar_core_build() -> str:
    """Identify the installed pysar_core build.

    Combine the version with a hash of its install record, or of its file list.
    The result has the form "1.2.3:0123456789abcdef". Changes to the version or
    recorded installation data change the result.
    """
    import importlib.metadata

    try:
        distribution = importlib.metadata.distribution("pysar_core")
        version = distribution.version

        # An install from a folder has the same direct_url.json every time.
        # RECORD hashes each file.
        source = distribution.read_text("direct_url.json") or ""
        installed = distribution.read_text("RECORD") or ""
        record = source + installed
    except Exception:
        import pysar_core

        version, record = getattr(pysar_core, "__version__", "?"), ""
    if not record:
        record = _files_of_pysar_core()

    digest = hashlib.sha256(record.encode()).hexdigest()
    return f"{version}:{digest[:16]}"


def _files_of_pysar_core() -> str:
    """Return a sorted file inventory for the installed pysar_core package.

    Each line has the form "relative/path.py:size:mtime_ns". This replaces the
    installation record when none is available. Return "" if the files cannot
    be inspected.
    """
    try:
        import pysar_core

        root = Path(pysar_core.__file__).parent
        found = []
        for where, _, files in os.walk(root):
            for name in files:
                if name.endswith((".py", ".so", ".pyd", ".pyc")):
                    path = Path(where) / name
                    info = path.stat()
                    found.append(f"{path.relative_to(root)}:{info.st_size}:{info.st_mtime_ns}")

        return "\n".join(sorted(found))
    except Exception:
        return ""
