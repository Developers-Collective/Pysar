from collections.abc import Callable
from typing import Any

from pysar_core import Family
from pysar_core.model import group_loads
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.items import Group

from pysar.ui.common import is_int
from pysar.ui.views.group_files import KINDS, file_names, unnamed
from pysar.ui.views.view_edits import Refused
from pysar.ui.wording import views as words
from pysar.ui.wording.edits import CHANGED


def available_files(model: Any, group: Group) -> dict[str, Any]:
    """Return internal files that are not already stored in the group.

    Keys identify a model list and index, such as "file/3" or "wave/2".
    """
    if not capabilities_of(model).stores(Group, "items"):
        return {}

    stored = {id(entry.file) for entry in group.items}
    files = {f"file/{index}": file for index, file in enumerate(model.files)}
    if model.family is not Family.NW4R:
        files.update({f"wave/{index}": file for index, file in enumerate(model.wave_archives)})

    return {key: file for key, file in files.items() if not file.is_external and id(file) not in stored}


def file_choices(model: Any, group: Group) -> list[dict[str, str]]:
    """Return IDs, names and kinds of the archive files the group can add."""
    names = file_names(model)

    # A key ends in the file's index in its list. That index is the file's ID.
    return [
        {
            "key": key,
            "id": int(key.partition("/")[2]),
            "name": names.get(id(file)) or unnamed(file),
            "kind": KINDS.get(file.kind, "other"),
        }
        for key, file in available_files(model, group).items()
    ]


def content_change(model: Any, group: Group, edit: dict[str, Any]) -> Callable[[], None] | None:
    """Prepare an addition, move or reorder of a group's files or load entries.

    The caller must hold the session lock. Run the returned function inside
    an archive edit so all selected entries change in one undoable operation.
    Return None if edit contains no supported content operation.
    """
    if "moveLoads" in edit:
        loads, target = _transfer(model, group, group.loads, edit["moveLoads"])
        if not capabilities_of(model).stores(Group, "loads"):
            raise Refused(words.NO_LOADS)

        return _each(lambda load: _move_load(model, group, target, load), loads)

    if not any(key in edit for key in ("addFiles", "moveFiles", "orderFiles")):
        return None

    if not capabilities_of(model).stores(Group, "items"):
        raise Refused(words.NO_FILES)

    if "addFiles" in edit:
        keys = edit["addFiles"]
        choices = available_files(model, group)
        if (
            not isinstance(keys, list)
            or not keys
            or any(not isinstance(key, str) or key not in choices for key in keys)
        ):
            raise Refused(CHANGED)

        files = [choices[key] for key in dict.fromkeys(keys)]
        return lambda: _add_files(model, group, files)

    if "moveFiles" in edit:
        entries, target = _transfer(model, group, group.items, edit["moveFiles"])
        stored = {id(each.file) for each in target.items}
        if any(id(entry.file) in stored for entry in entries):
            raise Refused(words.ALREADY_STORED)

        return _each(lambda entry: _move_entry(model, group, target, entry), entries)

    # The new order lists every entry's old index once.
    order = edit["orderFiles"]
    valid = isinstance(order, list) and all(is_int(index) for index in order)
    if not valid or sorted(order) != list(range(len(group.items))):
        raise Refused(CHANGED)

    items = [group.items[index] for index in order]
    return lambda: model.set(group, items=items)


def removal_change(model: Any, group: Group, label: str, edit: dict[str, Any]) -> tuple[str, Callable[[], None]] | None:
    """Validate a removal and return its description and deferred operation.

    label is the group's display name. The caller must hold the session lock
    and run the returned operation inside an archive edit. Removing a load
    entry also removes the files only that entry needed.

    Return None when edit has neither removeFiles nor removeLoads. A removal
    with an empty or invalid selection raises Refused.
    """
    capabilities = capabilities_of(model)
    platform = model.platform.value
    if "removeFiles" in edit:
        if not capabilities.stores(Group, "items"):
            raise Refused(f"{platform} groups store no files of their own: take out what loads it instead.")

        files = [entry.file for entry in entries_of(group.items, edit["removeFiles"])]
        what = f"{len(files):,} files"
        if len(files) == 1:
            what = file_names(model).get(id(files[0])) or unnamed(files[0])

        return f"Take {what} out of {label}", _each(lambda file: model.remove_from_group(group, file), files)

    if "removeLoads" in edit:
        if not capabilities.stores(Group, "loads"):
            raise Refused(f"{platform} groups don't store what they load, only their files.")

        loads = entries_of(group.loads, edit["removeLoads"])
        what = f"{len(loads):,} entries"
        if len(loads) == 1:
            what = "an entry"
        return f"Take {what} out of {label}", _each(lambda load: _remove_load(model, group, load), loads)

    return None


def entries_of(entries: list[Any], indexes: Any) -> list[Any]:
    """Return selected entries in their original list order.

    Raises:
        Refused: If indexes is empty or contains duplicate or invalid indexes.
    """
    valid = isinstance(indexes, list) and indexes and all(is_int(index) for index in indexes)
    if not valid or len(set(indexes)) != len(indexes) or not all(0 <= index < len(entries) for index in indexes):
        raise Refused(CHANGED)

    return [entries[index] for index in sorted(indexes)]


def _each(change: Callable[[Any], None], entries: list[Any]) -> Callable[[], None]:
    # Defer the changes until the caller opens an edit and runs the operation.
    def run() -> None:
        for entry in entries:
            change(entry)

    return run


def _transfer(model: Any, group: Group, entries: list[Any], request: Any) -> tuple[list[Any], Group]:
    if not isinstance(request, dict):
        raise Refused(CHANGED)

    moved = entries_of(entries, request.get("entries"))
    target = request.get("group")
    if not is_int(target) or not 0 <= target < len(model.groups):
        raise Refused(CHANGED)

    if model.groups[target] is group:
        raise Refused(words.SAME_GROUP)

    return moved, model.groups[target]


def _remove_load(model: Any, group: Group, load: Any) -> None:
    if load.item is None:
        model.set(group, loads=[each for each in group.loads if each is not load])
    else:
        group_loads.unload(model, group, load.item)


def _add_files(model: Any, group: Group, files: list[Any]) -> None:
    for file in files:
        model.add_to_group(group, file)


def _move_entry(model: Any, source: Group, target: Group, entry: Any) -> None:
    # Move the storage entry itself so a group's private data travels with it.
    model.history.remove(source.items, entry)
    model.history.append(target.items, entry)


def _move_load(model: Any, source: Group, target: Group, load: Any) -> None:
    if load.item is None:
        model.history.remove(source.loads, load)
        model.history.append(target.loads, load)
        return

    needed = {id(file) for file in group_loads.needed_files(model, load.item, load.parts)}
    for entry in source.items:
        if id(entry.file) not in needed or entry.copy is None:
            continue

        for existing in target.items:
            if existing.file is not entry.file:
                continue

            if existing.copy_or_file is not entry.copy_or_file:
                raise Refused(words.COPY_CONFLICT)

            break

    group_loads.load(model, target, load.item, load.parts)

    # Loading adds canonical files. Preserve any private copies before removing
    # the source load and the files that no remaining load needs.
    for entry in source.items:
        if id(entry.file) not in needed or entry.copy is None:
            continue

        for target_entry in target.items:
            if target_entry.file is entry.file:
                model.history.set(target_entry, "copy", entry.copy)
                break
        else:
            raise StopIteration

    model.history.remove(source.loads, load)
    kept = set()
    for remaining in source.loads:
        if remaining.item is None:
            continue

        for file in group_loads.needed_files(model, remaining.item, remaining.parts):
            kept.add(id(file))

    for entry in list(source.items):
        if id(entry.file) in needed and id(entry.file) not in kept:
            model.history.remove(source.items, entry)
