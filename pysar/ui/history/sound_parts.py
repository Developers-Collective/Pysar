import enum
from collections.abc import Callable, Iterable
from dataclasses import fields, is_dataclass
from typing import Any

from pysar_core import PysarCoreError
from pysar_core.model import items as model_items
from pysar_core.model.files import StoredFile
from pysar_core.model.history import Edit, InsertItem, RemoveItem, ReplaceItem, SetAttribute
from pysar_core.sounds import sound_formats

from pysar.ui.history.saved_edits import Walk

# Types that can't contain anything a step could change.
_PLAIN = (str, bytes, bytearray, memoryview, int, float, bool, complex, enum.Enum, type, type(None))

# Items a sound refers to that aren't part of it.
_ITEMS = (model_items.Sound, model_items.SoundSet, model_items.Bank, model_items.Player, model_items.Group, StoredFile)

# Sound settings that describe how it plays its file. They change along with the
# file's data for every sound playing it. In a DS sequence archive that's the
# start offset and reserved tracks. In a stream it's the channels and tracks.
_LAYOUT = frozenset({"start_offset", "track_flags", "channel_count", "tracks", "loop", "start_position"})

Step = SetAttribute | InsertItem | RemoveItem | ReplaceItem


class SoundParts:
    """Track objects belonging to a sound across its unsaved edit history.

    Current and previously referenced objects are included so discarding an
    edit can restore resources the sound no longer uses. Lookups compare object
    identities. The caller must hold the session lock.
    """

    def __init__(self, model: Any, sound: model_items.Sound, walk: Walk) -> None:
        self.model = model
        self.sound = sound
        steps = []
        for edit, _ in walk:
            steps.extend(edit.steps)
        self.own = _own_parts(sound, steps)
        self.files = _whole_files(model, sound, steps)
        self.file_parts: dict[int, object] = {}
        for file in self.files.values():
            for data in _data_of(file, steps):
                if data.contents is not None:
                    _reach(data.contents, self.file_parts, stop=is_item)

        # Track shared wave-data entries separately to preserve other sounds
        # when restoring this sound's entry.
        self.entry, self.other_entries, self.entry_files = _entries(model, sound, steps)
        self._wave: tuple[list[int], int] | None | bool = False
        self._others: dict[int, model_items.Sound] | None = None

    def owns(self, step: Step) -> bool:
        """Whether a step changed part of this sound."""
        target = step.target if isinstance(step, SetAttribute) else step.items
        if (
            id(target) in self.own
            or id(target) in self.entry
            or id(target) in self.files
            or id(target) in self.file_parts
        ):
            return True

        if isinstance(step, ReplaceItem | InsertItem | RemoveItem) and isinstance(self.sound, model_items.WaveSound):
            # A wave replacement changes the archive's wave list rather than
            # an object owned directly by the sound.
            wave = self._wave_list()
            return wave is not None and id(step.items) in wave[0] and step.index == wave[1]

        return False

    def foreign(self, step: Step, edit: Edit) -> bool:
        """Return whether an edit step belongs exclusively to another sound.

        Such steps are preserved when this sound's changes are discarded.
        Settings coupled to shared file data are excluded because they must be
        restored together with the file.
        """
        target = step.target if isinstance(step, SetAttribute) else step.items
        if (
            id(target) in self.own
            or id(target) in self.entry
            or id(target) in self.files
            or id(target) in self.file_parts
        ):
            return False

        if id(target) in self.other_entries:
            return True

        if isinstance(target, model_items.Sound) and target is not self.sound:
            other = target
        else:
            other = self.others().get(id(target))
        if other is not None:
            return self.coupled(step, edit) is None

        if isinstance(target, StoredFile) and id(target) not in self.entry_files:
            for each in self.model.sounds:
                if each is self.sound:
                    continue

                if isinstance(each, model_items.StreamSound | model_items.SequenceSound) and _plays(each, target):
                    return True

        return False

    def others(self) -> dict[int, model_items.Sound]:
        """Map the object identities of other sounds' parts to their sound.

        Built on first use.
        """
        if self._others is None:
            self._others = {}
            for each in self.model.sounds:
                if each is self.sound:
                    continue

                parts: dict[int, object] = {}
                _reach(each, parts, stop=is_item)
                self._others.update(dict.fromkeys(parts, each))
        return self._others

    def users(self, file: StoredFile) -> list[model_items.Sound]:
        """Get the other sounds that play a file.

        For a group's copy of a file, the sounds that play the original count.
        """
        originals = {id(file)} | {id(entry.file) for entry in self.model.group_items() if entry.copy is file}
        users = []
        for each in self.model.sounds:
            if each is self.sound:
                continue

            files = (each.file, getattr(each, "prefetch", None))
            if any(id(value) in originals for value in files):
                users.append(each)
        return users

    def sharing_entry(self) -> list[model_items.Sound]:
        """Get the other wave sounds that play this sound's entry."""
        sound = self.sound
        shared = []
        for each in self.model.sounds:
            if each is sound or not isinstance(each, model_items.WaveSound):
                continue

            if each.file is sound.file and each.index == sound.index:
                shared.append(each)
        return shared

    def coupled(self, step: Step, edit: Edit) -> StoredFile | None:
        """Return the shared file that must be restored with a layout setting.

        A layout setting on another sound is coupled when the same edit also
        changed a file used by both sounds. Return None for an unrelated step
        or a layout change without a corresponding file-data change.
        """
        if not isinstance(step, SetAttribute) or step.name not in _LAYOUT:
            return None

        other = step.target
        if not isinstance(other, model_items.Sound) or other is self.sound:
            return None

        for each in edit.steps:
            if not isinstance(each, SetAttribute) or each.name != "_data":
                continue

            if id(each.target) in self.files and _plays(other, each.target):
                return each.target

        return None

    def _wave_list(self) -> tuple[list[int], int] | None:
        """Find the wave list that holds the sound's wave.

        Returns:
            ([id(waves)], index), where index locates the sound's wave in
            waves. Return None if the wave list is unloaded or unavailable.
        """
        if self._wave is not False:
            return self._wave  # type: ignore[return-value]

        self._wave = None
        try:
            from pysar_core.model import sources

            wave_archive, index = sources.wave_of(self.model, self.sound)
            if not wave_archive.is_loaded:
                return None

            contents = wave_archive.peek_contents()
            if contents is None:
                return None

            formats = sound_formats(self.model.family, self.model.platform)
            waves = formats.wave_archive_files(contents)
            if waves is not None:
                self._wave = ([id(waves)], index)
        except (PysarCoreError, IndexError, AttributeError, TypeError):
            pass
        return self._wave  # type: ignore[return-value]


def _own_parts(sound: model_items.Sound, steps: list[Step]) -> dict[int, object]:
    """Collect the sound's parts by object identity.

    The parts it had at any point since the save count too.
    """
    own: dict[int, object] = {}
    _reach(sound, own, stop=is_item)
    while True:
        count = len(own)
        for step in steps:
            if isinstance(step, SetAttribute) and id(step.target) in own:
                for value in (step.old, step.new):
                    if not is_item(value):
                        _reach(value, own, stop=is_item)
            elif not isinstance(step, SetAttribute) and id(step.items) in own:
                for value in list_values(step):
                    if not is_item(value):
                        _reach(value, own, stop=is_item)
        if len(own) == count:
            break

    return own


def _whole_files(model: Any, sound: model_items.Sound, steps: list[Step]) -> dict[int, StoredFile]:
    """Collect a stream or sequence sound's files by object identity.

    The groups' copies of those files count too.
    """
    files: dict[int, StoredFile] = {}
    if isinstance(sound, model_items.StreamSound | model_items.SequenceSound):
        for name in ("file", "prefetch"):
            for value in _values_of(sound, name, steps):
                if isinstance(value, StoredFile):
                    files[id(value)] = value
        for entry in model.group_items():
            if id(entry.file) in files and isinstance(entry.copy, StoredFile):
                files[id(entry.copy)] = entry.copy
    return files


def _entries(
    model: Any, sound: model_items.Sound, steps: list[Step]
) -> tuple[dict[int, object], dict[int, object], dict[int, StoredFile]]:
    """Collect the parts of a wave sound's entry in the wave sound data.

    Return three dictionaries keyed by object identity: this sound's entry
    objects, other entries' objects and the files containing those entries.
    All dictionaries are empty for other kinds of sound.
    """
    entry: dict[int, object] = {}
    other_entries: dict[int, object] = {}
    entry_files: dict[int, StoredFile] = {}
    if isinstance(sound, model_items.WaveSound):
        indexes = {value for value in _values_of(sound, "index", steps) if isinstance(value, int)}
        files = [value for value in _values_of(sound, "file", steps) if isinstance(value, StoredFile)]
        copies = []
        for each in model.group_items():
            if any(each.file is file for file in files) and isinstance(each.copy, StoredFile):
                copies.append(each.copy)
        files.extend(copies)
        formats = sound_formats(model.family, model.platform)
        for file in files:
            entry_files[id(file)] = file
            for data in _data_of(file, steps):
                if data.contents is None:
                    continue

                try:
                    entries = formats.wave_sound_entries(data.contents)
                except (PysarCoreError, AttributeError, TypeError):
                    entries = None
                for index, each in enumerate(entries or ()):
                    parts = entry if index in indexes else other_entries
                    _reach(each, parts, stop=is_item)
    return entry, other_entries, entry_files


def _reach(root: object, into: dict[int, object], *, stop: Callable[[object], bool]) -> None:
    """Collect reachable objects into a dictionary keyed by object identity.

    Plain scalar values are excluded. The stop predicate excludes matching
    objects and their descendants, except for root itself.
    """
    waiting = [root]
    while waiting:
        each = waiting.pop()
        if isinstance(each, _PLAIN) or id(each) in into or (each is not root and stop(each)):
            continue

        into[id(each)] = each
        waiting.extend(_inside(each))


def _inside(thing: object) -> Iterable[object]:
    if isinstance(thing, list | tuple | set | frozenset):
        return thing

    if isinstance(thing, dict):
        return [*thing.keys(), *thing.values()]

    if is_dataclass(thing):
        return [getattr(thing, each.name, None) for each in fields(thing)]

    if hasattr(thing, "__dict__"):
        return list(vars(thing).values())

    names = []
    for base in type(thing).__mro__:
        slots = getattr(base, "__slots__", ())
        if isinstance(slots, str):
            names.append(slots)
        else:
            names.extend(slots)
    return [getattr(thing, name, None) for name in names if name != "__weakref__"]


def is_item(value: object) -> bool:
    return isinstance(value, _ITEMS)


def _values_of(target: object, name: str, steps: list[Step]) -> list[Any]:
    """Get an attribute's current value and every value the steps set.

    The old and the new value of each step count.
    """
    values = [getattr(target, name, None)]
    for step in steps:
        if isinstance(step, SetAttribute) and step.target is target and step.name == name:
            values += [step.old, step.new]
    return values


def _data_of(file: StoredFile, steps: list[Step]) -> list[Any]:
    """Get every data object a file has held since the save, the current too."""
    found = {id(each): each for each in _values_of(file, "_data", steps) if each is not None}
    return list(found.values())


def list_values(step: Step) -> list[Any]:
    """Get the items a list step inserted or removed.

    A replacement gives both.
    """
    if isinstance(step, ReplaceItem):
        return [step.old, step.new]

    return [step.item]  # type: ignore[union-attr]


def _plays(sound: model_items.Sound, file: object) -> bool:
    return sound.file is file or getattr(sound, "prefetch", None) is file
