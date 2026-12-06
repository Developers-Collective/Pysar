import dataclasses
import logging
import secrets
import threading
from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, Window
from pysar_core.convert.downloadable_sounds import from_dls
from pysar_core.convert.downloadable_sounds.exporting import DRUM_BANK
from pysar_core.convert.midi import PROGRAMS_PER_BANK
from pysar_core.convert.soundfont import from_soundfont
from pysar_core.formats import dls, riff, sf2
from pysar_core.formats.nitro.sbnk import KEY_SPLIT_RANGES
from pysar_core.handles import Archive
from pysar_core.model import bank_edits, sources
from pysar_core.model import items as model_items
from pysar_core.model.bank_edits import PROGRAMS
from pysar_core.pasting.merged_banks import MAX_SDK_VOLUME
from pysar_core.pasting.programs import (
    CopiedPrograms,
    PreparedPrograms,
    ProgramChange,
    ProgramNote,
    ProgramTarget,
    copy_programs,
    prepare_programs,
    programs_of,
    target_of,
)
from pysar_core.sounds.banks import Bank as SharedBank
from pysar_core.sounds.banks import ProgramKind, zones_of

from pysar.ui.common import expose_rpcs, is_int, rpc
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.archive_names import naming_of
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.views.bank_common import EXPECTED, bank_name, bank_of, check_program_number, dropped_files, run_edit
from pysar.ui.views.bank_files import DLS_FILES, INSTRUMENT_EXTENSIONS, INSTRUMENT_FILES, SOUNDFONTS
from pysar.ui.views.banks_view import _edit_problem
from pysar.ui.wording.edits import CHANGED, CLOSED, FILE_GONE
from pysar.ui.wording.errors import details, failed, unreadable
from pysar.ui.wording.words import as_sentence, plural

logger = logging.getLogger(__name__)

# Maximum number of imported preset files cached for each archive.
KEPT_FILES = 3
NO_CLIPBOARD = "No programs copied. Copy a program first."

# Descriptions of instrument settings changed during platform conversion.
NOTES = {
    ProgramChange.VELOCITY_SPLITS: "{platform} banks can't split by velocity. The loudest region plays at every "
    "velocity in {programs}.",
    ProgramChange.HOLDS: "{platform} envelopes have no hold. A slower decay replaces it in {programs}.",
    ProgramChange.ALTERNATE_ASSIGNMENTS: "{platform} banks have no alternate assign groups. They're left out in "
    "{programs}.",
    ProgramChange.IGNORED_RELEASES: "{platform} notes that ignore note-off end without their release in {programs}.",
    ProgramChange.PSG_VOLUMES: "PSG regions play at full volume in {programs}.",
    ProgramChange.PSG_TUNES: "PSG regions are tuned to whole semitones in {programs}.",
    ProgramChange.MIXED_WAVES: "{platform} waves are mono, so stereo waves were mixed down.",
    ProgramChange.LOWER_RATES: "Sample rates reduced to fit {platform} loop limits.",
    ProgramChange.OTHER_RATES: "Sample rates adjusted for {platform} hardware.",
    ProgramChange.REGION_VOLUMES: "{platform} banks have no region volumes. The waves are scaled instead in "
    "{programs}.",
    ProgramChange.TUNES: "{platform} banks have no tunes. Root keys and sample rates make up for them in {programs}.",
    ProgramChange.DRUM_SETS: "{platform} key splits hold at most {count} regions. A drum set plays them instead in "
    "{programs}.",
    ProgramChange.OSCILLATORS: "{platform} banks don't store JAudio oscillators. The closest envelope plays instead "
    "in {programs}.",
    ProgramChange.LEVELS: "Volumes changed in {programs} to play as loud as in the source game.",
    ProgramChange.FILTERED_WAVES: "JAudio softens high frequencies as it plays waves. "
    "The waves were filtered to match.",
    ProgramChange.CAPPED_VOLUMES: "{platform} banks store volumes up to {volume}. Louder regions are capped in "
    "{programs}.",
    ProgramChange.SURROUND_PAN: "{platform} banks don't store surround pan. It's left out in {programs}.",
    ProgramChange.INTERPOLATION: "{platform} banks don't store interpolation. It's left out in {programs}.",
    ProgramChange.MELODIC_PANS: "JAudio banks store a pan only for drum keys. Other regions are centered in "
    "{programs}.",
    ProgramChange.SHARED_ENVELOPES: "JAudio instruments play one envelope on all their regions. The first "
    "region's plays in {programs}.",
    ProgramChange.DRUM_ENVELOPES: "JAudio drum keys keep one pan and only the release of an envelope. They "
    "play their first region's in {programs}.",
    ProgramChange.PLAYED_TO_THE_END: "JAudio regions stop at note-off. Regions that played to the end don't in "
    "{programs}.",
}


@dataclasses.dataclass(frozen=True)
class _Clipboard:
    """Copied instrument programs and their source bank and platform."""

    programs: CopiedPrograms

    # The bank and its game, like "BANK_SE of New Super Mario Bros. Wii".
    source: str
    platform: str

    def page(self) -> dict[str, Any]:
        """Return the copied program numbers and source information."""
        return {
            "programs": [number for number, _ in self.programs.programs],
            "source": self.source,
            "platform": self.platform,
        }


@dataclasses.dataclass(frozen=True)
class _File:
    """Imported presets and their program numbers in a DLS or SoundFont bank."""

    name: str
    presets: list[dict[str, Any]]
    numbers: list[int]
    bank: SharedBank


class BankPrograms:
    """Manage copied bank programs and imported instrument presets.

    The program clipboard is shared by all windows. Imported preset files
    belong to their archive session and are released when the session closes.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit
        self._lock = threading.Lock()
        self._clipboard: _Clipboard | None = None

        # Cached preset files by session ID and file token. Each session keeps
        # at most KEPT_FILES entries in insertion order.
        self._files: dict[str, OrderedDict[str, _File]] = {}

    def expose(self, window: Window) -> None:
        """Register the clipboard and preset import calls on a window's page.

        File dialogs open in the window that made the call.
        """
        expose_rpcs(self, window)

    def close_session(self, session_id: str) -> None:
        """Drop the files read for a closed archive. The clipboard stays."""
        with self._lock:
            self._files.pop(session_id, None)

    @rpc("desktop.copyBankPrograms")
    def copy(self, session_id: str, bank_index: Any, programs: Any) -> dict[str, Any]:
        """Copy the selected bank programs to the shared program clipboard.

        Args:
            programs: Numbers of programs that contain instruments.

        Returns:
            The copied program numbers and source information. An unreadable
            program returns an error response instead.
        """
        if not isinstance(programs, list) or not programs:
            raise SessionError(f"bad programs {programs!r}")

        for number in programs:
            check_program_number(number)
        numbers = list(dict.fromkeys(programs))
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = bank_of(session, bank_index)
            try:
                empty = _empty(archive, item, numbers)
                if empty is not None:
                    return {"error": f"Program {empty} plays nothing."}

                copied = copy_programs(archive.model, item, numbers)
            except EXPECTED as error:
                return failed(error)

            source = f"{bank_name(bank_index, item)} of {_archive_name(session)}"
            clipboard = _Clipboard(copied, source, platform_name(archive))
        with self._lock:
            self._clipboard = clipboard
        return clipboard.page()

    @rpc("desktop.getBankClipboard")
    def clipboard(self) -> dict[str, Any] | None:
        """Return copied program details or None if the clipboard is empty."""
        with self._lock:
            clipboard = self._clipboard
        if clipboard is None:
            return None

        return clipboard.page()

    @rpc("desktop.pasteBankPrograms")
    def paste(self, session_id: str, bank_index: Any, revision: Any, at: Any) -> dict[str, Any]:
        """Add the clipboard's programs to a bank as one edit.

        Args:
            revision: The archive revision displayed by the page. Refuse the
                edit if the archive has changed since that revision.
            at: First destination program number. Subsequent programs use
                consecutive numbers. None selects the lowest free numbers.

        Returns:
            The archive edit state, added program numbers and conversion
            notes. A failed paste returns an error response.
        """
        with self._lock:
            clipboard = self._clipboard
        if clipboard is None:
            return {"error": NO_CLIPBOARD}

        count = len(clipboard.programs.programs)

        def description(numbers: list[int], bank: str) -> str:
            if count == 1:
                return f"Paste program {numbers[0]} into {bank}"

            return f"Paste {count} programs into {bank}"

        again = "Paste the program again." if count == 1 else "Paste the programs again."
        return self._add(session_id, bank_index, revision, at, clipboard.programs, description, again)

    @rpc("desktop.readInstrumentFile", pass_window=True)
    def read_file(self, session_id: str, paths: Any = None, window: Window | None = None) -> dict[str, Any] | None:
        """Read and cache the presets from a selected DLS file or SoundFont.

        The file stays readable under the result's token until the archive
        closes or KEPT_FILES newer files replace it.

        Args:
            paths: A dropped file's path in a list. None asks for the file.

        Returns:
            The file token, file name and available presets. Return None if
            the user cancels the dialog or an error response if reading fails.
        """
        session = self._sessions.get(session_id)
        if paths is not None:
            dropped = dropped_files(paths, INSTRUMENT_EXTENSIONS, "a DLS file or SoundFont", multiple=False)
            if isinstance(dropped, dict):
                return dropped

            (path,) = dropped
        else:
            if window is None:
                return {"error": "Instruments can't be imported here."}

            chosen = window.open_dialog(
                [INSTRUMENT_FILES, DLS_FILES, SOUNDFONTS, ALL_FILES], directory=session.path.parent
            )
            if not chosen:
                return None

            path = Path(chosen[0])
        read = _read(path)
        if isinstance(read, dict):
            return read

        token = secrets.token_urlsafe(12)
        with self._lock:
            # Sessions.close() sets closed before close_session() runs.
            if session.closed:
                return {"error": CLOSED}

            kept = self._files.setdefault(session_id, OrderedDict())
            kept[token] = read
            while len(kept) > KEPT_FILES:
                kept.popitem(last=False)
        return {"token": token, "file": read.name, "presets": [dict(each) for each in read.presets]}

    @rpc("desktop.importInstrumentPreset")
    def import_preset(
        self, session_id: str, bank_index: Any, revision: Any, token: Any, preset: Any, at: Any
    ) -> dict[str, Any]:
        """Import a preset from a cached instrument file as a new program.

        The addition is one undoable edit.

        Args:
            revision: The archive revision displayed by the page.
            token: The file token returned by read_file().
            preset: The preset's index in the returned preset list.
            at: Destination program number. None selects the lowest free one.

        Returns:
            The archive edit state, added program number and conversion
            notes. A failed import returns an error response.
        """
        if not isinstance(token, str):
            raise SessionError(f"bad token {token!r}")

        with self._lock:
            read = self._files.get(session_id, {}).get(token)
        if read is None:
            return {"error": FILE_GONE}

        if not is_int(preset) or not 0 <= preset < len(read.presets):
            raise SessionError(f"{read.name} has no preset {preset!r}")

        found = read.presets[preset]
        label = found["name"] or f"preset {found['bank']}:{found['program']}"

        def description(numbers: list[int], bank: str) -> str:
            return f"Import {label} into {bank}"

        programs = programs_of(read.bank, [read.numbers[preset]])
        return self._add(session_id, bank_index, revision, at, programs, description, f"Import {label} again.")

    def _add(
        self,
        session_id: str,
        bank_index: Any,
        revision: Any,
        at: Any,
        added: CopiedPrograms,
        description: Callable[[list[int], str], str],
        again: str,
    ) -> dict[str, Any]:
        """Add programs to a bank as one edit.

        Encode the programs' waves outside the session lock. Apply the result
        only if the archive still has the requested revision.

        description receives the new numbers and bank name. again is shown
        if the archive changes during encoding, like "Paste the program again."
        Return edit state with added numbers and notes, or an error response.
        """
        if at is not None:
            check_program_number(at)
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            if revision != archive.history.revision:
                return {"error": CHANGED}

            item = bank_of(session, bank_index)
            problem = _edit_problem(archive, item)
            if problem is not None:
                return {"error": problem}

            try:
                kinds = []
                for source, _ in added.programs:
                    kind = None
                    if source in added.drum_sets:
                        kind = ProgramKind.DRUM_SET
                    kinds.append(kind)
                numbers = _numbers(archive, item, at, kinds)
                if isinstance(numbers, str):
                    return {"error": numbers}

                target = target_of(archive.model, item, numbers, added)
            except EXPECTED as error:
                return failed(error)

            name = bank_name(bank_index, item)
            console = platform_name(archive)

        # Encoding reads only the copied programs and conversion target. Keep
        # the session lock released so other views remain responsive.
        ready = _ready(added, target, console)
        if isinstance(ready, dict):
            return ready

        with session.lock:
            if session.closed:
                return {"error": CLOSED}

            if session.archive.history.revision != revision:
                return {"error": f"The archive changed meanwhile. {again}"}

            notes: list[ProgramNote] = []
            result = run_edit(
                session, description(numbers, name), lambda: notes.extend(ready.apply(session.archive.model, item))
            )
        if "error" not in result:
            result.update(numbers=numbers, notes=worded(notes, console))
        if result.get("changed") and self._on_edit is not None:
            self._on_edit()
        return result


def _empty(archive: Archive, bank: model_items.Bank, numbers: list[int]) -> int | None:
    """Return the first of the program numbers that plays nothing.

    The result is None if all of them play. Call with the session lock held.
    """
    played = sources.instruments_of(archive.model, bank).bank.programs
    for number in numbers:
        if number >= len(played) or played[number] is None:
            return number

    return None


def _archive_name(session: Session) -> str:
    """Return the archive's game title, or the session title if unknown.

    Call with the session lock held.
    """
    try:
        game = naming_of(session.path, session.archive).game
    except Exception:
        # Missing metadata should not prevent using the archive's filename.
        logger.exception("couldn't name %s", session.path)
        game = None
    return game or session.title


def _numbers(
    archive: Archive, bank: model_items.Bank, at: int | None, kinds: list[ProgramKind | None]
) -> list[int] | str:
    """Select available program numbers for the requested instrument kinds.

    If at is provided, use consecutive numbers starting at that number.
    Otherwise select the lowest free number supporting each program kind.
    Return an error message if the requested numbers are unavailable.

    The caller must hold the session lock.
    """
    played = sources.instruments_of(archive.model, bank).bank.programs
    count = len(kinds)

    def free(number: int) -> bool:
        return number >= len(played) or played[number] is None

    if at is None:
        numbers: list[int] = []
        for kind in kinds:
            for number in bank_edits.program_numbers(bank, kind):
                if free(number) and number not in numbers:
                    numbers.append(number)
                    break

        if len(numbers) == count:
            return numbers

        if count == 1:
            return "No program numbers available. Remove a program before adding another."

        available = "no free program numbers"
        if numbers:
            available = plural(len(numbers), "free program number")

        return f"The bank has {available} left for {plural(count, 'program')}."

    numbers = list(range(at, at + count))
    if numbers[-1] > PROGRAMS[-1]:
        return f"Program numbers end at {PROGRAMS[-1]}, so {count} programs can't start at {at}."

    for number in numbers:
        if not free(number):
            return f"Program {number} already plays something."

    return numbers


def _ready(added: CopiedPrograms, target: ProgramTarget, console: str) -> PreparedPrograms | dict[str, Any]:
    """Adapt and encode programs for the bank, or return the error.

    Call without the session lock.
    """
    try:
        return prepare_programs(added, target)
    except EXPECTED as error:
        return failed(error)
    except Exception as error:
        logger.exception("couldn't encode programs for %s", console)
        return failed(error)


def worded(notes: list[ProgramNote], platform: str) -> list[str]:
    """Format instrument conversion notes for display in the page.

    Args:
        platform: The bank's console as the notes name it, like "DS".
    """
    worded = []
    for note in notes:
        text = NOTES.get(note.change)
        if text is None:
            worded.append(as_sentence(note.detail or note.change.value))
            continue

        programs = ""
        if note.programs:
            programs = _programs(list(note.programs))
        worded.append(text.format(platform=platform, programs=programs, count=KEY_SPLIT_RANGES, volume=MAX_SDK_VOLUME))
    return worded


def _programs(numbers: list[int]) -> str:
    """Name programs for a note, like "program 4" or "programs 4, 5 and 9"."""
    listed = [str(number) for number in dict.fromkeys(numbers)]
    if len(listed) == 1:
        return f"program {listed[0]}"

    return f"programs {', '.join(listed[:-1])} and {listed[-1]}"


def _read(path: Path) -> _File | dict[str, Any]:
    """Read the presets of a DLS file or SoundFont.

    Presets that play nothing are left out. Duplicate bank/program pairs keep
    the first preset to match the importer. A file that can't be read or has
    no playable preset returns an error response for the page.
    """
    try:
        data = path.read_bytes()
        if riff.form_type(data) == b"DLS ":
            imported = from_dls(data)
            headers = []
            for each in dls.read_dls(data).instruments:
                bank_number = each.bank_msb
                if each.drums:
                    bank_number = DRUM_BANK
                headers.append((each.name, bank_number, each.program))
        else:
            imported = from_soundfont(data)
            headers = [(each.name, each.bank, each.preset) for each in sf2.read_sf2(data).presets]
    except EXPECTED as error:
        return {"error": unreadable(error, path.name, "a DLS file or SoundFont"), "details": details(error)}
    except Exception as error:
        logger.exception("couldn't read the presets of %s", path)
        return {"error": unreadable(error, path.name, "a DLS file or SoundFont"), "details": details(error)}

    bank = imported.bank
    found: dict[int, tuple[str, int, int]] = {}
    for name, bank_number, preset in headers:
        found.setdefault(bank_number * PROGRAMS_PER_BANK + preset, (name, bank_number, preset))
    presets, numbers = [], []
    for number, (name, bank_number, preset) in sorted(found.items()):
        program = bank.programs[number] if number < len(bank.programs) else None
        if program is None:
            continue

        presets.append(
            {
                "index": len(presets),
                "name": name.strip(),
                "bank": bank_number,
                "program": preset,
                "regions": len(zones_of(program)),
            }
        )
        numbers.append(number)
    if not presets:
        return {"error": f"No playable presets in {path.name}. Choose another file."}

    return _File(path.name, presets, numbers, bank)
