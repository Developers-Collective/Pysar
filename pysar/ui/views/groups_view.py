from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from gui_lib import Window
from pysar_core import Platform, PysarCoreError
from pysar_core.handles import Archive
from pysar_core.model import group_loads
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.items import Group

from pysar.ui.common import expose_rpcs, is_int, rpc, sound_name, sound_ref
from pysar.ui.history.edit_history import undo_point
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.sessions import SessionError, Sessions
from pysar.ui.sounds.group_sounds import group_sound_ids, loadable_sounds
from pysar.ui.views.group_contents import content_change, file_choices, removal_change
from pysar.ui.views.group_files import ds_files, file_names, files_loaded, load_row, stored_files
from pysar.ui.views.list_edits import ItemList, ListEdits
from pysar.ui.views.view_edits import Refused, Survey, Surveys, editing
from pysar.ui.wording.edits import CHANGED, NOTHING
from pysar.ui.wording.errors import failed
from pysar.ui.wording.views import EDIT_CONTENTS

# Maximum number of sounds shown in group details. The full collection is
# available in the sound list.
FIRST_SOUNDS = 8


@dataclass
class _Survey(Survey):
    """Group rows and details cached for one archive state.

    sounds holds sound IDs per group index. names maps id(file) to its display
    name.
    """

    rows: list[dict[str, Any]]
    sounds: list[list[int]]
    names: dict[int, str]
    details: dict[int, dict[str, Any]] = field(default_factory=dict)


class Groups:
    """Provide group lists, resource details and edits for open archives.

    Group data is cached per archive revision. Content changes are applied as
    single undoable edits even when several entries are selected.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit
        self._surveys = Surveys(_survey_of)
        self._list = ListEdits(sessions, ItemList("groups", Group, "group", "GROUP_NEW", _label), on_edit)

    def expose(self, window: Window) -> None:
        """Register the Groups view's calls on a window's page."""
        expose_rpcs(self, window)

    @rpc("desktop.getGroups")
    def groups(self, session_id: str) -> dict[str, Any]:
        """Return the archive's groups with edit permissions and revision."""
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
                "can": self._list.permissions(model),
                "groups": survey.rows,
            }

    @rpc("desktop.getGroup")
    def group(self, session_id: str, index: int) -> dict[str, Any]:
        """Return a group's files and load entries with a preview of its sounds.

        sounds contains the full count and the first FIRST_SOUNDS sound refs.
        """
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

    @rpc("desktop.getGroupFileChoices")
    def file_choices(self, session_id: str, index: int) -> dict[str, Any]:
        """Return addable archive files and the revision their IDs refer to."""
        session = self._sessions.get(session_id)
        with session.lock:
            model = session.archive.model
            group = _group_of(model, index)
            return {"revision": model.history.revision, "files": file_choices(model, group)}

    @rpc("desktop.addGroup")
    def add(self, session_id: str) -> dict[str, Any]:
        """Add an empty group after the archive's last one as one edit."""
        return self._list.add(session_id)

    @rpc("desktop.moveGroup")
    def move(self, session_id: str, index: Any, to: Any, revision: Any = None) -> dict[str, Any]:
        """Move the group to the destination index as one undoable edit."""
        return self._list.move(session_id, index, to, revision)

    @rpc("desktop.deleteGroup")
    def delete(self, session_id: str, index: Any, replace_with: Any = None, revision: Any = None) -> dict[str, Any]:
        """Delete the group at index as one undoable edit.

        Pass None for replace_with because archive items do not reference
        groups. The parameter keeps this call compatible with other lists.
        """
        return self._list.delete(session_id, index, replace_with, revision)

    @rpc("desktop.editGroup")
    def edit(self, session_id: str, index: int, edit: Any) -> dict[str, Any]:
        """Apply a GroupEdit as one undoable edit.

        Returns:
            The archive's new edit state with the group's new details, plus
            an optional message when the edit changed nothing. A refused edit
            returns {"error": ...} with the reason.
        """
        if not isinstance(edit, dict) or not edit:
            return {"error": NOTHING}

        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            seen = edit.get("revision")
            if seen is not None and seen != archive.history.revision:
                return {"error": CHANGED}

            group = _group_of(archive.model, index)
            try:
                description, change, unchanged = _change(archive, index, group, edit)
                with editing(session, description) as edited:
                    change()
            except (ValueError, PysarCoreError) as error:
                return failed(error)

            undo = None
            if edited.changed:
                undo = undo_point(archive.history)

        if edited.changed and self._on_edit is not None:
            self._on_edit()
        result = edited.page()
        result.update(undo=undo, details=self.group(session_id, index))
        if not edited.changed and unchanged:
            result["message"] = unchanged
        return result


def _survey_of(archive: Archive) -> _Survey:
    model = archive.model
    names = file_names(model)
    sounds = group_sound_ids(model)
    rows = []
    for index, group in enumerate(model.groups):
        files = files_loaded(model, group)
        rows.append(
            {
                "index": index,
                "name": group.name,
                "label": _label(group, index),
                "fileCount": len(files),
                "size": sum(size for _, size in files),
                "soundCount": len(sounds[index]),
            }
        )
    return _Survey(model, model.history.revision, rows, sounds, names)


def _details(survey: _Survey, index: int, group: Group, archive: Archive) -> dict[str, Any]:
    model = survey.model
    capabilities = capabilities_of(model)
    stores_files = capabilities.stores(Group, "items")
    stores_loads = capabilities.stores(Group, "loads")
    editable = not capabilities.read_only
    row = dict(survey.rows[index])
    sound_ids = survey.sounds[index]
    sounds = archive.sounds
    if stores_files:
        files = stored_files(model, group, survey.names)
    else:
        files = ds_files(model, group, survey.names)
    loads = None
    if stores_loads:
        loads = [load_row(model, group, entry, load) for entry, load in enumerate(group.loads)]

    # An archive that leaves names out wouldn't save a new one.
    can = {
        "rename": editable and not model.names_left_out,
        "removeFiles": editable and stores_files,
        "removeLoads": editable and stores_loads,
        "addSounds": editable,
    }
    row.update(
        platform=platform_name(model),
        editRevision=survey.revision,
        files=files,
        loads=loads,
        linked=group.linked,
        externalPath=group.external_path,
        stored=group.stored,
        sounds={
            "count": len(sound_ids),
            "first": [sound_ref(sound_id, sounds[sound_id]) for sound_id in sound_ids[:FIRST_SOUNDS]],
        },
        readOnly=not editable,
        can=can,
    )
    return row


def _change(
    archive: Archive, index: int, group: Group, edit: dict[str, Any]
) -> tuple[str, Callable[[], None], str | None]:
    """Validate a group edit and prepare the function that applies it.

    Returns:
        The history description, mutation function and optional message to
        display when the operation leaves the archive unchanged.

    Raises:
        Refused: If the edit can't be made.
    """
    model = archive.model
    label = _label(group, index)
    contents = content_change(model, group, edit)
    if contents is not None:
        return EDIT_CONTENTS, contents, None

    if "rename" in edit:
        if model.names_left_out:
            raise Refused("This archive doesn't store names.")

        name = edit["rename"]
        if not isinstance(name, str) or not name.strip():
            raise Refused("Give the group a name.")

        name = name.strip()
        return f"Rename {label} to {name}", lambda: model.rename(group, name), None

    removal = removal_change(model, group, label, edit)
    if removal is not None:
        return *removal, None

    if "addSounds" in edit:
        return _add_sounds(archive, group, label, edit["addSounds"])

    raise Refused(NOTHING)


def _add_sounds(
    archive: Archive, group: Group, label: str, sound_ids: Any
) -> tuple[str, Callable[[], None], str | None]:
    """Prepare an edit that makes a group load the selected sounds.

    The edit adds files or load entries as the archive's format requires.
    label is the group's display name. Return the history description,
    mutation function and message for an unchanged archive.

    Raises:
        Refused: If sound_ids aren't sounds of the archive, or one of them
            is a stream on the DS, where no group loads streams.
    """
    model = archive.model
    count = len(model.sounds)
    if not isinstance(sound_ids, list) or not sound_ids or not all(is_int(each) for each in sound_ids):
        raise Refused("Pick sounds of the archive.")

    ids = sorted(set(sound_ids))
    if not 0 <= ids[0] <= ids[-1] < count:
        raise Refused("Pick sounds of the archive.")

    names = [sound_name(each, archive.sounds[each]) for each in ids]
    loadable = loadable_sounds(model)
    stuck = None
    for each, name in zip(ids, names, strict=True):
        if not loadable[each]:
            stuck = name
            break

    if stuck is not None and model.platform is Platform.DS:
        raise Refused(
            f"{stuck} is a stream, which the game plays from the archive itself. DS groups load "
            "sequences and banks, sequence archives and wave archives."
        )

    sounds = [model.sounds[each] for each in ids]
    what = f"{len(names):,} sounds"
    needs = "these sounds need"
    if len(names) == 1:
        what = names[0]
        needs = f"{what} needs"
    if stuck is not None and len(names) == 1:
        unchanged = f"{stuck} has no files a group can hold: streams play from files of their own."
    else:
        unchanged = f"{label} has what {needs} already."

    def change() -> None:
        for sound in sounds:
            group_loads.load(model, group, sound)

    return f"Let {label} load {what}", change, unchanged


def _group_of(model: Any, index: Any) -> Group:
    """Return the group at index. Call with the session lock held."""
    groups = model.groups
    if not is_int(index) or not 0 <= index < len(groups):
        raise SessionError(f"The archive has no group {index!r}.")

    group: Group = groups[index]
    return group


def _label(group: Group, index: int) -> str:
    return group.name or f"GROUP_{index}"
