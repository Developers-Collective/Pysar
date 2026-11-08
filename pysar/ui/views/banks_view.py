"""Host side of the Banks view (web/src/views/BanksView.tsx, web/shared/banks.ts).

BanksView exposes the bank list (BankList), one bank's details (BankDetails), export and
instrument import. Lists and details are cached per archive revision. A revision always
means the same state, also after an undo.

Details list each program's regions (key and velocity ranges) and the wave each plays. The
platforms store banks alike (pysar_core's sounds/banks.py) except:

- DS banks store each program's instrument kind: single, drum set, key split, PSG square or
  noise. PSG and noise play no archived wave. There are no velocity splits, holds, tunes or
  volumes, and a region that plays to the end keeps no release (releaseToEnd). Two banks of a
  game may play one file, so an edit of one changes the other (sharesFileWith).
- Wii bank files carry their waves in a wave archive of their own. Banks older than RBNK 1.1
  keep no volumes or tunes, and beta ones no holds or velocity splits either (bank_stores()).
- 3DS and Wii U banks name a wave archive per wave. Like the Wii's, their files don't tell a
  drum set from a key split. Both are key regions and the page tells them apart by shape.
- JAudio banks find waves by id in a wave system whose groups are the .aw files. Table
  envelopes are shown as the closest ADSR, and envelopeTable marks the ones it only
  approximates. An imported DLS or SoundFont becomes the IBNK and
  its waves go to the first .aw file (pysar_core's model/jaudio2/banks.py).

The view's keyboard plays notes through desktop.pressBankNote (playback/keyboard.py).

Details say which region settings the platform's banks store (stores) and whether the page may
edit them (editable). Each of these calls is one undoable edit:

- desktop.editBankRegions changes settings of a program's regions. Settings stored another way
  are noted, like a JAudio root key stored as a tune.
- desktop.setBankProgram replaces a program's regions, so they can be added, split, resized or
  removed. pysar_core refuses shapes the platform can't store, like the DS's velocity splits.
  Shapes stored another way that plays the same are noted, like DS key splits of more than
  eight regions stored as drum sets.
- desktop.moveBankProgram renumbers a program or copies it to an empty number.
- desktop.addBankProgram adds a program playing a bank wave on all keys.

JAudio instruments play one envelope on all their regions, and drum keys keep only its release
and a pan for all their velocities. Region edits of those go to all the regions that share them
(bank_jaudio.py). Each JAudio program gets its own stores, so the page offers only what it
keeps. desktop.editJAudioInstrument changes an instrument's envelope, oscillators and effects
or a drum key's effects. desktop.snapBankEnvelope tells what an envelope reads back as. A table
envelope stays until the envelope is edited, and a release edit keeps the table's attack. The
root key belongs to the wave, so a root key edit comes back as a tune that plays the same.

Export writes DLS (the default), SoundFont or the platform's own bank file, of the whole bank
(desktop.exportBank) or some of its programs (desktop.exportBankPrograms). Import replaces a
bank's instruments as one undoable edit in two steps (Bank.prepare_soundfont()). The file is
read and encoded outside the archive's lock because big ones take seconds. The result is
applied under the lock and refused if the bank or the archive's target changed meanwhile.

Files dropped on the page come as a trailing paths argument instead of a file dialog. They're
checked with dropped_files().
"""

import dataclasses
import logging
import threading
from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, FileType, Window, calling_window
from pysar_core import Family, PysarCoreError
from pysar_core.errors import ProtectedError
from pysar_core.formats.nitro.sbnk import INST_PSG, KEY_SPLIT_RANGES
from pysar_core.formats.nw4r.rbnk import HAS_SECTION_TABLE, INSTRUMENT_VOLUMES, Rbnk
from pysar_core.handles import Archive
from pysar_core.model import bank_edits, sources
from pysar_core.model import items as model_items
from pysar_core.model.bank_edits import PROGRAMS
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.wave_archive_numbers import wave_archives_named_by
from pysar_core.pasting.programs import needs_drum_set
from pysar_core.sounds.banks import DEFAULT_ORIGINAL_KEY, Instrument, ProgramKind, Zone, zones_of
from pysar_core.sounds.jaudio2_banks import envelope_is_table
from pysar_core.sounds.nitro import BankWaves
from pysar_core.sounds.programs import covers, program_of

from pysar.ui.common import is_int, sound_name
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.views import bank_jaudio
from pysar.ui.views.view_edits import CHANGED, READ_ONLY, Refused, editing, error_sentence

logger = logging.getLogger(__name__)

DLS_FILES = FileType("DLS", ("dls",))
SOUNDFONTS = FileType("SoundFont", ("sf2",))
INSTRUMENT_FILES = FileType("DLS or SoundFont", ("dls", "sf2"))
INSTRUMENT_EXTENSIONS = (".dls", ".sf2")
# Most files one drop may bring
MAX_DROPPED = 128
DRUM_SET_NOTE = "{platform} key splits hold at most {count} regions. A drum set plays them instead."
ROOT_KEY_NOTE = "JAudio waves keep their own root key, so the tune changed instead."
# Sounds listed per bank. The total count is reported separately.
USERS_LIMIT = 1000
# Cached bank details, most recent last
KEPT_DETAILS = 24
# Errors from bad files rather than bugs. These aren't logged.
EXPECTED = (PysarCoreError, OSError, ValueError)
# Highest value of the 0-127 settings and of keys
MAX_VALUE = 127
# Tunes the page may set, about four octaves each way
TUNES = (1 / 16, 16.0)
# Longest action the page may name a program edit with
ACTION_LENGTH = 60


class BanksView:
    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        # Called after an import changes an archive. The page then shows it's unsaved.
        self._on_edit = on_edit
        # Caches keyed with the history revision they were made at
        self._lock = threading.Lock()
        self._lists: dict[str, tuple[int, dict[str, Any]]] = {}
        self._details: OrderedDict[tuple[str, int], tuple[int, dict[str, Any]]] = OrderedDict()

    def expose(self, window: Window) -> None:
        """Register the Banks view's calls on a window's page.

        File dialogs open in the calling window.
        """
        expose = window.content.expose
        expose("desktop.getBanks", lambda args: self.banks(*args))
        expose("desktop.getBank", lambda args: self.bank(*args))
        expose("desktop.exportBank", lambda args: self.export(*args, window=calling_window() or window))
        expose("desktop.exportBankPrograms",
               lambda args: self.export_programs(*args, window=calling_window() or window))
        expose("desktop.importSoundFont", lambda args: self.import_soundfont(*args, window=calling_window() or window))
        expose("desktop.editBankRegions", lambda args: self.edit_regions(*args))
        expose("desktop.setBankProgram", lambda args: self.set_program(*args))
        expose("desktop.moveBankProgram", lambda args: self.move_program(*args))
        expose("desktop.addBankProgram", lambda args: self.add_program(*args))
        expose("desktop.editJAudioInstrument", lambda args: self.edit_jaudio_instrument(*args))
        expose("desktop.snapBankEnvelope", lambda args: self.snap_envelope(*args))

    def banks(self, session_id: str) -> dict[str, Any]:
        """Return the archive's BankList."""
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            revision = archive.history.revision
            with self._lock:
                kept = self._lists.get(session_id)
            if kept is not None and kept[0] == revision:
                return kept[1]
            listed = {"editRevision": revision, "platform": platform_name(archive), "banks": _rows(archive)}
        with self._lock:
            # Sessions.close() sets closed before close_session() runs. Don't cache for a closed tab.
            if not session.closed:
                self._lists[session_id] = (revision, listed)
        return listed

    def bank(self, session_id: str, bank_index: Any) -> dict[str, Any]:
        """Return a bank's BankDetails."""
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = _bank_of(session, bank_index)
            revision = archive.history.revision
            key = (session_id, bank_index)
            with self._lock:
                kept = self._details.get(key)
                if kept is not None and kept[0] == revision:
                    self._details.move_to_end(key)
                    return kept[1]
            details = _details(archive, bank_index, item)
        with self._lock:
            if not session.closed:
                self._details[key] = (revision, details)
                while len(self._details) > KEPT_DETAILS:
                    self._details.popitem(last=False)
        return details

    def close_session(self, session_id: str) -> None:
        """Drop the cached data of a closed archive."""
        with self._lock:
            self._lists.pop(session_id, None)
            for key in [key for key in self._details if key[0] == session_id]:
                del self._details[key]

    def edit_regions(self, session_id: str, bank_index: Any, number: Any, revision: Any, edits: Any) -> dict[str, Any]:
        """Change settings of a program's regions as one edit.

        Args:
            number: The program's number.
            revision: The editRevision the page's details are of. The edit is refused if the
                archive changed since.
            edits: BankRegionEdit list. region indexes BankProgram.regions.

        Returns:
            The edit's changed, dirty and editRevision fields with notes on how the bank stores the
            settings, or an error.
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
            if not is_int(number) or not isinstance(edits, list):
                raise SessionError(f"bad region edit of program {number!r}")
            program = archive.banks[bank_index].programs[number]
            zones = program.zones
            changed = list(zones)
            for edit in edits:
                index = edit.get("region") if isinstance(edit, dict) else None
                if not is_int(index) or not 0 <= index < len(zones):
                    raise SessionError(f"program {number} has no region {index!r}")
                changed[index] = dataclasses.replace(changed[index], instrument=_changed(changed[index].instrument, edit))
            drums = bank_jaudio.is_drum_program(item, number, program.kind)
            if drums is not None:
                changed = bank_jaudio.spread(zones, changed, drums)
            if changed == zones:
                return {"changed": False, "dirty": archive.history.is_modified, "editRevision": revision}
            what = "a region" if len(edits) == 1 and len(zones) > 1 else "regions" if len(edits) > 1 else "the instrument"
            description = f"Change {what} of program {number} of {_bank_name(bank_index, item)}"
            notes: list[str] = []

            def change() -> None:
                program.set(changed)
                notes.extend(_root_key_notes(archive, program.zones, changed))

            result = _edit(session, description, change)
        return self._reported(result if "error" in result else {**result, "notes": notes})

    def set_program(self, session_id: str, bank_index: Any, number: Any, revision: Any, regions: Any,
                    action: Any) -> dict[str, Any]:
        """Replace a program's regions as one edit.

        Args:
            number: The program's number.
            revision: The editRevision the page's details are of. The edit is refused if the
                archive changed since.
            regions: BankRegion list. None clears the program.
            action: What the edit does for its description, like "Split a region".

        Returns:
            The edit's changed, dirty and editRevision fields with notes on how the bank stores the
            regions, or an error.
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
            if regions is not None and not isinstance(regions, list):
                raise SessionError(f"bad regions of program {number}")
            zones = None if regions is None else [_zone(number, region) for region in regions]
            program = archive.banks[bank_index].programs[number]
            wanted = _normalized(zones, number)
            if wanted == program.zones:
                return {"changed": False, "dirty": archive.history.is_modified, "editRevision": revision}

            notes: list[str] = []
            kind = program.kind

            def change() -> None:
                program.set(zones)
                notes.extend(_check_stored(archive, program, wanted, kind))

            description = f"{_action(action)} of program {number} of {_bank_name(bank_index, item)}"
            result = _edit(session, description, change)
        return self._reported(result if "error" in result else {**result, "notes": notes})

    def edit_jaudio_instrument(self, session_id: str, bank_index: Any, number: Any, revision: Any,
                               change: Any) -> dict[str, Any]:
        """Change a JAudio program's envelope, oscillators or effects as one edit.

        Args:
            number: The program's number.
            revision: The editRevision the page's details are of. The edit is refused if the
                archive changed since.
            change: A JAudioInstrumentEdit (bank_jaudio.edited_zones()).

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
            zones = program.zones
            drums = bank_jaudio.is_drum_program(item, number, program.kind)
            if drums is None or not zones:
                raise SessionError(f"program {number!r} isn't a JAudio program that plays something")
            changed = bank_jaudio.edited_zones(zones, drums, change)
            if changed == zones:
                return {"changed": False, "dirty": archive.history.is_modified, "editRevision": revision}
            what = "a drum key" if drums else "the instrument"
            result = _edit(session, f"Change {what} of program {number} of {_bank_name(bank_index, item)}",
                           lambda: program.set(changed))
        return self._reported(result)

    def snap_envelope(self, session_id: str, bank_index: Any, number: Any, regions: Any,
                      envelope: Any) -> dict[str, Any]:
        """Return the BankEnvelope a JAudio program's regions read as once they store an envelope.

        Args:
            number: The program's number.
            regions: Indexes into BankProgram.regions, None for the whole program.
            envelope: A BankEnvelope.

        Returns:
            {"envelope": BankEnvelope}.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            item = _bank_of(session, bank_index)
            _check_program_number(number)
            program = session.archive.banks[bank_index].programs[number]
            zones = program.zones
            drums = bank_jaudio.is_drum_program(item, number, program.kind)
            if drums is None or not zones:
                raise SessionError(f"program {number!r} isn't a JAudio program that plays something")
        # Zones don't change, so the envelope is encoded without the lock
        return {"envelope": bank_jaudio.snapped_envelope(zones, drums, regions, envelope)}

    def move_program(self, session_id: str, bank_index: Any, number: Any, to: Any, revision: Any,
                     copy: Any) -> dict[str, Any]:
        """Move a program to an empty number as one edit, or copy it there.

        Args:
            number: The program's number.
            to: The number it goes to.
            revision: The editRevision the page's details are of. The edit is refused if the
                archive changed since.
            copy: Whether the program also stays where it is.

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
            _check_program_number(to)
            if not isinstance(copy, bool):
                raise SessionError(f"bad copy {copy!r}")
            programs = archive.banks[bank_index].programs
            program, target = programs[number], programs[to]
            zones = program.zones
            if not zones:
                return {"error": f"Program {number} plays nothing."}
            if number == to and not copy:
                return {"changed": False, "dirty": archive.history.is_modified, "editRevision": revision}
            if target.zones:
                return {"error": f"Program {to} already plays something."}
            verb = "Copy" if copy else "Move"
            description = f"{verb} program {number} to {to} of {_bank_name(bank_index, item)}"
            if copy:
                copied = [dataclasses.replace(zone, program=to) for zone in zones]
                result = _edit(session, description, lambda: target.set(copied))
            else:
                result = _edit(session, description, lambda: program.move(to))
        return self._reported(result)

    def add_program(self, session_id: str, bank_index: Any, revision: Any, wave: Any) -> dict[str, Any]:
        """Add a program playing a bank wave on all keys and velocities, as one edit.

        It takes the lowest number that plays nothing.

        Args:
            revision: The editRevision the page's details are of. The edit is refused if the
                archive changed since.
            wave: A wave number of BankDetails.waves. None when the bank has none.

        Returns:
            The edit's changed, dirty and editRevision fields with the new program's number, or
            an error.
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
            if wave is None:
                return {"error": "No waves available. Import a wave first."}
            if not is_int(wave) or wave < 0:
                raise SessionError(f"bad wave {wave!r}")
            played = sources.instruments_of(archive.model, item).bank.programs
            numbers = bank_edits.program_numbers(item, ProgramKind.SINGLE)
            number = next((number for number in numbers if number >= len(played) or played[number] is None), None)
            if number is None:
                return {"error": "No program numbers available. Remove a program before adding another."}
            zone = Zone(number, range(MAX_VALUE + 1), range(MAX_VALUE + 1), Instrument(wave, original_key=DEFAULT_ORIGINAL_KEY))
            program = archive.banks[bank_index].programs[number]
            result = _edit(session, f"Add program {number} to {_bank_name(bank_index, item)}", lambda: program.set([zone]))
        if "error" not in result:
            result["number"] = number
        return self._reported(result)

    def _reported(self, result: dict[str, Any]) -> dict[str, Any]:
        """Tell on_edit about a changed archive and return the edit's result."""
        if result.get("changed") and self._on_edit is not None:
            self._on_edit()
        return result

    def export(self, session_id: str, bank_index: Any, window: Window | None = None) -> dict[str, Any] | None:
        """Export a bank where the user picks, as DLS, SoundFont or the platform's bank file.

        The platform's bank file gets its waves written next to it.

        Returns:
            BankExport with the written paths or an error, None if the dialog was cancelled.
        """
        return self._export(session_id, bank_index, None, window)

    def export_programs(self, session_id: str, bank_index: Any, programs: Any,
                        window: Window | None = None) -> dict[str, Any] | None:
        """Export some programs of a bank where the user picks, like export().

        They keep their numbers. The platform's bank file is the bank's own with the other
        programs left out, and a Wii bank's wave archive goes next to it whole.

        Args:
            programs: Program numbers that play something.

        Returns:
            BankExport with the written paths or an error, None if the dialog was cancelled.
        """
        if not isinstance(programs, list) or not programs:
            raise SessionError(f"bad programs {programs!r}")
        for number in programs:
            _check_program_number(number)
        return self._export(session_id, bank_index, list(dict.fromkeys(programs)), window)

    def _export(self, session_id: str, bank_index: Any, programs: list[int] | None,
                window: Window | None) -> dict[str, Any] | None:
        """Export a bank, or only the given programs of it, where the user picks."""
        session = self._sessions.get(session_id)
        with session.lock:
            item = _bank_of(session, bank_index)
            name = _bank_name(bank_index, item)
            extension = _extension(session.archive, item)
            platform = session.archive.platform
            if programs is not None:
                try:
                    played = sources.instruments_of(session.archive.model, item).bank.programs
                except EXPECTED as error:
                    return {"error": _message(error)}
                empty = next((each for each in programs if each >= len(played) or played[each] is None), None)
                if empty is not None:
                    return {"error": f"Program {empty} plays nothing."}
        if window is None:
            return {"error": "Banks can't be exported here."}
        own = [FileType(f"{platform.value} bank", (extension[1:],))] if extension else []
        if programs is not None:
            name = f"{name} program {programs[0]}" if len(programs) == 1 else f"{name} programs"
        chosen = window.save_dialog([DLS_FILES, SOUNDFONTS, *own], name=f"{name}.dls", directory=session.path.parent)
        if chosen is None:
            return None
        # Without an offered extension it's DLS, the dialog's first type
        offered = {".dls", ".sf2", *([extension] if extension else [])}
        path = chosen if chosen.suffix.lower() in offered else chosen.with_name(f"{chosen.name}.dls")
        try:
            with session.lock:
                if _bank_of(session, bank_index) is not item:
                    return {"error": "The archive changed meanwhile. Export the bank again."}
                written = session.archive.banks[bank_index].export(path, programs=programs)
        except EXPECTED as error:
            return {"error": _message(error)}
        except Exception as error:
            logger.exception("couldn't export %s", path)
            return {"error": _message(error)}
        return {"paths": [str(each) for each in written]}

    def import_soundfont(self, session_id: str, bank_index: Any, paths: Any = None,
                         window: Window | None = None) -> dict[str, Any] | None:
        """Replace a bank's instruments with a DLS or SoundFont the user picks, as one edit.

        Args:
            paths: A dropped file's path in a list. None asks for the file.

        Returns:
            BankImport with the edit fields and warnings on what plays differently, or an
            error. Safe mode refusals set protected and the page offers to turn it off. None
            if the dialog was cancelled.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            item = _bank_of(session, bank_index)
            name = _bank_name(bank_index, item)
            file = item.file
            stored = file is not None and not file.is_external
            bank = session.archive.banks[bank_index]
            read_only = capabilities_of(session.archive.model).read_only
        if read_only:
            return {"error": READ_ONLY}
        if not stored:
            return {"error": f"{name} has no file in the archive to take the instruments."}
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
        # Without the archive's lock so other views keep working. pysar_core only reads the
        # bank's file and the archive's target during this step.
        prepared = _prepared(bank, path)
        if isinstance(prepared, dict):
            return prepared
        result = _imported(session, bank_index, item, name, path, prepared)
        if result.get("changed") and self._on_edit is not None:
            self._on_edit()
        return result


def _prepared(bank: Any, path: Path) -> Any:
    """Run Bank.prepare_soundfont(), or return the BankImport error if it fails."""
    try:
        return bank.prepare_soundfont(path)
    except EXPECTED as error:
        return {"error": f"{path.name} couldn't be imported: {_message(error)}"}
    except Exception as error:
        logger.exception("couldn't read the instruments of %s", path)
        return {"error": f"{path.name} couldn't be imported: {_message(error)}"}


def _imported(session: Session, bank_index: int, item: model_items.Bank, name: str, path: Path,
              prepared: Any) -> dict[str, Any]:
    """Apply prepared instruments as one edit. Takes the session's lock.

    Args:
        item: The bank when the file was picked. The import is refused if it moved.
        name: The bank's name for the edit description.
        prepared: The result of Bank.prepare_soundfont().

    Returns:
        BankImport with the edit fields and warnings, or an error.
    """
    with session.lock:
        if not _same_bank(session.archive.model, bank_index, item) or not prepared.current:
            return {"error": f"The archive changed meanwhile. Import {path.name} again."}
        try:
            # Refused if the tab closed while the file was read
            with editing(session, f"Import {path.name} into {name}") as edited:
                warnings = prepared.apply()
        except ProtectedError as error:
            return {"error": f"{_message(error).rstrip('.')}. Turn off safe mode to allow this import.", "protected": True}
        except EXPECTED as error:
            return {"error": _message(error)}
        except Exception as error:
            logger.exception("couldn't import the instruments of %s", path)
            return {"error": f"{path.name} couldn't be imported: {_message(error)}"}
    return {**edited.page(), "warnings": warnings, "file": path.name}


def _edit(session: Session, description: str, change: Callable[[], Any]) -> dict[str, Any]:
    """Run change as one edit. Call with the lock held.

    Returns:
        The edit's page() fields, or the error it was refused with.
    """
    try:
        with editing(session, description) as edited:
            change()
    except Refused as error:
        return {"error": str(error)}
    except ProtectedError as error:
        return {"error": f"{_capitalized(_message(error).rstrip('.'))}. Turn off safe mode to allow this change.",
                "protected": True}
    except EXPECTED as error:
        return {"error": _sentence(error)}
    return edited.page()


def _sentence(error: BaseException) -> str:
    """Return a refused edit's message as a sentence.

    A bank format's refusal is the cause of pysar_core's error. It says why.
    """
    cause = error.__cause__
    return _capitalized(error_sentence(cause if isinstance(cause, PysarCoreError) else error))


def _capitalized(message: str) -> str:
    return message[:1].upper() + message[1:]


def _check_program_number(number: Any) -> None:
    """Raise SessionError unless number is a program number pysar_core takes."""
    if not is_int(number) or number not in PROGRAMS:
        raise SessionError(f"bad program number {number!r}")


def _action(action: Any) -> str:
    """Return the page's action for an edit description, "Change" without one."""
    if not isinstance(action, str) or not action.strip():
        return "Change"
    return action.strip()[:ACTION_LENGTH]


def _zone(number: int, region: Any) -> Zone:
    """Build a zone of a program from a BankRegion. Values out of range are clamped.

    Raises:
        SessionError: If the region or one of its settings has the wrong type.
    """
    if not isinstance(region, dict):
        raise SessionError(f"bad region {region!r} of program {number}")
    wave = region.get("wave")
    if not is_int(wave) or wave < 0:
        raise SessionError(f"bad wave {wave!r}")
    keys, velocities = (_inclusive(region.get(name), name) for name in ("keys", "velocities"))
    return Zone(number, keys, velocities, _changed(Instrument(wave), region))


def _inclusive(span: Any, name: str) -> range:
    """Return a page's inclusive [low, high] as a range, clamped to 0-127."""
    if not isinstance(span, list) or len(span) != 2 or not all(is_int(each) for each in span) or span[0] > span[1]:
        raise SessionError(f"bad {name} {span!r}")
    low, high = (max(0, min(MAX_VALUE, each)) for each in span)
    return range(low, high + 1)


def _normalized(zones: list[Zone] | None, number: int) -> list[Zone] | None:
    """Return the zones as the bank model splits them into key regions, None if it refuses them."""
    try:
        return zones_of(None if zones is None else program_of(zones), number)
    except EXPECTED:
        return None


def _check_stored(archive: Archive, program: Any, wanted: list[Zone] | None, kind: ProgramKind | None) -> list[str]:
    """Refuse an edit whose regions the bank's file can't store so they play the same.

    Stored differently is fine if it plays the same. A DS key split of more regions than it holds
    becomes a drum set of a region per key, for example. Neighbors with the same settings may come
    back as one region.

    Args:
        kind: The program's kind before the edit. A drum set staying one isn't noted.

    Returns:
        Notes on how the file stores the regions.

    Raises:
        Refused: If keys and velocities of a wanted region don't play anymore.
    """
    stored = program.zones
    if wanted is None:
        return []
    if not all(_plays_as_wanted(zone, stored) for zone in wanted):
        count = len(stored)
        raise Refused(f"{platform_name(archive)} banks can't store these regions as they are. "
                      f"They'd become {count} region{'' if count == 1 else 's'}.")
    if kind is not ProgramKind.DRUM_SET and program.kind is ProgramKind.DRUM_SET and needs_drum_set(wanted):
        return [DRUM_SET_NOTE.format(platform=platform_name(archive), count=KEY_SPLIT_RANGES)]
    return []


def _plays_as_wanted(zone: Zone, stored: list[Zone]) -> bool:
    """Whether stored zones play every key and velocity of a wanted zone.

    Waves aren't compared. Banks may renumber them as programs change.
    """
    for key in zone.keys:
        playing = sorted((each.velocities for each in stored if key in each.keys), key=lambda values: values.start)
        if not covers(playing, zone.velocities):
            return False
    return True


def dropped_files(paths: Any, extensions: tuple[str, ...], kinds: str, multiple: bool) -> list[Path] | dict[str, Any]:
    """Check the paths of files dropped on the page, in their order without repeats.

    Args:
        extensions: The lowercase suffixes taken, like ".wav".
        kinds: What to drop instead of a file that isn't one of them, like "a DLS file or SoundFont".
        multiple: Whether more than one file is taken.

    Returns:
        The paths, or the error to show.

    Raises:
        SessionError: If paths isn't a list of absolute paths.
    """
    if not isinstance(paths, list) or not paths or not all(isinstance(each, str) for each in paths):
        raise SessionError(f"bad paths {paths!r}")
    found = list(dict.fromkeys(Path(each) for each in paths))
    if not all(path.is_absolute() for path in found):
        raise SessionError(f"bad paths {paths!r}")
    if not multiple and len(found) > 1:
        return {"error": "Drop one file here."}
    if len(found) > MAX_DROPPED:
        return {"error": f"Drop at most {MAX_DROPPED} files at once."}
    for path in found:
        if not path.exists():
            return {"error": f"Couldn't find {path.name}."}
        if not path.is_file():
            return {"error": f"{path.name} isn't a file."}
        if path.suffix.lower() not in extensions:
            return {"error": f"{path.name} can't be imported here. Drop {kinds}."}
    return found


def _changed(instrument: Instrument, edit: dict[str, Any]) -> Instrument:
    """Apply a BankRegionEdit's settings to an instrument. Values out of range are clamped.

    Raises:
        SessionError: If a setting has the wrong type.
    """
    def value(name: str, low: int = 0, high: int = MAX_VALUE) -> int | None:
        given = edit.get(name)
        if given is None:
            return None
        if not is_int(given):
            raise SessionError(f"bad {name} {given!r}")
        return max(low, min(high, given))

    changes: dict[str, Any] = {}
    for name, field, high in (("rootKey", "original_key", MAX_VALUE), ("volume", "volume", 255), ("pan", "pan", MAX_VALUE),
                              ("alternateAssign", "alternate_assign", MAX_VALUE), ("interpolation", "interpolation", 2),
                              ("surroundPan", "surround_pan", MAX_VALUE)):
        found = value(name, high=high)
        if found is not None:
            changes[field] = found
    envelope = edit.get("envelope")
    if isinstance(envelope, dict):
        for part in ("attack", "hold", "decay", "sustain", "release"):
            given = envelope.get(part)
            if given is not None:
                if not is_int(given):
                    raise SessionError(f"bad {part} {given!r}")
                changes[part] = max(0, min(MAX_VALUE, given))
    tune = edit.get("tune")
    if tune is not None:
        if not isinstance(tune, (int, float)) or isinstance(tune, bool) or not tune > 0:
            raise SessionError(f"bad tune {tune!r}")
        changes["tune"] = max(TUNES[0], min(TUNES[1], float(tune)))
    ignores = edit.get("ignoresNoteOff")
    if ignores is not None:
        if not isinstance(ignores, bool):
            raise SessionError(f"bad ignoresNoteOff {ignores!r}")
        changes["ignores_note_off"] = ignores
    changed = dataclasses.replace(instrument, **changes) if changes else instrument
    effects = edit.get("effects")
    return changed if effects is None else bank_jaudio.with_effects(changed, effects)


def _root_key_notes(archive: Archive, stored: list[Zone], wanted: list[Zone]) -> list[str]:
    """Note a root key edit that a JAudio bank stores as the wave's root key and a tune."""
    if archive.family not in (Family.JAUDIO1, Family.JAUDIO2):
        return []
    keys = {(zone.keys, zone.velocities): zone.instrument.original_key for zone in stored}
    moved = any(keys.get((zone.keys, zone.velocities), zone.instrument.original_key) != zone.instrument.original_key
                for zone in wanted)
    return [ROOT_KEY_NOTE] if moved else []


def _stores(family: Family) -> dict[str, Any]:
    """Return the BankStores of a family's banks: which region settings they keep.

    JAudio programs have their own (bank_jaudio.program_stores()). These are an instrument's.
    """
    ds = family is Family.NITRO
    nw = family in (Family.CTR, Family.CAFE)
    jaudio = family in (Family.JAUDIO1, Family.JAUDIO2)
    stores: dict[str, Any] = {"hold": not ds, "volume": not ds, "tune": not ds, "velocities": not ds,
                              "alternateAssign": not ds and not jaudio, "interpolation": nw, "surroundPan": nw}
    if jaudio:
        stores.update(pan=False, rootKey=False, playsToEnd=False, envelope="program")
    if ds:
        # A DS region that plays to the end stores 0xFF as its release
        stores["releaseToEnd"] = False
    return stores


def bank_stores(model: Any, bank: model_items.Bank) -> dict[str, Any]:
    """Return the BankStores of a bank. Wii banks older than RBNK 1.1 keep fewer settings."""
    stores = _stores(model.family)
    file = bank.file
    contents = None if file is None or file.is_external or file.is_empty else file.peek_contents()
    if isinstance(contents, Rbnk):
        tables = HAS_SECTION_TABLE.available_in(contents.version)
        volumes = INSTRUMENT_VOLUMES.available_in(contents.version)
        stores.update(hold=tables, velocities=tables, alternateAssign=tables, volume=volumes, tune=volumes)
        if not tables:
            stores["playsToEnd"] = False
    return stores


def _edit_problem(archive: Archive, bank: model_items.Bank) -> str | None:
    """Say why the page can't edit the bank's regions, None if it can. Call with the lock held."""
    model = archive.model
    if capabilities_of(model).read_only:
        return READ_ONLY
    file = bank.file
    if file is None or file.is_external:
        return "The bank's file isn't in the archive, so its instruments can't be changed."
    return None


def _rows(archive: Archive) -> list[dict[str, Any]]:
    """Build a BankRow per bank. Call with the session's lock held."""
    model = archive.model
    numbers = _wave_archive_numbers(model)
    users: dict[int, int] = {}
    for sound in model.sounds:
        if isinstance(sound, model_items.SequenceSound):
            for played in {id(bank) for bank in sound.banks if bank is not None}:
                users[played] = users.get(played, 0) + 1
    rows = []
    for index, bank in enumerate(model.banks):
        programs, error = None, None
        try:
            played = sources.instruments_of(model, bank).bank.programs
            programs = sum(program is not None for program in played)
        except EXPECTED as error_:
            error = _message(error_)
        except Exception as error_:
            logger.exception("couldn't read the instruments of %s", model_items.describe(bank))
            error = _message(error_)
        rows.append({"index": index, "name": _bank_name(index, bank), "named": bool(bank.name), "programs": programs,
                     "waveArchives": _wave_archives_of(archive, bank, numbers), "sounds": users.get(id(bank), 0),
                     "error": error})
    return rows


def _wave_archive_numbers(model: Any) -> dict[int, int]:
    """Map id(wave archive item) to its index."""
    return {id(wave_archive): index for index, wave_archive in enumerate(model.wave_archives)}


def _wave_archives_of(archive: Archive, bank: model_items.Bank, numbers: dict[int, int]) -> list[dict[str, Any]]:
    """List the BankWaveArchive entries a bank plays from. Call with the lock held.

    The DS uses the bank's slots, the Wii the file's own wave archive, and newer platforms
    the archives the file's waves name.
    """
    model = archive.model
    capabilities = capabilities_of(model)
    # JAudio banks list theirs from the wave system, one per wave group
    if capabilities.bank_wave_archive_slots or capabilities.wave_systems:
        return [_wave_archive(each, numbers) for each in bank.wave_archives if each is not None]
    file = bank.file
    if file is None:
        return []
    if capabilities.wave_archive_items:
        try:
            named = sorted(wave_archives_named_by(file))
        except EXPECTED:
            return []
        count = len(model.wave_archives)
        return [_wave_archive(model.wave_archives[index], numbers) if index < count
                else {"index": index, "name": f"Wave archive {index}", "own": False} for index in named]
    wave_archive = file.wave_archive
    return [] if wave_archive is None else [_wave_archive(wave_archive, numbers, own=True)]


def _wave_archive(wave_archive: Any, numbers: dict[int, int], own: bool = False) -> dict[str, Any]:
    """Build a BankWaveArchive.

    The index is None for the raw wave data that the oldest Wii banks carry.
    """
    index = numbers.get(id(wave_archive))
    name = getattr(wave_archive, "name", None)
    fallback = f"Wave archive {index}" if index is not None else "Raw wave data"
    return {"index": index, "name": name or fallback, "own": own}


def _details(archive: Archive, index: int, bank: model_items.Bank) -> dict[str, Any]:
    """Build BankDetails. Call with the session's lock held."""
    model = archive.model
    numbers = _wave_archive_numbers(model)
    sounds, count = _users(archive, bank)
    file = bank.file
    details: dict[str, Any] = {
        "index": index, "name": _bank_name(index, bank), "named": bool(bank.name), "platform": platform_name(model),
        "editRevision": archive.history.revision, "waveArchives": _wave_archives_of(archive, bank, numbers),
        "sounds": sounds, "soundCount": count, "programs": [], "waves": [], "error": None,
        "fileExtension": _extension(archive, bank),
        "canImport": file is not None and not file.is_external and not capabilities_of(model).read_only,
        "stores": bank_stores(model, bank), "editProblem": _edit_problem(archive, bank),
        "sharesFileWith": _sharing(model, bank),
    }
    try:
        played = sources.instruments_of(model, bank).bank
    except EXPECTED as error:
        return {**details, "error": _message(error)}
    except Exception as error:
        logger.exception("couldn't read the instruments of %s", model_items.describe(bank))
        return {**details, "error": _message(error)}
    programs, waves = [], set()
    jaudio = model.family in (Family.JAUDIO1, Family.JAUDIO2) and file is not None and not file.is_external
    if jaudio:
        details["programNumbers"] = bank_jaudio.program_numbers(bank)
    for number, program in enumerate(played.programs):
        if program is None:
            continue
        kind = played.kind(number)
        regions = []
        for key_region in program:
            for velocity_region in key_region.velocities:
                instrument = velocity_region.instrument
                waves.add(instrument.wave)
                regions.append({
                    "keys": _span(key_region.keys), "velocities": _span(velocity_region.velocities),
                    "wave": instrument.wave, "rootKey": instrument.original_key, "tune": instrument.tune,
                    "volume": instrument.volume, "pan": instrument.pan,
                    "envelope": {"attack": instrument.attack, "hold": instrument.hold, "decay": instrument.decay,
                                 "sustain": instrument.sustain, "release": instrument.release},
                    "ignoresNoteOff": instrument.ignores_note_off, "alternateAssign": instrument.alternate_assign,
                    "interpolation": instrument.interpolation, "surroundPan": instrument.surround_pan,
                    "envelopeTable": envelope_is_table(instrument.oscillators),
                })
        entry = {"number": number, "kind": kind.value if kind is not None else None, "regions": regions}
        if jaudio:
            extras, region_extras = bank_jaudio.program_extras(bank, number, kind, zones_of(program, number),
                                                               details["stores"])
            entry.update(extras)
            for region, extra in zip(regions, region_extras, strict=True):
                region.update(extra)
        programs.append(entry)
    details["programs"] = programs
    details["waves"] = [_wave(model, bank, played.waves, number, numbers) for number in sorted(waves)]
    return details


def _sharing(model: Any, bank: model_items.Bank) -> list[int]:
    """Return the indexes of the other banks that play the same file, like banks 6 and 34 of a DS game.

    An edit of one changes them all.
    """
    file = bank.file
    if file is None:
        return []
    return [index for index, each in enumerate(model.banks) if each is not bank and each.file is file]


def _wave(model: Any, bank: model_items.Bank, waves: Any, number: int, numbers: dict[int, int]) -> dict[str, Any]:
    """Build the BankWave for a wave number of the bank.

    Archived waves get their wave archive, index and format. On the DS a PSG square gets its
    duty and noise gets kind "noise".
    """
    wave: dict[str, Any] = {"number": number, "kind": "wave", "duty": None, "waveArchive": None, "index": None,
                            "sampleRate": None, "sampleCount": None, "channels": None, "loops": None, "error": None}
    if isinstance(waves, BankWaves):
        psg = waves.psg_data(number)
        if psg is not None:
            inst_type, (duty, _) = psg
            return {**wave, "kind": "psg", "duty": duty} if inst_type == INST_PSG else {**wave, "kind": "noise"}
    try:
        wave_archive, index = sources.instrument_wave_of(model, bank, number)
        own = not capabilities_of(model).wave_archive_items
        wave.update(waveArchive=_wave_archive(wave_archive, numbers, own=own), index=index)
        summary = waves.summary(number)
        wave.update(sampleRate=summary.sample_rate, sampleCount=summary.sample_count, channels=summary.channel_count,
                    loops=summary.loops)
    except (*EXPECTED, IndexError) as error:
        wave["error"] = _message(error)
    return wave


def _users(archive: Archive, bank: model_items.Bank) -> tuple[list[dict[str, Any]], int]:
    """Return up to USERS_LIMIT BankSound entries for sounds using the bank, and the total.

    slot is the first of the sound's bank slots that holds this bank.
    """
    listed, count = [], 0
    handles = archive.sounds
    for sound_id, sound in enumerate(archive.model.sounds):
        if not isinstance(sound, model_items.SequenceSound):
            continue
        slot = next((slot for slot, each in enumerate(sound.banks) if each is bank), None)
        if slot is None:
            continue
        count += 1
        if len(listed) < USERS_LIMIT:
            listed.append({"soundId": sound_id, "name": sound_name(sound_id, handles[sound_id]), "soundType": "SEQ",
                           "slot": slot})
    return listed, count


def _bank_of(session: Session, bank_index: Any) -> model_items.Bank:
    """Return the bank at bank_index. Call with the lock held."""
    banks = session.archive.model.banks
    if not is_int(bank_index) or not 0 <= bank_index < len(banks):
        raise SessionError(f"{session.title} has no bank {bank_index!r}.")
    return banks[bank_index]


def _same_bank(model: Any, bank_index: int, item: model_items.Bank) -> bool:
    banks = model.banks
    return 0 <= bank_index < len(banks) and banks[bank_index] is item


def _bank_name(index: int, bank: model_items.Bank) -> str:
    return bank.name or f"BANK_{index}"


def _extension(archive: Archive, bank: model_items.Bank) -> str | None:
    """Return the platform's bank file extension, like .sbnk, None for a bank without a file."""
    file = bank.file
    kind = file.kind if file is not None else None
    return kind.extension(archive.family) if kind is not None else None


def _span(values: range) -> list[int]:
    """Return a range as its inclusive [first, last]."""
    return [values.start, values.stop - 1]


def _message(error: BaseException) -> str:
    if isinstance(error, OSError) and error.strerror:
        return error.strerror
    return str(error) or type(error).__name__
