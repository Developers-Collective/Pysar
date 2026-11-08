"""Track the left sidebar layout of each archives window.

A layout says whether the sidebar shows and how wide it is next to the tab's views and next
to the sequence editor's navigator (SidebarLayoutReport in web/shared/sidebarLayout.ts).

Each window's page owns its layout and reports every change through desktop.setSidebarLayout.
The View menu reads it to label Show/Hide Sidebar for the front window. The last reported
layout is saved in the preferences and new windows start with it, also after a relaunch
(desktop.getSidebarLayout). With nothing saved the page starts with the sidebar hidden.
pywebview starts every window with empty web storage, so the page can't keep this itself.

The menu item doesn't change the layout directly. It asks the front window's page to toggle
(desktop.sidebarToggleRequested) and the page then reports its new layout.
"""

import threading
from typing import Any

from gui_lib import Event, Window

from pysar.ui.app.preferences import Preferences

KEY = "sidebarLayout"
# A layout's keys and their valid values. The page validates them again when it reads them.
BOOLEANS = ("shown",)
WIDTHS = {"width": (0, 2000), "editorWidth": (0, 2000)}


class SidebarLayouts:
    def __init__(self, preferences: Preferences | None = None) -> None:
        self._preferences = preferences or Preferences()
        self._lock = threading.Lock()
        # Each window's layout as its page last reported it
        self._windows: dict[Window, dict[str, Any]] = {}
        # Emitted when a window's layout changes, for the menus
        self.changed = Event("sidebar layout changed")

    def expose(self, window: Window) -> None:
        """Let a window's page read and report its layout.

        The page calls these as desktop.<name> with its arguments in order as `args`.
        """
        window.content.expose("desktop.getSidebarLayout", lambda args: self.layout_of(window))
        window.content.expose("desktop.setSidebarLayout", lambda args: self.set(window, *args[:1]))
        window.closed.connect(self._forget)

    def saved(self) -> dict[str, Any] | None:
        """Get the last saved layout, None if there's none or none of it is valid."""
        return _valid(self._preferences.get(KEY))

    def layout_of(self, window: Window) -> dict[str, Any] | None:
        """Get the layout the window's page reported, else the saved one.

        A page that reloads gets its window's own layout back.
        """
        with self._lock:
            own = self._windows.get(window)
        return dict(own) if own is not None else self.saved()

    def shown(self, window: Window) -> bool:
        """Whether the window's sidebar shows, falling back to the saved layout."""
        layout = self.layout_of(window) or {}
        return bool(layout.get("shown", False))

    def set(self, window: Window, layout: Any = None) -> None:
        """Record the window's current layout and save it for new windows.

        Raises:
            ValueError: If no key of the layout is valid.
        """
        valid = _valid(layout)
        if valid is None:
            raise ValueError(f"expected a sidebar layout, got {layout!r}")
        with self._lock:
            before = self._windows.get(window)
            self._windows[window] = valid
        if self._preferences.get(KEY) != valid:
            self._preferences.set(KEY, valid)
        if before != valid:
            self.changed.emit(self)

    def toggle(self, window: Window) -> None:
        """Ask the window's page to show or hide its sidebar."""
        window.content.emit("desktop.sidebarToggleRequested", {})

    def _forget(self, window: Window) -> None:
        with self._lock:
            self._windows.pop(window, None)


def _valid(layout: Any) -> dict[str, Any] | None:
    """Keep the valid keys of a layout, None if none is valid."""
    if not isinstance(layout, dict):
        return None
    valid: dict[str, Any] = {}
    for key in BOOLEANS:
        if isinstance(layout.get(key), bool):
            valid[key] = layout[key]
    for key, (low, high) in WIDTHS.items():
        value = layout.get(key)
        if isinstance(value, int | float) and not isinstance(value, bool) and low <= value <= high:
            valid[key] = round(value)
    return valid or None
