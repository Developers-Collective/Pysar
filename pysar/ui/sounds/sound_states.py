import hashlib
import inspect
import sys
import threading
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path
from typing import Any
from weakref import WeakKeyDictionary

from pysar_core.model import items as model_items
from pysar_core.model.history import History

from pysar.ui.playback import empty_sounds
from pysar.ui.sequences import sequence_passes
from pysar.ui.sessions.sessions import Session
from pysar.ui.sounds import cache_inputs, sequence_loops, shown_states, sound_facts, state_cache
from pysar.ui.sounds.cache_format import Entry, Kept
from pysar.ui.sounds.cache_inputs import (
    durations_of,
    folder_of,
    overviews_of,
    overviews_version,
    plays_outside,
    surroundings,
)
from pysar.ui.sounds.shown_states import (
    BITS,
    EDITED,
    EMPTY,
    HOLDS,
    LOOPS,
    MISSING,
    ORDER,
    STATE_BITS,
    Known,
    Shown,
    bits_of,
    counts,
    edited_since_save,
)
from pysar.ui.sounds.sound_facts import Facts, HeaderJob, SequenceJob, examine

__all__ = ["BITS", "EDITED", "EMPTY", "HOLDS", "LOOPS", "MISSING", "ORDER", "STATE_BITS", "counts"]

# Maximum number of history states retained for each archive.
KEPT_STATES = 4

# Part of the cache version. version() already hashes the modules that decide
# the states. Bump RULES when the rules change in other code.
RULES = 1
_NOTHING = Facts()


@dataclass(eq=False)
class _Record:
    """Cached sound facts and edit flags for one archive history state.

    files tracks external file locations. saved identifies the save against
    which edited flags were calculated. taken prevents merging a disk entry
    into this record more than once.
    """

    facts: dict[int, Facts] = field(default_factory=dict)
    files: object = None
    saved: object = None
    edited: dict[int, bool] = field(default_factory=dict)
    taken: bool = False


@dataclass(eq=False)
class _Origin:
    """An archive's file as it was opened or last saved, for the disk cache.

    state is the archive state the file holds. surrounded says whether the
    files next to the archive still match the cached entry. surroundings holds
    the neighbouring-file token captured at open or save time so async close
    writes cannot stamp old facts with files edited on disk afterward. where is
    the cache folder.
    """

    key: str | None
    state: object
    entry: Entry | None = None
    surrounded: bool = False
    where: Path | None = None
    surroundings: Any = None


# Each archive's (state, record) pairs by history, the current state first.
_records: "WeakKeyDictionary[History, list[tuple[object, _Record]]]" = WeakKeyDictionary()
_lock = threading.Lock()

# Each archive's _Origin by history. _settled marks archives whose sounds were
# all known once since opening. Those are no longer "counting".
_origins: "WeakKeyDictionary[History, _Origin]" = WeakKeyDictionary()
_settled: "WeakKeyDictionary[History, bool]" = WeakKeyDictionary()

# Invalidate the combined results in _all whenever cached facts change.
_generation = 0
_all: "WeakKeyDictionary[History, tuple[tuple[object, ...], Known]]" = WeakKeyDictionary()


def shown(sound_id: int, sound: Any) -> Shown:
    """Return the cached facts and edit flag displayed for a sound.

    Uses the current state's results, falling back to older states like the one
    before an edit. Call with the session's lock held.
    """
    archive = sound.archive
    history = archive.history
    with _lock:
        records = _records_of(archive)
        current = records[0][1]
        facts = current.facts.get(sound_id)
        edited = current.edited.get(sound_id) if history.is_modified else False
        exact = facts is not None and edited is not None
        for _, record in records[1:]:
            if facts is None:
                facts = record.facts.get(sound_id)
            if edited is None and record.saved is current.saved:
                edited = record.edited.get(sound_id)

    return Shown(facts, edited, exact)


def known_all(archive: Any, count: int) -> Known:
    """Return display bits and analysis progress for the first count sounds.

    The result is cached until new facts arrive. Call with the session's lock
    held.
    """
    history = archive.history
    modified = history.is_modified
    with _lock:
        records = _records_of(archive)
        key = (records[0][0], modified, _generation, count)
        cached = _all.get(history)
        if cached is not None and cached[0] == key:
            return cached[1]

        current = records[0][1]
        older = [record for _, record in records[1:]]
        same_save = [record for record in older if record.saved is current.saved]
        bits: list[int] = []
        unknown: list[int] = []
        unseen = 0
        for sound_id in range(count):
            facts = current.facts.get(sound_id)
            edited = current.edited.get(sound_id) if modified else False
            if facts is None or edited is None:
                unknown.append(sound_id)
            if facts is None:
                for record in older:
                    facts = record.facts.get(sound_id)
                    if facts is not None:
                        break

            if edited is None:
                for record in same_save:
                    edited = record.edited.get(sound_id)
                    if edited is not None:
                        break

            if facts is None or edited is None:
                unseen += 1
            bits.append(bits_of(facts, edited))

        if not unseen:
            _settled[history] = True
        known = Known(bits, unknown, unseen, counting=not _settled.get(history, False))
        _all[history] = (key, known)

    return known


def states_now(session: Session, sound_id: int, sound: Any) -> Shown:
    """Resolve inexpensive facts and return the sound's current display state.

    The caller must queue background analysis if the result is not exact.
    Call with the session's lock held.
    """
    work_out(session, sound_id, sound)
    return shown(sound_id, sound)


def _records_of(archive: Any) -> list[tuple[object, _Record]]:
    """Return cache records with the current history state first.

    Create a record if the current state is not cached. Invalidate stream
    facts when file locations change and edit flags after saving. Call with
    _lock held.
    """
    global _generation
    history = archive.history
    state = history.state
    records = _records.setdefault(history, [])
    if not records or records[0][0] is not state:
        for found in records:
            if found[0] is state:
                records.remove(found)
                break
        else:
            found = (state, _Record(files=_files_token(archive), saved=_saved(history)))
        records.insert(0, found)
        del records[KEPT_STATES:]
        _generation += 1
        origin = _origins.get(history)
        if origin is not None and origin.state is state:
            # Undo can return to the state represented by the disk cache.
            _take(archive, records, origin)
    record = records[0][1]
    files = _files_token(archive)
    if record.files != files:
        record.files = files
        for sound_id, sound in enumerate(archive.model.sounds):
            if isinstance(sound, model_items.StreamSound):
                record.facts.pop(sound_id, None)
        _generation += 1

    saved = _saved(history)
    if record.saved is not saved:
        record.saved = saved
        record.edited.clear()
        _generation += 1

    return records


def store(archive: Any, sound_id: int, facts: Facts | None = None, edited: bool | None = None) -> None:
    """Record a sound's results for the current state.

    Omitted facts and edited values leave their cached results unchanged.
    Call with the session's lock held.
    """
    global _generation
    with _lock:
        record = _records_of(archive)[0][1]
        if facts is not None:
            record.facts[sound_id] = facts
        if edited is not None:
            record.edited[sound_id] = edited
        _generation += 1


def _saved(history: History) -> object:
    """Return the history token corresponding to the last saved state."""
    return getattr(history, "_saved", None)


def _files_token(archive: Any) -> object:
    """Get a comparable token of where stream files are looked for.

    The token holds the folders and the files the user picked.
    """
    where = archive.external_files
    return tuple(where.folders), tuple(sorted(where.picked.items()))


def restore(archive: Any, key: str | None, where: Path | None = None) -> bool:
    """Load the cached states of a just-opened archive.

    Facts depending on external files are revalidated before being treated as
    current. Call with the session lock held.

    Args:
        key: The file's state_cache.Hashing key, None if unknown.
        where: The cache folder. Defaults to state_cache.folder().

    Returns:
        Whether the cache had an entry.
    """
    history = archive.history
    where = where or state_cache.folder()
    entry = None
    if key is not None:
        entry = state_cache.load(key, version(), where)
    if entry is not None and entry.count != len(archive.model.sounds):
        entry = None
    nearby = surroundings(archive)
    surrounded = entry is not None and entry.surroundings == nearby
    with _lock:
        origin = _origins[history] = _Origin(key, history.state, entry, surrounded, where, nearby)
        if entry is None:
            return False

        # Existing records need merging too. New records are merged on creation.
        _take(archive, _records_of(archive), origin)
    return True


def _take(archive: Any, records: list[tuple[object, _Record]], origin: _Origin) -> None:
    """Merge the cache's entry into the current record (records[0]).

    External stream facts require analysis again. Keep their old facts for
    display while analysis runs if the archive is still in the same folder.

    Restore sequence and wave facts only if the external non-stream files and
    group files still match the cache. Call with _lock held.
    """
    global _generation
    record = records[0][1]
    entry = origin.entry
    if entry is None or record.taken:
        return

    record.taken = True
    placed = entry.folder == folder_of(archive)
    facts_of: dict[Kept, Facts] = {}
    outside: dict[int, Facts] = {}
    reasons: dict[int, str | None] = {}
    unknown = entry.unknown
    for sound_id, item in enumerate(archive.model.sounds):
        if sound_id in unknown:
            continue

        kept = entry.of(sound_id)
        facts = facts_of.get(kept)
        if facts is None:
            facts = facts_of[kept] = Facts(*kept)
        stream = isinstance(item, model_items.StreamSound)
        if stream and plays_outside(item):
            if placed:
                outside[sound_id] = facts
            continue

        if not stream and not origin.surrounded:
            continue

        record.facts.setdefault(sound_id, facts)
        if not stream:
            reasons[sound_id] = facts.empty
    if outside:
        records.append((object(), _Record(outside, saved=object())))
    empty_sounds.remember_all(archive, reasons)
    if origin.surrounded:
        # Restore durations and overviews so the player bar and Details do not
        # time the sounds again. These results remain valid even if Finder
        # did not finish analysing the archive before it closed.
        history, items = archive.history, archive.model.sounds
        for sound_id, duration in entry.durations.items():
            if isinstance(items[sound_id], model_items.SequenceSound):
                sequence_passes.remember(history, origin.state, items[sound_id], duration)
        if entry.overviews_version == overviews_version():
            # Insert the most recently used overview last to retain cache order.
            for sound_id, overview in reversed(entry.overviews.items()):
                if isinstance(items[sound_id], model_items.SequenceSound):
                    sequence_passes.remember_overview(history, origin.state, sound_id, overview)
    _generation += 1


def persist(session: Session, partial: bool = False) -> bool:
    """Save resolved sound facts to the disk cache when the entry has changed.

    The current archive state must match its source file. By default, every
    sound must have completed analysis. Cached durations and overviews are
    included in the entry. Capture the data under the session lock and release
    the lock before writing the file.

    Args:
        partial: Save incomplete analysis and record unresolved sound IDs.
            This preserves completed work when an archive closes before
            analysis has finished.

    Returns:
        Whether an entry was written.
    """
    with session.lock:
        archive = session.archive
        history = archive.history
        with _lock:
            origin = _origins.get(history)
            if origin is None or origin.key is None or history.state is not origin.state:
                return False

            record = _records_of(archive)[0][1]
            count = len(archive.model.sounds)
            unknown = frozenset(sound_id for sound_id in range(count) if sound_id not in record.facts)
            if unknown and (not partial or len(unknown) == count):
                return False

            sounds: dict[int, Kept] = {}
            for sound_id, facts in record.facts.items():
                if sound_id < count and facts != _NOTHING:
                    sounds[sound_id] = (facts.missing, facts.empty, facts.holds, facts.loops, facts.tracks)
            key = origin.key
        durations = durations_of(archive)
        overviews = overviews_of(archive)
        entry = Entry(
            count,
            sounds,
            origin.surroundings,
            folder_of(archive),
            unknown,
            durations,
            overviews,
            overviews_version() if overviews else None,
        )
    if entry == origin.entry:
        return False

    kept = state_cache.store(key, version(), entry, origin.where)
    with _lock:
        if _origins.get(history) is origin:
            origin.entry, origin.surrounded = entry, True
    return kept


def saved(session: Session, key: str | None, state: object, where: Path | None = None) -> None:
    """Record the saved file's state and cache its sound analysis when complete.

    Write the entry now if all sound facts are known. Otherwise retain the
    origin for a later cache write when analysis finishes. Discard the cache
    origin if the archive has been edited since the save.

    Args:
        key: The saved file's state_cache.Hashing key, None if unknown.
        state: The history.state token captured after writing the saved file.
        where: The cache folder. Defaults to state_cache.folder().
    """
    with session.lock:
        history = session.archive.history
        nearby = surroundings(session.archive)
        with _lock:
            if history.state is not state:
                # Edited since the save, so the cache would get the wrong state.
                _origins.pop(history, None)
                return

            _origins[history] = _Origin(key, state, where=where or state_cache.folder(), surroundings=nearby)
    persist(session)


def version() -> str:
    """Return the cache version for the current sound-analysis rules.

    The version includes RULES, the source of the analysis modules and the
    installed pysar_core build. Changes invalidate previously stored facts.
    """
    return _version()


@cache
def _version() -> str:
    import pysar

    digest = hashlib.sha256(f"{RULES}/{getattr(pysar, '__version__', '')}".encode())
    modules = (
        sys.modules[__name__],
        shown_states,
        cache_inputs,
        sound_facts,
        sequence_loops,
        empty_sounds,
    )
    for module in modules:
        try:
            digest.update(Path(module.__file__).read_bytes())
        except (OSError, TypeError):
            # No source in a packaged app. Its version covers it.
            pass
    try:
        from pysar.ui.sequences.sequence_flow import runs_from as _runs

        digest.update(inspect.getsource(_runs).encode())
    except (ImportError, OSError, TypeError):
        pass
    return f"{digest.hexdigest()[:16]}/{state_cache.pysar_core_build()}"


def work_out(session: Session, sound_id: int, sound: Any) -> SequenceJob | HeaderJob | None:
    """Resolve inexpensive facts for a sound at the current history state.

    Call with the session's lock held.

    Returns:
        A deferred job for remaining disk reads or sequence analysis. Return
        None when no further work is required.
    """
    archive = sound.archive
    history = archive.history
    with _lock:
        record = _records_of(archive)[0][1]
        facts_known = sound_id in record.facts
        edited_known = not history.is_modified or sound_id in record.edited
    later = None
    if not facts_known:
        found = examine(sound_id, sound)
        if isinstance(found, Facts):
            store(archive, sound_id, facts=found)
        else:
            later = found
    if not edited_known:
        store(archive, sound_id, edited=edited_since_save(session, sound_id, sound))
    return later
