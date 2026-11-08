"""The state icons the sound list shows after a sound's name.

Each state has an icon, a hint and a filter (web/src/sounds/soundStates.tsx). An icon is only
shown when the state is known for certain.

- Missing: what the sound plays isn't there or can't be read. Either a stream file isn't
  where the archive says (the stream inspector's "missing"), or an archive file has no data.
  An example is a sequence's bank stored in an absent group file next to the archive.
- Empty: it plays nothing (empty_sounds.py). A stream is empty when its file's header says
  it has no samples.
- Edited: it changed since the last save as Discard changes sees it (changes.py), or it
  was added since.
- Holds: its last notes sound until the game stops it (pysar_core's Duration.holds). That's
  a sequence that ends waiting on notes of looping waves, or whose loop only keeps them
  sounding. The loop may tie them again, strike them again after 10 seconds or more, or do
  nothing. A sequence whose code can't wait on such notes doesn't hold. Neither does one
  whose programs' waves don't loop (sound_facts._holds_none()).
- Loops: it repeats until the game stops it. For a stream or wave sound, the file loops.
  A sequence loops when it never ends and keeps playing notes whatever the game sets its
  variables to. That's a track that can't reach a fin from its start and plays a note on
  every cycle it can take (sequence_loops.py). Otherwise pysar_core's Duration decides by
  playing the sequence through to where it repeats.

The facts also count a stream's tracks for the list's tracks pill. sound_list.py counts a
sequence's tracks itself, from the sound alone.

Results are kept for the last KEPT_STATES archive states (History.state). Undo and redo
bring those back. Edited results are also tied to the edit the archive was saved after.
Until a sound is worked out for the current state, as right after an edit, the list shows
what was known before.

Finder (sound_finder.py) works the states out on its own thread. state_cache.py keeps the
results on disk for the archive as its file holds them (persist(), restore()). On the next
open, or after undoing back to that state, the list has them from the first page on. Only
what depends on files next to the archive is worked out again (_surroundings()): whether
a stream's file is there, and the group files that hold some of its data. Partial results
are kept too, so the next open only works out the rest. The filters show no counts the first
time until every sound is known (Known.counting).

Module state is guarded by _lock. Most functions also need the session's lock, as noted.
"""

import hashlib
import inspect
import logging
import sys
import threading
import time
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path
from typing import Any
from weakref import WeakKeyDictionary

from pysar_core.formats import FileKind
from pysar_core.model import items as model_items
from pysar_core.model.history import History, SetAttribute
from pysar_core.model.items import StreamFileType

from pysar.ui.archives import changes, sequence_loops, sound_facts, state_cache
from pysar.ui.playback import empty_sounds, timing_workers
from pysar.ui.sequences import sequence_passes
from pysar.ui.archives.sessions import Session
from pysar.ui.archives.sound_facts import Facts, SequenceJob, HeaderJob, examine

logger = logging.getLogger(__name__)

# In the page's display order, the most important first
MISSING, EMPTY, EDITED, HOLDS, LOOPS = "missing", "empty", "edited", "holds", "loops"
ORDER = (MISSING, EMPTY, EDITED, HOLDS, LOOPS)
# Bits in getSoundPage's types, above the kind bits (common.SOUND_TYPES). Setting any of
# them keeps only sounds with one of those states.
BITS = {LOOPS: 8, HOLDS: 16, EDITED: 32, MISSING: 64, EMPTY: 128}
STATE_BITS = sum(BITS.values())
# Archive states to keep results for, like empty_sounds.py
KEPT_STATES = 4
# Part of the cache version (version()). That already hashes this module, sound_facts.py,
# sequence_loops.py and empty_sounds.py. Bump it when the rules change in other code.
RULES = 1


# Most sounds have no states
_NOTHING = Facts()


@dataclass(frozen=True, slots=True)
class Shown:
    """What the list shows of a sound.

    facts and edited are None when nothing is known. exact says whether both were worked
    out for the archive's current state.
    """
    facts: Facts | None
    edited: bool | None
    exact: bool

    @property
    def bits(self) -> int:
        """The BITS of the known states."""
        return _bits(self.facts, self.edited)

    @property
    def tracks(self) -> int:
        """How many tracks a stream plays, 0 if unknown (sound_facts.Facts.tracks)."""
        return self.facts.tracks if self.facts is not None else 0

    @property
    def look(self) -> tuple[int, int]:
        """What the row shows: the bits and the track count. Finder tells the page when it changes."""
        return self.bits, self.tracks

    def states(self) -> dict[str, str]:
        """Get the states as a SoundStates (web/shared/archives.ts).

        Missing and empty map to their reason, the others to "".
        """
        facts = self.facts or Facts()
        found = {MISSING: facts.missing, EMPTY: facts.empty, EDITED: "" if self.edited else None,
                 HOLDS: "" if facts.holds else None, LOOPS: "" if facts.loops else None}
        return {state: reason for state, reason in found.items() if reason is not None}


@dataclass(eq=False)
class _Record:
    """What's known of an archive's sounds in one of its states."""
    facts: dict[int, Facts] = field(default_factory=dict)
    # The stream file locations the streams' facts were found with (_files_token())
    files: object = None
    # The saved edit that edited is relative to
    saved: object = None
    edited: dict[int, bool] = field(default_factory=dict)
    # Whether the cache's entry was already merged in (_take())
    taken: bool = False


@dataclass(eq=False)
class _Origin:
    """An archive's file as it was opened or last saved, for state_cache.py.

    state is the archive state the file holds. surrounded says whether the files next to
    the archive still match the cached entry.
    """
    key: str | None
    state: object
    entry: state_cache.Entry | None = None
    surrounded: bool = False
    # The cache folder (state_cache.Hashing.where)
    where: Path | None = None


# Each archive's (state, record) pairs by history, the current state first
_records: "WeakKeyDictionary[History, list[tuple[object, _Record]]]" = WeakKeyDictionary()
_lock = threading.Lock()
# Each archive's _Origin by history. _settled marks archives whose sounds were all known
# once since opening. Those are no longer "counting".
_origins: "WeakKeyDictionary[History, _Origin]" = WeakKeyDictionary()
_settled: "WeakKeyDictionary[History, bool]" = WeakKeyDictionary()
# Bumped on every change to what's known. _all caches known_all()'s last result by history.
_generation = 0
_all: "WeakKeyDictionary[History, tuple[tuple[object, ...], Known]]" = WeakKeyDictionary()


def shown(sound_id: int, sound: Any) -> Shown:
    """Get what the list shows of a sound.

    Uses the current state's results, falling back to older states like the one before an
    edit. Call with the session's lock held.
    """
    archive = sound.archive
    history = archive.history
    with _lock:
        records = _records_of(archive)
        current = records[0][1]
        facts = current.facts.get(sound_id)
        edited = False if not history.is_modified else current.edited.get(sound_id)
        exact = facts is not None and edited is not None
        for _, record in records[1:]:
            if facts is None:
                facts = record.facts.get(sound_id)
            if edited is None and record.saved is current.saved:
                edited = record.edited.get(sound_id)
    return Shown(facts, edited, exact)


@dataclass(frozen=True, slots=True)
class Known:
    """What the list shows of all of an archive's sounds (known_all())."""
    # State bits by sound id
    bits: list[int]
    # Ids not worked out for the current state
    unknown: list[int]
    # How many of those have nothing known, not even from before an edit
    unseen: int
    # True during the first pass after opening. The filters show no counts until it ends.
    # False if the cache had everything (state_cache.py), and stays False for sounds added later.
    counting: bool = False


def known_all(archive: Any, count: int) -> Known:
    """Get shown() for the first count sounds at once.

    The result is cached until something new is known. Call with the session's lock held.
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
        bits, unknown, unseen = [], [], 0
        for sound_id in range(count):
            facts = current.facts.get(sound_id)
            edited = False if not modified else current.edited.get(sound_id)
            if facts is None or edited is None:
                unknown.append(sound_id)
                for record in older if facts is None else ():
                    facts = record.facts.get(sound_id)
                    if facts is not None:
                        break
                for record in same_save if edited is None else ():
                    edited = record.edited.get(sound_id)
                    if edited is not None:
                        break
                unseen += facts is None or edited is None
            bits.append(_bits(facts, edited))
        if not unseen:
            _settled[history] = True
        known = Known(bits, unknown, unseen, counting=not _settled.get(history, False))
        _all[history] = (key, known)
    return known


def counts(bits: Iterable[int]) -> dict[str, int]:
    """Count the sounds with each state, given each sound's bits from known_all()."""
    found = dict.fromkeys(ORDER, 0)
    for each, count in Counter(bits).items():
        for state in ORDER:
            if each & BITS[state]:
                found[state] += count
    return found


def _bits(facts: Facts | None, edited: bool | None) -> int:
    bits = BITS[EDITED] if edited else 0
    if facts is not None:
        bits |= ((BITS[MISSING] if facts.missing else 0) | (BITS[EMPTY] if facts.empty else 0)
                 | (BITS[HOLDS] if facts.holds else 0) | (BITS[LOOPS] if facts.loops else 0))
    return bits


def states_now(session: Session, sound_id: int, sound: Any) -> Shown:
    """Get a sound's states after working out the quick parts now.

    For views that refresh one sound after an edit. Timing a sequence and reading a stream
    file's header are left to Finder. Call with the session's lock held.
    """
    work_out(session, sound_id, sound)
    return shown(sound_id, sound)


def _records_of(archive: Any) -> list[tuple[object, _Record]]:
    """Get an archive's records, the current state's first and made if new.

    Drops the streams' facts when the stream file locations change, and the edited results
    after a save. Call with _lock held.
    """
    global _generation
    history = archive.history
    state = history.state
    records = _records.setdefault(history, [])
    if not records or records[0][0] is not state:
        found = next((entry for entry in records if entry[0] is state), None)
        if found is not None:
            records.remove(found)
        else:
            found = (state, _Record(files=_files_token(archive), saved=_saved(history)))
        records.insert(0, found)
        del records[KEPT_STATES:]
        _generation += 1
        origin = _origins.get(history)
        if origin is not None and origin.state is state:
            # Back at the opened or saved state, e.g. by undoing every edit since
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
    """Record a sound's results for the current state. Call with the session's lock held."""
    global _generation
    with _lock:
        record = _records_of(archive)[0][1]
        if facts is not None:
            record.facts[sound_id] = facts
        if edited is not None:
            record.edited[sound_id] = edited
        _generation += 1


def _saved(history: History) -> object:
    """Get the token of the state the archive was saved in. changes.py reads the same attribute."""
    return getattr(history, "_saved", None)


def _files_token(archive: Any) -> object:
    """Get a comparable token of where stream files are looked for: folders and picked files."""
    where = archive.external_files
    return tuple(where.folders), tuple(sorted(where.picked.items()))


def restore(archive: Any, key: str | None, where: Path | None = None) -> bool:
    """Load the cached states of a just-opened archive.

    Whatever depends on the files next to the archive is worked out again (_take()).
    Call with the session's lock held.

    Args:
        key: The file's state_cache.Hashing key, None if unknown.
        where: The cache folder. Defaults to state_cache.folder().

    Returns:
        Whether the cache had an entry.
    """
    history = archive.history
    where = where or state_cache.folder()
    entry = state_cache.load(key, version(), where) if key is not None else None
    if entry is not None and entry.count != len(archive.model.sounds):
        entry = None
    surrounded = entry is not None and entry.surroundings == _surroundings(archive)
    with _lock:
        origin = _origins[history] = _Origin(key, history.state, entry, surrounded, where)
        if entry is None:
            return False
        # _records_of() merges it when it makes a new record. Otherwise merge it here.
        _take(archive, _records_of(archive), origin)
    return True


def _take(archive: Any, records: list[tuple[object, _Record]], origin: _Origin) -> None:
    """Merge the cache's entry into the current record (records[0]).

    Facts that depend on files next to the archive aren't taken as current. Finder works
    them out again. Meanwhile a stream with its file next to the archive shows its cached
    facts from a separate old record, unless the archive was elsewhere when cached. If the
    group files holding some of its data changed, sequences and wave sounds show nothing
    until Finder is done. Call with _lock held.
    """
    global _generation
    record, entry = records[0][1], origin.entry
    if entry is None or record.taken:
        return
    record.taken = True
    placed = entry.folder == _folder_of(archive)
    facts_of: dict[state_cache.Kept, Facts] = {}
    outside: dict[int, Facts] = {}
    reasons: dict[int, str | None] = {}
    unknown = entry.unknown
    for sound_id, item in enumerate(archive.model.sounds):
        if sound_id in unknown:
            # Not worked out before the archive closed. Finder does it now.
            continue
        kept = entry.of(sound_id)
        facts = facts_of.get(kept)
        if facts is None:
            facts = facts_of[kept] = Facts(*kept)
        stream = isinstance(item, model_items.StreamSound)
        if stream and _outside(item):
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
        # Seed the cached durations so the player bar doesn't time the sounds again
        history, items = archive.history, archive.model.sounds
        for sound_id, duration in entry.durations.items():
            if sound_id not in unknown and isinstance(items[sound_id], model_items.SequenceSound):
                sequence_passes.remember(history, origin.state, items[sound_id], duration)
    _generation += 1


def _durations_of(archive: Any) -> dict[int, state_cache.Timed]:
    """Get the known durations of the sequence sounds (sequence_passes.py) for the cache.

    Call with the session's lock held.
    """
    history = archive.history
    state = history.state
    found: dict[int, state_cache.Timed] = {}
    for sound_id, item in enumerate(archive.model.sounds):
        if isinstance(item, model_items.SequenceSound):
            duration = sequence_passes.known(history, state, item)
            if duration is not None:
                found[sound_id] = duration
    return found


def persist(session: Session, partial: bool = False) -> bool:
    """Write the archive's states to the cache (state_cache.py) if they changed.

    Only while the archive is in the state its file holds. Normally every sound must be
    worked out. Finder calls this when done and after a save. Takes the session's lock
    briefly and writes the file without it.

    Args:
        partial: Also write when only some sounds are known, listing the rest as unknown.
            Finder does this now and then, and on close, so slow work isn't repeated.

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
            sounds = {sound_id: (facts.missing, facts.empty, facts.holds, facts.loops, facts.tracks)
                      for sound_id, facts in record.facts.items() if sound_id < count and facts != _NOTHING}
            key = origin.key
        durations = _durations_of(archive)
        entry = state_cache.Entry(count, sounds, _surroundings(archive), _folder_of(archive), unknown, durations)
    if entry == origin.entry:
        return False
    kept = state_cache.store(key, version(), entry, origin.where)
    with _lock:
        if _origins.get(history) is origin:
            origin.entry, origin.surrounded = entry, True
    return kept


def saved(session: Session, key: str | None, state: object, where: Path | None = None) -> None:
    """Note that the archive was saved in state, and cache its states for the new file.

    The entry is written now if everything is known, else once Finder is done.

    Args:
        key: The saved file's state_cache.Hashing key, None if unknown.
        where: The cache folder. Defaults to state_cache.folder().
    """
    with session.lock:
        history = session.archive.history
        with _lock:
            if history.state is not state:
                # Edited since the save, so the cache would get the wrong state
                _origins.pop(history, None)
                return
            _origins[history] = _Origin(key, state, where=where or state_cache.folder())
    persist(session)


def version() -> str:
    """Get the cache version for the current rules.

    Hashes RULES, the source of this module, sound_facts.py, sequence_loops.py,
    empty_sounds.py and sequence_flow.runs_from(), plus pysar_core's build.
    """
    return _version()


@cache
def _version() -> str:
    import pysar
    digest = hashlib.sha256(f"{RULES}/{getattr(pysar, '__version__', '')}".encode())
    for module in (sys.modules[__name__], sound_facts, sequence_loops, empty_sounds):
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


def _folder_of(archive: Any) -> str | None:
    """Get the folder holding the archive's file, as a str."""
    folder = archive.model.directory
    return None if folder is None else str(folder)


def _outside(item: Any) -> bool:
    """Whether a stream sound plays from an external stream file."""
    file = item.file
    return file is not None and file.external_path is not None and file.is_empty and item.file_type is StreamFileType.STREAM


def _surroundings(archive: Any) -> Any:
    """Get a JSON-comparable token of the files next to an archive that hold its data.

    Covers the group files pysar_core searches for data missing from the archive, and
    external non-stream files, with their sizes and mtimes. None for archives without such
    files. Most archives have none. Call with the session's lock held.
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
            # pysar_core finds them differently than expected. A unique token forces a redo.
            return ("unknown", time.time_ns())
    holders: dict[str, Path | None] = {}
    for each in outside:
        path = (archive.external_files.find(each.external_path)
                or timing_workers.holder(archive, each.external_path, holders))
        try:
            info = path.stat() if path is not None else None
        except OSError:
            info = None
        found.append(("file", each.external_path, *((info.st_size, info.st_mtime_ns) if info else (None, None))))
    return (str(folder) if folder is not None else None, tuple(found))


def work_out(session: Session, sound_id: int, sound: Any) -> SequenceJob | HeaderJob | None:
    """Work out the quick unknown states of a sound for the current state.

    Call with the session's lock held.

    Returns:
        The slow part as a job to run outside the lock, or None.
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
        store(archive, sound_id, edited=_edited(session, sound_id, sound))
    return later


def _edited(session: Session, sound_id: int, sound: Any) -> bool:
    """Whether a sound changed or was added since the save, as Discard changes sees it.

    False when that can't be told. Call with the session's lock held.
    """
    if not sound.archive.history.is_modified:
        return False
    try:
        changed = changes.plan_discard(session, sound).changed
        return changed is True or (changed is None and _added(sound))
    except Exception:
        # Never break the list over this. It just shows no Edited icon.
        logger.exception("couldn't tell whether sound %s changed", sound_id)
        return False


def _added(sound: Any) -> bool:
    """Whether the edits since the save added the sound.

    Discard changes has nothing to restore for those.
    """

    model = sound.archive.model
    walk = changes.edits_since_save(model.history)
    return walk is not None and any(
        not isinstance(step, SetAttribute) and step.items is model.sounds
        and any(value is sound.item for value in changes.list_values(step))
        for edit, _ in walk for step in edit.steps)
