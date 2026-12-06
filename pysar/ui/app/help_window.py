import threading
from collections.abc import Callable
from typing import Any

from gui_lib import Application, Window, WindowOptions

from pysar.ui.app.settings import Settings

WIDTH = 940
HEIGHT = 660
MIN_WIDTH = 620
MIN_HEIGHT = 420


class HelpWindow:
    """Manage one help window and its selected page across archive windows."""

    def __init__(self, app: Application, settings: Settings, page: str, prepare: Callable[[Window], None]) -> None:
        self._app = app
        self._settings = settings
        self._page = page

        self._prepare = prepare
        self._lock = threading.Lock()
        self._window: Window | None = None

        self._help_page: str | None = None

    def show(self, parent: Window, page: Any = None) -> None:
        """Show the help window and select the requested page.

        An existing window is reused. Otherwise a dialog is created for
        parent. Omitting page preserves the current selection or lets a new
        help window select its initial page.

        Raises:
            ValueError: If page is neither a string nor None.
        """
        if page is not None and not isinstance(page, str):
            raise ValueError(f"expected a help page id, got {page!r}")

        with self._lock:
            if page is not None:
                self._help_page = page
            window = self._window
            if window is None:
                self._open(parent)
                return

        if page is not None:
            window.content.emit("desktop.helpPageRequested", page)
        window.show()

    def _open(self, parent: Window) -> None:
        """Create and open the help window while the caller holds _lock."""
        options = WindowOptions(
            dialog_for=parent,
            title="Pysar Help",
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
        window.content.expose("desktop.getWindowRole", lambda args: "help")
        window.content.expose("desktop.getHelpPage", lambda args: self._first_page())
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
        """Whether the help window has keyboard focus."""
        with self._lock:
            return self._window is not None and self._window.state.focused

    def _first_page(self) -> str | None:
        with self._lock:
            return self._help_page

    def _parent_closed(self, window: Window) -> None:
        with self._lock:
            if self._window is not window:
                return

        window.close(force=True)

    def _closed(self, window: Window) -> None:
        with self._lock:
            if self._window is window:
                self._window = None
                self._help_page = None
