import logging
from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, FileType, Window
from pysar_core.model import items as model_items
from pysar_core.model import sources
from pysar_core.model.capabilities import capabilities_of

from pysar.ui.sessions.sessions import Session
from pysar.ui.views.bank_common import EXPECTED, bank_name, bank_of, dropped_files, same_bank
from pysar.ui.views.bank_details import extension_of
from pysar.ui.views.view_edits import editing
from pysar.ui.wording.edits import READ_ONLY
from pysar.ui.wording.errors import failed

logger = logging.getLogger(__name__)

DLS_FILES = FileType("DLS", ("dls",))
SOUNDFONTS = FileType("SoundFont", ("sf2",))
INSTRUMENT_FILES = FileType("DLS or SoundFont", ("dls", "sf2"))
INSTRUMENT_EXTENSIONS = (".dls", ".sf2")


def _prepared(bank: Any, path: Path) -> Any:
    """Prepare instruments for import or return an error response."""
    try:
        return bank.prepare_soundfont(path)
    except EXPECTED as error:
        return failed(error, f"{path.name} couldn't be imported")
    except Exception as error:
        logger.exception("couldn't read the instruments of %s", path)
        return failed(error, f"{path.name} couldn't be imported")


def _imported(
    session: Session, bank_index: int, item: model_items.Bank, name: str, path: Path, prepared: Any
) -> dict[str, Any]:
    """Import the prepared instruments as one undoable archive edit.

    Acquire the session lock and verify that the destination bank still
    occupies the same index before applying the import. Refuse the import if
    the bank file or conversion target changed after preparation.

    Args:
        item: The bank selected before reading the file. The import is refused
            if this bank no longer occupies bank_index.
        name: The bank's name for the edit description.
        prepared: The result of Bank.prepare_soundfont().

    Returns:
        The archive edit state, imported file name and conversion warnings.
        A failed import returns an error response instead.
    """
    with session.lock:
        if not same_bank(session.archive.model, bank_index, item) or not prepared.current:
            return {"error": f"The archive changed meanwhile. Import {path.name} again."}

        try:
            # The edit is refused if the tab closed while the file was read.
            with editing(session, f"Import {path.name} into {name}") as edited:
                warnings = prepared.apply()
        except EXPECTED as error:
            return failed(error)
        except Exception as error:
            logger.exception("couldn't import the instruments of %s", path)
            return failed(error, f"{path.name} couldn't be imported")

    result = edited.page()
    result.update(warnings=warnings, file=path.name)
    return result


def export_bank(
    session: Session, bank_index: Any, programs: list[int] | None, window: Window | None
) -> dict[str, Any] | None:
    """Export a bank or selected programs to a file chosen by the user.

    The file can be DLS, a SoundFont or the platform's native bank format.
    Pass programs to export only those program numbers. Each selected program
    must contain an instrument.

    Returns:
        A dictionary containing the written paths or an error message.
        Return None if the user cancels the file dialog.
    """
    with session.lock:
        item = bank_of(session, bank_index)
        name = bank_name(bank_index, item)
        extension = extension_of(session.archive, item)
        platform = session.archive.platform
        if programs is not None:
            try:
                played = sources.instruments_of(session.archive.model, item).bank.programs
            except EXPECTED as error:
                return failed(error)

            for number in programs:
                if number >= len(played) or played[number] is None:
                    return {"error": f"Program {number} plays nothing."}

    if window is None:
        return {"error": "Banks can't be exported here."}

    types = [DLS_FILES, SOUNDFONTS]
    if extension:
        types.append(FileType(f"{platform.value} bank", (extension[1:],)))
    if programs is not None:
        if len(programs) == 1:
            name = f"{name} program {programs[0]}"
        else:
            name = f"{name} programs"
    chosen = window.save_dialog(types, name=f"{name}.dls", directory=session.path.parent)
    if chosen is None:
        return None

    # A name without an offered extension gets DLS, the dialog's first type.
    offered = {".dls", ".sf2"}
    if extension:
        offered.add(extension)
    path = chosen
    if chosen.suffix.lower() not in offered:
        path = chosen.with_name(f"{chosen.name}.dls")

    try:
        with session.lock:
            if bank_of(session, bank_index) is not item:
                return {"error": "The archive changed meanwhile. Export the bank again."}

            written = session.archive.banks[bank_index].export(path, programs=programs)
    except EXPECTED as error:
        return failed(error, f"Couldn't export {name}")
    except Exception as error:
        logger.exception("couldn't export %s", path)
        return failed(error, f"Couldn't export {name}")

    return {"paths": [str(each) for each in written]}


def import_instruments(
    session: Session, bank_index: Any, paths: Any = None, window: Window | None = None
) -> dict[str, Any] | None:
    """Replace a bank's instruments with those from a DLS file or SoundFont.

    The replacement is one undoable edit. Pass paths as a list containing a
    dropped file's path. If paths is omitted, ask the user to select a file.

    Returns:
        The archive edit state and warnings about changes to playback. A
        failed import returns an error response. Return None if the user
        cancels the file dialog.
    """
    with session.lock:
        item = bank_of(session, bank_index)
        name = bank_name(bank_index, item)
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

        chosen = window.open_dialog([INSTRUMENT_FILES, DLS_FILES, SOUNDFONTS, ALL_FILES], directory=session.path.parent)
        if not chosen:
            return None

        path = Path(chosen[0])

    # Prepare the import without holding the archive lock so other views stay
    # responsive. This step only reads the bank file and conversion target.
    prepared = _prepared(bank, path)
    if isinstance(prepared, dict):
        return prepared

    return _imported(session, bank_index, item, name, path, prepared)
