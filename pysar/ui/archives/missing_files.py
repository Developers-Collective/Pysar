"""Which external files of an archive are missing, remembered between calls.

archive.missing_files() looks for every external file on disk. An Alto collection like Mario
Kart World has tens of thousands, which made each state publish and problems list take a
third of a second. missing_files() remembers each path's answer per archive. Paths it hasn't
seen, like those of a sound added since, are looked up at once. Known ones are looked up again
in the background once the answers are RECHECK_SECONDS old. A file added or removed outside
Pysar then shows with a later publish. Picking files or folders to look in starts over.

Thread-safe.
"""

import threading
import time
from dataclasses import dataclass, field
from typing import Any
from weakref import WeakKeyDictionary

RECHECK_SECONDS = 15.0


@dataclass
class _Known:
    # Each stored path's answer: True if it's missing
    missing: dict[str, bool] = field(default_factory=dict)
    checked: float = field(default_factory=time.monotonic)
    rechecking: bool = False
    # The paths to look for, as of the archive's history state
    state: object = None
    paths: list[str] | None = None
    # Where the files were looked for: the folders and the picked files
    lookup: object = None


_known: "WeakKeyDictionary[Any, _Known]" = WeakKeyDictionary()
_lock = threading.Lock()


def missing_files(archive: Any) -> list[str]:
    """List the archive's external files that aren't there, like archive.missing_files().

    Call with the session's lock held.
    """
    where = archive.external_files
    state = archive.history.state
    lookup = (tuple(where.folders), tuple(sorted(where.picked.items())))
    with _lock:
        known = _known.setdefault(archive, _Known())
        if known.lookup != lookup:
            known.missing, known.lookup = {}, lookup
        paths = known.paths if known.state is state else None
    if paths is None:
        # The archive's external files only change with an edit
        paths = [file.external_path for file in archive.model.files
                 if file.is_external and file.is_empty and file.external_path is not None]
    with _lock:
        known.state, known.paths = state, paths
        new = [path for path in paths if path not in known.missing]
    if new:
        found = {path: where.find(path) is None for path in new}
        with _lock:
            if known.lookup == lookup:
                known.missing.update(found)
    with _lock:
        stale = not known.rechecking and time.monotonic() - known.checked > RECHECK_SECONDS
        known.rechecking = known.rechecking or stale
        missing = [path for path in paths if known.missing.get(path)]
        recheck = list(known.missing) if stale else []
    if stale:
        threading.Thread(target=_recheck, args=(known, where, lookup, recheck), name="pysar-missing-files", daemon=True).start()
    return missing


def _recheck(known: _Known, where: Any, lookup: object, paths: list[str]) -> None:
    try:
        found = {path: where.find(path) is None for path in paths}
    finally:
        with _lock:
            known.rechecking = False
            known.checked = time.monotonic()
    with _lock:
        # Answers for where it looked before a pick are out of date
        if known.lookup == lookup:
            known.missing.update(found)
