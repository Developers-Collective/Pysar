import os
import threading
import time
from pathlib import Path
from typing import Any
from weakref import WeakKeyDictionary

from pysar_core.model.external_files import ExternalFiles, path_parts

# Maximum age of a cached directory listing, in seconds.
KEEP_SECONDS = 2.0

# Maximum number of directory listings retained for each archive.
KEPT_FOLDERS = 4

# By archive and folder: when the folder was listed (time.monotonic()) and
# the names of its files.
_listed: "WeakKeyDictionary[Any, dict[str, tuple[float, frozenset[str]]]]" = WeakKeyDictionary()
_lock = threading.Lock()


def find(archive: Any, where: ExternalFiles, stored_path: str) -> Path | None:
    """Return the path of stored_path on disk, or None when it isn't there.

    Checks a cached folder listing for archive's first external folder before
    falling back to where.find(stored_path).

    Args:
        archive: The archive whose external files are being looked up.
        where: The archive's external_files, passed in so a loop over many
            files doesn't rebuild it on every call.
    """
    if stored_path not in where.picked and where.folders:
        parts = path_parts(stored_path)
        if parts:
            # Match ExternalFiles.find()'s first folder and exact spelling
            # so the fast path preserves lookup priority.
            directory = os.path.join(str(where.folders[0].absolute()), *parts[:-1])
            if parts[-1] in _files_in(archive, directory):
                return Path(directory, parts[-1])

    return where.find(stored_path)


def _files_in(archive: Any, directory: str) -> frozenset[str]:
    """Return filenames from a listing no older than KEEP_SECONDS.

    Return an empty set if the folder cannot be listed.
    """
    now = time.monotonic()
    with _lock:
        listed = _listed.setdefault(archive, {})
        known = listed.get(directory)
        if known is not None and now - known[0] < KEEP_SECONDS:
            return known[1]

    try:
        with os.scandir(directory) as entries:
            names = frozenset(entry.name for entry in entries if entry.is_file())
    except OSError:
        names = frozenset()

    with _lock:
        expired = [each for each, (when, _) in listed.items() if now - when >= KEEP_SECONDS]
        for old in expired:
            del listed[old]

        listed[directory] = (now, names)
        while len(listed) > KEPT_FOLDERS:
            del listed[next(iter(listed))]

    return names
