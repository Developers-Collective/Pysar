import dataclasses
from collections.abc import Callable
from typing import Any

from gui_lib import Window
from pysar_core.codec import pcm
from pysar_core.codec.audio import Audio, AudioChanges
from pysar_core.convert.encoding import encode_file
from pysar_core.formats import FileKind
from pysar_core.formats.nw4r import beta
from pysar_core.formats.nw4r.rbnk import Rbnk
from pysar_core.handles import Archive
from pysar_core.model import bank_edits, jaudio_waves
from pysar_core.model import items as model_items
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.jaudio_waves import EncodedWave
from pysar_core.model.new_files import new_wave_archive
from pysar_core.model.stored_waves import encoding_changes
from pysar_core.model.wave_sound_edits import wave_version
from pysar_core.quality import Quality
from pysar_core.sounds.banks import Instrument, Zone

from pysar.ui.common import SessionCache, expose_rpcs, is_int, rpc
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.views.bank_common import (
    EXPECTED,
    MAX_VALUE,
    bank_name,
    bank_of,
    check_program_number,
    free_numbers,
    run_edit,
)
from pysar.ui.views.bank_details import bank_stores
from pysar.ui.views.bank_programs import _numbers
from pysar.ui.views.bank_regions import normalized, region_indexes
from pysar.ui.views.bank_wave_choices import numbered_pick, wave_choices
from pysar.ui.views.bank_wave_files import (
    ALL_KEYS,
    Picked,
    encoding_notes,
    instrument_for,
    kit_program,
    note_key,
    pick_files,
)
from pysar.ui.views.banks_view import _check_stored, _edit_problem
from pysar.ui.wording.edits import CHANGED
from pysar.ui.wording.errors import failed
from pysar.ui.wording.words import plural

__all__ = ["BankWaves", "note_key"]

# Maximum number of cached bank wave lists across all archive sessions.
KEPT_CHOICES = 8

# Use middle C when an imported file supplies no root key.
DEFAULT_ROOT_KEY = 60


class BankWaves:
    """Manage wave assignments and audio imports for bank instruments.

    The wave choices are cached per bank and archive revision.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit

        # BankWaveChoices by (session ID, bank index), made at one revision.
        self._choices: SessionCache[tuple[str, int], dict[str, Any]] = SessionCache(KEPT_CHOICES)

    def expose(self, window: Window) -> None:
        """Register the bank wave calls on a window's page.

        File dialogs open in the window that made the call.
        """
        expose_rpcs(self, window)

    def close_session(self, session_id: str) -> None:
        """Drop the cached choices of a closed archive."""
        self._choices.drop_session(session_id)

    @rpc("desktop.getBankWaveChoices")
    def choices(self, session_id: str, bank_index: Any) -> dict[str, Any]:
        """Return the bank's available waves and current archive revision."""
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = bank_of(session, bank_index)
            revision = archive.history.revision
            key = (session_id, bank_index)
            kept = self._choices.get(key, revision)
            if kept is not None:
                return kept

            listed = {"editRevision": revision, "waves": wave_choices(archive, item)}

        # Sessions.close() sets closed before close_session() runs. Don't
        # cache for a closed tab.
        if not session.closed:
            self._choices.put(key, listed, revision)

        return listed

    @rpc("desktop.setBankRegionsWave")
    def set_wave(
        self, session_id: str, bank_index: Any, number: Any, revision: Any, regions: Any, wave: Any
    ) -> dict[str, Any]:
        """Assign a wave to the selected regions as one undoable edit.

        All other region settings are retained.

        Args:
            number: The program's number.
            revision: The archive revision displayed by the page. Refuse the
                edit if the archive has changed since that revision.
            regions: Indexes into BankProgram.regions.
            wave: {"number": 2} or {"waveArchive": 1, "index": 3}.
                Add a reference if the bank does not yet reference this wave.

        Returns:
            The edit's changed, dirty and editRevision fields, or an error.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            refused = _refused(session, bank_index, revision)
            if refused is not None:
                return refused

            archive = session.archive
            item = bank_of(session, bank_index)
            check_program_number(number)
            program = archive.banks[bank_index].programs[number]
            indexes = region_indexes(regions, len(program.zones), number)
            numbered = numbered_pick(archive, item, wave)
            notes: list[str] = []

            def change() -> None:
                played = numbered()
                zones = program.zones
                changed = []
                for index, zone in enumerate(zones):
                    if index in indexes:
                        instrument = dataclasses.replace(zone.instrument, wave=played)
                        zone = dataclasses.replace(zone, instrument=instrument)
                    changed.append(zone)

                if changed != zones:
                    notes.extend(_set(archive, program, number, changed))

            description = f"Change the wave of program {number} of {bank_name(bank_index, item)}"
            result = run_edit(session, description, change)
        if "error" not in result:
            result["notes"] = notes

        return self._reported(result)

    @rpc("desktop.importBankWave", pass_window=True)
    def import_wave(
        self,
        session_id: str,
        bank_index: Any,
        number: Any,
        revision: Any,
        regions: Any,
        paths: Any = None,
        window: Window | None = None,
    ) -> dict[str, Any] | None:
        """Import audio and assign its wave as one undoable edit.

        Use the file's root key if present. Otherwise retain each region's key,
        clamped to its key range on formats with region root keys. regions
        indexes BankProgram.regions. Pass [] to fill an empty program on all
        keys. paths is [path] for a drop or None for a dialog. Return edit
        state, an error response or None on cancellation.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            refused = _refused(session, bank_index, revision)
            if refused is not None:
                return refused

            check_program_number(number)
            zones = session.archive.banks[bank_index].programs[number].zones
            indexes = region_indexes(regions, len(zones), number, empty=not zones)
            kept = None
            for index, zone in enumerate(zones):
                if index in indexes:
                    kept = zone.instrument.original_key
                    break

            add = _Adder(session.archive, bank_of(session, bank_index))
        picked = pick_files(session, window, paths, multiple=False)
        if not isinstance(picked, list):
            return picked

        (file,) = picked
        root_key = file.root_key if file.root_key is not None else kept
        failed = add.encode(picked, [root_key])
        if failed is not None:
            return failed

        with session.lock:
            refused = _refused(session, bank_index, revision, again=file.name)
            if refused is not None:
                return refused

            archive = session.archive
            item = bank_of(session, bank_index)
            program = archive.banks[bank_index].programs[number]
            notes: list[str] = []

            def change() -> None:
                zones = program.zones
                played = add(file)
                if not zones:
                    instrument = instrument_for(add.tunes, played, file, DEFAULT_ROOT_KEY)
                    zone = Zone(number, ALL_KEYS, ALL_KEYS, instrument)
                    notes.extend(_set(archive, program, number, [zone]))
                    return

                changed = []
                for index, zone in enumerate(zones):
                    if index in indexes:
                        keys = zone.keys if add.root_keys else None
                        instrument = instrument_for(add.tunes, played, file, zone.instrument, keys)
                        zone = dataclasses.replace(zone, instrument=instrument)
                    changed.append(zone)
                notes.extend(_set(archive, program, number, changed))

            description = f"Add {file.name} to program {number} of {bank_name(bank_index, item)}"
            result = run_edit(session, description, change)
            platform = platform_name(archive)
        if "error" not in result:
            result["notes"] = add.notes(platform) + notes

        return self._reported(result)

    @rpc("desktop.importBankKit", pass_window=True)
    def import_kit(
        self,
        session_id: str,
        bank_index: Any,
        number: Any,
        revision: Any,
        start_key: Any,
        paths: Any = None,
        window: Window | None = None,
    ) -> dict[str, Any] | None:
        """Import audio files as regions assigned to consecutive keys.

        Files are sorted by name and take consecutive keys from start_key up.
        Each region uses its own key as its root key for the original pitch.

        Args:
            number: The program the regions go to. None makes a new program
                at the lowest free number.
            revision: The archive revision displayed by the page.
            start_key: The key of the first file.
            paths: Dropped files' paths. None asks for the files.

        Returns:
            BankProgramsAdded with the program number, or None on cancellation.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            refused = _refused(session, bank_index, revision)
            if refused is not None:
                return refused

            if number is not None:
                check_program_number(number)
            if not is_int(start_key) or start_key not in ALL_KEYS:
                raise SessionError(f"bad start key {start_key!r}")

            add = _Adder(session.archive, bank_of(session, bank_index))
        picked = pick_files(session, window, paths, multiple=True)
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
            target = kit_program(session, bank_index, number, picked, keys)
            if isinstance(target, dict):
                return target

            number, description = target
            program = archive.banks[bank_index].programs[number]
            notes: list[str] = []

            def change() -> None:
                added = []
                for key, file in zip(keys, picked, strict=True):
                    wave = add(file)
                    instrument = Instrument(wave, original_key=key)
                    added.append(Zone(number, range(key, key + 1), ALL_KEYS, instrument))
                zones = [*program.zones, *added]
                notes.extend(_set(archive, program, number, zones))

            result = run_edit(session, description, change)
            platform = platform_name(archive)
        result = _added(result, [number], add.notes(platform) + notes)
        return self._reported(result)

    @rpc("desktop.importBankPrograms", pass_window=True)
    def import_programs(
        self,
        session_id: str,
        bank_index: Any,
        revision: Any,
        paths: Any = None,
        at: Any = None,
        window: Window | None = None,
    ) -> dict[str, Any] | None:
        """Import each selected audio file as a program covering all keys.

        Programs take their numbers in file name order. Each program's root
        key comes from its file and defaults to 60.

        Args:
            revision: The archive revision displayed by the page.
            paths: Dropped files' paths. None asks for the files.
            at: First destination program number. Subsequent programs use
                consecutive numbers. None selects the lowest free numbers.

        Returns:
            The undoable edit's state and new numbers, or None on cancellation.
        """
        if at is not None:
            check_program_number(at)
        session = self._sessions.get(session_id)
        with session.lock:
            refused = _refused(session, bank_index, revision)
            if refused is not None:
                return refused

            add = _Adder(session.archive, bank_of(session, bank_index))
        picked = pick_files(session, window, paths, multiple=True)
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
            item = bank_of(session, bank_index)
            if at is None:
                numbers = free_numbers(archive, item, len(picked))
                if len(numbers) < len(picked):
                    free = "no free program numbers"
                    if numbers:
                        free = plural(len(numbers), "free program number")
                    return {"error": f"The bank has {free} left for {plural(len(picked), 'file')}."}
            else:
                found = _numbers(archive, item, at, [None] * len(picked))
                if isinstance(found, str):
                    return {"error": found}

                numbers = found
            programs = archive.banks[bank_index].programs

            def change() -> None:
                for number, file in zip(numbers, picked, strict=True):
                    wave = add(file)
                    instrument = instrument_for(add.tunes, wave, file, DEFAULT_ROOT_KEY)
                    zone = Zone(number, ALL_KEYS, ALL_KEYS, instrument)
                    _set(archive, programs[number], number, [zone])

            name = bank_name(bank_index, item)
            if len(numbers) == 1:
                description = f"Add program {numbers[0]} to {name}"
            else:
                description = f"Add {len(numbers)} programs to {name}"
            result = run_edit(session, description, change)
            platform = platform_name(archive)
        result = _added(result, numbers, add.notes(platform))
        return self._reported(result)

    def _reported(self, result: dict[str, Any]) -> dict[str, Any]:
        """Notify on_edit of archive changes and return the edit result."""
        if result.get("changed") and self._on_edit is not None:
            self._on_edit()
        return result


class _Adder:
    """Prepared audio imports for a bank and its destination wave archive.

    Create the instance while holding the session lock. Call encode() without
    the lock and then call the instance for each file inside an archive edit.
    The caller must verify that the archive revision has not changed since
    this instance was created.

    The waves go to the wave archive that pysar_core picks for the bank, or
    to a new one when the bank has none. JAudio banks get records in their
    wave system instead. Conversion changes are retained for the result's
    encoding notes.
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

        stores = bank_stores(model, bank)

        # Banks without region tuning adjust the wave's sample rate instead.
        self.tunes = stores["tune"]

        # JAudio waves carry their own root key.
        self.root_keys = stores.get("rootKey", True)
        contents = None
        if bank.file is not None and not bank.file.is_empty:
            contents = bank.file.peek_contents()

        # The oldest beta Wii banks store mono waves only.
        self._mono = isinstance(contents, Rbnk) and not beta.WAVE_CHANNELS.available_in(contents.version)
        self._encoded: dict[int, bytes | EncodedWave] = {}
        self.changes: dict[str, AudioChanges] = {}

    def encode(self, files: list[Picked], root_keys: list[int | None] | None = None) -> dict[str, Any] | None:
        """Encode files for the bank's platform outside the session lock.

        Args:
            root_keys: Per file, the key at which its wave plays at its
                original pitch. None for a file uses the root key the file
                names, or 60. Only JAudio waves store the root key.

        Returns:
            The page's error for the first file that can't be encoded, or
            None when all files were encoded.
        """
        for file, root_key in zip(files, root_keys or [None] * len(files), strict=True):
            try:
                self._encoded[id(file)] = self._encoding(file, root_key)
            except EXPECTED as error:
                return failed(error, f"{file.name} couldn't be imported")

        return None

    def _encoding(self, file: Picked, root_key: int | None) -> bytes | EncodedWave:
        read, family, platform = file.read, self._target.family, self._target.platform
        if self._jaudio:
            if root_key is not None:
                base_key = root_key
            elif file.root_key is not None:
                base_key = file.root_key
            else:
                base_key = DEFAULT_ROOT_KEY

            return jaudio_waves.encode_wave(family, read.audio, base_key=base_key)

        if read.family is family and read.platform is platform:
            return read.data

        audio = read.audio
        if file.tune is not None and not self.tunes and root_key in (None, file.root_key):
            sample_rate = round(audio.sample_rate * file.tune)
            audio = Audio(audio.channels, sample_rate, audio.loop)
        if self._mono and audio.channel_count > 1:
            mono = pcm.mix_down(audio.channels)
            audio = Audio([mono], audio.sample_rate, audio.loop)
        wave = encode_file(audio, FileKind.WAVE, self._target, version=self._version, quality=Quality.CONSOLE)
        changes = encoding_changes(family, platform, audio, wave)
        if audio.channel_count < read.audio.channel_count:
            changes = dataclasses.replace(changes, mixed_down=True)
        if changes:
            self.changes[file.name] = changes
        return wave

    def __call__(self, file: Picked) -> int:
        """Add an encoded wave and return its bank-local wave number."""
        if self._wave_archive is None:
            self._wave_archive = new_wave_archive(self._model)
        return bank_edits.add_bank_wave(self._model, self._bank, self._wave_archive, self._encoded[id(file)])

    def notes(self, platform: str) -> list[str]:
        """Return sentences on what encoding changed about the files.

        platform is the bank's console as the sentences name it, like "DS".
        """
        return encoding_notes(self.changes, self._mono, platform)


def _set(archive: Archive, program: Any, number: int, zones: list[Zone]) -> list[str]:
    """Replace a program's zones and check their key and velocity coverage.

    Raise Refused if encoding leaves a requested key or velocity unplayed.

    Returns:
        Notes on how the file stores the regions.
    """
    kind = program.kind
    program.set(zones)
    wanted = normalized(zones, number)
    return _check_stored(archive, program, wanted, kind)


def _refused(session: Session, bank_index: Any, revision: Any, again: str | None = None) -> dict[str, Any] | None:
    """Return an error response if the bank cannot accept the requested edit.

    Return None if editing is allowed. The caller must hold the session lock.

    Args:
        again: What the user picked, like "the files". Pass it after a file
            dialog so the message for a changed archive says to import
            that again.
    """
    archive = session.archive
    if revision != archive.history.revision:
        message = CHANGED
        if again is not None:
            message = f"The archive changed meanwhile. Import {again} again."

        return {"error": message}

    bank = bank_of(session, bank_index)
    problem = _edit_problem(archive, bank)
    if problem is not None:
        return {"error": problem}

    return None


def _added(result: dict[str, Any], numbers: list[int], notes: list[str]) -> dict[str, Any]:
    """Return an edit's result as BankProgramsAdded."""
    if "error" not in result:
        result.update(numbers=numbers, notes=notes)

    return result
