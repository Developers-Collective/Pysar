from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pysar_core import PysarCoreError
from pysar_core.errors import InUseError
from pysar_core.handles import Archive
from pysar_core.model import cleanup
from pysar_core.model import items as model_items
from pysar_core.model.capabilities import capabilities_of

from pysar.ui.common import is_int
from pysar.ui.history import edit_history
from pysar.ui.sessions.sessions import SessionError, Sessions
from pysar.ui.views.view_edits import Edited, Refused, editing
from pysar.ui.wording.edits import CHANGED
from pysar.ui.wording.errors import failed
from pysar.ui.wording.words import count

# The lists whose items share their names in a family with one namespace.
# Keep in sync with namesakes() in pysar_core's edit_checks.
NAMESPACE = ("sounds", "sound_sets", "banks", "players", "groups", "wave_archives")


@dataclass(frozen=True, slots=True)
class ItemList:
    """Description of an editable archive list, such as banks or groups.

    attribute identifies the list on both the archive and its model. kind is
    the item class. noun and new_name supply the display term and default
    name. label creates a display name for an item and its index, including
    items without a stored name.

    Set with_unused to delete data used only by the deleted item, such as a
    bank's file and waves. Data already unused before the edit is kept.
    """

    attribute: str
    kind: type
    noun: str
    new_name: str
    label: Callable[[Any, int], str]
    with_unused: bool = False


class ListEdits:
    """Add, move, rename and delete the items of one archive list.

    Each change is one undoable edit. Successful results include the item's
    new ID, a count of changed IDs and an undo point. A deleted item's ID is
    None. Games reference these items by ID, so the page reports that count.

    Pass revision when editing an item selected from an earlier list result.
    A mismatched revision refuses the edit. None skips this check.
    """

    def __init__(self, sessions: Sessions, items: ItemList, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._items = items
        self._on_edit = on_edit

    def permissions(self, model: Any) -> dict[str, bool]:
        """Return the list operations supported by the archive format.

        Read-only archives permit no edits. Lists derived while opening the
        archive also permit no edits, such as JAudio categories.
        """
        capabilities = capabilities_of(model)
        listed = not capabilities.read_only and capabilities.stores_names(self._items.kind)
        return {"add": listed, "move": listed, "remove": listed, "rename": listed and not model.names_left_out}

    def add(self, session_id: str, make: Callable[[Archive, str | None], Any] | None = None) -> dict[str, Any]:
        """Add an item at the end of the list, where it moves no other ID.

        Args:
            make: Creates the item from the archive and its name. The name is
                None in an archive that stores no names. Leave it out to
                create the item with the list's own add().
        """
        items = self._items
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            model = archive.model
            name = None
            if not model.names_left_out:
                name = _free_name(model, items)
            try:
                with editing(session, f"Add {name or f'a {items.noun}'}") as edited:
                    if make is None:
                        getattr(archive, items.attribute).add(name)
                    else:
                        make(archive, name)
            except (ValueError, PysarCoreError) as error:
                return failed(error)

            index = len(self._list(model)) - 1
            item = self._list(model)[index]
            label = items.label(item, index)
            answer = self._answer(session, edited, index, label, 0)

        self._published(edited)
        return answer

    def move(self, session_id: str, index: Any, to: Any, revision: Any = None) -> dict[str, Any]:
        """Move the selected item to the destination index.

        Every item between the two places gets a new ID as well.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            model = session.archive.model
            item = self._item(model, index)
            if not _current(session, revision) or not is_int(to) or not 0 <= to < len(self._list(model)):
                return {"error": CHANGED}

            label = self._items.label(item, index)
            if to == index:
                history = session.archive.history
                unchanged = Edited(dirty=history.is_modified, revision=history.revision)
                result = unchanged.page()
                result.update(index=index, label=label, renumbered=0, undo=None)
                return result

            try:
                with editing(session, f"Move {label} to #{to}") as edited:
                    model.move(item, to)
            except (ValueError, PysarCoreError) as error:
                return failed(error)

            answer = self._answer(session, edited, to, label, abs(to - index) + 1)

        self._published(edited)
        return answer

    def rename(self, session_id: str, index: Any, name: Any, revision: Any = None) -> dict[str, Any]:
        """Rename the selected item without changing its ID."""
        session = self._sessions.get(session_id)
        with session.lock:
            model = session.archive.model
            item = self._item(model, index)
            if not _current(session, revision):
                return {"error": CHANGED}

            label = self._items.label(item, index)
            try:
                if model.names_left_out:
                    raise Refused("This archive doesn't store names.")

                if not isinstance(name, str) or not name.strip():
                    raise Refused(f"Give the {self._items.noun} a name.")

                name = name.strip()
                with editing(session, f"Rename {label} to {name}") as edited:
                    model.rename(item, name)
            except (ValueError, PysarCoreError) as error:
                return failed(error)

            answer = self._answer(session, edited, index, name, 0)

        self._published(edited)
        return answer

    def delete(self, session_id: str, index: Any, replace_with: Any = None, revision: Any = None) -> dict[str, Any]:
        """Delete the item at index. Every later item gets a new ID.

        Args:
            replace_with: Index of the item that receives references to the
                deleted item. None permits deletion only when the item has
                no remaining references.

        Returns:
            The archive's edit state with the deleted item's label, the count
            of changed IDs and an undo point. If references prevent deletion,
            return {"error": ..., "inUse": ...} with the number of users.
        """
        items = self._items
        session = self._sessions.get(session_id)
        with session.lock:
            model = session.archive.model
            item = self._item(model, index)
            if not _current(session, revision) or replace_with == index:
                return {"error": CHANGED}

            heir = None
            if replace_with is not None:
                heir = self._item(model, replace_with)
            label = items.label(item, index)
            try:
                with editing(session, f"Delete {label}") as edited:
                    if heir is not None:
                        model.replace_references(item, heir)

                    if items.with_unused:
                        cleanup.remove_with_unused(model, item)
                    else:
                        model.remove(item)
            except InUseError as error:
                return {"error": _in_use(label, error), "inUse": len(error.users)}
            except (ValueError, PysarCoreError) as error:
                return failed(error)

            renumbered = len(self._list(model)) - index
            answer = self._answer(session, edited, None, label, renumbered)

        self._published(edited)
        return answer

    def _list(self, model: Any) -> list[Any]:
        found: list[Any] = getattr(model, self._items.attribute)
        return found

    def _item(self, model: Any, index: Any) -> Any:
        """Return the item at index. Call with the session lock held."""
        found = self._list(model)
        if not is_int(index) or not 0 <= index < len(found):
            raise SessionError(f"The archive has no {self._items.noun} {index!r}.")

        return found[index]

    def _answer(self, session: Any, edited: Any, index: int | None, label: str, renumbered: int) -> dict[str, Any]:
        result = edited.page()
        result.update(
            index=index,
            label=label,
            renumbered=renumbered,
            undo=edit_history.undo_point(session.archive.history),
        )
        return result

    def _published(self, edited: Any) -> None:
        if edited.changed and self._on_edit is not None:
            self._on_edit()


def _current(session: Any, revision: Any) -> bool:
    """Return whether revision is omitted or matches the current archive."""
    return revision is None or revision == session.archive.history.revision


def _free_name(model: Any, items: ItemList) -> str:
    """Return an unused default name, adding a suffix such as "_2" if needed."""
    shared = capabilities_of(model).shared_namespace
    lists = (items.attribute,)
    if shared:
        lists = NAMESPACE
    taken = set()
    for attribute in lists:
        for each in getattr(model, attribute):
            taken.add(each.name)
    name = items.new_name
    number = 2
    while name in taken:
        name = f"{items.new_name}_{number}"
        number += 1

    return name


def _in_use(label: str, error: InUseError) -> str:
    """Describe remaining references, such as "128 items still use PL_BGM."."""
    users = error.users
    first = users[0]
    kind = model_items.kind_name(type(first))
    name = getattr(first, "name", None)
    if len(users) == 1:
        if name:
            return f"The {kind} {name} still uses {label}."

        return f"A {kind} still uses {label}."

    return f"{count(len(users))} items still use {label}."
