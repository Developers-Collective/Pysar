import logging
import threading
import uuid
from collections.abc import Callable
from typing import Any

from gui_lib import Window

from pysar.ui.wording.errors import details as error_details
from pysar.ui.wording.errors import sentence

logger = logging.getLogger(__name__)

# Maximum number of errors retained until a window's page subscribes.
UNHEARD = 8


class ArchiveErrors:
    """Collect and publish errors for each archive window.

    Errors reported before a page subscribes are retained for its first
    request. Later errors are delivered directly to that page.

    Args:
        front_window: Return the destination window when report() is called
            without an explicit window.
    """

    def __init__(self, front_window: Callable[[], Window | None]) -> None:
        self._front_window = front_window
        self._lock = threading.Lock()

        # Pending errors and subscribed windows are protected by the same lock.
        self._unheard: dict[Window, list[dict[str, Any]]] = {}
        self._listening: set[Window] = set()

    def report(
        self,
        title: str,
        error: BaseException | str,
        *,
        notice: bool = False,
        window: Window | None = None,
        details: str | None = None,
        repairs: list[dict[str, Any]] | None = None,
    ) -> None:
        """Publish an error or notice to the specified archive window.

        If the page has not subscribed yet, the error is retained until
        take_errors() is called. This includes errors encountered while
        opening files supplied on the command line.

        Args:
            title: The headline, like "Couldn't open x.brsar".
            error: The exception or message shown under the title. Exceptions
                are converted to user-facing text. Their technical details
                remain available in the Details disclosure.
            notice: Show it as a notice, for something that only partly failed.
            window: The window to show it in. Defaults to the front window.
            details: Technical information shown in the Details disclosure.
            repairs: RepairTarget dictionaries identifying damaged archives
                for which the page should offer Try to repair….
        """
        if isinstance(error, BaseException):
            message = sentence(error)
            details = details or error_details(error)
        else:
            message = error or "Pysar couldn't finish that."
        logger.warning("%s: %s", title, details or message)
        shown: dict[str, Any] = {
            "id": uuid.uuid4().hex,
            "title": title,
            "message": message,
            "kind": "notice" if notice else "error",
        }
        if details:
            shown["details"] = details
        if repairs:
            shown["repairs"] = repairs
        window = window or self._front_window()
        if window is None:
            return

        with self._lock:
            if window not in self._listening:
                unheard = self._unheard.setdefault(window, [])
                unheard.append(shown)
                del unheard[:-UNHEARD]
        window.content.emit("desktop.archiveError", shown)

    def take_errors(self, window: Window) -> list[dict[str, Any]]:
        """Return pending errors and mark the window's page as subscribed.

        Pending errors are removed from the buffer. Subsequent errors are
        delivered through the desktop.archiveError event.
        """
        with self._lock:
            self._listening.add(window)
            return self._unheard.pop(window, [])

    def forget(self, window: Window) -> None:
        """Remove a closed window's pending errors and subscription state."""
        with self._lock:
            self._unheard.pop(window, None)
            self._listening.discard(window)
