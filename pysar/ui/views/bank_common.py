from collections.abc import Callable
from itertools import islice
from pathlib import Path
from typing import Any

from pysar_core import PysarCoreError
from pysar_core.handles import Archive
from pysar_core.model import bank_edits, sources
from pysar_core.model import items as model_items
from pysar_core.model.bank_edits import PROGRAMS

from pysar.ui.common import is_int
from pysar.ui.sessions.sessions import Session, SessionError
from pysar.ui.views.view_edits import Refused, editing
from pysar.ui.wording.errors import failed

# Errors from bad files rather than bugs. These aren't logged.
EXPECTED = (PysarCoreError, OSError, ValueError)

# MIDI keys and most instrument settings use seven-bit values.
MAX_VALUE = 127

# Bound the work accepted from a single file drop.
MAX_DROPPED = 128


def bank_of(session: Session, bank_index: Any) -> model_items.Bank:
    """Return the bank at the given index.

    The caller must hold the session lock. Raise SessionError if bank_index
    is not a valid bank index.
    """
    banks = session.archive.model.banks
    if not is_int(bank_index) or not 0 <= bank_index < len(banks):
        raise SessionError(f"{session.title} has no bank {bank_index!r}.")

    return banks[bank_index]


def same_bank(model: Any, bank_index: int, item: model_items.Bank) -> bool:
    banks = model.banks
    return 0 <= bank_index < len(banks) and banks[bank_index] is item


def bank_name(index: int, bank: model_items.Bank) -> str:
    return bank.name or f"BANK_{index}"


def run_edit(session: Session, description: str, change: Callable[[], Any]) -> dict[str, Any]:
    """Apply the provided change as one undoable archive edit.

    The caller must hold the session lock.

    Returns:
        The changed flag, archive revision and dirty state. A refused edit
        returns an error message and optional technical details instead.
    """
    try:
        with editing(session, description) as edited:
            change()
    except Refused as error:
        return failed(error)
    except EXPECTED as error:
        return failed(error)

    return edited.page()


def check_program_number(number: Any) -> None:
    """Raise SessionError if number is not a supported program number."""
    if not is_int(number) or number not in PROGRAMS:
        raise SessionError(f"bad program number {number!r}")


def dropped_files(paths: Any, extensions: tuple[str, ...], kinds: str, multiple: bool) -> list[Path] | dict[str, Any]:
    """Validate dropped files and return their paths without duplicates.

    The original file order is preserved. Each path must identify an existing
    file with a supported extension.

    Args:
        extensions: Accepted lowercase suffixes, such as ".wav".
        kinds: Description of accepted files for the error message, such as
            "a DLS file or SoundFont".
        multiple: Whether the destination accepts more than one file.

    Returns:
        The validated paths or a dictionary containing an error message.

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


def free_numbers(archive: Archive, bank: model_items.Bank, count: int) -> list[int]:
    """Return up to count available program numbers in ascending order.

    A program number is available if the bank supports the number and no
    instrument currently occupies it.
    """
    played = sources.instruments_of(archive.model, bank).bank.programs
    numbers = bank_edits.program_numbers(bank)
    free = (number for number in numbers if number >= len(played) or played[number] is None)
    return list(islice(free, count))
