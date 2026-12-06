from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from pysar_core.model.capabilities import capabilities_of

from pysar.ui.common import UserError
from pysar.ui.sessions.sessions import Session
from pysar.ui.wording.edits import CLOSED, READ_ONLY


class Refused(UserError):
    """An edit that was refused, with a user-facing reason."""


@dataclass
class Edited:
    """The archive's edit state after an editing() block completes.

    The changed flag indicates whether the block created a history revision.
    The dirty flag includes any unsaved changes from before the block.
    """

    changed: bool = False
    dirty: bool = False
    revision: int = 0

    def page(self) -> dict[str, Any]:
        """Return the changed, dirty and editRevision fields for the page."""
        return {"changed": self.changed, "dirty": self.dirty, "editRevision": self.revision}


@contextmanager
def editing(session: Session, description: str) -> Iterator[Edited]:
    """Run the block as one undoable edit of a session's archive.

    Call with the session's lock held. Raising inside the block rolls back the
    edit.

    Raises:
        Refused: If the archive's tab closed or Pysar opened it read-only.
    """
    # A tab can close while its lock was released during a dialog or encode.
    if session.closed:
        raise Refused(CLOSED)

    archive = session.archive
    if capabilities_of(archive.model).read_only:
        raise Refused(READ_ONLY)

    history = archive.history
    before = history.revision
    edited = Edited(revision=before)

    with archive.edit(description):
        yield edited

    edited.changed = history.revision != before
    edited.dirty = history.is_modified
    edited.revision = history.revision
