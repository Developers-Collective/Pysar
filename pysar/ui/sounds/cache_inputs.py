import hashlib
import importlib.util
import time
from functools import cache
from pathlib import Path
from typing import Any

from pysar_core.formats import FileKind
from pysar_core.model import items as model_items
from pysar_core.model.items import StreamFileType

from pysar.ui.playback import timing_workers
from pysar.ui.sequences import sequence_passes
from pysar.ui.sounds import state_cache
from pysar.ui.sounds.cache_format import Overview, Timed

# Bump this when overview behavior changes outside the hashed modules.
OVERVIEW_RULES = 1

# Hash every module that contributes to cached overview results.
OVERVIEW_MODULES = (
    "pysar.ui.sequences.sequence_overview",
    "pysar.ui.sequences.overview_tracks",
    "pysar.ui.sequences.sequence_score",
    "pysar.ui.sequences.score_events",
    "pysar.ui.sequences.score_readings",
)


def durations_of(archive: Any) -> dict[int, Timed]:
    """Return known sequence durations by sound ID for the disk cache.

    Call with the session's lock held.
    """
    history = archive.history
    state = history.state
    found: dict[int, Timed] = {}
    for sound_id, item in enumerate(archive.model.sounds):
        if isinstance(item, model_items.SequenceSound):
            duration = sequence_passes.known(history, state, item)
            if duration is not None:
                found[sound_id] = duration

    return found


def overviews_of(archive: Any) -> dict[int, Overview]:
    """Return cached sequence overviews that fit the disk cache's limits.

    The one used last comes first. Call with the session's lock held.
    """
    history = archive.history
    items = archive.model.sounds
    known = sequence_passes.overviews(history, history.state)
    sequences = []
    for sound_id, overview in known:
        if sound_id < len(items) and isinstance(items[sound_id], model_items.SequenceSound):
            sequences.append((sound_id, overview))

    return state_cache.fitting(sequences)


def folder_of(archive: Any) -> str | None:
    """Return the archive's directory as text, or None before it has a path."""
    folder = archive.model.directory
    return None if folder is None else str(folder)


def plays_outside(item: Any) -> bool:
    """Return whether a stream must load audio from an external stream file."""
    file = item.file
    return (
        file is not None
        and file.external_path is not None
        and file.is_empty
        and item.file_type is StreamFileType.STREAM
    )


def surroundings(archive: Any) -> Any:
    """Create a comparable token for files supplying external archive data.

    Covers group files that supply missing archive data and external
    non-stream files. Each file contributes its size and modification time.
    Returns None for archives without such files. Call with the session's
    lock held.
    """
    model = archive.model
    streams = {id(item.file) for item in model.sounds if isinstance(item, model_items.StreamSound)}
    stored = [*model.files, *model.wave_archives]
    outside = [each for each in stored if each.is_external and id(each) not in streams]
    without = any(each.is_empty and not each.is_external for each in stored)
    if not outside and not without:
        return None

    found: list[Any] = []
    folder = model.directory
    if without and folder is not None:
        try:
            from pysar_core.model.group_files import SARC_EXTENSION, _files_ending_in

            extension = FileKind.GROUP.extension(model.family)
            paths = {*_files_ending_in(folder, extension), *_files_ending_in(folder, SARC_EXTENSION)}
            for path in sorted(paths):
                info = path.stat()
                found.append(("group", path.relative_to(folder).as_posix(), info.st_size, info.st_mtime_ns))
        except Exception:
            # File discovery failed. A unique token prevents a cache hit.
            return ("unknown", time.time_ns())

    holders: dict[str, Path | None] = {}
    for each in outside:
        path = archive.external_files.find(each.external_path)
        if not path:
            path = timing_workers.holder(archive, each.external_path, holders)
        try:
            info = path.stat() if path is not None else None
        except OSError:
            info = None

        size = None
        modified = None
        if info is not None:
            size, modified = info.st_size, info.st_mtime_ns
        found.append(("file", each.external_path, size, modified))

    folder_name = str(folder) if folder is not None else None
    return folder_name, tuple(found)


@cache
def overviews_version() -> str:
    """Return a version token for cached sequence overviews.

    Hash the app version and source of every module listed in OVERVIEW_MODULES.
    A change invalidates cached overviews independently of other sound facts.
    """
    import pysar

    digest = hashlib.sha256(f"{OVERVIEW_RULES}/{getattr(pysar, '__version__', '')}".encode())
    for name in OVERVIEW_MODULES:
        try:
            # Importing these modules would load the player and window code.
            spec = importlib.util.find_spec(name)
            digest.update(Path(spec.origin).read_bytes())
        except (ImportError, AttributeError, OSError, TypeError, ValueError):
            # No source in a packaged app. Its version covers it.
            pass
    return digest.hexdigest()[:16]
