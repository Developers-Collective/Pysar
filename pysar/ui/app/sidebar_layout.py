import threading
from typing import Any

from gui_lib import Event, Window

from pysar.ui.app.preferences import Preferences

KEY = "sidebarLayout"

# Validate persisted dimensions here and again when the page reads them.
BOOLEANS = ("shown",)
WIDTHS = {"width": (0, 2000), "editorWidth": (0, 2000)}


class SidebarLayouts:
    """Store each archive window's sidebar layout and the default for new ones.

    Existing windows retain their own layout when the page reloads. New
    windows use the layout most recently saved to preferences.
    """

    def __init__(self, preferences: Preferences | None = None) -> None:
        self._preferences = preferences or Preferences()
        self._lock = threading.Lock()

        self._windows: dict[Window, dict[str, Any]] = {}

        # Emitted when a window's layout changes, for the menus.
        self.changed = Event("sidebar layout changed")

    def expose(self, window: Window) -> None:
        """Let a window's page read and report its layout."""
        window.content.expose("desktop.getSidebarLayout", lambda args: self.layout_of(window))
        window.content.expose("desktop.setSidebarLayout", lambda args: self.set(window, *args[:1]))
        window.closed.connect(self._forget)

    def saved(self) -> dict[str, Any] | None:
        """Return the most recently saved sidebar layout.

        Return None if no layout is saved or none of its fields are valid.
        """
        return _valid(self._preferences.get(KEY))

    def layout_of(self, window: Window) -> dict[str, Any] | None:
        """Return the window's current layout or the most recently saved one.

        The window's own layout is preserved across page reloads. Return None
        if neither the window nor the preferences contain a valid layout.
        """
        with self._lock:
            own = self._windows.get(window)
        if own is None:
            return self.saved()

        return dict(own)

    def shown(self, window: Window) -> bool:
        """Return whether the window's sidebar is visible.

        A window whose page hasn't reported a layout follows the saved one.
        """
        layout = self.layout_of(window) or {}
        return bool(layout.get("shown", True))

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
    """Return a layout containing only valid fields, or None if none remain."""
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
