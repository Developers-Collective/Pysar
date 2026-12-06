import logging
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

from pysar_core.handles import Sounds
from pysar_core.model import items as model_items
from pysar_core.model import wave_contents
from pysar_core.model.files import SoundFile
from pysar_core.model.stored_waves import wave_players

from pysar.ui.common import UNREADABLE, sound_name
from pysar.ui.wording.words import plural

logger = logging.getLogger(__name__)


@dataclass
class Users:
    """The bank regions and wave sounds that reference a stored wave.

    regions maps (bank index, program, group index) to key and velocity ranges.
    Each range contains inclusive lower and upper bounds. The group identifies
    a private bank-file copy or is NO_GROUP for the bank's own file. sounds
    contains the IDs of referencing wave sounds.
    """

    regions: dict[tuple[int, int, int], list[tuple[list[int], list[int]]]] = field(default_factory=dict)
    sounds: list[int] = field(default_factory=list)


NO_GROUP = -1


def users_of(model: Any) -> dict[tuple[int, int], Users]:
    """Index wave references by wave archive index and wave index.

    Call with the session lock held.

    Include regions in group copies of bank files because some games renumber
    bank waves per group. Wave sounds use only their entry's first note,
    matching game playback.
    """
    try:
        players = wave_players(model)
    except UNREADABLE:
        logger.exception("couldn't find what plays the waves")
        return {}

    numbers = _numbers(model.wave_archives)
    banks = _numbers(model.banks)
    groups = _numbers(model.groups)
    sounds = _numbers(model.sounds)
    found: dict[tuple[int, int], Users] = {}
    for (wave_archive, index), playing in players.items():
        number = numbers.get(id(wave_archive))
        if number is None:
            continue

        users = found[number, index] = Users()
        for region in playing.regions:
            group_id = NO_GROUP
            if region.group is not None:
                group_id = groups[id(region.group)]
            keys = [region.keys.start, region.keys.stop - 1]
            velocities = [region.velocities.start, region.velocities.stop - 1]
            key = banks[id(region.bank)], region.program, group_id
            users.regions.setdefault(key, []).append((keys, velocities))
        users.sounds = [sounds[id(sound)] for sound in playing.sounds]
    return found


def users_page(
    users: Users,
    banks: list[tuple[str, str | None, int]],
    groups: list[str],
    sound_names: dict[int, str],
) -> dict[str, Any]:
    """Return the instruments, wave sounds and banks that reference a wave.

    banks is indexed by bank ID. Each tuple contains the display name, stored
    name or None, and the number of sequence sounds using the bank. groups
    holds display names indexed by group ID. sound_names maps wave sound IDs
    to display names such as "#12 SE_JUMP".
    """
    instruments = []
    for (bank_id, program, group_id), regions in sorted(users.regions.items()):
        group = None
        if group_id != NO_GROUP:
            group = groups[group_id]
        ranges = [{"keys": keys, "velocities": velocities} for keys, velocities in regions]
        instruments.append(
            {"bankId": bank_id, "bank": banks[bank_id][0], "program": program, "group": group, "regions": ranges}
        )

    sounds = [{"soundId": sound_id, "name": sound_names[sound_id], "type": "WAVE"} for sound_id in users.sounds]
    bank_ids = {bank_id for bank_id, _, _ in users.regions}
    bank_rows = [
        {"bankId": bank_id, "name": banks[bank_id][1], "sounds": banks[bank_id][2]} for bank_id in sorted(bank_ids)
    ]
    return {"instruments": instruments, "sounds": sounds, "banks": bank_rows}


def delete_problem(users: Users, *, records: bool) -> str | None:
    """Return a reason to block wave deletion or None if deletion is allowed.

    Args:
        users: Bank regions and sounds that reference the wave.
        records: Whether the wave is a record of a JAudio wave system. Those
            have no wave file of their own.
    """
    if records:
        return "The game finds this wave by its ID. Replace its audio instead."

    instruments, sounds = len(users.regions), len(users.sounds)
    if not instruments and not sounds:
        return None

    playing = []
    if instruments:
        playing.append(plural(instruments, "instrument"))
    if sounds:
        playing.append(plural(sounds, "sound"))

    if instruments + sounds == 1:
        return f"{playing[0]} still plays this wave. Give it another wave first."

    return f"{' and '.join(playing)} still play this wave. Give them another wave first."


def _numbers(items: list[Any]) -> dict[int, int]:
    """Map id(item) to its index."""
    return {id(item): index for index, item in enumerate(items)}


def archive_summaries(model: Any, counts: list[int | str], handles: Sounds) -> list[dict[str, Any]]:
    """Return names, ownership information and wave counts for each archive.

    counts holds each wave archive's number of waves, or the message why its
    waves can't be read. An unnamed wave archive is labelled after the banks
    or wave sounds that play from it. Call with the session lock held.
    """
    try:
        playing = wave_contents.WaveArchiveUsers(model)
    except UNREADABLE:
        playing = None
    banks_of: dict[int, list[str]] = {}
    for bank_id, bank in enumerate(model.banks):
        if bank.file is not None:
            banks_of.setdefault(id(bank.file), []).append(bank.name or f"BANK_{bank_id}")

    # Group copies can reference different waves from the bank's own file.
    for group_id, group in enumerate(model.groups):
        for item in group.items:
            if isinstance(item.copy, SoundFile) and id(item.file) in banks_of:
                named = f"{banks_of[id(item.file)][0]} ({group.name or f'Group {group_id}'})"
                banks_of.setdefault(id(item.copy), []).append(named)
    sounds_of: dict[int, list[str]] = {}
    for sound_id, sound in enumerate(model.sounds):
        if isinstance(sound, model_items.WaveSound) and sound.file is not None:
            sounds_of.setdefault(id(sound.file), []).append(sound_name(sound_id, handles[sound_id]))
    summaries = []
    for index, wave_archive in enumerate(model.wave_archives):
        banks, sounds = [], []
        if playing is not None:
            for file in playing.of(wave_archive):
                banks.extend(banks_of.get(id(file), []))
                sounds.extend(sounds_of.get(id(file), []))
        owner, names = None, []
        if banks:
            owner, names = "bank", banks
        elif sounds:
            owner, names = "waveSounds", sounds

        if wave_archive.name:
            label = wave_archive.name
        elif names:
            label = names[0]
            if len(names) > 1:
                label = f"{names[0]} +{len(names) - 1}"
        else:
            label = f"Wave archive {index}"
        count, error = counts[index], None
        if isinstance(count, str):
            count, error = None, count
        summaries.append(
            {
                "index": index,
                "name": wave_archive.name or None,
                "label": label,
                "owner": owner,
                "owners": names[:8],
                "ownerCount": len(names),
                "count": count,
                "error": error,
            }
        )
    return summaries


def bank_names(model: Any) -> list[tuple[str, str | None, int]]:
    """Return (display name, stored name, sequence sound count) per bank.

    An unnamed bank returns a tuple such as ("BANK_3", None, 2). Call with the
    session lock held.
    """
    numbers = {id(bank): index for index, bank in enumerate(model.banks)}
    playing: Counter[int] = Counter()
    for sound in model.sounds:
        if isinstance(sound, model_items.SequenceSound):
            playing.update({numbers[id(bank)] for bank in sound.banks if bank is not None and id(bank) in numbers})
    return [(bank.name or f"BANK_{index}", bank.name or None, playing[index]) for index, bank in enumerate(model.banks)]
