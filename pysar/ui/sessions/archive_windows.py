import threading
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

from gui_lib import Window

from pysar.ui.sessions.archive_errors import ArchiveErrors
from pysar.ui.sessions.sessions import Sessions
from pysar.ui.sessions.tab_windows import Frame, TabWindows


class ArchiveWindows:
    """Coordinate archive tabs across windows for the Archives service.

    Archives sets the attributes below and provides the methods that raise
    NotImplementedError here.
    """

    _sessions: Sessions
    _tab_windows: TabWindows
    _errors: ArchiveErrors

    # Guards the windows and the published state.
    _lock: threading.Lock

    def _remove(self, session_id: str, close_empty: bool = True) -> None:
        raise NotImplementedError

    def publish(self) -> None:
        raise NotImplementedError

    def open_paths(self, paths: Iterable[str | Path], window: Window | None = None) -> None:
        raise NotImplementedError

    @property
    def new_window(self) -> Callable[[Frame], Window] | None:
        """Callback that creates an archive window at the requested frame."""
        return self._tab_windows.new_window

    @new_window.setter
    def new_window(self, new_window: Callable[[Frame], Window] | None) -> None:
        self._tab_windows.new_window = new_window

    @property
    def on_move(self) -> Callable[[str], None] | None:
        """Callback receiving a session ID after its tab changes windows."""
        return self._tab_windows.on_move

    @on_move.setter
    def on_move(self, on_move: Callable[[str], None] | None) -> None:
        self._tab_windows.on_move = on_move

    def windows(self) -> list[Window]:
        """List the archive windows, most recently focused first."""
        return self._tab_windows.windows()

    def front_window(self) -> Window | None:
        """Return the calling archive window, or the last focused one.

        Return None when no archive window is open.
        """
        return self._tab_windows.front_window()

    def window_of(self, session_id: str) -> Window | None:
        """Get the window an archive's tab is in."""
        return self._tab_windows.window_of(session_id)

    def title_of(self, window: Window) -> str:
        """Return the window title from the last published archive state."""
        return self._tab_windows.title_of(window)

    def window_focused(self, window: Window) -> None:
        """Record the focused window as the destination for archive commands."""
        self._tab_windows.window_focused(window)

    def window_closed(self, window: Window) -> None:
        """Release the archives owned by a window that has closed.

        The caller must resolve unsaved work before closing the window.
        """
        self._errors.forget(window)
        owned = self._tab_windows.remove_window(window)
        if owned is None:
            return

        for session_id in owned:
            self._remove(session_id, close_empty=False)

        self.publish()

    def window_under(
        self,
        source: Window,
        x: float,
        y: float,
        band: tuple[float, float] | None = None,
        frame_of: Callable[[Window], tuple[int, int, int, int]] | None = None,
    ) -> tuple[Window, float, float] | None:
        """Find another archive window at (x, y) in source's page coordinates.

        Return the window and its local coordinates in CSS pixels, or None.
        Pass band to restrict hits to a vertical range in each target page.
        frame_of supplies cached screen frames instead of querying windows.
        """
        return self._tab_windows.window_under(source, x, y, band=band, frame_of=frame_of)

    def select(self, session_id: str) -> None:
        """Make an archive the active tab of its window."""
        self._tab_windows.select(session_id)

    def move(self, session_id: str, index: int) -> None:
        """Move an archive's tab to index within its window."""
        self._tab_windows.move(session_id, index)

    def select_adjacent(self, step: int) -> None:
        """Activate the next or the previous tab of the front window.

        Pass a step of 1 for the next tab and -1 for the previous one.
        """
        self._tab_windows.select_adjacent(step)

    def tab_index(self, session_id: str) -> int | None:
        """Return the zero-based index of an archive's tab in its window.

        Return None if the archive isn't open.
        """
        tabs = self._tab_windows.owner(session_id)
        if tabs is None:
            return None

        for index, group in enumerate(self._tab_windows.groups_of(tabs)):
            if any(each.id == session_id for each in group):
                return index

        return None

    def open_tabs(self) -> list[dict[str, Any]]:
        """Describe each window's tabs by their opened files.

        The front window comes first.

        Returns:
            One {"paths": [...], "active": path} per window with tabs. A ROM's
            archives share one path. active is None if no tab is active.
        """
        with self._lock:
            windows = list(self._tab_windows.entries)
        layout = []
        for tabs in windows:
            groups = self._tab_windows.groups_of(tabs)
            with self._lock:
                active = tabs.active
            paths: list[str] = []
            current = None
            for group in groups:
                path = str(group[0].path)
                if path not in paths:
                    paths.append(path)
                if any(session.id == active for session in group):
                    current = path
            if paths:
                layout.append({"paths": paths, "active": current})
        return layout

    def restore(self, layout: list[dict[str, Any]], window: Window | None = None) -> None:
        """Open the tabs that open_tabs() described.

        Open the first entry in window, or the front window when omitted.
        Create a window for each remaining entry when new_window is available.
        Otherwise reuse window. Missing files are reported like other opening
        failures.
        """
        for index, tabs in enumerate(layout):
            target = window
            if index > 0 and self.new_window is not None:
                target = self.new_window(Frame())
            self.open_paths(tabs["paths"], target)
            active = tabs.get("active")
            if active:
                path = Path(active)
                found = self._sessions.find(path)
                if found:
                    self.select(found[0].id)
            if target is not window:
                target.open()

    def detach(self, session_id: str, handoff: Any = None, drop: Any = None) -> str:
        """Move a tab to the window under drop, or create a window for it.

        handoff carries the page's view state to the destination. Return
        "moved" for an existing window, "opened" for a new one or "none" if the
        tab cannot be detached.
        """
        return self._tab_windows.detach(session_id, handoff, drop)

    def request_detach(self) -> None:
        """Ask the front page to send its active tab to a new window."""
        self._tab_windows.request_detach()

    def received(self, session_id: str, window: Window | None = None) -> None:
        """Mark a moved tab's handoff as taken by the receiving page."""
        self._tab_windows.received(session_id, window)

    def shown_ids(self) -> set[str]:
        """Return the session IDs currently selected in archive windows."""
        with self._lock:
            return {tabs.active for tabs in self._tab_windows.entries if tabs.active is not None}
