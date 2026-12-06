import os
import threading
import webbrowser
from typing import Any

from gui_lib import Window

from pysar.ui.app.recents import Recent
from pysar.ui.sessions.archives import Archives

# Infer missing platform labels from unambiguous extensions. A .bfsar can
# belong to Wii U or Switch, so it cannot supply a label here.
SUFFIX_PLATFORMS = {".nds": "DS", ".sdat": "DS", ".brsar": "Wii", ".bcsar": "3DS"}


class StartPage:
    """Provide recent archives and start page actions to all app windows."""

    def __init__(self, archives: Archives, version: str = "") -> None:
        self._archives = archives
        self._version = version
        self._lock = threading.Lock()
        self._windows: list[Window] = []
        if archives.recents is not None:
            archives.recents.changed.connect(lambda recents: self._tell())

    def expose(self, window: Window) -> None:
        """Register start page actions and recent archive updates for a window.

        Registered windows receive the updated list whenever recent archives
        change.
        """
        with self._lock:
            self._windows.append(window)
        window.closed.connect(self._forget_window)
        expose = window.content.expose
        expose("desktop.getRecents", lambda args: self.recents())
        expose("desktop.openRecent", lambda args: self._archives.open_recent(args[0], window))
        expose("desktop.forgetRecent", lambda args: self.forget(args[0]))
        expose("desktop.openFolder", lambda args: self._archives.open_folder(window))
        expose("desktop.openLink", lambda args: open_link(args[0]))
        expose("desktop.getAppVersion", lambda args: self._version)

    def recents(self) -> list[dict[str, Any]]:
        """List the recent archives as RecentArchive rows, newest first."""
        recents = self._archives.recents
        if recents is None:
            return []

        return [_listed(recent) for recent in recents.entries()]

    def forget(self, path: str) -> None:
        """Remove an archive path from Open Recent."""
        if self._archives.recents is not None:
            self._archives.recents.forget(path)

    def _tell(self) -> None:
        listed = self.recents()
        with self._lock:
            windows = list(self._windows)
        for window in windows:
            window.content.emit("desktop.recentsChanged", listed)

    def _forget_window(self, window: Window) -> None:
        with self._lock:
            if window in self._windows:
                self._windows.remove(window)


def open_link(url: Any) -> None:
    """Open a web page in the browser.

    Raises:
        ValueError: If url isn't an https link.
    """
    if not isinstance(url, str) or not url.startswith("https://"):
        raise ValueError(f"expected an https link, got {url!r}")

    webbrowser.open(url)


def _listed(recent: Recent) -> dict[str, Any]:
    path = recent.path
    return {
        "path": str(path),
        "name": path.name or str(path),
        "folder": str(path.parent),
        "game": recent.game,
        "platform": recent.platform or SUFFIX_PLATFORMS.get(path.suffix.lower()),
        # Unreachable paths, including disconnected drives, also return False.
        "exists": os.path.exists(path),
    }
