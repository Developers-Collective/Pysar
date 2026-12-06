import dataclasses
import threading
from collections.abc import Callable
from typing import Any

from gui_lib import Window
from pysar_core.formats.nitro.sbnk import KEY_SPLIT_RANGES
from pysar_core.handles import Archive
from pysar_core.model import bank_edits, sources
from pysar_core.model import items as model_items
from pysar_core.model.capabilities import capabilities_of
from pysar_core.pasting.programs import needs_drum_set
from pysar_core.sounds.banks import DEFAULT_ORIGINAL_KEY, Instrument, ProgramKind, Zone
from pysar_core.sounds.programs import covers

from pysar.ui.common import SessionCache, expose_rpcs, is_int, rpc
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.views import bank_jaudio
from pysar.ui.views.bank_common import (
    MAX_DROPPED,
    MAX_VALUE,
    bank_name,
    bank_of,
    check_program_number,
    dropped_files,
    run_edit,
)
from pysar.ui.views.bank_details import bank_details, bank_rows
from pysar.ui.views.bank_files import export_bank, import_instruments
from pysar.ui.views.bank_regions import (
    ROOT_KEY_NOTE,
    action_of,
    edited_zones,
    normalized,
    root_key_notes,
    zone_of,
)
from pysar.ui.views.list_edits import ItemList, ListEdits
from pysar.ui.views.view_edits import Refused
from pysar.ui.wording.edits import CHANGED, READ_ONLY
from pysar.ui.wording.words import plural

__all__ = ["MAX_DROPPED", "ROOT_KEY_NOTE", "BanksView", "dropped_files"]

DRUM_SET_NOTE = "{platform} key splits hold at most {count} regions. A drum set plays them instead."

# Maximum number of cached bank details across all archive sessions.
KEPT_DETAILS = 24


class BanksView:
    """Provide bank lists, instrument details and edits for open archives.

    Lists and details are cached per archive revision. Region and program
    edits are each one undoable edit.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit

        # Both caches hold what was made at one history revision. The lists
        # are kept by session ID and the details by (session ID, bank index).
        self._lock = threading.Lock()
        self._lists: dict[str, tuple[int, dict[str, Any]]] = {}
        self._details: SessionCache[tuple[str, int], dict[str, Any]] = SessionCache(KEPT_DETAILS)

        # Deleting a bank also deletes its file and the waves only it played.
        banks = ItemList("banks", model_items.Bank, "bank", "BANK_NEW", _bank_label, with_unused=True)
        self._list = ListEdits(sessions, banks, on_edit)

    def expose(self, window: Window) -> None:
        """Register the Banks view's calls on a window's page.

        File dialogs open in the window that made the call.
        """
        expose_rpcs(self, window)

    @rpc("desktop.getBanks")
    def banks(self, session_id: str) -> dict[str, Any]:
        """Return the archive's banks with edit permissions and revision."""
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            revision = archive.history.revision
            with self._lock:
                kept = self._lists.get(session_id)
            if kept is not None and kept[0] == revision:
                return kept[1]

            listed = {
                "editRevision": revision,
                "platform": platform_name(archive),
                "can": self._list.permissions(archive.model),
                "banks": bank_rows(archive),
            }
        with self._lock:
            # Sessions.close() sets closed before close_session() runs. Don't
            # cache for a closed tab.
            if not session.closed:
                self._lists[session_id] = (revision, listed)
        return listed

    @rpc("desktop.addBank")
    def add_bank(self, session_id: str) -> dict[str, Any]:
        """Add an empty bank after the archive's last one as one edit."""
        return self._list.add(session_id)

    @rpc("desktop.renameBank")
    def rename_bank(self, session_id: str, bank_index: Any, name: Any, revision: Any = None) -> dict[str, Any]:
        """Rename the bank at bank_index as one undoable edit."""
        return self._list.rename(session_id, bank_index, name, revision)

    @rpc("desktop.moveBank")
    def move_bank(self, session_id: str, bank_index: Any, to: Any, revision: Any = None) -> dict[str, Any]:
        """Move the bank to the destination index as one undoable edit."""
        return self._list.move(session_id, bank_index, to, revision)

    @rpc("desktop.deleteBank")
    def delete_bank(
        self, session_id: str, bank_index: Any, replace_with: Any = None, revision: Any = None
    ) -> dict[str, Any]:
        """Delete the bank at bank_index as one undoable edit.

        Args:
            replace_with: Index of the bank that receives the deleted bank's
                sequence references. None permits deletion only when no
                sequence references the bank.
        """
        return self._list.delete(session_id, bank_index, replace_with, revision)

    @rpc("desktop.getBank")
    def bank(self, session_id: str, bank_index: Any) -> dict[str, Any]:
        """Return the bank's programs, waves and referencing sounds."""
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = bank_of(session, bank_index)
            made_at = archive.history.revision
            key = (session_id, bank_index)
            kept = self._details.get(key, made_at)
            if kept is not None:
                return kept

            details = bank_details(archive, bank_index, item)
            details["editProblem"] = _edit_problem(archive, item)

        if not session.closed:
            self._details.put(key, details, made_at)

        return details

    def close_session(self, session_id: str) -> None:
        """Drop the cached data of a closed archive."""
        with self._lock:
            self._lists.pop(session_id, None)

        self._details.drop_session(session_id)

    @rpc("desktop.editBankRegions")
    def edit_regions(self, session_id: str, bank_index: Any, number: Any, revision: Any, edits: Any) -> dict[str, Any]:
        """Change settings of a program's regions as one edit.

        Args:
            number: The program's number.
            revision: The archive revision displayed by the page. Refuse the
                edit if the archive has changed since that revision.
            edits: Region settings to change. Each region field indexes the
                program's regions list.

        Returns:
            The edit's changed, dirty and editRevision fields with notes on how
            the bank stores the settings, or an error.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = _editable(session, bank_index, revision)
            if isinstance(item, dict):
                return item

            if not is_int(number) or not isinstance(edits, list):
                raise SessionError(f"bad region edit of program {number!r}")

            program = archive.banks[bank_index].programs[number]
            zones = program.zones
            changed = edited_zones(zones, number, edits)
            drums = bank_jaudio.is_drum_program(item, number, program.kind)
            if drums is not None:
                changed = bank_jaudio.spread(zones, changed, drums)
            if changed == zones:
                return {"changed": False, "dirty": archive.history.is_modified, "editRevision": revision}

            if len(edits) == 1 and len(zones) > 1:
                what = "a region"
            elif len(edits) > 1:
                what = "regions"
            else:
                what = "the instrument"

            description = f"Change {what} of program {number} of {bank_name(bank_index, item)}"
            notes: list[str] = []

            def change() -> None:
                program.set(changed)
                notes.extend(root_key_notes(archive, program.zones, changed))

            result = run_edit(session, description, change)
        if "error" not in result:
            result["notes"] = notes

        return self._reported(result)

    @rpc("desktop.setBankProgram")
    def set_program(
        self, session_id: str, bank_index: Any, number: Any, revision: Any, regions: Any, action: Any
    ) -> dict[str, Any]:
        """Replace a program's regions as one edit.

        Args:
            number: The program's number.
            revision: The archive revision displayed by the page. Refuse the
                edit if the archive has changed since that revision.
            regions: BankRegion list. None clears the program.
            action: What the edit does, like "Split a region". It starts
                the edit's description in the history.

        Returns:
            The edit's changed, dirty and editRevision fields with notes on how
            the bank stores the regions, or an error.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = _editable(session, bank_index, revision)
            if isinstance(item, dict):
                return item

            check_program_number(number)
            if regions is not None and not isinstance(regions, list):
                raise SessionError(f"bad regions of program {number}")

            zones = None
            if regions is not None:
                zones = [zone_of(number, region) for region in regions]
            program = archive.banks[bank_index].programs[number]
            wanted = normalized(zones, number)
            if wanted == program.zones:
                return {"changed": False, "dirty": archive.history.is_modified, "editRevision": revision}

            notes: list[str] = []
            kind = program.kind

            def change() -> None:
                program.set(zones)
                notes.extend(_check_stored(archive, program, wanted, kind))

            description = f"{action_of(action)} of program {number} of {bank_name(bank_index, item)}"
            result = run_edit(session, description, change)
        if "error" not in result:
            result["notes"] = notes

        return self._reported(result)

    @rpc("desktop.editJAudioInstrument")
    def edit_jaudio_instrument(
        self, session_id: str, bank_index: Any, number: Any, revision: Any, change: Any
    ) -> dict[str, Any]:
        """Change a JAudio program's envelope, oscillators or effects.

        The change is one undoable edit.

        Args:
            number: The program's number.
            revision: The archive revision displayed by the page. Refuse the
                edit if the archive has changed since that revision.
            change: A JAudioInstrumentEdit.

        Returns:
            The edit's changed, dirty and editRevision fields, or an error.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = _editable(session, bank_index, revision)
            if isinstance(item, dict):
                return item

            check_program_number(number)
            program = archive.banks[bank_index].programs[number]
            zones = program.zones
            drums = bank_jaudio.is_drum_program(item, number, program.kind)
            if drums is None or not zones:
                raise SessionError(f"program {number!r} isn't a JAudio program that plays something")

            changed = bank_jaudio.edited_zones(zones, drums, change)
            if changed == zones:
                return {"changed": False, "dirty": archive.history.is_modified, "editRevision": revision}

            what = "a drum key" if drums else "the instrument"
            result = run_edit(
                session,
                f"Change {what} of program {number} of {bank_name(bank_index, item)}",
                lambda: program.set(changed),
            )
        return self._reported(result)

    @rpc("desktop.snapBankEnvelope")
    def snap_envelope(
        self, session_id: str, bank_index: Any, number: Any, regions: Any, envelope: Any
    ) -> dict[str, Any]:
        """Return an envelope as a JAudio program's regions would store it.

        JAudio stores envelopes with less precision than the page edits
        them. The result is the envelope that reads back after storing, so
        the page can show it before the edit is made. Nothing changes.

        Args:
            number: The program's number.
            regions: Indexes into BankProgram.regions, None for the whole
                program.
            envelope: A BankEnvelope.

        Returns:
            {"envelope": BankEnvelope}.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            item = bank_of(session, bank_index)
            check_program_number(number)
            program = session.archive.banks[bank_index].programs[number]
            zones = program.zones
            drums = bank_jaudio.is_drum_program(item, number, program.kind)
            if drums is None or not zones:
                raise SessionError(f"program {number!r} isn't a JAudio program that plays something")

        # Zones are immutable, so the envelope is encoded without the lock.
        return {"envelope": bank_jaudio.snapped_envelope(zones, drums, regions, envelope)}

    @rpc("desktop.moveBankProgram")
    def move_program(
        self, session_id: str, bank_index: Any, number: Any, to: Any, revision: Any, copy: Any
    ) -> dict[str, Any]:
        """Move a program to an empty number as one edit, or copy it there.

        Args:
            number: The program's number.
            to: The number it goes to.
            revision: The archive revision displayed by the page. Refuse the
                edit if the archive has changed since that revision.
            copy: Keep the original program when creating the destination.

        Returns:
            The edit's changed, dirty and editRevision fields, or an error.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = _editable(session, bank_index, revision)
            if isinstance(item, dict):
                return item

            check_program_number(number)
            check_program_number(to)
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
            description = f"{verb} program {number} to {to} of {bank_name(bank_index, item)}"
            if copy:
                copied = [dataclasses.replace(zone, program=to) for zone in zones]
                result = run_edit(session, description, lambda: target.set(copied))
            else:
                result = run_edit(session, description, lambda: program.move(to))
        return self._reported(result)

    @rpc("desktop.addBankProgram")
    def add_program(self, session_id: str, bank_index: Any, revision: Any, wave: Any) -> dict[str, Any]:
        """Add a program that plays a bank wave on all keys and velocities.

        The addition is one undoable edit. The new program takes the lowest
        number that plays nothing.

        Args:
            revision: The archive revision displayed by the page. Refuse the
                edit if the archive has changed since that revision.
            wave: A wave number of BankDetails.waves, or None when the bank
                has no waves. None returns an error that says to import one.

        Returns:
            The edit's changed, dirty and editRevision fields with the new
            program's number, or an error.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            item = _editable(session, bank_index, revision)
            if isinstance(item, dict):
                return item

            if wave is None:
                return {"error": "No waves available. Import a wave first."}

            if not is_int(wave) or wave < 0:
                raise SessionError(f"bad wave {wave!r}")

            played = sources.instruments_of(archive.model, item).bank.programs
            numbers = bank_edits.program_numbers(item, ProgramKind.SINGLE)
            for number in numbers:
                if number >= len(played) or played[number] is None:
                    break
            else:
                return {"error": "No program numbers available. Remove a program before adding another."}

            instrument = Instrument(wave, original_key=DEFAULT_ORIGINAL_KEY)
            keys = range(MAX_VALUE + 1)
            zone = Zone(number, keys, keys, instrument)
            program = archive.banks[bank_index].programs[number]
            result = run_edit(
                session, f"Add program {number} to {bank_name(bank_index, item)}", lambda: program.set([zone])
            )
        if "error" not in result:
            result["number"] = number
        return self._reported(result)

    def _reported(self, result: dict[str, Any]) -> dict[str, Any]:
        """Notify on_edit of archive changes and return the edit result."""
        if result.get("changed") and self._on_edit is not None:
            self._on_edit()
        return result

    @rpc("desktop.exportBank", pass_window=True)
    def export(self, session_id: str, bank_index: Any, window: Window | None = None) -> dict[str, Any] | None:
        """Export a bank to a file selected by the user.

        The file is DLS, a SoundFont or the platform's bank file. A native
        export writes the bank's companion wave archive beside it when the
        format stores that archive as a separate file.

        Returns:
            BankExport with written paths or an error. None on cancellation.
        """
        return export_bank(self._sessions.get(session_id), bank_index, None, window)

    @rpc("desktop.exportBankPrograms", pass_window=True)
    def export_programs(
        self, session_id: str, bank_index: Any, programs: Any, window: Window | None = None
    ) -> dict[str, Any] | None:
        """Export selected bank programs while retaining their program numbers.

        Native bank exports leave unselected program numbers empty. The
        bank's companion wave archive is written in full when present.

        Args:
            programs: Program numbers that play something.

        Returns:
            BankExport with written paths or an error. None on cancellation.
        """
        if not isinstance(programs, list) or not programs:
            raise SessionError(f"bad programs {programs!r}")

        for number in programs:
            check_program_number(number)
        session = self._sessions.get(session_id)
        return export_bank(session, bank_index, list(dict.fromkeys(programs)), window)

    @rpc("desktop.importSoundFont", pass_window=True)
    def import_soundfont(
        self, session_id: str, bank_index: Any, paths: Any = None, window: Window | None = None
    ) -> dict[str, Any] | None:
        """Replace a bank's instruments with a DLS or SoundFont the user picks.

        The replacement is one undoable edit.

        Args:
            paths: A dropped file's path in a list. None asks for the file.

        Returns:
            BankImport with the edit fields and warnings on what plays
            differently, or an error. None if the dialog was cancelled.
        """
        result = import_instruments(self._sessions.get(session_id), bank_index, paths, window)
        if result is None:
            return None

        return self._reported(result)


def _bank_label(bank: model_items.Bank, index: int) -> str:
    return bank_name(index, bank)


def _editable(session: Session, bank_index: Any, revision: Any) -> model_items.Bank | dict[str, Any]:
    """Return an editable bank or an error response explaining the refusal.

    The edit is refused if the archive changed since the page's revision, or
    if the page can't edit the bank. Call with the session lock held.

    Raises:
        SessionError: If the archive has no such bank.
    """
    if revision != session.archive.history.revision:
        return {"error": CHANGED}

    item = bank_of(session, bank_index)
    problem = _edit_problem(session.archive, item)
    if problem is not None:
        return {"error": problem}

    return item


def _check_stored(archive: Archive, program: Any, wanted: list[Zone] | None, kind: ProgramKind | None) -> list[str]:
    """Check that stored regions preserve the edited key and velocity coverage.

    Region boundaries may change during encoding. For example, a DS key split
    with too many regions becomes a drum set containing one region per key.
    Adjacent regions with identical settings may be combined.

    Args:
        kind: The program's kind before the edit. A program that was a drum
            set already gets no note for staying one.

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
        raise Refused(
            f"{platform_name(archive)} banks can't store these regions as they are. "
            f"They'd become {plural(count, 'region')}."
        )
    if kind is not ProgramKind.DRUM_SET and program.kind is ProgramKind.DRUM_SET and needs_drum_set(wanted):
        return [DRUM_SET_NOTE.format(platform=platform_name(archive), count=KEY_SPLIT_RANGES)]

    return []


def _plays_as_wanted(zone: Zone, stored: list[Zone]) -> bool:
    """Return whether stored zones cover every key and velocity of zone.

    Waves aren't compared. Banks may renumber them as programs change.
    """
    for key in zone.keys:
        playing = sorted((each.velocities for each in stored if key in each.keys), key=lambda values: values.start)
        if not covers(playing, zone.velocities):
            return False

    return True


def _edit_problem(archive: Archive, bank: model_items.Bank) -> str | None:
    """Return the reason a bank's regions cannot be edited.

    Return None if editing is allowed. The caller must hold the session lock.
    """
    model = archive.model
    if capabilities_of(model).read_only:
        return READ_ONLY

    file = bank.file
    if file is None or file.is_external:
        return "The bank's file isn't in the archive, so its instruments can't be changed."

    return None
