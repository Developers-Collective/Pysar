import threading
from collections.abc import Callable

from gui_lib import Application, Window, WindowOptions

from pysar.ui.app.settings import Settings

# Initial dimensions leave room for navigation and three theme cards in a
# row. All dimensions are in pixels.
WIDTH = 720
HEIGHT = 540
MIN_WIDTH = 560
MIN_HEIGHT = 400


class SettingsWindow:
    """Manage a single settings window shared by all archive windows."""

    def __init__(self, app: Application, settings: Settings, page: str, prepare: Callable[[Window], None]) -> None:
        self._app = app
        self._settings = settings
        self._page = page

        self._prepare = prepare
        self._lock = threading.Lock()
        self._window: Window | None = None

    def show(self, parent: Window) -> None:
        """Open the settings window, or bring it to the front.

        A new window is a dialog of parent.
        """
        with self._lock:
            window = self._window
            if window is None:
                self._open(parent)
                return

        window.show()

    def _open(self, parent: Window) -> None:
        """Create and open the settings window while the caller holds _lock."""
        options = WindowOptions(
            dialog_for=parent,
            title="Settings",
            width=WIDTH,
            height=HEIGHT,
            min_width=MIN_WIDTH,
            min_height=MIN_HEIGHT,
            url=self._page,
            theme=self._settings.theme(),
            background_color=self._settings.window_background(),
            backdrop=self._settings.backdrop(),
        )
        self._window = window = self._app.create_window(options)

        # The shared web app selects its content by window role.
        window.content.expose("desktop.getWindowRole", lambda args: "settings")
        self._settings.expose(window)
        self._prepare(window)
        window.closed.connect(self._closed)
        parent.closed.connect(lambda parent: self._parent_closed(window))
        window.open()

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
