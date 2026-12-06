import threading
from typing import Any

from gui_lib import Window

from pysar.ui.app.preferences import Preferences
from pysar.ui.sessions.archives import Archives

KEY = "lastSession"


class LastSession:
    """Store the current tab layout and restore the previous app session.

    The previous layout remains available until restoration is requested.
    During shutdown, closing windows must not overwrite the saved layout with
    the progressively smaller set of tabs that remain open.
    """

    def __init__(self, archives: Archives, preferences: Preferences) -> None:
        self._archives = archives
        self._preferences = preferences
        self._lock = threading.Lock()
        stored = _layout(preferences.get(KEY))

        self._previous = stored
        self._saved = stored

        # Set as Pysar quits or its last window closes.
        self._keeping = False
        archives.changed.connect(lambda archives: self._save(archives.open_tabs()))

    def expose(self, window: Window) -> None:
        expose = window.content.expose
        expose("desktop.getLastSession", lambda args: self.offer())
        expose("desktop.restoreLastSession", lambda args: self.restore(window))
        window.closing.connect(self._closing)

    def offer(self) -> dict[str, int] | None:
        """Return the number of tabs and windows available for restoration.

        Return None if no previous session exists or restoration has already
        been requested.
        """
        with self._lock:
            previous = self._previous
        if not previous:
            return None

        tabs = sum(len(window["paths"]) for window in previous)
        return {"tabs": tabs, "windows": len(previous)}

    def restore(self, window: Window | None = None) -> None:
        """Restore the tabs and windows saved from the previous app session.

        The first group of tabs opens in window, or the front window when
        omitted. Other groups open in separate windows. The saved layout can
        only be restored once.
        """
        with self._lock:
            previous, self._previous = self._previous, []
        if previous:
            self._archives.restore(previous, window)

    def _closing(self, window: Window) -> None:
        if window.quitting or len(self._archives.windows()) <= 1:
            with self._lock:
                self._keeping = True

    def _save(self, layout: list[dict[str, Any]]) -> None:
        with self._lock:
            if not layout or layout == self._saved:
                return

            if self._keeping:
                if _within(layout, self._saved):
                    return

                self._keeping = False
            self._saved = layout
        self._preferences.set(KEY, layout)


def _within(layout: list[dict[str, Any]], other: list[dict[str, Any]]) -> bool:
    """Return whether every path in layout also appears in other."""
    paths = set()
    for window in other:
        paths.update(window["paths"])

    for window in layout:
        if not paths.issuperset(window["paths"]):
            return False

    return True


def _layout(stored: Any) -> list[dict[str, Any]]:
    """Read a stored session, leaving out anything malformed."""
    if not isinstance(stored, list):
        return []

    layout = []
    for window in stored:
        if not isinstance(window, dict):
            continue

        paths = window.get("paths")
        if not isinstance(paths, list):
            continue

        paths = [path for path in paths if isinstance(path, str) and path]
        active = window.get("active")
        if paths:
            layout.append({"paths": paths, "active": active if active in paths else None})

    return layout
