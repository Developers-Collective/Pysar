"""Host side of the bank editor's waves (web/shared/banks.ts: BankWaveChoices, BankWavePick).

BankWaves lists the waves a bank can play and makes regions play one, also from audio files the
user picks or drops. Banks number their waves (BankRegion.wave) as banks_view.py describes:

- DS banks number the waves of up to four wave archive slots, then the PSG squares and the
  noise. A wave of another archive takes a free slot.
- Wii banks number the waves of their file's own wave archive by index.
- 3DS, Wii U and Switch banks keep a table of the waves they play. Choosing another wave adds it
  to the table. The choices are the archives the table names and the ones a group loads with
  the bank.
- JAudio banks find waves in their wave system. An added file becomes a wave record of its first
  wave archive, which keeps the root key.

The calls:

- desktop.getBankWaveChoices lists every wave of the bank's wave archives with its number. That's
  null while the bank doesn't number it. The list is cached per archive revision.
- desktop.setBankRegionsWave makes regions of a program play a wave, numbering it first.
- desktop.importBankWave adds an audio file to the bank's wave archive for regions to play.
- desktop.importBankKit adds audio files as single key regions on consecutive keys, to a program
  or as a new one.
- desktop.importBankPrograms adds audio files as new programs playing on all keys, from at on
  or at the lowest free numbers.

Each call makes one undoable edit. It's refused if the archive changed since the page's revision.
Audio files are WAV files and wave files of any platform (pysar_core's read_audio_file()). A
wave file of the bank's platform keeps its encoding. Imports read and encode the files outside
the archive's lock, then add them in the edit (_Adder). Their results note what encoding
changed, like DS waves mixed down to mono or resampled.

A note in a file's name sets the root key (kick_C3.wav). Without one the WAV's smpl chunk sets it,
and its fine tune sets the tune. Banks without tunes get the wave at a sample rate that makes up
for it.
"""

import dataclasses
import logging
import re
import threading
from collections import OrderedDict
from collections.abc import Callable
from itertools import islice
from pathlib import Path
from typing import Any

from pysar_core import PysarCoreError
from pysar_core.codec import pcm
from pysar_core.codec.audio import Audio, AudioChanges
from pysar_core.convert.encoding import encode_file
from pysar_core.formats import FileKind
from pysar_core.formats.nitro.sbnk import WAVE_ARC_SLOTS
from pysar_core.formats.nw4r import beta
from pysar_core.formats.nw4r.rbnk import Rbnk
from pysar_core.handles import Archive
from pysar_core.importing import AUDIO_EXTENSIONS, AudioFile, read_audio_file
from pysar_core.model import bank_edits, jaudio_waves, sources, wave_contents
from pysar_core.model import items as model_items
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.jaudio_waves import EncodedWave
from pysar_core.model.new_files import new_wave_archive
from pysar_core.model.stored_waves import encoding_changes, stored_waves, wave_header
from pysar_core.model.wave_archive_numbers import bank_slots, wave_archives_named_by
from pysar_core.model.wave_sound_edits import wave_version
from pysar_core.quality import Quality
from pysar_core.sounds.banks import Instrument, Zone
from pysar_core.sounds.nitro import BankWaves as NitroWaves

from gui_lib import ALL_FILES, FileType, Window, calling_window
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.common import is_int
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.views.bank_programs import _numbers
from pysar.ui.views.banks_view import (
    EXPECTED,
    MAX_VALUE,
    _bank_name,
    _bank_of,
    _check_program_number,
    _check_stored,
    _edit,
    _edit_problem,
    _message,
    _normalized,
    _wave,
    _wave_archive,
    _wave_archive_numbers,
    bank_stores,
    dropped_files,
)
from pysar.ui.views.view_edits import CHANGED, Refused, error_sentence

logger = logging.getLogger(__name__)

AUDIO_FILES = FileType("Audio", tuple(extension[1:] for extension in AUDIO_EXTENSIONS))
WAV_FILES = FileType("WAV audio", ("wav",))
AUDIO_KINDS = "WAV files or Nintendo wave files"
# Cached choices, most recent last
KEPT_CHOICES = 8
# A note as a part of a name: C3, F#2, Gs4 or Bb-1
NOTE = re.compile(r"(?<![A-Za-z0-9])([A-Ga-g])(#|s|b)?(-1|[0-9])(?![A-Za-z0-9])")
SEMITONES = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}
# Root key of a new region whose file says none
DEFAULT_ROOT_KEY = 60
ALL_KEYS = range(MAX_VALUE + 1)
CENTS_PER_OCTAVE = 1200
MIXED_DOWN = "{platform} waves are mono, so {files} {were} mixed down."
MONO_BANK = "This bank's waves are mono, so {files} {were} mixed down."
RESAMPLED = "Resampled {files} to fit {platform} hardware."


@dataclasses.dataclass
class _Picked:
    """An audio file read for an import."""
    name: str
    read: AudioFile
    # From the file's name or smpl chunk, None if neither has one
    root_key: int | None
    # A pitch multiplier from the smpl chunk's fine tune, along with its root key. None without one.
    tune: float | None = None


class BankWaves:
    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        # Called after an edit changes an archive. The page then shows it's unsaved.
        self._on_edit = on_edit
        self._lock = threading.Lock()
        self._choices: OrderedDict[tuple[str, int], tuple[int, dict[str, Any]]] = OrderedDict()

    def expose(self, window: Window) -> None:
        """Register the bank wave calls on a window's page.

        File dialogs open in the calling window.
        """
        expose = window.content.expose
        expose("desktop.getBankWaveChoices", lambda args: self.choices(*args))
        expose("desktop.setBankRegionsWave", lambda args: self.set_wave(*args))
        expose("desktop.importBankWave", lambda args: self.import_wave(*args, window=calling_window() or window))
        expose("desktop.importBankKit", lambda args: self.import_kit(*args, window=calling_window() or window))
        expose("desktop.importBankPrograms", lambda args: self.import_programs(*args, window=calling_window() or window))

    def close_session(self, session_id: str) -> None:
        """Drop the cached choices of a closed archive."""
        with self._lock:
            for key in [key for key in self._choices if key[0] == session_id]:
                del self._choices[key]

    def choices(self, session_id: str, bank_index: Any) -> dict[str, Any]:
        """Return the BankWaveChoices of a bank."""
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = _bank_of(session, bank_index)
            revision = archive.history.revision
            key = (session_id, bank_index)
            with self._lock:
                kept = self._choices.get(key)
                if kept is not None and kept[0] == revision:
                    self._choices.move_to_end(key)
                    return kept[1]
            listed = {"editRevision": revision, "waves": _choices(archive, item)}
        with self._lock:
            # Sessions.close() sets closed before close_session() runs. Don't cache for a closed tab.
            if not session.closed:
                self._choices[key] = (revision, listed)
                while len(self._choices) > KEPT_CHOICES:
                    self._choices.popitem(last=False)
        return listed

    def set_wave(self, session_id: str, bank_index: Any, number: Any, revision: Any, regions: Any,
                 wave: Any) -> dict[str, Any]:
        """Make regions of a program play a wave as one edit. Their other settings stay.

        Args:
            number: The program's number.
            revision: The editRevision the page's details are of. The edit is refused if the
                archive changed since.
            regions: Indexes into BankProgram.regions.
            wave: BankWavePick. A wave the bank doesn't number yet gets a number first.

        Returns:
            The edit's changed, dirty and editRevision fields, or an error.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            if revision != archive.history.revision:
                return {"error": CHANGED}
            item = _bank_of(session, bank_index)
            problem = _edit_problem(archive, item)
            if problem is not None:
                return {"error": problem}
            _check_program_number(number)
            program = archive.banks[bank_index].programs[number]
            indexes = _region_indexes(regions, len(program.zones), number)
            numbered = _numbered(archive, item, wave)
            notes: list[str] = []

            def change() -> None:
                played = numbered()
                zones = program.zones
                changed = [dataclasses.replace(zone, instrument=dataclasses.replace(zone.instrument, wave=played))
                           if index in indexes else zone for index, zone in enumerate(zones)]
                if changed != zones:
                    notes.extend(_set(archive, program, number, changed))

            description = f"Change the wave of program {number} of {_bank_name(bank_index, item)}"
            result = _edit(session, description, change)
        return self._reported(result if "error" in result else {**result, "notes": notes})

    def import_wave(self, session_id: str, bank_index: Any, number: Any, revision: Any, regions: Any,
                    paths: Any = None, window: Window | None = None) -> dict[str, Any] | None:
        """Add an audio file the user picks to the bank and make regions play it, as one edit.

        The regions take the root key the file names, else keep theirs. A program that plays
        nothing gets a region on all keys.

        Args:
            number: The program's number.
            revision: The editRevision the page's details are of.
            regions: Indexes into BankProgram.regions.
            paths: A dropped file's path in a list. None asks for the file.

        Returns:
            The edit's changed, dirty and editRevision fields with notes, or an error. None if
            the dialog was cancelled.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            refused = _refused(session, bank_index, revision)
            if refused is not None:
                return refused
            _check_program_number(number)
            zones = session.archive.banks[bank_index].programs[number].zones
            indexes = _region_indexes(regions, len(zones), number, empty=not zones)
            kept = next((zone.instrument.original_key for index, zone in enumerate(zones) if index in indexes), None)
            add = _adder(session.archive, _bank_of(session, bank_index))
        picked = _pick(session, window, paths, multiple=False)
        if not isinstance(picked, list):
            return picked
        (file,) = picked
        failed = add.encode(picked, [file.root_key if file.root_key is not None else kept])
        if failed is not None:
            return failed
        with session.lock:
            refused = _refused(session, bank_index, revision, again=file.name)
            if refused is not None:
                return refused
            archive = session.archive
            item = _bank_of(session, bank_index)
            program = archive.banks[bank_index].programs[number]
            notes: list[str] = []

            def change() -> None:
                zones = program.zones
                played = add(file)
                if not zones:
                    instrument = _instrument(add.tunes, played, file, DEFAULT_ROOT_KEY)
                    notes.extend(_set(archive, program, number, [Zone(number, ALL_KEYS, ALL_KEYS, instrument)]))
                    return
                changed = []
                for index, zone in enumerate(zones):
                    if index in indexes:
                        settings = dataclasses.replace(zone.instrument, wave=played)
                        zone = dataclasses.replace(zone, instrument=_instrument(add.tunes, played, file, settings))
                    changed.append(zone)
                notes.extend(_set(archive, program, number, changed))

            description = f"Add {file.name} to program {number} of {_bank_name(bank_index, item)}"
            result = _edit(session, description, change)
            platform = platform_name(archive)
        return self._reported(result if "error" in result else {**result, "notes": add.notes(platform) + notes})

    def import_kit(self, session_id: str, bank_index: Any, number: Any, revision: Any, start_key: Any,
                   paths: Any = None, window: Window | None = None) -> dict[str, Any] | None:
        """Add audio files the user picks as single key regions on consecutive keys, as one edit.

        The files go by name from start_key up. Each region's root key is its key. Each file
        then plays at its own pitch.

        Args:
            number: The program the regions go to, None for a new one at the lowest free number.
            revision: The editRevision the page's details are of.
            start_key: The key of the first file.
            paths: Dropped files' paths. None asks for the files.

        Returns:
            BankProgramsAdded with the program's number, None if the dialog was cancelled.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            refused = _refused(session, bank_index, revision)
            if refused is not None:
                return refused
            if number is not None:
                _check_program_number(number)
            if not is_int(start_key) or start_key not in ALL_KEYS:
                raise SessionError(f"bad start key {start_key!r}")
            add = _adder(session.archive, _bank_of(session, bank_index))
        picked = _pick(session, window, paths, multiple=True)
        if not isinstance(picked, list):
            return picked
        keys = range(start_key, start_key + len(picked))
        if keys.stop > MAX_VALUE + 1:
            count = len(picked)
            return {"error": f"Keys end at {MAX_VALUE}, so {count} files can't start at key {start_key}."}
        failed = add.encode(picked, list(keys))
        if failed is not None:
            return failed
        with session.lock:
            refused = _refused(session, bank_index, revision, again="the files")
            if refused is not None:
                return refused
            archive = session.archive
            item = _bank_of(session, bank_index)
            name = _bank_name(bank_index, item)
            if number is None:
                free = _free_numbers(archive, item, 1)
                if not free:
                    return {"error": "No program numbers available. Remove a program before adding another."}
                (number,) = free
                description = f"Add program {number} to {name}"
            else:
                description = (f"Add {picked[0].name} to program {number} of {name}" if len(picked) == 1
                               else f"Add {len(picked)} waves to program {number} of {name}")
            program = archive.banks[bank_index].programs[number]
            zones = program.zones
            taken = next((key for key in keys if any(key in zone.keys for zone in zones)), None)
            if taken is not None:
                return {"error": f"Program {number} already plays key {taken}."}
            notes: list[str] = []

            def change() -> None:
                added = [Zone(number, range(key, key + 1), ALL_KEYS, Instrument(add(file), original_key=key))
                         for key, file in zip(keys, picked, strict=True)]
                notes.extend(_set(archive, program, number, [*program.zones, *added]))

            result = _edit(session, description, change)
            platform = platform_name(archive)
        return self._reported(_added(result, [number], add.notes(platform) + notes))

    def import_programs(self, session_id: str, bank_index: Any, revision: Any, paths: Any = None, at: Any = None,
                        window: Window | None = None) -> dict[str, Any] | None:
        """Add audio files the user picks as new programs playing on all keys, as one edit.

        They take numbers in the files' name order. A root key the file names is kept, else
        it's 60.

        Args:
            revision: The editRevision the page's details are of.
            paths: Dropped files' paths. None asks for the files.
            at: The first program number, the rest follow it. None takes the lowest free numbers.

        Returns:
            BankProgramsAdded with the new programs' numbers, None if the dialog was cancelled.
        """
        if at is not None:
            _check_program_number(at)
        session = self._sessions.get(session_id)
        with session.lock:
            refused = _refused(session, bank_index, revision)
            if refused is not None:
                return refused
            add = _adder(session.archive, _bank_of(session, bank_index))
        picked = _pick(session, window, paths, multiple=True)
        if not isinstance(picked, list):
            return picked
        failed = add.encode(picked)
        if failed is not None:
            return failed
        with session.lock:
            refused = _refused(session, bank_index, revision, again="the files")
            if refused is not None:
                return refused
            archive = session.archive
            item = _bank_of(session, bank_index)
            if at is None:
                numbers = _free_numbers(archive, item, len(picked))
                if len(numbers) < len(picked):
                    left = len(numbers)
                    return {"error": f"The bank has {left or 'no'} free program number{'' if left == 1 else 's'} "
                                     f"left for {len(picked)} files."}
            else:
                found = _numbers(archive, item, at, [None] * len(picked))
                if isinstance(found, str):
                    return {"error": found}
                numbers = found
            programs = archive.banks[bank_index].programs

            def change() -> None:
                for number, file in zip(numbers, picked, strict=True):
                    instrument = _instrument(add.tunes, add(file), file, DEFAULT_ROOT_KEY)
                    _set(archive, programs[number], number, [Zone(number, ALL_KEYS, ALL_KEYS, instrument)])

            name = _bank_name(bank_index, item)
            description = (f"Add program {numbers[0]} to {name}" if len(numbers) == 1
                           else f"Add {len(numbers)} programs to {name}")
            result = _edit(session, description, change)
            platform = platform_name(archive)
        return self._reported(_added(result, numbers, add.notes(platform)))

    def _reported(self, result: dict[str, Any]) -> dict[str, Any]:
        """Tell on_edit about a changed archive and return the edit's result."""
        if result.get("changed") and self._on_edit is not None:
            self._on_edit()
        return result


def _choices(archive: Archive, bank: model_items.Bank) -> list[dict[str, Any]]:
    """Build the BankWaveChoice list of a bank. Call with the session's lock held.

    Waves the bank numbers outside the listed wave archives come last. The choices then hold
    every wave of BankDetails.waves.
    """
    model = archive.model
    numbers = _wave_archive_numbers(model)
    try:
        waves = sources.instruments_of(model, bank).bank.waves
    except EXPECTED:
        return []
    except Exception:
        logger.exception("couldn't read the instruments of %s", model_items.describe(bank))
        return []
    synthesized: list[int] = []
    located: dict[tuple[int, int], int] = {}
    for number in range(len(waves)):
        if isinstance(waves, NitroWaves) and waves.psg_data(number) is not None:
            synthesized.append(number)
            continue
        try:
            wave_archive, index = sources.stored_wave(model, waves, number, bank)
        except (*EXPECTED, IndexError):
            continue
        located.setdefault((id(wave_archive), index), number)
    own = not capabilities_of(model).wave_archive_items
    listed: list[dict[str, Any]] = []
    numbered: set[int] = set()
    for wave_archive in _playable(model, bank):
        described = _wave_archive(wave_archive, numbers, own=own)
        for index, facts in enumerate(_headers(model, wave_archive, located)):
            number = located.get((id(wave_archive), index))
            if number is not None:
                numbered.add(number)
            listed.append({"number": number, "kind": "wave", "duty": None, "waveArchive": described, "index": index,
                           **facts})
    unlisted = [number for number in located.values() if number not in numbered]
    for number in sorted(unlisted) + synthesized:
        # A BankWave has a BankWaveChoice's fields
        listed.append(_wave(model, bank, waves, number, numbers))
    return listed


def _headers(model: Any, wave_archive: Any, located: dict[tuple[int, int], int]) -> list[dict[str, Any]]:
    """Return the format facts of each wave of a wave archive.

    An archive whose waves can't be read lists only the waves the bank numbers in it. Their
    error says why.
    """
    nothing = {"sampleRate": None, "sampleCount": None, "channels": None, "loops": None}
    try:
        stored = stored_waves(model, wave_archive)
    except (*EXPECTED, IndexError) as error:
        indexes = [index for (archive_id, index) in located if archive_id == id(wave_archive)]
        count = max(indexes, default=-1) + 1
        return [{**nothing, "error": _message(error)}] * count
    facts = []
    for index, wave in enumerate(stored.waves):
        try:
            header = (stored.headers[index] if stored.headers is not None
                      else wave_header(model.family, model.platform, wave, whole=stored.whole))
        except (*EXPECTED, IndexError) as error:
            facts.append({**nothing, "error": _message(error)})
            continue
        facts.append({"sampleRate": header.sample_rate, "sampleCount": header.sample_count,
                      "channels": header.channel_count, "loops": header.loop is not None, "error": None})
    return facts


def _playable(model: Any, bank: model_items.Bank) -> list[Any]:
    """Return the wave archives a bank numbers waves of, like banks_view's _wave_archives_of.

    3DS, Wii U and Switch banks add the archives that groups holding the bank file hold.
    """
    capabilities = capabilities_of(model)
    if capabilities.bank_wave_archive_slots or capabilities.wave_systems:
        return [each for each in bank.wave_archives if each is not None]
    file = bank.file
    if file is None:
        return []
    if not capabilities.wave_archive_items:
        return [] if file.wave_archive is None else [file.wave_archive]
    numbers = _wave_archive_numbers(model)
    try:
        indexes = set(wave_archives_named_by(file))
    except EXPECTED:
        indexes = set()
    indexes.update(numbers[id(each)] for each in bank.wave_archives if id(each) in numbers)
    for group in model.groups:
        files = [each.file for each in group.items]
        if any(each is file for each in files):
            indexes.update(numbers[id(each)] for each in files if id(each) in numbers)
    count = len(model.wave_archives)
    return [model.wave_archives[index] for index in sorted(indexes) if index < count]


def _numbered(archive: Archive, bank: model_items.Bank, pick: Any) -> Callable[[], int]:
    """Check a BankWavePick and return what numbers its wave for the bank within the edit.

    Raises:
        SessionError: If the pick is malformed or names no wave archive.
    """
    if not isinstance(pick, dict):
        raise SessionError(f"bad wave {pick!r}")
    if "number" in pick:
        number = pick["number"]
        if not is_int(number) or number < 0:
            raise SessionError(f"bad wave {number!r}")
        return lambda: number
    index, chosen = pick.get("index"), pick.get("waveArchive")
    if not is_int(index) or index < 0:
        raise SessionError(f"bad wave index {index!r}")
    model = archive.model
    if chosen is None:
        file = bank.file
        wave_archive = file.wave_archive if file is not None else None
        if wave_archive is None:
            raise SessionError("the bank's file has no wave archive of its own")
    elif is_int(chosen) and 0 <= chosen < len(model.wave_archives):
        wave_archive = model.wave_archives[chosen]
    else:
        raise SessionError(f"bad wave archive {chosen!r}")
    capabilities = capabilities_of(model)
    file = bank.file
    own = capabilities.wave_archive_items or file is None or wave_archive is file.wave_archive
    slotted = any(each is wave_archive for each in bank.wave_archives)
    slots_full = capabilities.bank_wave_archive_slots and not slotted and len(bank_slots(bank)) >= WAVE_ARC_SLOTS

    def numbered() -> int:
        if not own:
            raise Refused(f"{platform_name(model)} banks play only the waves of their own wave archive.")
        if slots_full:
            raise Refused(f"{platform_name(model)} banks play from at most {WAVE_ARC_SLOTS} wave archives, "
                          "and this bank has that many already.")
        if index >= wave_contents.wave_count(model, wave_archive):
            name = _wave_archive(wave_archive, _wave_archive_numbers(model))["name"]
            raise Refused(f"{name} has no wave {index}.")
        return bank_edits.instrument_wave(model, bank, wave_archive, index)

    return numbered


class _Adder:
    """Encodes files for the bank's wave archive without the lock, then adds and numbers them in the edit.

    Make it with the session's lock held, call encode() without it and call it for each file in the edit. The
    archive must stay at the revision it was made at. The wave archive is the one wave_archive_for() picks.
    Without one a new one is added like Programs.add() does. JAudio banks get records of their wave system.
    What encoding changed is kept for the result's notes.
    """

    def __init__(self, archive: Archive, bank: model_items.Bank) -> None:
        model = archive.model
        self._model = model
        self._bank = bank
        self._jaudio = capabilities_of(model).wave_systems
        self._wave_archive: Any = bank_edits.wave_archive_for(model, bank)
        self._version = None
        if self._wave_archive is not None and not self._jaudio:
            self._version = wave_version(model, self._wave_archive)
        self._target = model.target
        # Whether regions keep a tune. Without one a file's fine tune goes into its wave's sample rate.
        self.tunes = bank_stores(model, bank)["tune"]
        contents = bank.file.peek_contents() if bank.file is not None and not bank.file.is_empty else None
        # The oldest beta Wii banks store mono waves only
        self._mono = isinstance(contents, Rbnk) and not beta.WAVE_CHANNELS.available_in(contents.version)
        self._encoded: dict[int, bytes | EncodedWave] = {}
        self.changes: dict[str, AudioChanges] = {}

    def encode(self, files: list[_Picked], root_keys: list[int | None] | None = None) -> dict[str, Any] | None:
        """Encode files without the lock. Return the error of one that can't be, None if all can.

        Args:
            root_keys: The key each file's wave plays at its own pitch, else the file's or 60. JAudio
                waves keep it.
        """
        for file, root_key in zip(files, root_keys or [None] * len(files), strict=True):
            try:
                self._encoded[id(file)] = self._encoding(file, root_key)
            except EXPECTED as error:
                return {"error": f"{file.name} couldn't be imported: {error_sentence(error)}"}
        return None

    def _encoding(self, file: _Picked, root_key: int | None) -> bytes | EncodedWave:
        read, family, platform = file.read, self._target.family, self._target.platform
        if self._jaudio:
            base_key = next(each for each in (root_key, file.root_key, DEFAULT_ROOT_KEY) if each is not None)
            return jaudio_waves.encode_wave(family, read.audio, base_key=base_key)
        if read.family is family and read.platform is platform:
            return read.data
        audio = read.audio
        if file.tune is not None and not self.tunes and root_key in (None, file.root_key):
            audio = Audio(audio.channels, round(audio.sample_rate * file.tune), audio.loop)
        if self._mono and audio.channel_count > 1:
            audio = Audio([pcm.mix_down(audio.channels)], audio.sample_rate, audio.loop)
        wave = encode_file(audio, FileKind.WAVE, self._target, version=self._version, quality=Quality.CONSOLE)
        changes = encoding_changes(family, platform, audio, wave)
        if audio.channel_count < read.audio.channel_count:
            changes = dataclasses.replace(changes, mixed_down=True)
        if changes:
            self.changes[file.name] = changes
        return wave

    def __call__(self, file: _Picked) -> int:
        """Add an encoded file's wave in the edit and return the bank's number for it."""
        if self._wave_archive is None:
            self._wave_archive = new_wave_archive(self._model)
        return bank_edits.add_bank_wave(self._model, self._bank, self._wave_archive, self._encoded[id(file)])

    def notes(self, platform: str) -> list[str]:
        """Say what encoding changed about the files, for a bank of a console like DS."""
        mixed = [name for name, changes in self.changes.items() if changes.mixed_down]
        resampled = [name for name, changes in self.changes.items() if changes.sample_rate is not None]
        notes = []
        if mixed:
            text = MONO_BANK if self._mono else MIXED_DOWN
            notes.append(text.format(platform=platform, files=_files(mixed), were=_were(mixed)))
        if resampled:
            notes.append(RESAMPLED.format(platform=platform, files=_files(resampled)))
        return notes


def _adder(archive: Archive, bank: model_items.Bank) -> _Adder:
    return _Adder(archive, bank)


def _files(names: list[str]) -> str:
    """Name files for a note, like "kick.wav and snare.wav", or count them past three."""
    if len(names) > 3:
        return f"{len(names)} files"
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def _were(names: list[str]) -> str:
    return "was" if len(names) == 1 else "were"


def _instrument(tunes: bool, wave: int, file: _Picked, base: Instrument | int) -> Instrument:
    """Return an instrument playing a wave at a file's root key and tune.

    Args:
        tunes: Whether the bank keeps a tune. _Adder put the tune into the wave's sample rate if not.
        base: The instrument whose other settings stay, or the root key of a new one if the
            file names none.
    """
    instrument = base if isinstance(base, Instrument) else Instrument(wave, original_key=base)
    changes: dict[str, Any] = {"wave": wave}
    if file.root_key is not None:
        changes["original_key"] = file.root_key
        if file.tune is not None and tunes:
            changes["tune"] = file.tune
    return dataclasses.replace(instrument, **changes)


def _set(archive: Archive, program: Any, number: int, zones: list[Zone]) -> list[str]:
    """Replace a program's zones. Refuse ones the bank's file can't store so they play the same.

    Returns:
        Notes on how the file stores them.
    """
    kind = program.kind
    program.set(zones)
    return _check_stored(archive, program, _normalized(zones, number), kind)


def _refused(session: Session, bank_index: Any, revision: Any, again: str | None = None) -> dict[str, Any] | None:
    """Say why the page can't edit the bank now, None if it can. Call with the lock held.

    Args:
        again: What the user picked. The message names it when the archive changed meanwhile.
    """
    archive = session.archive
    if revision != archive.history.revision:
        return {"error": CHANGED if again is None else f"The archive changed meanwhile. Import {again} again."}
    problem = _edit_problem(archive, _bank_of(session, bank_index))
    return None if problem is None else {"error": problem}


def _region_indexes(regions: Any, count: int, number: int, empty: bool = False) -> set[int]:
    """Check the page's region indexes of a program with count regions.

    Args:
        empty: Whether no regions are fine.

    Raises:
        SessionError: If they're malformed or out of range.
    """
    if not isinstance(regions, list) or (not regions and not empty):
        raise SessionError(f"bad regions {regions!r} of program {number}")
    for index in regions:
        if not is_int(index) or not 0 <= index < count:
            raise SessionError(f"program {number} has no region {index!r}")
    return set(regions)


def _free_numbers(archive: Archive, bank: model_items.Bank, count: int) -> list[int]:
    """Return up to count of the lowest program numbers that play nothing and can hold an instrument."""
    played = sources.instruments_of(archive.model, bank).bank.programs
    numbers = bank_edits.program_numbers(bank)
    free = (number for number in numbers if number >= len(played) or played[number] is None)
    return list(islice(free, count))


def _added(result: dict[str, Any], numbers: list[int], notes: list[str]) -> dict[str, Any]:
    """Return an edit's result as BankProgramsAdded."""
    return result if "error" in result else {**result, "numbers": numbers, "notes": notes}


def _pick(session: Session, window: Window | None, paths: Any,
          multiple: bool) -> list[_Picked] | dict[str, Any] | None:
    """Ask for audio files, or take dropped ones, and read them sorted by name. Call without the lock.

    Args:
        paths: Dropped files' paths. None asks for the files.

    Returns:
        The files, an error, or None if the dialog was cancelled.
    """
    if paths is not None:
        dropped = dropped_files(paths, AUDIO_EXTENSIONS, AUDIO_KINDS, multiple)
        if isinstance(dropped, dict):
            return dropped
        chosen = dropped
    else:
        if window is None:
            return {"error": "Waves can't be imported here."}
        opened = window.open_dialog([AUDIO_FILES, WAV_FILES, ALL_FILES], multiple=multiple, directory=session.path.parent)
        if not opened:
            return None
        chosen = [Path(each) for each in opened]
    picked = []
    for path in sorted(chosen, key=lambda path: path.name.lower()):
        read = _read(path)
        if isinstance(read, dict):
            return read
        picked.append(read)
    return picked


def _read(path: Path) -> _Picked | dict[str, Any]:
    """Read an audio file and the root key it names, or return the error."""
    try:
        read = read_audio_file(path)
        read.audio.check()
    except OSError as error:
        return {"error": f"{path.name} can't be read: {_message(error)}."}
    except (PysarCoreError, ValueError) as error:
        return {"error": f"{path.name} couldn't be imported: {error_sentence(error)}"}
    if not read.audio.sample_count:
        return {"error": f"{path.name} contains no audio. Choose another file."}
    key = note_key(path.stem)
    if key is not None or read.sampler is None:
        return _Picked(path.name, read, key)
    cents = read.sampler.fine_tune
    # The recording sounds that many cents above its root key, so it plays that much lower
    return _Picked(path.name, read, read.sampler.root_key, 2 ** (-cents / CENTS_PER_OCTAVE) if cents else None)


def note_key(name: str) -> int | None:
    """Return the key of the note in a file name like kick_C3 or test.A3. None if it has none.

    C-1 is key 0 and C4 is 60. Sharps are # or s, flats b. The last note in the name counts.
    """
    found = None
    for match in NOTE.finditer(name):
        letter, accidental, octave = match.groups()
        key = (int(octave) + 1) * 12 + SEMITONES[letter.lower()] + {"#": 1, "s": 1, "b": -1}.get(accidental or "", 0)
        found = key if key in ALL_KEYS else None
    return found
