"""Host side of the Groups view (web/src/views/GroupsView.tsx, web/shared/groups.ts).

Groups exposes the group list, one group's details and group edits. A group is a set of files
the game loads together. Platforms store them differently:

- Wii groups store the files themselves, each with the waves it plays.
- 3DS and Wii U groups store files too, plus the items they came from with load flags
  (loads). A linked group only names its files and the game loads them from the archive. A
  group can also ship as its own file next to the archive.
- DS groups store no files. They name what they load (sequence, sequence archive, bank or
  wave archive) with flags. The game loads those into memory sized for the shipped archive
  (archives/ds_memory.py).

A group's sounds are those whose file it stores. On the DS they're the sequences it loads,
directly or through their sequence archive. sound_groups() gives the same mapping to the
sound list's group: chip (archives/sound_search.py).

Edits rename, remove a file, remove a load, or load what a sound needs (pysar_core's
group_loads.load()). Each is one undoable edit. Safe mode keeps the game's group names and
contents but lets editor additions go again. Edits carry the revision the page saw because
entries are addressed by position. Everything shown is cached per archive revision.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from gui_lib import Window
from pysar_core import Family, PysarCoreError, Platform
from pysar_core.formats import FileKind
from pysar_core.formats.nw.grp import LoadFlag
from pysar_core.handles import Archive
from pysar_core.model import group_loads
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.files import RawWaveData, SoundFile, WaveArchive
from pysar_core.model.items import Bank, Group, GroupLoad, SequenceSound, Sound, SoundSet, StreamSound, WaveSound
from pysar_core.model.nitro.groups import PARTS, kind_of
from pysar_core.model.nitro.layout import layout_of
from pysar_core.model.nitro.memory import group_memory
from pysar_core.model.nitro.sequences import archive_file, sequence_archive_of
from pysar_core.model.safe_mode import protected

from pysar.ui.common import index_of, is_int, sound_name, sound_ref
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.archives.sessions import SessionError, Sessions
from pysar.ui.views.view_edits import CHANGED, NOTHING, Refused, Survey, Surveys, editing, error_sentence

# Sounds the details list. The page shows the rest in the sound list.
FIRST_SOUNDS = 8
# GroupFileKind in web/shared/groups.ts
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
PART_WORDS = ((LoadFlag.SEQ, "sequence"), (LoadFlag.WSD, "wave sound data"), (LoadFlag.BANK, "banks"),
              (LoadFlag.WARC, "wave archives"))


@dataclass
class _Survey(Survey):
    """The view's cached data for one archive state."""
    rows: list[dict[str, Any]]
    # Sound ids per group index
    sounds: list[list[int]]
    # id(file) -> display name (_file_names())
    names: dict[int, str]
    # DS only: per-group memory use (_ds_memory()), computed on first request
    memory: list[dict[str, Any]] | None = None
    details: dict[int, dict[str, Any]] = field(default_factory=dict)


class Groups:
    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        # Called after an edit changes an archive. The page then shows it's unsaved.
        self._on_edit = on_edit
        self._surveys = Surveys(_survey_of)

    def expose(self, window: Window) -> None:
        """Register the Groups view's calls on a window's page."""
        expose = window.content.expose
        expose("desktop.getGroups", lambda args: self.groups(*args[:1]))
        expose("desktop.getGroup", lambda args: self.group(*args[:2]))
        expose("desktop.editGroup", lambda args: self.edit(*args[:3]))

    def groups(self, session_id: str) -> dict[str, Any]:
        """Return the archive's GroupList."""
        session = self._sessions.get(session_id)
        with session.lock:
            survey = self._surveys.of(session)
            model = survey.model
            capabilities = capabilities_of(model)
            return {
                "platform": platform_name(model),
                "editRevision": survey.revision,
                "readOnly": capabilities.read_only,
                "stores": {"files": capabilities.stores(Group, "items"), "loads": capabilities.stores(Group, "loads")},
                "groups": survey.rows,
            }

    def group(self, session_id: str, index: int) -> dict[str, Any]:
        """Return a group's GroupDetails."""
        session = self._sessions.get(session_id)
        with session.lock:
            survey = self._surveys.of(session)
            group = _group_of(survey.model, index)
            details = survey.details.get(index)
            if details is None:
                details = survey.details[index] = _details(survey, index, group, session.archive)
            return details

    def close_session(self, session_id: str) -> None:
        """Drop the cached data of a closed archive."""
        self._surveys.close_session(session_id)

    def edit(self, session_id: str, index: int, edit: Any) -> dict[str, Any]:
        """Apply a GroupEdit as one edit.

        Returns:
            Edited.page() with the new details, plus a message if nothing changed. Or
            {"error": ...} with the reason.
        """
        if not isinstance(edit, dict) or not edit:
            return {"error": NOTHING}
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            group = _group_of(archive.model, index)
            seen = edit.get("revision")
            if seen is not None and seen != archive.history.revision:
                return {"error": CHANGED}
            try:
                description, change, unchanged = _change(archive, index, group, edit)
                with editing(session, description) as edited:
                    change()
            except (ValueError, PysarCoreError) as error:
                # Includes safe mode's ProtectedError. Its message says what it keeps.
                return {"error": error_sentence(error)}
        if edited.changed and self._on_edit is not None:
            self._on_edit()
        result = {**edited.page(), "details": self.group(session_id, index)}
        if not edited.changed and unchanged:
            result["message"] = unchanged
        return result


def _survey_of(archive: Archive) -> _Survey:
    model = archive.model
    names = _file_names(model)
    sounds = group_sound_ids(model)
    rows = []
    for index, group in enumerate(model.groups):
        files = _files_loaded(model, group)
        rows.append({
            "index": index,
            "name": group.name,
            "label": _label(group, index),
            "fileCount": len(files),
            "size": sum(size for _, size in files),
            "soundCount": len(sounds[index]),
            "protected": protected(model, group),
        })
    return _Survey(model, model.history.revision, model.safe_mode, rows, sounds, names)


def group_sound_ids(model: Any) -> list[list[int]]:
    """Return the sound ids that load from each group of a pysar_core model.

    Those are the sounds whose file the group stores. DS groups store no files. There it's
    the sequences the group loads directly or through their sequence archive.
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
        for load in group.loads if loads else ():
            item = load.item
            if isinstance(item, SoundSet):
                of_group.update(ids[id(sound)] for sound in item.sounds if id(sound) in ids)
            elif isinstance(item, SequenceSound) and id(item) in ids:
                of_group.add(ids[id(item)])
        found.append(sorted(of_group))
    return found


def sound_groups(model: Any) -> list[tuple[int, ...]]:
    """Invert group_sound_ids(): the group indexes per sound id, for the group: chip."""
    groups: list[list[int]] = [[] for _ in model.sounds]
    for index, sound_ids in enumerate(group_sound_ids(model)):
        for sound_id in sound_ids:
            groups[sound_id].append(index)
    return [tuple(each) for each in groups]


def _files_loaded(model: Any, group: Group) -> list[tuple[Any, int]]:
    """Return (file, bytes) for each file the group makes the game load.

    Stored entries count with their Wii waves. On the DS it's the files of what the group
    loads, each once.
    """
    if model.platform is Platform.DS:
        files: dict[int, Any] = {}
        for load in group.loads:
            for each in _ds_loaded(load):
                if not isinstance(each, SoundSet):
                    files.setdefault(id(each), each)
        return [(file, _size(file) or 0) for file in files.values()]
    found = []
    for entry in group.items:
        stored = entry.copy_or_file
        waves = _waves_of(model, stored)
        found.append((entry.file, (_size(stored) or 0) + ((_size(waves) or 0) if waves is not None else 0)))
    return found


def _ds_loaded(load: GroupLoad) -> list[Any]:
    """Return what the DS loads for a group entry, by its flags, like NITRO-System does.

    See pysar_core's model/nitro/memory.py. A sequence loads its file, banks and their wave
    archives. A bank loads its file and wave archives. A sequence archive without its own
    file stands for itself, matching how saving numbers them.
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
        loaded += [bank.file for bank in banks]
    if parts & LoadFlag.WARC:
        loaded += [each for bank in banks for each in bank.wave_archives]
    return [each for each in loaded if each is not None]


def _details(survey: _Survey, index: int, group: Group, archive: Archive) -> dict[str, Any]:
    model = survey.model
    platform = model.platform
    capabilities = capabilities_of(model)
    stores_files = capabilities.stores(Group, "items")
    stores_loads = capabilities.stores(Group, "loads")
    editable = not capabilities.read_only
    row = survey.rows[index]
    sound_ids = survey.sounds[index]
    sounds = archive.sounds
    if stores_files:
        files = _stored_files(model, group, survey.names)
    else:
        files = _ds_files(model, group, survey.names)
    if platform is Platform.DS and survey.memory is None:
        survey.memory = _ds_memory(model)
    return {
        **row,
        "platform": platform_name(model),
        "editRevision": survey.revision,
        "files": files,
        "loads": [_load_row(model, entry, load, survey.names) for entry, load in enumerate(group.loads)]
        if stores_loads else None,
        "linked": group.linked,
        "externalPath": group.external_path,
        "stored": group.stored,
        "sounds": {"count": len(sound_ids), "first": [sound_ref(sound_id, sounds[sound_id])
                                                      for sound_id in sound_ids[:FIRST_SOUNDS]]},
        "memory": survey.memory[index] if survey.memory is not None else None,
        "readOnly": not editable,
        # An archive that leaves names out wouldn't save a new one
        "can": {"rename": editable and not model.names_left_out, "removeFiles": editable and stores_files,
                "removeLoads": editable and stores_loads, "addSounds": editable},
    }


def _stored_files(model: Any, group: Group, names: dict[int, str]) -> list[dict[str, Any]]:
    """Build a GroupFileRow per stored entry. On the 3DS and Wii U neededBy names the loads."""
    needed_by: dict[int, list[str]] = {}
    for load in group.loads:
        if load.item is None:
            continue
        for file in group_loads.needed_files(model, load.item, load.parts):
            needed_by.setdefault(id(file), []).append(_item_name(model, load.item))
    rows = []
    for entry, item in enumerate(group.items):
        file, stored = item.file, item.copy_or_file
        waves = _waves_of(model, stored)
        users = needed_by.get(id(file), [])
        rows.append({
            "entry": entry,
            "id": _file_id(model, file),
            "kind": _kind(file),
            "name": names.get(id(file)) or _unnamed(file),
            "size": (_size(stored) or 0) + ((_size(waves) or 0) if waves is not None else 0),
            "waves": _size(waves) if waves is not None else None,
            "copy": item.copy is not None,
            "neededBy": _listed(users),
        })
    return rows


def _ds_files(model: Any, group: Group, names: dict[int, str]) -> list[dict[str, Any]]:
    """Build GroupFileRows for the files the DS loads for a group, each once."""
    files: dict[int, Any] = {}
    needed_by: dict[int, list[str]] = {}
    for load in group.loads:
        for each in _ds_loaded(load):
            if isinstance(each, SoundSet):
                continue
            files.setdefault(id(each), each)
            needed_by.setdefault(id(each), []).append(_item_name(model, load.item))
    return [{
        "entry": None,
        "id": _file_id(model, file),
        "kind": _kind(file),
        "name": names.get(id(file)) or _unnamed(file),
        "size": _size(file) or 0,
        "waves": None,
        "copy": False,
        "neededBy": _listed(needed_by.get(key, [])),
    } for key, file in files.items()]


def _load_row(model: Any, entry: int, load: GroupLoad, names: dict[int, str]) -> dict[str, Any]:
    """Build a GroupLoadRow."""
    item = load.item
    sound_id = index_of(model.sounds, item) if isinstance(item, Sound) else None
    return {
        "entry": entry,
        "kind": _item_kind(item),
        "name": _item_name(model, item) if item is not None else "Nothing",
        "parts": _parts(model, item, load.parts),
        "soundId": sound_id,
    }


def _ds_memory(model: Any) -> list[dict[str, Any]]:
    """Return each DS group's memory use from pysar_core's group_memory().

    size is the current heap use of the loaded files with block headers. loaded is the use
    when the archive was opened (None for a group added since). grew says it takes more now.
    If the archive can't be laid out for saving, every entry gets the error instead.
    """
    try:
        found = group_memory(model)
    except PysarCoreError as error:
        reason = error_sentence(error)
        loaded = layout_of(model).loaded_groups
        return [{"size": None, "loaded": loaded.get(group), "grew": False, "error": reason} for group in model.groups]
    return [{"size": each.size, "loaded": each.loaded_size,
             "grew": each.loaded_size is not None and each.size > each.loaded_size, "error": None} for each in found]


def _change(archive: Archive, index: int, group: Group,
            edit: dict[str, Any]) -> tuple[str, Callable[[], None], str | None]:
    """Work out a GroupEdit before making it.

    Returns:
        The edit description, a callable that makes it, and the message for the page if it
        changes nothing (or None).

    Raises:
        Refused: If the edit can't be made.
    """
    model = archive.model
    label = _label(group, index)
    capabilities = capabilities_of(model)
    if "rename" in edit:
        if model.names_left_out:
            raise Refused("This archive doesn't store names.")
        name = edit["rename"]
        if not isinstance(name, str) or not name.strip():
            raise Refused("Give the group a name.")
        name = name.strip()
        return f"Rename {label} to {name}", lambda: model.rename(group, name), None
    if "removeFile" in edit:
        if not capabilities.stores(Group, "items"):
            raise Refused(f"{model.platform.value} groups store no files of their own: take out what loads it instead.")
        entry = _entry(group.items, edit["removeFile"])
        file = entry.file
        what = _file_names(model).get(id(file)) or _unnamed(file)
        return f"Take {what} out of {label}", lambda: model.remove_from_group(group, file), None
    if "removeLoad" in edit:
        if not capabilities.stores(Group, "loads"):
            raise Refused(f"{model.platform.value} groups don't store what they load, only their files.")
        load = _entry(group.loads, edit["removeLoad"])
        if load.item is None:
            return (f"Take an entry out of {label}",
                    lambda: model.set(group, loads=[each for each in group.loads if each is not load]), None)
        item = load.item
        return f"Let {label} not load {_item_name(model, item)}", lambda: group_loads.unload(model, group, item), None
    if "addSound" in edit:
        sound_id = edit["addSound"]
        if not is_int(sound_id) or not 0 <= sound_id < len(model.sounds):
            raise Refused("Pick a sound of the archive.")
        sound = model.sounds[sound_id]
        name = sound_name(sound_id, archive.sounds[sound_id])
        if model.platform is Platform.DS and kind_of(sequence_archive_of(model, sound) or sound) is None:
            raise Refused(f"DS groups load sequences, sequence archives, banks and wave archives: {name} is a stream, "
                           "which the game plays from the archive itself.")
        unchanged = (f"{name} has no files a group can hold: streams play from files of their own."
                     if isinstance(sound, StreamSound) and sound.prefetch is None and not capabilities.stores(Group, "loads")
                     else f"{label} has what {name} needs already.")
        return f"Let {label} load {name}", lambda: group_loads.load(model, group, sound), unchanged
    raise Refused(NOTHING)


def _entry(entries: list[Any], index: Any) -> Any:
    """Return entries[index], or refuse with CHANGED if it's out of range."""
    if not is_int(index) or not 0 <= index < len(entries):
        raise Refused(CHANGED)
    return entries[index]


def _group_of(model: Any, index: Any) -> Group:
    """Return the group at index. Call with the lock held."""
    groups = model.groups
    if not is_int(index) or not 0 <= index < len(groups):
        raise SessionError(f"The archive has no group {index!r}.")
    group: Group = groups[index]
    return group


def _file_names(model: Any) -> dict[int, str]:
    """Map id(file) to a display name.

    A file is named after the sounds that play it, its bank or set, or the wave archive's own
    name.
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
        # Like a DS sequence archive or newer platforms' wave sound data. A set whose sounds
        # use several files has none.
        file = archive_file(sound_set)
        if file is not None:
            names[id(file)] = sound_set.name or f"Set {index}"
    for index, wave_archive in enumerate(model.wave_archives):
        names[id(wave_archive)] = wave_archive.name or f"Wave archive {index}"
    return names


def _item_name(model: Any, item: Any) -> str:
    """Return an item's name, or the sound list's made-up name for an unnamed one."""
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
    """Describe the parts of an item a group loads.

    The DS only honours the flags that fit the item's kind (pysar_core's
    model/nitro/groups.py).
    """
    if model.platform is Platform.DS:
        kind = kind_of(item)
        fitting = LoadFlag(0)
        for part in PARTS.get(kind, {}).values() if kind is not None else ():
            fitting |= part
        parts = LoadFlag(parts & fitting)
        if isinstance(item, SoundSet):
            return "Sequence archive" if parts & LoadFlag.SEQ else "Nothing"
        if isinstance(item, Bank):
            words = [word for flag, word in ((LoadFlag.BANK, "bank"), (LoadFlag.WARC, "its wave archives")) if parts & flag]
            return _sentence(words)
    elif int(parts) == int(LoadFlag.ALL):
        return "Everything"
    return _sentence([word for flag, word in PART_WORDS if parts & flag])


def _sentence(words: list[str]) -> str:
    if not words:
        return "Nothing"
    text = words[0] if len(words) == 1 else f"{', '.join(words[:-1])} and {words[-1]}"
    return text[:1].upper() + text[1:]


def _kind(file: Any) -> str:
    if isinstance(file, RawWaveData):
        return "waves"
    try:
        kind = file.kind
    except (PysarCoreError, ValueError):
        kind = None
    return KINDS.get(kind, "other") if kind is not None else "other"


def _unnamed(file: Any) -> str:
    return "A wave archive" if isinstance(file, WaveArchive) else "A file nothing plays"


def _file_id(model: Any, file: Any) -> int | None:
    """Return a file's index among the files, or a wave archive's among the wave archives."""
    return index_of(model.wave_archives if isinstance(file, WaveArchive) else model.files, file)


def _waves_of(model: Any, file: Any) -> Any:
    """Return the waves a Wii group stores with a file, else None."""
    if model.family is Family.NW4R and isinstance(file, SoundFile):
        return file.wave_archive
    return None


def _label(group: Group, index: int) -> str:
    return group.name or f"GROUP_{index}"


def _listed(names: list[str]) -> str | None:
    """Summarize names as "A" or "A and 3 more", None for none."""
    unique = list(dict.fromkeys(names))
    if not unique:
        return None
    return unique[0] if len(unique) == 1 else f"{unique[0]} and {len(unique) - 1} more"


def _size(file: Any) -> int | None:
    """Return a file's size in bytes, None if its contents can't be written."""
    try:
        return int(file.size)
    except (PysarCoreError, ValueError):
        return None
