from typing import Any

from pysar_core import Family, Platform, PysarCoreError
from pysar_core.formats import FileKind
from pysar_core.formats.nw.grp import LoadFlag
from pysar_core.model import group_loads
from pysar_core.model.files import RawWaveData, SoundFile, WaveArchive
from pysar_core.model.items import Bank, Group, GroupLoad, SequenceSound, Sound, SoundSet, StreamSound, WaveSound
from pysar_core.model.nitro.groups import PARTS, kind_of
from pysar_core.model.nitro.sequences import archive_file

from pysar.ui.common import index_of

# The page's GroupFileKind names. Keep in sync with web/shared/groups.ts.
KINDS = {
    FileKind.SEQUENCE: "sequence",
    FileKind.SEQUENCE_ARCHIVE: "sequenceArchive",
    FileKind.BANK: "bank",
    FileKind.WAVE_ARCHIVE: "waveArchive",
    FileKind.WAVE_SOUND: "waveSoundData",
    FileKind.STREAM_PREFETCH: "streamPrefetch",
    FileKind.STREAM: "stream",
    FileKind.GROUP: "group",
}

# Words for load flags. LoadFlag.ALL is shown as "Everything".
PART_WORDS = (
    (LoadFlag.SEQ, "sequence"),
    (LoadFlag.WSD, "wave sound data"),
    (LoadFlag.BANK, "banks"),
    (LoadFlag.WARC, "wave archives"),
)


def files_loaded(model: Any, group: Group) -> list[tuple[Any, int]]:
    """Return (file, size in bytes) for each file the group makes the game load.

    A stored entry's size includes the waves a Wii group stores with it. Waves
    that several of the group's files share count with the first of them only,
    so the sizes add up to what the group stores. DS groups store no files, so
    the result lists the files of what the group loads, each once.
    """
    if model.platform is Platform.DS:
        files: dict[int, Any] = {}
        for load in group.loads:
            for each in _ds_loaded(load):
                if not isinstance(each, SoundSet):
                    files.setdefault(id(each), each)
        return [(file, _size(file) or 0) for file in files.values()]

    found = []
    for entry, (waves, _) in zip(group.items, _wave_shares(model, group), strict=True):
        found.append((entry.file, _stored_size(entry.copy_or_file, waves)))
    return found


def _ds_loaded(load: GroupLoad) -> list[Any]:
    """Return the DS resources selected by a group entry's load flags.

    A sequence may load its file, banks and wave archives. A bank may load its
    file and wave archives. Each resource category requires its corresponding
    load flag. A sequence archive without a separate file is represented by
    its sound set.
    """
    item, parts = load.item, load.parts
    loaded: list[Any] = []
    banks: list[Bank] = []
    if isinstance(item, SequenceSound):
        banks = [bank for bank in item.banks if bank is not None]
        if parts & LoadFlag.SEQ:
            loaded.append(item.file)
    elif isinstance(item, SoundSet):
        if parts & LoadFlag.SEQ:
            loaded.append(archive_file(item) or item)
    elif isinstance(item, Bank):
        banks = [item]
    elif isinstance(item, WaveArchive) and parts & LoadFlag.WARC:
        loaded.append(item)
    if parts & LoadFlag.BANK:
        loaded.extend(bank.file for bank in banks)
    if parts & LoadFlag.WARC:
        for bank in banks:
            loaded.extend(bank.wave_archives)
    return [each for each in loaded if each is not None]


def stored_files(model: Any, group: Group, names: dict[int, str]) -> list[dict[str, Any]]:
    """Return a row describing each file stored in the group.

    On the 3DS and Wii U, neededBy names the loads that need the file. On the
    Wii, the row of the first file that uses a wave archive counts its waves.
    A later file that shares them names that first file in sharesWaves.
    """
    needed_by: dict[int, list[str]] = {}
    for load in group.loads:
        if load.item is None:
            continue

        for file in group_loads.needed_files(model, load.item, load.parts):
            needed_by.setdefault(id(file), []).append(item_name(model, load.item))
    rows: list[dict[str, Any]] = []
    shares = _wave_shares(model, group)
    for entry, (item, (waves, counted_by)) in enumerate(zip(group.items, shares, strict=True)):
        file, stored = item.file, item.copy_or_file
        users = needed_by.get(id(file), [])
        wave_size = None
        if waves is not None:
            wave_size = _size(waves)

        shares_waves = None
        if counted_by is not None:
            shares_waves = rows[counted_by]["name"]

        rows.append(
            {
                "entry": entry,
                "id": _file_id(model, file),
                "kind": _kind(file),
                "name": names.get(id(file)) or unnamed(file),
                "size": _stored_size(stored, waves),
                "waves": wave_size,
                "sharesWaves": shares_waves,
                "copy": item.copy is not None,
                "neededBy": _listed(users),
            }
        )
    return rows


def ds_files(model: Any, group: Group, names: dict[int, str]) -> list[dict[str, Any]]:
    """Return one row per file loaded by a DS group, without duplicates."""
    files: dict[int, Any] = {}
    needed_by: dict[int, list[str]] = {}
    for load in group.loads:
        for each in _ds_loaded(load):
            if isinstance(each, SoundSet):
                continue

            files.setdefault(id(each), each)
            needed_by.setdefault(id(each), []).append(item_name(model, load.item))
    return [
        {
            "entry": None,
            "id": _file_id(model, file),
            "kind": _kind(file),
            "name": names.get(id(file)) or unnamed(file),
            "size": _size(file) or 0,
            "waves": None,
            "sharesWaves": None,
            "copy": False,
            "neededBy": _listed(needed_by.get(key, [])),
        }
        for key, file in files.items()
    ]


def load_row(model: Any, group: Group, entry: int, load: GroupLoad) -> dict[str, Any]:
    """Serialize a group load entry with its resource name and load flags."""
    item = load.item
    sound_id = None
    if isinstance(item, Sound):
        sound_id = index_of(model.sounds, item)

    return {
        "entry": entry,
        "kind": _item_kind(item),
        "name": item_name(model, item),
        "parts": _parts(model, item, load.parts),
        "soundId": sound_id,
    }


def file_names(model: Any) -> dict[int, str]:
    """Map id(file) to a display name.

    Names come from the sounds using a file or from its bank, sound set or
    wave archive.
    """
    sounds_of: dict[int, list[str]] = {}
    for sound_id, sound in enumerate(model.sounds):
        name = sound.name or f"SOUND_{sound_id}"
        if sound.file is not None:
            sounds_of.setdefault(id(sound.file), []).append(name)
        prefetch = getattr(sound, "prefetch", None)
        if prefetch is not None:
            sounds_of.setdefault(id(prefetch), []).append(name)
    names = {key: _listed(each) or "" for key, each in sounds_of.items()}
    for index, bank in enumerate(model.banks):
        if bank.file is not None:
            names[id(bank.file)] = bank.name or f"BANK_{index}"
    for index, sound_set in enumerate(model.sound_sets):
        # A sound set may identify one shared sequence archive or wave sound
        # data file. Sets spanning several files have no single file to name.
        file = archive_file(sound_set)
        if file is not None:
            names[id(file)] = sound_set.name or f"Set {index}"
    for index, wave_archive in enumerate(model.wave_archives):
        names[id(wave_archive)] = wave_archive.name or f"Wave archive {index}"
    return names


def item_name(model: Any, item: Any) -> str:
    """Return the item's stored name or a label based on its kind and index.

    For example, an unnamed bank at index 3 becomes "BANK_3". None is shown
    as "Nothing".
    """
    if item is None:
        return "Nothing"

    if item.name:
        return str(item.name)

    if isinstance(item, Sound):
        return f"SOUND_{index_of(model.sounds, item)}"

    if isinstance(item, Bank):
        return f"BANK_{index_of(model.banks, item)}"

    if isinstance(item, SoundSet):
        return f"Set {index_of(model.sound_sets, item)}"

    if isinstance(item, WaveArchive):
        return f"Wave archive {index_of(model.wave_archives, item)}"

    return "Unnamed"


def _item_kind(item: Any) -> str:
    """Return the page's GroupLoadKind for an item."""
    if isinstance(item, SequenceSound):
        return "sequence"

    if isinstance(item, WaveSound):
        return "waveSound"

    if isinstance(item, StreamSound):
        return "stream"

    if isinstance(item, SoundSet):
        return "soundSet"

    if isinstance(item, Bank):
        return "bank"

    if isinstance(item, WaveArchive):
        return "waveArchive"

    return "none"


def _parts(model: Any, item: Any, parts: LoadFlag) -> str:
    """Name the parts of an item a group loads, like "Banks and wave archives".

    The DS only honours the flags that fit the item's kind, so the other
    flags are left out there.
    """
    if model.platform is Platform.DS:
        kind = kind_of(item)
        fitting = LoadFlag(0)
        if kind is not None:
            for part in PARTS.get(kind, {}).values():
                fitting |= part
        parts = LoadFlag(parts & fitting)
        if isinstance(item, SoundSet):
            if parts & LoadFlag.SEQ:
                return "Sequence archive"

            return "Nothing"

        if isinstance(item, Bank):
            words = [
                word for flag, word in ((LoadFlag.BANK, "bank"), (LoadFlag.WARC, "its wave archives")) if parts & flag
            ]
            return _joined(words)
    elif int(parts) == int(LoadFlag.ALL):
        return "Everything"

    return _joined([word for flag, word in PART_WORDS if parts & flag])


def _joined(words: list[str]) -> str:
    if not words:
        return "Nothing"

    text = words[0]
    if len(words) > 1:
        text = f"{', '.join(words[:-1])} and {words[-1]}"
    return text[:1].upper() + text[1:]


def _kind(file: Any) -> str:
    if isinstance(file, RawWaveData):
        return "waves"

    try:
        kind = file.kind
    except (PysarCoreError, ValueError):
        kind = None
    return KINDS.get(kind, "other")


def unnamed(file: Any) -> str:
    if isinstance(file, WaveArchive):
        return "A wave archive"

    return "Unused file"


def _file_id(model: Any, file: Any) -> int | None:
    """Return a file's index among the model's files.

    A wave archive's index counts among the wave archives instead.
    """
    if isinstance(file, WaveArchive):
        return index_of(model.wave_archives, file)

    return index_of(model.files, file)


def _waves_of(model: Any, file: Any) -> Any:
    """Return the waves a Wii group stores with a file, else None."""
    if model.family is Family.NW4R and isinstance(file, SoundFile):
        return file.wave_archive

    return None


def _wave_shares(model: Any, group: Group) -> list[tuple[Any, int | None]]:
    """Return which waves each entry of a Wii group counts toward its size.

    Several files in one group can use the same wave archive, like the sound
    effect banks of NSMB Wii. The group stores those waves once. The first
    entry that uses them counts them, as (waves, None). A later entry counts
    none and gives the index of that first entry, as (None, index). An entry
    without waves gives (None, None).
    """
    first: dict[int, int] = {}
    shares: list[tuple[Any, int | None]] = []
    for entry, item in enumerate(group.items):
        waves = _waves_of(model, item.copy_or_file)
        if waves is None:
            shares.append((None, None))
            continue

        counted_by = first.setdefault(id(waves), entry)
        if counted_by == entry:
            shares.append((waves, None))
        else:
            shares.append((None, counted_by))

    return shares


def _stored_size(stored: Any, waves: Any) -> int:
    """Return the combined byte count of a stored file and its counted waves."""
    size = _size(stored) or 0
    if waves is not None:
        wave_size = _size(waves) or 0
        size += wave_size

    return size


def _listed(names: list[str]) -> str | None:
    """Summarize unique names as "A" or "A and 3 more".

    Return None if names is empty.
    """
    unique = list(dict.fromkeys(names))
    if not unique:
        return None

    if len(unique) == 1:
        return unique[0]

    return f"{unique[0]} and {len(unique) - 1} more"


def _size(file: Any) -> int | None:
    """Return a file's size in bytes, None if its contents can't be written."""
    try:
        return int(file.size)
    except (PysarCoreError, ValueError):
        return None
