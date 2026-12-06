import threading
import time
from collections import Counter
from dataclasses import dataclass, field
from typing import Any
from weakref import WeakKeyDictionary

from pysar_core.model import items as model_items
from pysar_core.model.external_files import path_parts

from pysar.ui.sounds import folder_listings
from pysar.ui.wording.errors import chain, stored_path
from pysar.ui.wording.words import file_name

# Minimum age in seconds before rechecking known external files.
RECHECK_SECONDS = 15.0

# External file kinds accepted by the page's MissingFileKind type. Other
# resources, such as prefetch files, use "file".
KINDS = ("stream", "waveArchive", "bank", "sequence", "waveSound", "file")
_SOUND_KINDS = (
    (model_items.StreamSound, "stream"),
    (model_items.SequenceSound, "sequence"),
    (model_items.WaveSound, "waveSound"),
)


@dataclass
class _Known:
    """Cached external-file lookups and their background refresh state."""

    missing: dict[str, bool] = field(default_factory=dict)
    checked: float = field(default_factory=time.monotonic)
    rechecking: bool = False

    # Cached paths and kinds for the archive's current history state.
    state: object = None
    kinds: dict[str, str] | None = None

    # Folders and picked files used when missing was last populated.
    lookup: object = None


_known: "WeakKeyDictionary[Any, _Known]" = WeakKeyDictionary()
_lock = threading.Lock()


def missing_files(archive: Any) -> list[str]:
    """Return the stored paths of external archive files missing on disk.

    New paths are checked right away. Previously checked paths come from memory
    and refresh in the background after RECHECK_SECONDS. Call with the
    session's lock held.
    """
    where = archive.external_files
    lookup = (tuple(where.folders), tuple(sorted(where.picked.items())))
    kinds = file_kinds(archive)

    with _lock:
        known = _known[archive]
        if known.lookup != lookup:
            known.missing, known.lookup = {}, lookup
        new = [path for path in kinds if path not in known.missing]

    if new:
        found = {path: folder_listings.find(archive, where, path) is None for path in new}
        with _lock:
            if known.lookup == lookup:
                known.missing.update(found)

    with _lock:
        stale = not known.rechecking and time.monotonic() - known.checked > RECHECK_SECONDS
        known.rechecking = known.rechecking or stale
        missing = [path for path in kinds if known.missing.get(path)]
        recheck = list(known.missing) if stale else []

    if stale:
        threading.Thread(
            target=_recheck,
            args=(archive, known, where, lookup, recheck),
            name="pysar-missing-files",
            daemon=True,
        ).start()

    return missing


def file_kinds(archive: Any) -> dict[str, str]:
    """Map each disk-backed external file's stored path to its kind in KINDS.

    Leaves out files that hold their bytes in memory, such as replaced streams.
    Call with the session's lock held.
    """
    state = archive.history.state
    with _lock:
        known = _known.setdefault(archive, _Known())
        if known.state is state and known.kinds is not None:
            return known.kinds

    kinds = _kinds(archive.model)
    with _lock:
        known.state, known.kinds = state, kinds

    return kinds


def missing_kinds(archive: Any) -> dict[str, int]:
    """Count missing external files per kind, omitting kinds with zero.

    Call with the session's lock held.
    """
    kinds = file_kinds(archive)
    counts = Counter(kinds[path] for path in missing_files(archive))
    return dict(counts)


def _kinds(model: Any) -> dict[str, str]:
    """Map external file paths to resource kinds for the current model."""
    named: dict[int, str] = {}
    for item in model.sounds:
        for type_, kind in _SOUND_KINDS:
            if isinstance(item, type_):
                if item.file is not None:
                    named.setdefault(id(item.file), kind)
                break

    for bank in model.banks:
        if bank.file is not None:
            named.setdefault(id(bank.file), "bank")

    for wave_archive in model.wave_archives:
        named[id(wave_archive)] = "waveArchive"

    kinds: dict[str, str] = {}
    for file in (*model.files, *model.wave_archives):
        if file.is_external and file.is_empty and file.external_path is not None:
            kinds.setdefault(file.external_path, named.get(id(file), "file"))

    return kinds


def _recheck(archive: Any, known: _Known, where: Any, lookup: object, paths: list[str]) -> None:
    try:
        found = {path: folder_listings.find(archive, where, path) is None for path in paths}
    finally:
        with _lock:
            known.rechecking = False
            known.checked = time.monotonic()

    with _lock:
        # Discard results if the user picked new files or folders meanwhile.
        if known.lookup == lookup:
            known.missing.update(found)


def missing_file(archive: Any, stored: str) -> dict[str, Any]:
    """Return a MissingFile dict with storedPath, resolvedPath and kind.

    Resolve the stored path from the archive's directory. The resolved path
    is None if the archive has no directory. Call with the session's lock held.
    """
    directory = archive.model.directory
    resolved = None
    if directory is not None:
        parts = path_parts(stored)
        resolved = str(directory.joinpath(*parts))

    kind = file_kinds(archive).get(stored, "file")
    return {"storedPath": stored, "resolvedPath": resolved, "kind": kind}


def missing_file_in(archive: Any, error: BaseException) -> dict[str, Any] | None:
    """Return a MissingFile dict for the file named by error, or None.

    Look for a stored_path attribute in the exception chain first. Otherwise
    match quoted missing paths or unambiguous file names in the error text.
    Call with the session's lock held.
    """
    stored = stored_path(error)
    missing = missing_files(archive)
    if stored is not None:
        if stored in missing:
            return missing_file(archive, stored)

        # JAudio stores wave archive names without folders, like B64test_0.aw
        # for Waves/B64test_0.aw.
        name = file_name(stored)
        named = [path for path in missing if file_name(path) == name]
        if len(named) == 1:
            return missing_file(archive, named[0])

        return missing_file(archive, stored)

    if not missing:
        return None

    text = "\n".join(str(each) for each in chain(error))
    for path in missing:
        if repr(path) in text:
            return missing_file(archive, path)

    named = [path for path in missing if repr(file_name(path)) in text]
    if len(named) == 1:
        return missing_file(archive, named[0])

    return None
