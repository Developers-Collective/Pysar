import logging
from collections.abc import Callable
from typing import Any

from pysar_core.formats.nitro.sbnk import WAVE_ARC_SLOTS
from pysar_core.handles import Archive
from pysar_core.model import bank_edits, sources, wave_contents
from pysar_core.model import items as model_items
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.stored_waves import stored_waves, wave_header
from pysar_core.model.wave_archive_numbers import bank_slots, wave_archives_named_by
from pysar_core.sounds.nitro import BankWaves as NitroWaves

from pysar.ui.common import is_int
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.sessions import SessionError
from pysar.ui.views.bank_common import EXPECTED
from pysar.ui.views.bank_details import bank_wave_row, wave_archive_numbers, wave_archive_row
from pysar.ui.views.view_edits import Refused
from pysar.ui.wording.errors import sentence

logger = logging.getLogger(__name__)


def wave_choices(archive: Archive, bank: model_items.Bank) -> list[dict[str, Any]]:
    """Return the waves available for assignment to the bank's regions.

    The caller must hold the session lock.

    List available stored waves by wave archive and index. Other resolved
    bank waves and DS synthesized waves appear last. Return an empty list
    if the bank's instruments cannot be read.
    """
    model = archive.model
    numbers = wave_archive_numbers(model)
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
        described = wave_archive_row(wave_archive, numbers, own=own)
        for index, facts in enumerate(_headers(model, wave_archive, located)):
            number = located.get((id(wave_archive), index))
            if number is not None:
                numbered.add(number)
            row = {"number": number, "kind": "wave", "duty": None, "waveArchive": described, "index": index}
            row.update(facts)
            listed.append(row)

    unlisted = [number for number in located.values() if number not in numbered]
    for number in sorted(unlisted) + synthesized:
        listed.append(bank_wave_row(model, bank, waves, number, numbers))

    return listed


def _headers(model: Any, wave_archive: Any, located: dict[tuple[int, int], int]) -> list[dict[str, Any]]:
    """Return sample counts and audio formats for the archive's waves.

    If the archive cannot be read, return error entries up to the highest
    index referenced by the bank.
    """
    nothing = {"sampleRate": None, "sampleCount": None, "channels": None, "loops": None}
    try:
        stored = stored_waves(model, wave_archive)
    except (*EXPECTED, IndexError) as error:
        indexes = [index for (archive_id, index) in located if archive_id == id(wave_archive)]
        count = max(indexes, default=-1) + 1
        missing = dict(nothing)
        missing["error"] = sentence(error)
        return [missing] * count

    facts = []
    for index, wave in enumerate(stored.waves):
        try:
            if stored.headers is not None:
                header = stored.headers[index]
            else:
                header = wave_header(model.family, model.platform, wave, whole=stored.whole)
        except (*EXPECTED, IndexError) as error:
            missing = dict(nothing)
            missing["error"] = sentence(error)
            facts.append(missing)
            continue

        facts.append(
            {
                "sampleRate": header.sample_rate,
                "sampleCount": header.sample_count,
                "channels": header.channel_count,
                "loops": header.loop is not None,
                "error": None,
            }
        )

    return facts


def _playable(model: Any, bank: model_items.Bank) -> list[Any]:
    """Return the wave archives available to the bank.

    Include archives directly referenced by the bank. For 3DS, Wii U and
    Switch banks also include wave archives in groups containing the bank file.
    """
    capabilities = capabilities_of(model)
    if capabilities.bank_wave_archive_slots or capabilities.wave_systems:
        return [each for each in bank.wave_archives if each is not None]

    file = bank.file
    if file is None:
        return []

    if not capabilities.wave_archive_items:
        if file.wave_archive is None:
            return []

        return [file.wave_archive]

    numbers = wave_archive_numbers(model)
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


def numbered_pick(archive: Archive, bank: model_items.Bank, pick: Any) -> Callable[[], int]:
    """Validate a wave selection and prepare its bank-local wave number.

    Call the returned function inside an archive edit. An existing wave
    number is returned unchanged. An archive/index selection adds a bank
    reference if needed and returns its wave number.

    Args:
        pick: {"number": 2} selects a bank wave. {"waveArchive": 1, "index": 3}
            selects a stored wave. Set waveArchive to None for the bank file's
            own wave archive.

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
            raise Refused(
                f"{platform_name(model)} banks play from at most {WAVE_ARC_SLOTS} wave archives, "
                "and this bank has that many already."
            )
        if index >= wave_contents.wave_count(model, wave_archive):
            name = wave_archive_row(wave_archive, wave_archive_numbers(model))["name"]
            raise Refused(f"{name} has no wave {index}.")

        return bank_edits.instrument_wave(model, bank, wave_archive, index)

    return numbered
