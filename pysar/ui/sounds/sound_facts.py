import mmap
import os
import threading
from collections import OrderedDict, deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from weakref import ref

from pysar_core import PysarCoreError
from pysar_core.errors import UnsupportedError
from pysar_core.formats import FileKind
from pysar_core.formats.detection import detect
from pysar_core.formats.support import format_of
from pysar_core.handles import SequenceSound, StreamSound, WaveSound
from pysar_core.model import items as model_items
from pysar_core.model import sources
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.history import History
from pysar_core.model.items import StreamFileType
from pysar_core.platform import Family, is_stream_compatible
from pysar_core.rendering.systems import SOUND_SYSTEMS
from pysar_core.sounds import sound_formats

from pysar.ui.common import UserError
from pysar.ui.playback import empty_sounds
from pysar.ui.playback.empty_sounds import NO_WAVE, why_empty
from pysar.ui.sequences import listings, sequence_passes
from pysar.ui.sounds import folder_listings
from pysar.ui.sounds.sequence_loops import ENDS, LOOPS, UNSURE, TooLong, sequence_loops
from pysar.ui.wording.errors import clause, user_message

# Cached stream file headers. Mario Kart World's 21k stream files each appear
# twice in its sound list, so 32768 avoids reading every header twice.
KEPT_HEADERS = 32768

# Exceptions indicating unreadable sound or bank data.
UNREADABLE = (PysarCoreError, OSError, ValueError, LookupError, BufferError)

# Families whose stream channels are not separate tracks.
UNTRACKED = frozenset({Family.ALTO})
KEPT_WAVE_FILES = 32
KEPT_BANKS = 1024


@dataclass(frozen=True, slots=True)
class Facts:
    """The resolved playback properties displayed for a sound.

    missing and empty contain explanatory text when a sound cannot play.
    holds and loops describe indefinite playback. tracks counts the stream
    tracks available for playback.
    """

    missing: str | None = None
    empty: str | None = None
    holds: bool = False
    loops: bool = False
    tracks: int = 0


_wave_data: OrderedDict[int, tuple[object, object, Any, ref[History]]] = OrderedDict()
_wave_lock = threading.Lock()
_headers: OrderedDict[str, tuple[tuple[int, int], Facts]] = OrderedDict()
_headers_lock = threading.Lock()
_bank_programs: OrderedDict[int, tuple[object, object, frozenset[int] | None, ref[History]]] = OrderedDict()
_bank_lock = threading.Lock()

# Weakref callbacks may run on a thread already holding _bank_lock or
# _wave_lock, so freed histories queue here until the next lock acquisition.
_gone_from_banks: deque[ref[History]] = deque()
_gone_from_waves: deque[ref[History]] = deque()


@dataclass(frozen=True, slots=True)
class SequenceJob:
    """Deferred sequence analysis to run outside the session lock."""

    sound: Any
    sequence: Any
    start: Any
    places: Any
    tracks: int | None
    missing: str | None


@dataclass(frozen=True, slots=True)
class HeaderJob:
    """Deferred external stream header read to run outside the session lock."""

    path: Path
    family: Any
    platform: Any
    tracks: int | None = None


def run(job: "SequenceJob | HeaderJob") -> Facts:
    """Execute a deferred SequenceJob or HeaderJob outside the session lock."""
    if isinstance(job, SequenceJob):
        return sequence_facts(job)

    return _header_facts(job)


def examine(sound_id: int, sound: Any) -> Facts | SequenceJob | HeaderJob:
    """Return sound facts or a job for remaining file reads or sequence timing.

    Call with the session's lock held.
    """
    if isinstance(sound, SequenceSound):
        return examine_sequence(sound_id, sound)

    if isinstance(sound, WaveSound):
        return _wave(sound_id, sound)

    if isinstance(sound, StreamSound):
        return _stream(sound)

    return Facts()


def examine_sequence(sound_id: int, sound: SequenceSound) -> Facts | SequenceJob:
    """Return immediate sequence facts or a job for loop and hold analysis.

    Call with the session lock held when the archive can be edited.
    """
    model = sound.archive.model
    empty = why_empty(sound_id, sound)

    # JaiSeq sequences can only be classified by full timing simulation.
    if listings.listed(sound):
        if empty is not None:
            return Facts(empty=empty)

        return SequenceJob(sound, None, None, None, None, None)

    try:
        sequence, start, places = sources.placed_sequence_of(model, sound.item)
    except UNREADABLE as error:
        if isinstance(error, UnsupportedError) and capabilities_of(model).read_only:
            return Facts()

        return Facts(missing=user_message(error, log=False))

    missing = _missing_banks(model, sound.item)
    if empty is not None:
        return Facts(missing=missing, empty=empty)

    tracks = getattr(sound.item, "track_flags", None)
    return SequenceJob(sound, sequence, start, places, tracks, missing)


def sequence_facts(job: SequenceJob) -> Facts:
    """Determine whether a sequence loops or sustains notes indefinitely.

    Use static command analysis when available. Simulate playback only when
    command flow and bank data leave looping or sustained notes uncertain.
    """
    if job.sequence is None:
        return _timed(job.sound)

    try:
        verdict, endless_notes, programs = sequence_loops(job.sequence, job.start, job.places, job.tracks)
    except (ValueError, LookupError, TooLong):
        verdict, endless_notes, programs = UNSURE, True, None

    if verdict == LOOPS:
        return Facts(missing=job.missing, loops=True)

    if job.missing is not None:
        return Facts(missing=job.missing)

    if verdict == ENDS and not endless_notes:
        return Facts()

    if verdict == ENDS and _holds_none(job.sound, programs):
        return Facts()

    return _timed(job.sound)


def _holds_none(sound: SequenceSound, programs: frozenset[int] | None) -> bool:
    """Return whether every reachable bank program stops sounding."""
    model = sound.archive.model
    for bank in sound.item.banks:
        if bank is None:
            continue

        forever = _sounding_forever(model, bank)
        if forever is None:
            return False

        if programs is not None:
            forever = forever & programs
        if forever:
            return False

    return True


def _sounding_forever(model: Any, bank: Any) -> frozenset[int] | None:
    """Return the bank's programs that play looping or unpitched waves.

    Returns:
        The program numbers, or None when the bank can't be read.
    """
    state = model.history.state
    with _bank_lock:
        _drop_gone_bank_programs()
        cached = _bank_programs.get(id(bank))
        if cached is not None and cached[0] is state and cached[1] is bank:
            _bank_programs.move_to_end(id(bank))
            return cached[2]

    try:
        instruments = sources.instruments_of(model, bank)
        waves = instruments.bank.waves
        loops: dict[int, bool] = {}
        found = set()
        for zone in instruments.zones():
            instrument = zone.instrument
            if instrument.wave not in loops:
                loops[instrument.wave] = bool(waves.summary(instrument.wave).loops)
            if loops[instrument.wave] or not instrument.tune > 0:
                found.add(zone.program)
        forever: frozenset[int] | None = frozenset(found)
    except (*UNREADABLE, AttributeError, TypeError):
        forever = None

    with _bank_lock:
        _drop_gone_bank_programs()
        _bank_programs[id(bank)] = (state, bank, forever, ref(model.history, _forget_bank_programs))
        while len(_bank_programs) > KEPT_BANKS:
            _bank_programs.popitem(last=False)

    return forever


def _forget_bank_programs(history: ref[History]) -> None:
    _gone_from_banks.append(history)
    if _bank_lock.acquire(blocking=False):
        try:
            _drop_gone_bank_programs()
        finally:
            _bank_lock.release()


def _drop_gone_bank_programs() -> None:
    while _gone_from_banks:
        history = _gone_from_banks.popleft()
        for key, cached in tuple(_bank_programs.items()):
            if cached[3] is history:
                del _bank_programs[key]


def _wave(sound_id: int, sound: WaveSound) -> Facts:
    """Return Facts for a wave sound and share its empty state with playback."""
    try:
        data = _wave_sound_data(sound)
        wave = data.entries[sound.item.index].wave
        empty_sounds.remember(sound_id, sound, NO_WAVE if wave is None else None)
        if wave is None:
            return Facts(empty=NO_WAVE)

        loops = data.waves.summary(wave).loops
    except UNREADABLE as error:
        return Facts(missing=user_message(error, log=False))

    return Facts(loops=bool(loops))


def _wave_sound_data(sound: WaveSound) -> Any:
    model = sound.archive.model
    item = sound.item
    file, state = item.file, model.history.state

    with _wave_lock:
        _drop_gone_wave_data()
        cached = _wave_data.get(id(file))
        if cached is not None and cached[0] is state and cached[1] is file:
            _wave_data.move_to_end(id(file))
            data = cached[2]
            if not 0 <= item.index < len(data.entries):
                raise LookupError(f"{model_items.describe(item)} plays missing entry {item.index}")

            return data

    data = sources.wave_sound_data_of(model, item)
    with _wave_lock:
        _drop_gone_wave_data()
        _wave_data[id(file)] = (state, file, data, ref(model.history, _forget_wave_data))
        while len(_wave_data) > KEPT_WAVE_FILES:
            _wave_data.popitem(last=False)

    return data


def _forget_wave_data(history: ref[History]) -> None:
    _gone_from_waves.append(history)
    if _wave_lock.acquire(blocking=False):
        try:
            _drop_gone_wave_data()
        finally:
            _wave_lock.release()


def _drop_gone_wave_data() -> None:
    while _gone_from_waves:
        history = _gone_from_waves.popleft()
        for key, cached in tuple(_wave_data.items()):
            if cached[3] is history:
                del _wave_data[key]


def _stream(sound: StreamSound) -> Facts | HeaderJob:
    """Return stream Facts immediately or a HeaderJob for external files."""
    archive = sound.archive
    item = sound.item
    file = item.file
    if file is None:
        return Facts(missing="The sound has no stream file.")

    stored = file.external_path
    if item.file_type in (StreamFileType.AAC, StreamFileType.OPUS):
        if stored is not None and file.is_empty and archive.external_files.find(stored) is None:
            return Facts(missing=f"{stored} isn't there.")

        tracks = 0
        if item.tracks is not None:
            tracks = played_tracks(archive.family, len(item.tracks))
        return Facts(loops=item.loop is not None, tracks=tracks)

    if item.file_type is not StreamFileType.STREAM:
        return Facts()

    if stored is not None and file.is_empty:
        found = folder_listings.find(archive, archive.external_files, stored)
        if found is None:
            return Facts(missing=f"{stored} isn't there.")

        tracks = None if item.tracks is None else len(item.tracks)
        if not isinstance(found, Path):
            found = Path(found)
        return HeaderJob(found, archive.family, archive.platform, tracks)

    try:
        timing = sound.timing()
        tracks = len(sound.stream_tracks())
    except UNREADABLE as error:
        return Facts(missing=user_message(error, log=False))

    empty = empty_sounds.stream_reason(timing.sample_count)
    tracks = played_tracks(archive.family, tracks)
    return Facts(empty=empty, loops=timing.loop is not None, tracks=tracks)


def played_tracks(family: Family, count: int) -> int:
    """Cap count to the maximum stream tracks played by family (0 for Alto)."""
    if family in UNTRACKED:
        return 0

    return min(count, SOUND_SYSTEMS[family].stream_tracks)


def _missing_banks(model: Any, item: Any) -> str | None:
    for bank in item.banks:
        if bank is None:
            continue

        file = bank.file
        name = bank.name or "its bank"
        if file is None:
            return f"{name} has no file."

        if file.is_external or not file.is_empty:
            continue

        try:
            sources.stored_file_data(model, file, None, bank)
        except UNREADABLE:
            return f"The file of {name} has no data in the archive or the group files next to it."

    return None


def _timed(sound: SequenceSound) -> Facts:
    try:
        duration = sequence_passes.duration(sound)
    except PysarCoreError:
        return Facts()

    holds = duration.holds is True
    return Facts(holds=holds, loops=duration.loop is not None and not holds)


def _header_facts(job: HeaderJob) -> Facts:
    name = str(job.path)
    facts = known_header(name)
    if facts is None:
        stamp, facts = file_facts(job.path, job.family, job.platform)
        keep_header(name, stamp, facts)

    return with_tracks(job, facts)


def with_tracks(job: HeaderJob, facts: Facts) -> Facts:
    """Apply archive track count overrides and family limits to file facts."""
    if facts.missing is not None:
        return facts

    tracks = facts.tracks if job.tracks is None else job.tracks
    tracks = played_tracks(job.family, tracks)
    if tracks == facts.tracks:
        return facts

    return Facts(facts.missing, facts.empty, facts.holds, facts.loops, tracks)


def file_facts(path: Path, family: Any, platform: Any) -> tuple[tuple[int, int] | None, Facts]:
    """Read a stream file's header without the cache.

    Returns:
        The file's (size, mtime_ns) and its Facts. The pair is None when the
        file's metadata cannot be read. An unreadable header sets Facts.missing.
    """
    try:
        info = path.stat()
    except OSError as error:
        return None, Facts(missing=f"{path.name} can't be read: {clause(error)}.")

    try:
        facts = _read_header(path, family, platform)
    except UNREADABLE as error:
        facts = Facts(missing=f"{path.name} can't be read: {user_message(error, log=False)}.")

    return (info.st_size, info.st_mtime_ns), facts


def known_header(name: str) -> Facts | None:
    """Return cached Facts for name when its size and mtime still match."""
    with _headers_lock:
        known = _headers.get(name)

    if known is None:
        return None

    try:
        info = os.stat(name)
    except OSError:
        return None

    if known[0] != (info.st_size, info.st_mtime_ns):
        return None

    with _headers_lock:
        if name in _headers:
            _headers.move_to_end(name)

    return known[1]


def keep_header(name: str, stamp: tuple[int, int] | None, facts: Facts) -> None:
    """Cache facts under name and stamp, or do nothing when stamp is None."""
    if stamp is None:
        return

    with _headers_lock:
        _headers[name] = (stamp, facts)
        _headers.move_to_end(name)
        while len(_headers) > KEPT_HEADERS:
            _headers.popitem(last=False)


def _read_header(path: Path, family: Any, platform: Any) -> Facts:
    with path.open("rb") as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as mapped:
        view = memoryview(mapped)
        try:
            # header_only avoids scanning an entire BWAV just to detect it.
            detected = detect(view, header_only=True)
            if detected is None or detected.kind is not FileKind.STREAM:
                raise UserError("It isn't a stream.")

            found = (detected.family, detected.platform)
            if not is_stream_compatible(*found, target_family=family, target_platform=platform):
                raise UserError(_other_stream(detected, family, platform))

            format_of(*found, FileKind.STREAM)
            summary = sound_formats(*found).stream_summary(view)
        finally:
            view.release()

    timing = summary.timing
    empty = empty_sounds.stream_reason(timing.sample_count)
    return Facts(empty=empty, loops=timing.loop is not None, tracks=summary.track_count)


def _other_stream(detected: Any, family: Any, platform: Any) -> str:
    if detected.family is not family:
        return f"It's a {detected.family.display_name} stream, not a {family.display_name} one."

    return f"It's a {detected.platform.value} stream, not a {platform.value} one."
