import threading
from collections.abc import Callable
from typing import Any

from gui_lib import Application, Event, Window, WindowOptions
from gui_lib.windowing.content import MissingMethod
from pysar_core.importing import AUDIO_EXTENSIONS

from pysar.ui.app.settings import Settings
from pysar.ui.playback.previews import Previews
from pysar.ui.playback.scheduling import calling
from pysar.ui.sessions.archives import Archives
from pysar.ui.sessions.tab_windows import Frame
from pysar.ui.wording.errors import is_ours, refused

# The first window's size and the minimum for all windows.
WIDTH = 1100
HEIGHT = 720
MIN_WIDTH = 640
MIN_HEIGHT = 400


class MainWindows:
    """Manage archive windows and register their shared host services.

    Window titles follow the active archive. Playback ownership is tracked
    across windows so controls in one window cannot stop another's sound.
    """

    def __init__(
        self, app: Application, archives: Archives, page: str, settings: Settings, previews: Previews | None = None
    ) -> None:
        self._app = app
        self._archives = archives
        self._page = page
        self._settings = settings

        # Exposes the rest of the host to each new page. The app's startup
        # sets it. It runs after Archives and Previews are exposed.
        self.prepare: Callable[[Window], None] = lambda window: None

        # opened fires with each prepared window (the menus follow it).
        # all_closed fires when the last one closes.
        self.opened = Event("archives' window opened")
        self.all_closed = Event("archives' windows closed")
        self._playback = None
        if previews is not None:
            self._playback = _Playback(archives, previews)
        self._previews = previews
        self._lock = threading.Lock()
        self._windows: list[Window] = []

        self._titles: dict[Window, str] = {}
        archives.new_window = self.create
        if self._playback is not None:
            archives.on_move = self._playback.moved
        archives.changed.connect(lambda archives: self._retitle())

    def create(self, frame: Frame | None = None) -> Window:
        """Create an archive window with the provided position and dimensions.

        Omitting frame uses the default dimensions and centers the window.
        The caller must open the window before its page can request its tabs.
        """
        frame = frame or Frame()
        options = WindowOptions(
            title="Pysar",
            width=frame.width or WIDTH,
            height=frame.height or HEIGHT,
            min_width=MIN_WIDTH,
            min_height=MIN_HEIGHT,
            x=frame.x,
            y=frame.y,
            url=self._page,
            theme=self._settings.theme(),
            background_color=self._settings.window_background(),
            backdrop=self._settings.backdrop(),
        )
        window = self._app.create_window(options)
        _say_calls(window)

        # The shared web app selects its content by window role.
        window.content.expose("desktop.getWindowRole", lambda args: "main")

        window.content.expose("desktop.getAudioExtensions", lambda args: list(AUDIO_EXTENSIONS))
        self._archives.expose(window)
        if self._previews is not None and self._playback is not None:
            self._previews.expose(self._playback.page(window))
        self.prepare(window)
        window.state_changed.connect(self._state_changed)
        window.closed.connect(self._closed)
        with self._lock:
            self._windows.append(window)
        self.opened.emit(window)

        return window

    def page(self, window: Window) -> "Page":
        """Wrap a window for shared services that route events by archive."""
        return Page(self._archives, window)

    def windows(self) -> list[Window]:
        with self._lock:
            return list(self._windows)

    def _state_changed(self, window: Window, state: Any) -> None:
        if state.focused:
            self._archives.window_focused(window)

    def _closed(self, window: Window) -> None:
        with self._lock:
            if window in self._windows:
                self._windows.remove(window)
            self._titles.pop(window, None)
            last = not self._windows
        if self._playback is not None:
            self._playback.forget(window)
        self._archives.window_closed(window)
        if last:
            self.all_closed.emit()

    def _retitle(self) -> None:
        """Title each window after its active archive.

        The title shows in the taskbar, Mission Control and the Window menu.
        """
        for window in self.windows():
            title = self._archives.title_of(window)
            with self._lock:
                if self._titles.get(window) == title:
                    continue

                self._titles[window] = title
            window.set_title(title)


def _say_calls(window: Window) -> None:
    """Track active page calls and translate errors into user-facing messages.

    Background sound inspection yields while a page call is running. Errors
    already prepared for the user retain their message. Other exceptions are
    translated before they reach the page.
    """
    content = window.content
    dispatch = getattr(content, "dispatch", None)
    if dispatch is None:
        return

    def said(method: str, params: dict[str, Any] | None) -> Any:
        with calling():
            try:
                return dispatch(method, params)
            except MissingMethod:
                raise
            except Exception as error:
                # The page shows the message. pysar_core's words and bugs go to
                # the log with the traceback.
                if is_ours(error):
                    raise

                raise refused(error) from error

    content.dispatch = said  # type: ignore[method-assign]


class Page:
    """A window interface for services shared across archive windows.

    Methods are registered on this window's page. Events are routed to the
    window containing the archive identified in their payload. Dialogs use
    the calling or front window when one is available.
    """

    def __init__(self, archives: Archives, window: Window, content: Any = None) -> None:
        self._archives = archives
        self._window = window
        if content is None:
            content = _Content(archives, window)
        self.content = content

    def _asking(self) -> Window:
        return self._archives.front_window() or self._window

    def open_dialog(self, *args: Any, **kwargs: Any) -> Any:
        return self._asking().open_dialog(*args, **kwargs)

    def save_dialog(self, *args: Any, **kwargs: Any) -> Any:
        return self._asking().save_dialog(*args, **kwargs)

    def folder_dialog(self, *args: Any, **kwargs: Any) -> Any:
        return self._asking().folder_dialog(*args, **kwargs)

    def message_box(self, *args: Any, **kwargs: Any) -> int:
        return self._asking().message_box(*args, **kwargs)


class _Content:
    """Register calls on one window and route events by their archive ID.

    Events without a known archive window are sent to the front window.
    """

    def __init__(self, archives: Archives, window: Window) -> None:
        self._archives = archives
        self._window = window

    def expose(self, name: str, method: Callable[..., Any]) -> None:
        self._window.content.expose(name, method)

    def emit(self, event: str, payload: Any = None) -> None:
        window = None
        if isinstance(payload, dict):
            named = payload.get("documentId", payload.get("id"))
            if isinstance(named, str):
                window = self._archives.window_of(named)

        window = window or self._archives.front_window()
        if window is not None:
            window.content.emit(event, payload)


class _Playback:
    """Coordinate playback ownership across archive windows.

    Starting a sound transfers ownership to the requesting window. Only that
    window can control the sound. Other windows receive an idle state so their
    players do not treat another window's sound as their own.
    """

    # Calls that only the window that started the sound may make.
    CONTROLS = frozenset(
        {
            "desktop.pausePlayback",
            "desktop.resumePlayback",
            "desktop.seekPlayback",
            "desktop.stopPlayback",
            "desktop.setPlaybackLoop",
        }
    )

    def __init__(self, archives: Archives, previews: Previews) -> None:
        self._archives = archives
        self._previews = previews
        self._lock = threading.Lock()

        # The window whose page started the current sound.
        self._player: Window | None = None

    def page(self, window: Window) -> Page:
        """Wrap a window so preview calls respect playback ownership."""
        return Page(self._archives, window, _PlaybackContent(self, window))

    def call(self, window: Window, name: str, method: Callable[..., Any], params: dict[str, Any]) -> Any:
        """Run a preview call and apply the window's playback ownership.

        Only the owning window can control an active sound. Starting playback
        transfers ownership to window. Other windows receive an idle state
        when requesting the current playback state.
        """
        if name == "desktop.playSound":
            with self._lock:
                before, self._player = self._player, window
            try:
                answer = method(**params)
            except Exception:
                with self._lock:
                    if self._player is window:
                        self._player = before
                raise

            if before is not None and before is not window:
                before.content.emit("desktop.playbackState", _stopped(self._previews.state()))
            return answer

        with self._lock:
            player = self._player
        if name in self.CONTROLS and player is not None and player is not window:
            # This window is not playing. Its controls must not affect the
            # sound owned by another window.
            return None

        answer = method(**params)
        if (
            name == "desktop.getPlaybackState"
            and player is not window
            and isinstance(answer, dict)
            and answer.get("documentId") is not None
        ):
            # Another window's sound. A page seeing it as its own would stop it.
            return _stopped(answer)

        return answer

    def emit(self, event: str, payload: Any) -> None:
        """Send a Previews event to the window it concerns.

        Previews holds its lock during emission. Do not call back into Previews
        here, or the same thread would try to acquire that lock again.
        """
        if event == "desktop.playbackState":
            with self._lock:
                player = self._player
            if player is None:
                windows = self._archives.windows()
            else:
                windows = [player]
        elif isinstance(payload, dict) and isinstance(payload.get("documentId"), str):
            window = self._archives.window_of(payload["documentId"])
            windows = [window] if window is not None else []
        else:
            windows = self._archives.windows()
        for window in windows:
            window.content.emit(event, payload)

    def moved(self, session_id: str) -> None:
        """Stop the sound of a tab that moved to another window.

        The new window's page starts without it.
        """
        if self._previews.state().get("documentId") == session_id:
            self._previews.stop()

    def forget(self, window: Window) -> None:
        with self._lock:
            if self._player is window:
                self._player = None


class _PlaybackContent:
    """Route a window's preview calls and events through playback ownership."""

    def __init__(self, playback: _Playback, window: Window) -> None:
        self._playback = playback
        self._window = window

    def expose(self, name: str, method: Callable[..., Any]) -> None:
        playback, window = self._playback, self._window
        window.content.expose(name, lambda **params: playback.call(window, name, method, params))

    def emit(self, event: str, payload: Any = None) -> None:
        self._playback.emit(event, payload)


def _stopped(state: dict[str, Any]) -> dict[str, Any]:
    """Return state as an idle playback state with no sound.

    A page gets it when another window played a sound in place of its own.
    The state keeps its revision.
    """
    return {
        **state,
        "documentId": None,
        "soundId": None,
        "status": "idle",
        "position": 0.0,
        "duration": None,
        "timing": False,
        "loop": None,
        "error": "",
        "missingFile": None,
        "notes": "",
        "noteTracks": [],
    }
