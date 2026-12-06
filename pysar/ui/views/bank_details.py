import logging
from typing import Any

from pysar_core import Family
from pysar_core.formats.nitro.sbnk import INST_PSG
from pysar_core.formats.nw4r.rbnk import HAS_SECTION_TABLE, INSTRUMENT_VOLUMES, Rbnk
from pysar_core.handles import Archive
from pysar_core.model import items as model_items
from pysar_core.model import sources
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.wave_archive_numbers import wave_archives_named_by
from pysar_core.sounds.banks import zones_of
from pysar_core.sounds.jaudio2_banks import envelope_is_table
from pysar_core.sounds.nitro import BankWaves

from pysar.ui.common import sound_name
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.views import bank_jaudio
from pysar.ui.views.bank_common import EXPECTED, bank_name
from pysar.ui.wording.errors import failed, sentence

logger = logging.getLogger(__name__)

# Sounds listed per bank. The total count is reported separately.
USERS_LIMIT = 1000


def _stores(family: Family) -> dict[str, Any]:
    """Return the instrument settings supported by an archive family.

    The result describes which settings can be stored in a region. JAudio
    also supports settings shared by every region of a program.
    """
    ds = family is Family.NITRO
    nw = family in (Family.CTR, Family.CAFE)
    jaudio = family in (Family.JAUDIO1, Family.JAUDIO2)
    stores: dict[str, Any] = {
        "hold": not ds,
        "volume": not ds,
        "tune": not ds,
        "velocities": not ds,
        "alternateAssign": not ds and not jaudio,
        "interpolation": nw,
        "surroundPan": nw,
    }
    if jaudio:
        stores.update(pan=False, rootKey=False, playsToEnd=False, envelope="program")

    if ds:
        # A DS region that plays to the end stores 0xFF as its release.
        stores["releaseToEnd"] = False

    return stores


def bank_stores(model: Any, bank: model_items.Bank) -> dict[str, Any]:
    """Return the editable region settings supported by the bank's format.

    Wii banks older than RBNK 1.1 keep fewer settings.
    """
    stores = _stores(model.family)
    file = bank.file
    contents = None
    if file is not None and not file.is_external and not file.is_empty:
        contents = file.peek_contents()

    if isinstance(contents, Rbnk):
        tables = HAS_SECTION_TABLE.available_in(contents.version)
        volumes = INSTRUMENT_VOLUMES.available_in(contents.version)
        stores.update(hold=tables, velocities=tables, alternateAssign=tables, volume=volumes, tune=volumes)
        if not tables:
            stores["playsToEnd"] = False

    return stores


def bank_rows(archive: Archive) -> list[dict[str, Any]]:
    """Return a row for each bank with its program and sound counts.

    The caller must hold the session lock. An unreadable bank remains in the
    result with an error message instead of a program count.
    """
    model = archive.model
    numbers = wave_archive_numbers(model)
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
            error = sentence(error_)
        except Exception as error_:
            logger.exception("couldn't read the instruments of %s", model_items.describe(bank))
            error = sentence(error_)
        row = {
            "index": index,
            "name": bank_name(index, bank),
            "named": bool(bank.name),
            "programs": programs,
            "waveArchives": wave_archives_of(archive, bank, numbers),
            "sounds": users.get(id(bank), 0),
            "error": error,
        }
        rows.append(row)

    return rows


def wave_archive_numbers(model: Any) -> dict[int, int]:
    """Map id(wave archive item) to its index."""
    return {id(wave_archive): index for index, wave_archive in enumerate(model.wave_archives)}


def wave_archives_of(archive: Archive, bank: model_items.Bank, numbers: dict[int, int]) -> list[dict[str, Any]]:
    """Return the wave archives referenced by the bank.

    The caller must hold the session lock.

    DS banks reference wave archives through slots. Wii banks have their own
    wave archive. Newer platforms store wave archive numbers in the bank file.
    """
    model = archive.model
    capabilities = capabilities_of(model)

    # JAudio banks list one wave archive for each group in their wave system.
    if capabilities.bank_wave_archive_slots or capabilities.wave_systems:
        return [wave_archive_row(each, numbers) for each in bank.wave_archives if each is not None]

    file = bank.file
    if file is None:
        return []

    if capabilities.wave_archive_items:
        try:
            named = sorted(wave_archives_named_by(file))
        except EXPECTED:
            return []

        count = len(model.wave_archives)
        rows = []
        for index in named:
            if index < count:
                row = wave_archive_row(model.wave_archives[index], numbers)
            else:
                row = {"index": index, "name": f"Wave archive {index}", "own": False}
            rows.append(row)

        return rows

    wave_archive = file.wave_archive
    if wave_archive is None:
        return []

    return [wave_archive_row(wave_archive, numbers, own=True)]


def wave_archive_row(wave_archive: Any, numbers: dict[int, int], own: bool = False) -> dict[str, Any]:
    """Return a wave archive's index, display name and ownership flag.

    The index is None for the raw wave data that the oldest Wii banks carry.

    Pass own=True when the wave archive belongs to the bank file itself.
    """
    index = numbers.get(id(wave_archive))
    name = getattr(wave_archive, "name", None)
    fallback = f"Wave archive {index}" if index is not None else "Raw wave data"
    return {"index": index, "name": name or fallback, "own": own}


def bank_details(archive: Archive, index: int, bank: model_items.Bank) -> dict[str, Any]:
    """Return the bank's programs, regions, waves and referencing sounds.

    The caller must hold the session lock. Basic bank information is still
    returned if its instruments cannot be read. In that case the result also
    contains an error message.
    """
    model = archive.model
    numbers = wave_archive_numbers(model)
    sounds, count = _users(archive, bank)
    file = bank.file
    details: dict[str, Any] = {
        "index": index,
        "name": bank_name(index, bank),
        "named": bool(bank.name),
        "platform": platform_name(model),
        "editRevision": archive.history.revision,
        "waveArchives": wave_archives_of(archive, bank, numbers),
        "sounds": sounds,
        "soundCount": count,
        "programs": [],
        "waves": [],
        "error": None,
        "fileExtension": extension_of(archive, bank),
        "canImport": file is not None and not file.is_external and not capabilities_of(model).read_only,
        "stores": bank_stores(model, bank),
        "sharesFileWith": _sharing(model, bank),
    }
    try:
        played = sources.instruments_of(model, bank).bank
    except EXPECTED as error:
        details.update(failed(error))
        return details
    except Exception as error:
        logger.exception("couldn't read the instruments of %s", model_items.describe(bank))
        details.update(failed(error))
        return details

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
                waves.add(velocity_region.instrument.wave)
                regions.append(_region(key_region, velocity_region))
        kind_name = kind.value if kind is not None else None
        entry = {
            "number": number,
            "kind": kind_name,
            "regions": regions,
        }
        if jaudio:
            zones = zones_of(program, number)
            extras, region_extras = bank_jaudio.program_extras(bank, number, kind, zones, details["stores"])
            entry.update(extras)
            for region, extra in zip(regions, region_extras, strict=True):
                region.update(extra)
        programs.append(entry)

    details["programs"] = programs
    details["waves"] = [bank_wave_row(model, bank, played.waves, number, numbers) for number in sorted(waves)]

    return details


def _region(key_region: Any, velocity_region: Any) -> dict[str, Any]:
    """Serialize the instrument settings for a key and velocity region."""
    instrument = velocity_region.instrument
    return {
        "keys": _span(key_region.keys),
        "velocities": _span(velocity_region.velocities),
        "wave": instrument.wave,
        "rootKey": instrument.original_key,
        "tune": instrument.tune,
        "volume": instrument.volume,
        "pan": instrument.pan,
        "envelope": {
            "attack": instrument.attack,
            "hold": instrument.hold,
            "decay": instrument.decay,
            "sustain": instrument.sustain,
            "release": instrument.release,
        },
        "ignoresNoteOff": instrument.ignores_note_off,
        "alternateAssign": instrument.alternate_assign,
        "interpolation": instrument.interpolation,
        "surroundPan": instrument.surround_pan,
        "envelopeTable": envelope_is_table(instrument.oscillators),
    }


def _sharing(model: Any, bank: model_items.Bank) -> list[int]:
    """Return the indexes of the other banks that play the same file.

    These banks share their instrument data. Editing the file through one
    bank changes the instruments of every bank in the result.
    """
    file = bank.file
    if file is None:
        return []

    return [index for index, each in enumerate(model.banks) if each is not bank and each.file is file]


def bank_wave_row(
    model: Any, bank: model_items.Bank, waves: Any, number: int, numbers: dict[int, int]
) -> dict[str, Any]:
    """Return the source and audio properties of a bank's wave number.

    Stored waves include their wave archive and index. DS square waves have
    kind="psg" and a duty value. DS noise sources have kind="noise".
    """
    wave: dict[str, Any] = {
        "number": number,
        "kind": "wave",
        "duty": None,
        "waveArchive": None,
        "index": None,
        "sampleRate": None,
        "sampleCount": None,
        "channels": None,
        "loops": None,
        "error": None,
    }
    if isinstance(waves, BankWaves):
        psg = waves.psg_data(number)
        if psg is not None:
            inst_type, (duty, _) = psg
            if inst_type == INST_PSG:
                wave.update(kind="psg", duty=duty)
            else:
                wave["kind"] = "noise"

            return wave

    try:
        wave_archive, index = sources.instrument_wave_of(model, bank, number)
        own = not capabilities_of(model).wave_archive_items
        wave.update(waveArchive=wave_archive_row(wave_archive, numbers, own=own), index=index)
        summary = waves.summary(number)
        wave.update(
            sampleRate=summary.sample_rate,
            sampleCount=summary.sample_count,
            channels=summary.channel_count,
            loops=summary.loops,
        )
    except (*EXPECTED, IndexError) as error:
        wave["error"] = sentence(error)

    return wave


def _users(archive: Archive, bank: model_items.Bank) -> tuple[list[dict[str, Any]], int]:
    """Return the sounds that reference a bank and their total count.

    The list contains at most USERS_LIMIT sounds. Each entry's slot identifies
    the first bank slot in that sound that references the given bank.
    """
    listed, count = [], 0
    handles = archive.sounds
    for sound_id, sound in enumerate(archive.model.sounds):
        if not isinstance(sound, model_items.SequenceSound):
            continue

        for index, each in enumerate(sound.banks):
            if each is bank:
                slot = index
                break
        else:
            continue

        count += 1
        if len(listed) < USERS_LIMIT:
            name = sound_name(sound_id, handles[sound_id])
            listed.append({"soundId": sound_id, "name": name, "soundType": "SEQ", "slot": slot})

    return listed, count


def extension_of(archive: Archive, bank: model_items.Bank) -> str | None:
    """Return the platform's bank file extension, like .sbnk.

    The result is None for a bank without a file.
    """
    file = bank.file
    kind = file.kind if file is not None else None
    if kind is None:
        return None

    return kind.extension(archive.family)


def _span(values: range) -> list[int]:
    """Return a range as its inclusive [first, last]."""
    return [values.start, values.stop - 1]
