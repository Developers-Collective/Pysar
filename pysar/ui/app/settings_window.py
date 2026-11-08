"""Show the settings in a window of their own (web/src/settings/SettingsWindow.tsx).

The Settings… menu item (⌘, on macOS) and an archives window's gear call SettingsWindow.show(),
which opens the window or brings it to the front. It loads the same page as the archives
windows. The page shows only the settings once desktop.getWindowRole says "settings".
It's a dialog of the archives window it was opened from (WindowOptions.dialog_for) and closes
with that window.
"""

import threading
from collections.abc import Callable

from gui_lib import Application, Theme, Window, WindowOptions

from pysar.ui.app.settings import Settings

# Room for the section list beside the settings
WIDTH = 820
HEIGHT = 600
MIN_WIDTH = 560
MIN_HEIGHT = 380


class SettingsWindow:
    def __init__(self, app: Application, settings: Settings, page: str, prepare: Callable[[Window], None]) -> None:
        self._app = app
        self._settings = settings
        self._page = page
        # Host functions every window's page gets, like logging its errors
        self._prepare = prepare
        self._lock = threading.Lock()
        self._window: Window | None = None

    def show(self, parent: Window) -> None:
        """Open the settings window as a dialog of parent, or bring it to the front."""
        with self._lock:
            window = self._window
            if window is None:
                self._window = window = self._app.create_window(WindowOptions(
                    dialog_for=parent,
                    title="Settings",
                    width=WIDTH,
                    height=HEIGHT,
                    min_width=MIN_WIDTH,
                    min_height=MIN_HEIGHT,
                    url=self._page,
                    theme=Theme.DARK,
                    background_color=self._settings.window_background(),
                    backdrop=self._settings.backdrop(),
                ))
                # Every window loads the same page. It asks for its role to pick what to show.
                window.content.expose("desktop.getWindowRole", lambda args: "settings")
                self._settings.expose(window)
                self._prepare(window)
                window.closed.connect(self._closed)
                parent.closed.connect(lambda parent: self._parent_closed(window))
                window.open()
                return
        window.show()

    def close(self) -> None:
        with self._lock:
            window = self._window
        if window is not None:
            window.close(force=True)

    @property
    def focused(self) -> bool:
        """Whether the settings window has keyboard focus."""
        with self._lock:
            return self._window is not None and self._window.state.focused

    def _parent_closed(self, window: Window) -> None:
        with self._lock:
            if self._window is not window:
                return
        window.close(force=True)

    def _closed(self, window: Window) -> None:
        with self._lock:
            if self._window is window:
                self._window = None
