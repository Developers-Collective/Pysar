"""Host side of copying bank programs and importing single presets (web/shared/banks.ts).

BankPrograms keeps the app-wide program clipboard (BankClipboard) and the DLS files and
SoundFonts read for a preset import (InstrumentFile). The calls:

- desktop.copyBankPrograms puts programs of a bank on the clipboard. Every window shares it.
  It holds each program's zones, the decoded audio of every wave they play and each wave's own
  file. A paste works after the source archive closed. Read-only archives copy too.
- desktop.getBankClipboard tells what the clipboard holds.
- desktop.pasteBankPrograms adds the clipboard's programs to a bank as one edit, at numbers
  from at up or at the lowest free ones.
- desktop.readInstrumentFile reads the presets of a DLS file or SoundFont the user picks or
  drops. They stay under a token for the archive until it closes, the last KEPT_FILES of them.
- desktop.importInstrumentPreset adds one preset as a program like a paste.

Adding programs is pysar_core's pasting.programs: target_of() under the archive's lock,
prepare_programs() outside it because encoding takes a while, then apply() in the edit. It's
refused if the archive changed meanwhile. A wave the bank's platform stores as it is keeps its
own file, and one the bank's wave archives hold already plays from there.

Settings a platform's banks can't store are adapted and the result's notes say how
(ProgramNote, worded by NOTES):

- DS banks get what pysar_core's nitro_banks.new_bank() makes of the programs. The region at
  velocity 127 plays at every velocity. Volumes scale the waves and tunes move the root key and
  the sample rate. Holds become a slower decay. Waves are mixed down to mono and resampled to
  fit hardware timers and loop limits. Key splits of more than eight regions become drum sets.
- Wii banks don't store surround pan and interpolation. Old RBNK versions also lose velocity
  splits and some settings (nw4r's playable_programs()).
- NintendoWare banks store volumes up to 255. Only JAudio banks store oscillators.
- JAudio banks store a pan only for drum keys, one envelope per instrument and a release per
  drum key (pysar_core's sounds/jaudio_programs.py).
"""

import dataclasses
import logging
import secrets
import threading
from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, Window, calling_window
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
from pysar_core.sounds.banks import ProgramKind, zones_of
from pysar_core.sounds.banks import Bank as SharedBank

from pysar.ui.archives.archive_names import naming_of
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.common import is_int
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.views.banks_view import (DLS_FILES, EXPECTED, INSTRUMENT_EXTENSIONS, INSTRUMENT_FILES, SOUNDFONTS,
                                       _bank_name, _bank_of, _capitalized, _check_program_number, _edit,
                                       _edit_problem, _message, _sentence, dropped_files)
from pysar.ui.views.view_edits import CHANGED, CLOSED

logger = logging.getLogger(__name__)

# Files read for a preset import kept per archive, most recent last
KEPT_FILES = 3
NO_CLIPBOARD = "No programs copied. Copy a program first."

# Notes by what pysar_core says the bank stores differently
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
    ProgramChange.FILTERED_WAVES: "JAudio softens high frequencies as it plays waves. The waves were filtered to match.",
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
    programs: CopiedPrograms
    # Like BANK_SE of New Super Mario Bros. Wii
    source: str
    platform: str

    def page(self) -> dict[str, Any]:
        """Return the BankClipboard."""
        return {"programs": [number for number, _ in self.programs.programs], "source": self.source,
                "platform": self.platform}


@dataclasses.dataclass(frozen=True)
class _File:
    """A DLS file or SoundFont read for a preset import."""
    name: str
    # InstrumentPreset entries
    presets: list[dict[str, Any]]
    # The imported bank's program number of each preset
    numbers: list[int]
    bank: SharedBank

    def programs(self, preset: int) -> CopiedPrograms:
        """Return a preset as one program to add."""
        return programs_of(self.bank, [self.numbers[preset]])


class BankPrograms:
    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        # Called after an edit changes an archive. The page then shows it's unsaved.
        self._on_edit = on_edit
        self._lock = threading.Lock()
        self._clipboard: _Clipboard | None = None
        self._files: dict[str, OrderedDict[str, _File]] = {}

    def expose(self, window: Window) -> None:
        """Register the program clipboard and preset import calls on a window's page.

        File dialogs open in the calling window.
        """
        expose = window.content.expose
        expose("desktop.copyBankPrograms", lambda args: self.copy(*args))
        expose("desktop.getBankClipboard", lambda args: self.clipboard())
        expose("desktop.pasteBankPrograms", lambda args: self.paste(*args))
        expose("desktop.readInstrumentFile", lambda args: self.read_file(*args, window=calling_window() or window))
        expose("desktop.importInstrumentPreset", lambda args: self.import_preset(*args))

    def close_session(self, session_id: str) -> None:
        """Drop the files read for a closed archive. The clipboard stays."""
        with self._lock:
            self._files.pop(session_id, None)

    def copy(self, session_id: str, bank_index: Any, programs: Any) -> dict[str, Any]:
        """Put programs of a bank on the clipboard for every window.

        Args:
            programs: Program numbers that play something.

        Returns:
            The BankClipboard, or an error if a program can't be read.
        """
        if not isinstance(programs, list) or not programs:
            raise SessionError(f"bad programs {programs!r}")
        for number in programs:
            _check_program_number(number)
        numbers = list(dict.fromkeys(programs))
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = _bank_of(session, bank_index)
            try:
                empty = _empty(archive, item, numbers)
                if empty is not None:
                    return {"error": f"Program {empty} plays nothing."}
                copied = copy_programs(archive.model, item, numbers)
            except EXPECTED as error:
                return {"error": _sentence(error)}
            source = f"{_bank_name(bank_index, item)} of {_archive_name(session)}"
            clipboard = _Clipboard(copied, source, platform_name(archive))
        with self._lock:
            self._clipboard = clipboard
        return clipboard.page()

    def clipboard(self) -> dict[str, Any] | None:
        """Return the BankClipboard, None if nothing was copied."""
        with self._lock:
            clipboard = self._clipboard
        return None if clipboard is None else clipboard.page()

    def paste(self, session_id: str, bank_index: Any, revision: Any, at: Any) -> dict[str, Any]:
        """Add the clipboard's programs to a bank as one edit.

        Args:
            revision: The editRevision the page's details are of. The edit is refused if the
                archive changed since.
            at: The first program number, the rest follow it. None takes the lowest free numbers.

        Returns:
            BankProgramsAdded.
        """
        with self._lock:
            clipboard = self._clipboard
        if clipboard is None:
            return {"error": NO_CLIPBOARD}
        count = len(clipboard.programs.programs)

        def description(numbers: list[int], bank: str) -> str:
            return f"Paste program {numbers[0]} into {bank}" if count == 1 else f"Paste {count} programs into {bank}"

        again = "Paste the program again." if count == 1 else "Paste the programs again."
        return self._add(session_id, bank_index, revision, at, clipboard.programs, description, again)

    def read_file(self, session_id: str, paths: Any = None, window: Window | None = None) -> dict[str, Any] | None:
        """Read the presets of a DLS file or SoundFont the user picks.

        Args:
            paths: A dropped file's path in a list. None asks for the file.

        Returns:
            InstrumentFile, None if the dialog was cancelled.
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
            chosen = window.open_dialog([INSTRUMENT_FILES, DLS_FILES, SOUNDFONTS, ALL_FILES],
                                        directory=session.path.parent)
            if not chosen:
                return None
            path = Path(chosen[0])
        read = _read(path)
        if isinstance(read, dict):
            return read
        token = secrets.token_urlsafe(12)
        with self._lock:
            # Sessions.close() sets closed before close_session() runs
            if session.closed:
                return {"error": CLOSED}
            kept = self._files.setdefault(session_id, OrderedDict())
            kept[token] = read
            while len(kept) > KEPT_FILES:
                kept.popitem(last=False)
        return {"token": token, "file": read.name, "presets": [dict(each) for each in read.presets]}

    def import_preset(self, session_id: str, bank_index: Any, revision: Any, token: Any, preset: Any,
                      at: Any) -> dict[str, Any]:
        """Add a preset of a file read_file() read as a program, as one edit.

        Args:
            revision: The editRevision the page's details are of.
            token: InstrumentFile.token.
            preset: InstrumentPreset.index.
            at: The program's number. None takes the lowest free one.

        Returns:
            BankProgramsAdded.
        """
        if not isinstance(token, str):
            raise SessionError(f"bad token {token!r}")
        with self._lock:
            read = self._files.get(session_id, {}).get(token)
        if read is None:
            return {"error": "File no longer available. Open it again."}
        if not is_int(preset) or not 0 <= preset < len(read.presets):
            raise SessionError(f"{read.name} has no preset {preset!r}")
        found = read.presets[preset]
        label = found["name"] or f"preset {found['bank']}:{found['program']}"

        def description(numbers: list[int], bank: str) -> str:
            return f"Import {label} into {bank}"

        return self._add(session_id, bank_index, revision, at, read.programs(preset), description,
                         f"Import {label} again.")

    def _add(self, session_id: str, bank_index: Any, revision: Any, at: Any, added: CopiedPrograms,
             description: Callable[[list[int], str], str], again: str) -> dict[str, Any]:
        """Add programs to a bank as one edit. Their waves are encoded outside the lock.

        Args:
            description: Makes the edit's description of the new numbers and the bank's name.
            again: What to do once the archive changed during the encoding.

        Returns:
            BankProgramsAdded.
        """
        if at is not None:
            _check_program_number(at)
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            if revision != archive.history.revision:
                return {"error": CHANGED}
            item = _bank_of(session, bank_index)
            problem = _edit_problem(archive, item)
            if problem is not None:
                return {"error": problem}
            try:
                kinds = [ProgramKind.DRUM_SET if source in added.drum_sets else None for source, _ in added.programs]
                numbers = _numbers(archive, item, at, kinds)
                if isinstance(numbers, str):
                    return {"error": numbers}
                target = target_of(archive.model, item, numbers, added)
            except EXPECTED as error:
                return {"error": _sentence(error)}
            name = _bank_name(bank_index, item)
            console = platform_name(archive)
        # Without the lock so other views keep working. Only the clipboard and the target are read.
        ready = _ready(added, target, console)
        if isinstance(ready, dict):
            return ready
        with session.lock:
            if session.closed:
                return {"error": CLOSED}
            if session.archive.history.revision != revision:
                return {"error": f"The archive changed meanwhile. {again}"}
            notes: list[ProgramNote] = []
            result = _edit(session, description(numbers, name),
                           lambda: notes.extend(ready.apply(session.archive.model, item)))
        if "error" not in result:
            result = {**result, "numbers": numbers, "notes": worded(notes, console)}
        if result.get("changed") and self._on_edit is not None:
            self._on_edit()
        return result


def _empty(archive: Archive, bank: model_items.Bank, numbers: list[int]) -> int | None:
    """Return the first of the program numbers that plays nothing, None if all play. Call with the lock held."""
    played = sources.instruments_of(archive.model, bank).bank.programs
    return next((number for number in numbers if number >= len(played) or played[number] is None), None)


def _archive_name(session: Session) -> str:
    """Return the archive's game, else the opened file's name. Call with the lock held."""
    try:
        game = naming_of(session.path, session.archive).game
    except Exception:
        # Naming reads metadata files near the archive. The file's name does without.
        logger.exception("couldn't name %s", session.path)
        game = None
    return game or session.title


def _numbers(archive: Archive, bank: model_items.Bank, at: int | None,
             kinds: list[ProgramKind | None]) -> list[int] | str:
    """Return the numbers programs of these kinds go to, or why there are none. Call with the lock held.

    Without at, each takes the lowest free number the bank holds its kind at.
    """
    played = sources.instruments_of(archive.model, bank).bank.programs
    count = len(kinds)

    def free(number: int) -> bool:
        return number >= len(played) or played[number] is None

    if at is None:
        numbers: list[int] = []
        for kind in kinds:
            found = (each for each in bank_edits.program_numbers(bank, kind) if free(each) and each not in numbers)
            number = next(found, None)
            if number is not None:
                numbers.append(number)
        if len(numbers) == count:
            return numbers
        if count == 1:
            return "No program numbers available. Remove a program before adding another."
        left = len(numbers)
        return f"The bank has {left or 'no'} free program number{'' if left == 1 else 's'} left for {count} programs."
    numbers = list(range(at, at + count))
    if numbers[-1] > PROGRAMS[-1]:
        return f"Program numbers end at {PROGRAMS[-1]}, so {count} programs can't start at {at}."
    taken = next((number for number in numbers if not free(number)), None)
    if taken is not None:
        return f"Program {taken} already plays something."
    return numbers


def _ready(added: CopiedPrograms, target: ProgramTarget, console: str) -> PreparedPrograms | dict[str, Any]:
    """Adapt and encode programs for the bank, or return the error. Call without the lock."""
    try:
        return prepare_programs(added, target)
    except EXPECTED as error:
        return {"error": _sentence(error)}
    except Exception as error:
        logger.exception("couldn't encode programs for %s", console)
        return {"error": _sentence(error)}


def worded(notes: list[ProgramNote], platform: str) -> list[str]:
    """Word pysar_core's notes on added programs for the page.

    Args:
        platform: The bank's console, like DS.
    """
    worded = []
    for note in notes:
        text = NOTES.get(note.change)
        if text is None:
            worded.append(f"{_capitalized(note.detail or note.change.value)}.")
            continue
        programs = _programs(list(note.programs)) if note.programs else ""
        worded.append(text.format(platform=platform, programs=programs, count=KEY_SPLIT_RANGES, volume=MAX_SDK_VOLUME))
    return worded


def _programs(numbers: list[int]) -> str:
    """Name programs for a note, like "program 4" or "programs 4, 5 and 9"."""
    listed = [str(number) for number in dict.fromkeys(numbers)]
    if len(listed) == 1:
        return f"program {listed[0]}"
    return f"programs {', '.join(listed[:-1])} and {listed[-1]}"


def _read(path: Path) -> _File | dict[str, Any]:
    """Read the presets of a DLS file or SoundFont, or return the InstrumentFile error.

    Presets that play nothing are left out. A program number used twice keeps the first, as
    pysar_core's import does.
    """
    try:
        data = path.read_bytes()
        if riff.form_type(data) == b"DLS ":
            imported = from_dls(data)
            headers = [(each.name, DRUM_BANK if each.drums else each.bank_msb, each.program)
                       for each in dls.read_dls(data).instruments]
        else:
            imported = from_soundfont(data)
            headers = [(each.name, each.bank, each.preset) for each in sf2.read_sf2(data).presets]
    except EXPECTED as error:
        return {"error": f"{path.name} couldn't be read: {_message(error)}"}
    except Exception as error:
        logger.exception("couldn't read the presets of %s", path)
        return {"error": f"{path.name} couldn't be read: {_message(error)}"}
    bank = imported.bank
    found: dict[int, tuple[str, int, int]] = {}
    for name, bank_number, preset in headers:
        found.setdefault(bank_number * PROGRAMS_PER_BANK + preset, (name, bank_number, preset))
    presets, numbers = [], []
    for number, (name, bank_number, preset) in sorted(found.items()):
        program = bank.programs[number] if number < len(bank.programs) else None
        if program is None:
            continue
        presets.append({"index": len(presets), "name": name.strip(), "bank": bank_number, "program": preset,
                        "regions": len(zones_of(program))})
        numbers.append(number)
    if not presets:
        return {"error": f"No playable presets in {path.name}. Choose another file."}
    return _File(path.name, presets, numbers, bank)
