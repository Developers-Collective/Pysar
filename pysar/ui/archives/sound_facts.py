"""Works out one sound's list states from the sound alone.

The facts are why a sound is missing or empty, whether it holds or loops, and how many tracks
a stream plays. They come from its code, its banks and its file's header (sound_states.py
shows them). examine() does the
quick part under the session's lock and returns a job for the slow part, like timing a
sequence or reading a stream file's header. run() does a job outside the lock.

The timing processes (timing_workers.py) import this module to run sequence jobs. Keep its
imports to pysar_core and a few light modules.
"""

import mmap
import threading
from collections import OrderedDict
from dataclasses import dataclass, replace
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

from pysar.ui.sequences import listings, sequence_passes
from pysar.ui.playback.empty_sounds import NO_WAVE, why_empty
from pysar.ui.archives.sequence_loops import ENDS, LOOPS, UNSURE, TooLong, sequence_loops

# Stream file headers to cache
KEPT_HEADERS = 4096
# Exceptions that mean a file can't be read, besides pysar_core's own
UNREADABLE = (PysarCoreError, OSError, ValueError, LookupError, BufferError)
# Alto recordings have channels but no tracks. pysar_core pairs their channels as tracks.
# Counting those would count channels.
UNTRACKED = frozenset({Family.ALTO})


@dataclass(frozen=True, slots=True)
class Facts:
    """A sound's states. missing and empty hold the reason, or None.

    tracks is how many tracks a stream plays, 0 when unknown and for other sounds.
    """
    missing: str | None = None
    empty: str | None = None
    holds: bool = False
    loops: bool = False
    tracks: int = 0


# Decoded wave sound data by file id, most recent last. Decoding a file's entries is slow,
# and thousands of wave sounds can share a few files. Each entry is tied to an archive state.
_wave_data: OrderedDict[int, tuple[object, object, Any, ref[History]]] = OrderedDict()
_wave_lock = threading.Lock()
KEPT_WAVE_FILES = 32
# Stream header facts by (path, size, mtime), most recent last
_headers: OrderedDict[tuple[str, int, int], Facts] = OrderedDict()
_headers_lock = threading.Lock()
# By bank id, most recent last: the programs with notes that sound forever
# (_sounding_forever()). Each entry is tied to an archive state.
_bank_programs: OrderedDict[int, tuple[object, object, frozenset[int] | None, ref[History]]] = OrderedDict()
_bank_lock = threading.Lock()
KEPT_BANKS = 1024


@dataclass(frozen=True, slots=True)
class SequenceJob:
    """A sequence whose loops are worked out outside the session's lock.

    That's safe because decoded code never changes. An edit decodes the sequence anew.
    sequence is None for sequences only timing can settle. missing carries the reason
    found by examine_sequence(), if any.
    """
    sound: Any
    sequence: Any
    start: Any
    places: Any
    # The tracks the sound allocates
    tracks: int | None
    missing: str | None


@dataclass(frozen=True, slots=True)
class HeaderJob:
    """A stream file whose header is read outside the session's lock.

    tracks is the count the archive gives the stream. It wins over the file's. None if the
    archive gives none.
    """
    path: Path
    family: Any
    platform: Any
    tracks: int | None = None


def run(job: "SequenceJob | HeaderJob") -> Facts:
    """Run a slow job. Call without the session's lock."""
    return sequence_facts(job) if isinstance(job, SequenceJob) else _header_facts(job)


def examine(sound_id: int, sound: Any) -> Facts | SequenceJob | HeaderJob:
    """Work out a sound's facts, or return a job for the slow part. Call with the session's lock held."""
    if isinstance(sound, SequenceSound):
        return examine_sequence(sound_id, sound)
    if isinstance(sound, WaveSound):
        return _wave(sound_id, sound)
    if isinstance(sound, StreamSound):
        return _stream(sound)
    return Facts()


def examine_sequence(sound_id: int, sound: SequenceSound) -> Facts | SequenceJob:
    """Tell whether a sequence is empty or missing, and leave its loops to a job."""
    model = sound.archive.model
    empty = why_empty(sound_id, sound)
    # JaiSeq sequences (listings.py) can only be settled by timing
    if listings.listed(sound):
        # The standalone JAudio1 SE engine waits for requests from the game. Keep its
        # empty reason in the list and in the cached facts.
        if empty is not None:
            return Facts(empty=empty)
        return SequenceJob(sound, None, None, None, None, None)
    try:
        sequence, start, places = sources.placed_sequence_of(model, sound.item)
    except UNREADABLE as error:
        # pysar_core opens this archive read-only and can't read its sequences yet. That
        # doesn't make them missing, so they get no icon.
        if isinstance(error, UnsupportedError) and capabilities_of(model).read_only:
            return Facts()
        return Facts(missing=_message(error))
    missing = _missing_banks(model, sound.item)
    if empty is not None:
        # No notes, so nothing to hold or loop
        return Facts(missing=missing, empty=empty)
    return SequenceJob(sound, sequence, start, places, getattr(sound.item, "track_flags", None), missing)


def sequence_facts(job: SequenceJob) -> Facts:
    """Tell whether a sequence loops or holds, from its code or else by timing it."""
    if job.sequence is None:
        return _timed(job.sound)
    try:
        verdict, endless_notes, programs = sequence_loops(job.sequence, job.start, job.places, job.tracks)
    except (ValueError, LookupError, TooLong):
        verdict, endless_notes, programs = UNSURE, True, None
    if verdict == LOOPS:
        return Facts(missing=job.missing, loops=True)
    if job.missing is not None:
        # Can't be timed without its banks
        return Facts(missing=job.missing)
    if verdict == ENDS and not endless_notes:
        # An ending sequence can only hold notes that never end by themselves. Those are
        # notes of length 0 or with a length from a variable. An instrument that ignores
        # note ends could hold one too, but no surveyed game sequence does that.
        return Facts()
    if verdict == ENDS and _holds_none(job.sound, programs):
        return Facts()
    return _timed(job.sound)


def _holds_none(sound: SequenceSound, programs: frozenset[int] | None) -> bool:
    """Whether an ending sequence can't hold a note, judging by its banks.

    A note only sounds until the game stops it on a looping wave, or one played at no
    pitch. This returns True when none of the programs the sequence can play
    (sequence_loops()) has one. Timing would reach the same answer by playing the sequence
    through. This check spares that for most sequences and never contradicted Duration
    on surveyed Wii, 3DS and DS archives.
    """
    model = sound.archive.model
    for bank in sound.item.banks:
        if bank is None:
            continue
        forever = _sounding_forever(model, bank)
        if forever is None or (forever if programs is None else forever & programs):
            return False
    return True


def _sounding_forever(model: Any, bank: Any) -> frozenset[int] | None:
    """Get a bank's programs with notes that sound until released.

    Those notes play a looping wave or one at no pitch (rendering.instruments'
    voice_info()). Cached per bank and archive state. None if the bank can't be read.
    """
    state = model.history.state
    with _bank_lock:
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
        # Leave it to timing. This also covers pysar_core versions with another bank API.
        forever = None
    with _bank_lock:
        _bank_programs[id(bank)] = (state, bank, forever, ref(model.history, _forget_bank_programs))
        while len(_bank_programs) > KEPT_BANKS:
            _bank_programs.popitem(last=False)
    return forever


def _forget_bank_programs(history: ref[History]) -> None:
    with _bank_lock:
        for key in [key for key, cached in _bank_programs.items() if cached[3] is history]:
            del _bank_programs[key]


def _wave(sound_id: int, sound: WaveSound) -> Facts:
    """Tell whether a wave sound loops or is empty.

    It loops if its wave's header says so, and is empty without a wave. The empty reason
    is also passed to empty_sounds.py.
    """
    try:
        data = _wave_sound_data(sound)
        wave = data.entries[sound.item.index].wave
        empty_sounds.remember(sound_id, sound, NO_WAVE if wave is None else None)
        if wave is None:
            return Facts(empty=NO_WAVE)
        loops = data.waves.summary(wave).loops
    except UNREADABLE as error:
        return Facts(missing=_message(error))
    return Facts(loops=bool(loops))


def _wave_sound_data(sound: WaveSound) -> Any:
    """Get sources.wave_sound_data_of() for a wave sound, cached per file and archive state.

    Raises:
        LookupError: If the sound plays an entry its file doesn't have.
    """
    model = sound.archive.model
    item = sound.item
    file, state = item.file, model.history.state
    with _wave_lock:
        cached = _wave_data.get(id(file))
        if cached is not None and cached[0] is state and cached[1] is file:
            _wave_data.move_to_end(id(file))
            data = cached[2]
            if not 0 <= item.index < len(data.entries):
                raise LookupError(f"{model_items.describe(item)} plays missing entry {item.index}")
            return data
    data = sources.wave_sound_data_of(model, item)
    with _wave_lock:
        _wave_data[id(file)] = (state, file, data, ref(model.history, _forget_wave_data))
        while len(_wave_data) > KEPT_WAVE_FILES:
            _wave_data.popitem(last=False)
    return data


def _forget_wave_data(history: ref[History]) -> None:
    with _wave_lock:
        for key in [key for key, cached in _wave_data.items() if cached[3] is history]:
            del _wave_data[key]


def _stream(sound: StreamSound) -> Facts | HeaderJob:
    """Tell whether a stream loops or is empty and count its tracks, from its file's header.

    A stream in an external file returns a HeaderJob. One stored in the archive, or new
    audio that saving will write, is read right away.
    """
    archive = sound.archive
    item = sound.item
    file = item.file
    if file is None:
        return Facts(missing="The sound has no stream file.")
    if item.file_type is not StreamFileType.STREAM:
        # Pysar can't read this kind of stream file. The inspector says so.
        return Facts()
    stored = file.external_path
    if stored is not None and file.is_empty:
        found = archive.external_files.find(stored)
        if found is None:
            return Facts(missing=f"{stored} isn't there.")
        tracks = None if item.tracks is None else len(item.tracks)
        return HeaderJob(Path(found), archive.family, archive.platform, tracks)
    try:
        timing = sound.timing()
        tracks = len(sound.stream_tracks())
    except UNREADABLE as error:
        return Facts(missing=_message(error))
    return Facts(empty=empty_sounds.stream_reason(timing.sample_count), loops=timing.loop is not None,
                 tracks=played_tracks(archive.family, tracks))


def played_tracks(family: Family, count: int) -> int:
    """Limit a stream's track count to what the family plays, like preview_selection.stream_tracks().

    0 for families whose streams have no tracks (UNTRACKED).
    """
    return 0 if family in UNTRACKED else min(count, SOUND_SYSTEMS[family].stream_tracks)


def _missing_banks(model: Any, item: Any) -> str | None:
    """Tell why a sequence sound's banks can't play, or None if they're all there.

    A typical reason is a bank without data in the archive or the group files next to it.
    """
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
    """Get a sequence's facts by playing it through with pysar_core's Duration.

    sequence_passes.py shares the result with the player bar in both directions.
    """
    try:
        duration = sequence_passes.duration(sound)
    except PysarCoreError:
        # Can't be timed, so nothing to show
        return Facts()
    holds = duration.holds is True
    return Facts(holds=holds, loops=duration.loop is not None and not holds)


def _header_facts(job: HeaderJob) -> Facts:
    """Get a stream file's facts from its header, cached by path, size and mtime.

    The file is memory-mapped so only the header's pages are read, not the samples.
    """
    facts = _file_facts(job)
    if facts.missing is not None:
        return facts
    return replace(facts, tracks=played_tracks(job.family, facts.tracks if job.tracks is None else job.tracks))


def _file_facts(job: HeaderJob) -> Facts:
    """Get _header_facts() with the file's own track count."""
    path = job.path
    try:
        info = path.stat()
    except OSError as error:
        return Facts(missing=f"{path.name} can't be read: {error.strerror or error}")
    key = (str(path), info.st_size, info.st_mtime_ns)
    with _headers_lock:
        known = _headers.get(key)
        if known is not None:
            _headers.move_to_end(key)
            return known
    try:
        facts = _read_header(path, job.family, job.platform)
    except UNREADABLE as error:
        facts = Facts(missing=f"{path.name} can't be read: {_message(error)}")
    with _headers_lock:
        _headers[key] = facts
        while len(_headers) > KEPT_HEADERS:
            _headers.popitem(last=False)
    return facts


def _read_header(path: Path, family: Any, platform: Any) -> Facts:
    with path.open("rb") as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as mapped:
        view = memoryview(mapped)
        try:
            detected = detect(view)
            if detected is None or detected.kind is not FileKind.STREAM:
                raise UserError("It isn't a stream.")
            # JAudio streams don't name their platform, and JAudio1 games also play JAudio2
            # streams (Pikmin 2's .ast files). Read them the way pysar_core plays them.
            found = (detected.family, detected.platform)
            if not is_stream_compatible(*found, target_family=family, target_platform=platform):
                raise UserError(_other_stream(detected, family, platform))
            contents = format_of(*found, FileKind.STREAM).read(view)
            formats = sound_formats(*found)
            timing = formats.stream_timing(contents)
            tracks = len(formats.stream_tracks(contents))
            # Drop all references into the map before it closes
            del contents
            samples, loops = timing.sample_count, timing.loop is not None
        finally:
            view.release()
    return Facts(empty=empty_sounds.stream_reason(samples), loops=loops, tracks=tracks)


def _other_stream(detected: Any, family: Any, platform: Any) -> str:
    """Say why a stream file doesn't match the archive's family and platform."""
    if detected.family is not family:
        return f"It's a {detected.family.display_name} stream, not a {family.display_name} one."
    return f"It's a {detected.platform.value} stream, not a {platform.value} one."


def _message(error: BaseException) -> str:
    if isinstance(error, OSError) and error.strerror:
        return error.strerror
    return str(error) or type(error).__name__
