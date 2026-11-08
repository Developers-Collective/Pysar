"""Create and track the archives windows.

MainWindows creates any number of archives windows in this one process. All load the same
page and each has its own tabs (Archives tracks which window holds each archive). Tabs move
between windows through their menu, the Window menu or by dragging (Archives.detach).
Closing a window closes its archives after the unsaved-work prompt. The app quits with the
last window and the settings window closes with it.

Host services shared by all windows are built once and exposed to each window through a
Page. A Page routes dialogs to the window whose page asked (Archives.front_window) and
sends events to the window of the archive they name.

One sound plays for all windows (Previews). Only the window that started it gets its
desktop.playbackState updates and may pause, seek or stop it. When another window starts
a sound, the previous window is told playback stopped. Asking for the state from a window
that doesn't own the sound also returns a stopped state. Moving a tab to another window
stops its sound because the new page starts without it. desktop.previewOptions for a sound
go to its archive's window. Other Previews events go to every window.
"""

import threading
from collections.abc import Callable
from typing import Any

from gui_lib import Application, Event, Theme, Window, WindowOptions

from pysar.ui.archives.archives import Archives
from pysar.ui.archives.tab_windows import Frame
from pysar.ui.playback.scheduling import calling
from pysar.ui.playback.previews import Previews
from pysar.ui.app.settings import Settings

# The first window's size and the minimum for all windows
WIDTH = 1100
HEIGHT = 720
MIN_WIDTH = 640
MIN_HEIGHT = 400


class MainWindows:
    def __init__(self, app: Application, archives: Archives, page: str, settings: Settings,
                 previews: Previews | None = None) -> None:
        self._app = app
        self._archives = archives
        self._page = page
        self._settings = settings
        # Exposes the rest of the host to each new page (set by __main__.py). Runs after
        # Archives and Previews are exposed.
        self.prepare: Callable[[Window], None] = lambda window: None
        # opened fires with each prepared window (the menus follow it). all_closed fires
        # when the last one closes.
        self.opened = Event("archives' window opened")
        self.all_closed = Event("archives' windows closed")
        self._playback = _Playback(archives, previews) if previews is not None else None
        self._previews = previews
        self._lock = threading.Lock()
        self._windows: list[Window] = []
        # Each window's last title
        self._titles: dict[Window, str] = {}
        archives.new_window = self.create
        if self._playback is not None:
            archives.on_move = self._playback.moved
        archives.changed.connect(lambda archives: self._retitle())

    def create(self, frame: Frame | None = None) -> Window:
        """Create another archives window at frame, centered without one.

        The window shows once opened (Window.open). Its page then asks for its tabs.
        """
        frame = frame or Frame()
        window = self._app.create_window(WindowOptions(
            title="Pysar",
            width=frame.width or WIDTH,
            height=frame.height or HEIGHT,
            min_width=MIN_WIDTH,
            min_height=MIN_HEIGHT,
            x=frame.x,
            y=frame.y,
            url=self._page,
            # The UI has no light theme yet. Switch to Theme.SYSTEM once it does.
            theme=Theme.DARK,
            background_color=self._settings.window_background(),
            # Shows the desktop behind the content area if the settings ask and the system supports it
            backdrop=self._settings.backdrop(),
        ))
        _say_calls(window)
        # Every window loads the same page. It asks for its role to pick what to show.
        window.content.expose("desktop.getWindowRole", lambda args: "main")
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
        """Wrap a window for services that serve all windows, like Sequences."""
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
    """Wrap every page call of the window in scheduling.calling().

    The sound list's Finder (archives/sound_finder.py) works out icons on its own thread.
    It yields to the page while a call is running.
    """
    content = window.content
    dispatch = getattr(content, "dispatch", None)
    if dispatch is None:
        return

    def said(method: str, params: dict[str, Any] | None) -> Any:
        with calling():
            return dispatch(method, params)

    content.dispatch = said  # type: ignore[method-assign]


class Page:
    """One archives window as seen by a service that serves all windows.

    Methods are exposed to this window's page. Events go to the window of the archive they
    name. Dialogs open in the window whose page asked, not necessarily this one.
    """

    def __init__(self, archives: Archives, window: Window, content: Any = None) -> None:
        self._archives = archives
        self._window = window
        self.content = content if content is not None else _Content(archives, window)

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
    """Route a Page's exposes to its window and its events to the named archive's window."""

    def __init__(self, archives: Archives, window: Window) -> None:
        self._archives = archives
        self._window = window

    def expose(self, name: str, method: Callable[..., Any]) -> None:
        self._window.content.expose(name, method)

    def emit(self, event: str, payload: Any = None) -> None:
        # To the window of the archive named by documentId or an ArchiveDocument's id,
        # else the front window
        named = payload.get("documentId", payload.get("id")) if isinstance(payload, dict) else None
        window = (self._archives.window_of(named) if isinstance(named, str) else None) or self._archives.front_window()
        if window is not None:
            window.content.emit(event, payload)


class _Playback:
    """Share the one playing sound between all windows' pages.

    See the module docstring for the rules.
    """

    # Calls only the window that started the sound may make
    CONTROLS = frozenset({"desktop.pausePlayback", "desktop.resumePlayback", "desktop.seekPlayback",
                          "desktop.stopPlayback", "desktop.setPlaybackLoop"})

    def __init__(self, archives: Archives, previews: Previews) -> None:
        self._archives = archives
        self._previews = previews
        self._lock = threading.Lock()
        # The window whose page started the current sound
        self._player: Window | None = None

    def page(self, window: Window) -> Page:
        """Wrap a window for Previews."""
        return Page(self._archives, window, _PlaybackContent(self, window))

    def call(self, window: Window, name: str, method: Callable[..., Any], params: dict[str, Any]) -> Any:
        """Run a Previews method called by window's page."""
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
            # This window's player already shows stopped, or will once the event arrives
            return None
        answer = method(**params)
        if name == "desktop.getPlaybackState" and player is not window and isinstance(answer, dict) \
                and answer.get("documentId") is not None:
            # Another window's sound. A page seeing it as its own would stop it.
            return _stopped(answer)
        return answer

    def emit(self, event: str, payload: Any) -> None:
        """Send a Previews event to the window it concerns.

        Previews emits while holding its lock, so this must not call back into it.
        """
        if event == "desktop.playbackState":
            with self._lock:
                player = self._player
            windows = [player] if player is not None else self._archives.windows()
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
    """Route a window's Previews calls through _Playback.call and its events through _Playback.emit."""

    def __init__(self, playback: _Playback, window: Window) -> None:
        self._playback = playback
        self._window = window

    def expose(self, name: str, method: Callable[..., Any]) -> None:
        playback, window = self._playback, self._window
        window.content.expose(name, lambda **params: playback.call(window, name, method, params))

    def emit(self, event: str, payload: Any = None) -> None:
        self._playback.emit(event, payload)


def _stopped(state: dict[str, Any]) -> dict[str, Any]:
    """Build an idle state with no sound for a page whose sound another window replaced.

    Keeps the current revision.
    """
    return {**state, "documentId": None, "soundId": None, "status": "idle", "position": 0.0, "duration": None,
            "timing": False, "loop": None, "error": "", "missingStream": None, "notes": "", "noteTracks": []}
