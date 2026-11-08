"""Shared editing and caching helpers for the main area's views.

editing() wraps a block in one edit of a session's archive and reports the result as
Edited.page(). Refused carries a UI message for an edit that isn't made. Surveys caches what a
view computes from each open archive until the archive changes.
"""

import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Generic, TypeVar

from pysar_core.handles import Archive
from pysar_core.model.capabilities import capabilities_of

from pysar.ui.archives.sessions import Session
from pysar.ui.common import UserError

# UI messages
CHANGED = "The archive changed. Review it and try again."
NOTHING = "No changes to apply."
CLOSED = "Archive closed. Reopen it to continue."
READ_ONLY = "This archive is read-only."
# Archives per view whose surveys are cached
KEPT = 8


class Refused(UserError):
    """An edit that isn't made. The message is shown to the user."""


def error_sentence(error: BaseException) -> str:
    """Return the error's message as a sentence ending in punctuation."""
    message = str(error) or type(error).__name__
    return message if message.endswith((".", "!", "?")) else f"{message}."


@dataclass
class Edited:
    """The effect of an edit on its archive's history."""
    changed: bool = False
    dirty: bool = False
    revision: int = 0

    def page(self) -> dict[str, Any]:
        """Return the changed, dirty and editRevision fields the page gets."""
        return {"changed": self.changed, "dirty": self.dirty, "editRevision": self.revision}


@contextmanager
def editing(session: Session, description: str) -> Iterator[Edited]:
    """Run the with block as one edit of a session's archive. Call with its lock held.

    The yielded Edited is filled in after the block. An exception in the block rolls back the
    edit.

    Raises:
        Refused: If the archive's tab closed or Pysar opens it read-only.
    """
    # A tab can close while its lock is released, for example during a dialog or an encode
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


@dataclass
class Survey:
    """What a view computed from an archive at one revision and safe mode setting."""
    model: Any
    revision: int
    safe_mode: bool

    def fits(self, model: Any) -> bool:
        """Whether it still matches the archive's current state."""
        return self.model is model and self.revision == model.history.revision and self.safe_mode == model.safe_mode


S = TypeVar("S", bound=Survey)


class Surveys(Generic[S]):
    """Caches the latest survey of up to KEPT open archives."""

    def __init__(self, make: Callable[[Archive], S]) -> None:
        self._make = make
        self._surveys: dict[str, S] = {}
        self._lock = threading.Lock()

    def of(self, session: Session) -> S:
        """Return a current survey of the session's archive. Call with the session's lock held."""
        model = session.archive.model
        with self._lock:
            survey = self._surveys.get(session.id)
        if survey is not None and survey.fits(model):
            return survey
        survey = self._make(session.archive)
        with self._lock:
            # Sessions.close() sets closed before close_session() runs. Don't cache for a closed tab.
            if not session.closed:
                self._surveys.pop(session.id, None)
                self._surveys[session.id] = survey
                while len(self._surveys) > KEPT:
                    del self._surveys[next(iter(self._surveys))]
        return survey

    def kept(self, session_id: str) -> S | None:
        """Return the cached survey even if it's stale, None if there isn't one."""
        with self._lock:
            return self._surveys.get(session_id)

    def close_session(self, session_id: str) -> None:
        """Drop the cached survey of a closed archive."""
        with self._lock:
            self._surveys.pop(session_id, None)
