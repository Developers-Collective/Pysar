"""Remember the open tabs, so the next start can open them again (Restore Previous Session).

LastSession saves each window's tabs (Archives.open_tabs()) in Preferences whenever they
change. Quitting or closing the last window closes the tabs one by one, so from then on the
session only grows. A quit that's cancelled ends that with the next new tab. At start the
stored session becomes the previous one, which the page offers until it's restored.
"""

import threading
from typing import Any

from gui_lib import Window

from pysar.ui.app.preferences import Preferences
from pysar.ui.archives.archives import Archives

KEY = "lastSession"


class LastSession:
    def __init__(self, archives: Archives, preferences: Preferences) -> None:
        self._archives = archives
        self._preferences = preferences
        self._lock = threading.Lock()
        stored = _layout(preferences.get(KEY))
        # The last run's tabs, until they're restored
        self._previous = stored
        self._saved = stored
        # Set as Pysar quits or its last window closes
        self._keeping = False
        archives.changed.connect(lambda archives: self._save(archives.open_tabs()))

    def expose(self, window: Window) -> None:
        expose = window.content.expose
        expose("desktop.getLastSession", lambda args: self.offer())
        expose("desktop.restoreLastSession", lambda args: self.restore(window))
        window.closing.connect(self._closing)

    def offer(self) -> dict[str, int] | None:
        """Count the previous session's tabs and windows. None once restored or without one."""
        with self._lock:
            previous = self._previous
        if not previous:
            return None
        return {"tabs": sum(len(window["paths"]) for window in previous), "windows": len(previous)}

    def restore(self, window: Window | None = None) -> None:
        """Open the previous session's tabs, the first window's in window. Only once."""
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
    """Whether every file open in layout is open in other too"""
    paths = {path for window in other for path in window["paths"]}
    return all(path in paths for window in layout for path in window["paths"])


def _layout(stored: Any) -> list[dict[str, Any]]:
    """Read a stored session, leaving out anything malformed."""
    if not isinstance(stored, list):
        return []
    layout = []
    for window in stored:
        paths = window.get("paths") if isinstance(window, dict) else None
        if not isinstance(paths, list):
            continue
        paths = [path for path in paths if isinstance(path, str) and path]
        active = window.get("active")
        if paths:
            layout.append({"paths": paths, "active": active if active in paths else None})
    return layout
