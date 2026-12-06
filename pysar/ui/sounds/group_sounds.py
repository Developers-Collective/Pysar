from typing import Any

from pysar_core import Platform
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.items import Group, SequenceSound, SoundSet
from pysar_core.model.nitro.groups import kind_of
from pysar_core.model.nitro.sequences import sequence_archive_of


def group_sound_ids(model: Any) -> list[list[int]]:
    """Return the sorted IDs of the sounds that load from each group.

    The result has one list per group, in group order. A sound loads from a
    group that stores its file. DS groups store no files, so a DS group
    counts the sequences it loads directly or through their sequence archive.
    """
    by_file: dict[int, list[int]] = {}
    ids: dict[int, int] = {}
    for sound_id, sound in enumerate(model.sounds):
        ids[id(sound)] = sound_id
        if sound.file is not None:
            by_file.setdefault(id(sound.file), []).append(sound_id)

    loads = not capabilities_of(model).stores(Group, "items")
    found = []
    for group in model.groups:
        of_group: set[int] = set()
        for entry in group.items:
            of_group.update(by_file.get(id(entry.file), ()))

        if loads:
            for load in group.loads:
                item = load.item
                if isinstance(item, SoundSet):
                    of_group.update(ids[id(sound)] for sound in item.sounds if id(sound) in ids)
                elif isinstance(item, SequenceSound) and id(item) in ids:
                    of_group.add(ids[id(item)])

        found.append(sorted(of_group))

    return found


def sound_groups(model: Any) -> list[tuple[int, ...]]:
    """Return the indexes of the groups each sound loads from, by sound ID.

    This is the inverse of group_sound_ids().
    """
    groups: list[list[int]] = [[] for _ in model.sounds]
    for index, sound_ids in enumerate(group_sound_ids(model)):
        for sound_id in sound_ids:
            groups[sound_id].append(index)

    return [tuple(each) for each in groups]


def loadable_sounds(model: Any) -> list[bool]:
    """Return whether each sound has files that a group can load.

    Groups can store internal sound files. External streams are loaded
    separately. DS groups use load entries instead of storing files, so they
    can load sequences directly or through a sequence archive.
    """
    if model.platform is Platform.DS:
        loadable = []
        for sound in model.sounds:
            item = sequence_archive_of(model, sound) or sound
            loadable.append(kind_of(item) is not None)

        return loadable

    return [sound.file is not None and not sound.file.is_external for sound in model.sounds]
