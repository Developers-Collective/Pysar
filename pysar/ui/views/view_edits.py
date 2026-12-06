import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Generic, TypeVar

from pysar_core.handles import Archive

from pysar.ui.sessions.edits import Edited, Refused, editing
from pysar.ui.sessions.sessions import Session

__all__ = ["KEPT", "Edited", "Refused", "Survey", "Surveys", "editing"]

# Maximum open archives cached per view.
KEPT = 8


@dataclass
class Survey:
    """View data computed from an archive at one revision."""

    model: Any
    revision: int

    def fits(self, model: Any) -> bool:
        """Return True when this survey matches the archive's current state."""
        return self.model is model and self.revision == model.history.revision


S = TypeVar("S", bound=Survey)


class Surveys(Generic[S]):
    """Cache view data computed from the current revision of each archive.

    A cached survey is reused while its model and revision still match.
    Retain at most KEPT sessions and remove the oldest cached survey when
    another session needs space.
    """

    def __init__(self, make: Callable[[Archive], S]) -> None:
        self._make = make
        self._surveys: dict[str, S] = {}
        self._lock = threading.Lock()

    def of(self, session: Session) -> S:
        """Return or compute view data for the current archive revision.

        The caller must hold session.lock while requesting and using the
        returned survey.
        """
        model = session.archive.model
        with self._lock:
            survey = self._surveys.get(session.id)

        if survey is not None and survey.fits(model):
            return survey

        survey = self._make(session.archive)
        with self._lock:
            # Sessions.close() sets closed before close_session() runs.
            if not session.closed:
                self._surveys.pop(session.id, None)
                self._surveys[session.id] = survey
                while len(self._surveys) > KEPT:
                    del self._surveys[next(iter(self._surveys))]

        return survey

    def kept(self, session_id: str) -> S | None:
        """Return the cached survey without checking its revision.

        Return None if no survey is cached for the session.
        """
        with self._lock:
            return self._surveys.get(session_id)

    def close_session(self, session_id: str) -> None:
        """Drop the cached survey of a closed archive."""
        with self._lock:
            self._surveys.pop(session_id, None)
