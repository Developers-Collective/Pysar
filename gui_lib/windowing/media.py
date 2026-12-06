import enum
import hashlib
import logging
import queue
import tempfile
import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any, Protocol

if TYPE_CHECKING:
    from .window import Window

logger = logging.getLogger(__name__)

# The first bytes of every JPEG file.
JPEG_START = bytes((0xFF, 0xD8))


@dataclass(frozen=True)
class NowPlaying:
    """What the system's media controls show about the sound that plays.

    position and duration are in seconds, and duration is None while the
    length is unknown. artwork holds a JPEG or PNG picture's bytes, or None
    when there is no picture.
    """

    title: str
    artist: str
    album: str
    playing: bool
    position: float
    duration: float | None
    can_previous: bool
    can_next: bool
    artwork: bytes | None = None


def saved_artwork(artwork: bytes) -> Path:
    folder = Path(tempfile.gettempdir()) / "gui-lib-media"
    folder.mkdir(exist_ok=True)
    kind = ".jpg" if artwork.startswith(JPEG_START) else ".png"
    path = folder / (hashlib.sha1(artwork).hexdigest() + kind)
    if not path.exists():
        path.write_bytes(artwork)

    for other in folder.iterdir():
        if other != path:
            other.unlink(missing_ok=True)

    return path


class MediaAction(enum.Enum):
    """A button of the system's media controls."""

    PLAY = "play"
    PAUSE = "pause"
    TOGGLE = "toggle"
    STOP = "stop"
    NEXT = "next"
    PREVIOUS = "previous"
    SEEK = "seek"


# The action and the position in seconds. Only SEEK has a position.
Pressed = Callable[[MediaAction, float | None], None]


class MediaControls(Protocol):
    """A platform's media controls (platforms/<name>/media_controls.py).

    MediaSession calls these on its own thread, one at a time.
    """

    def show(self, now: NowPlaying, window: "Window") -> None: ...

    def clear(self) -> None: ...

    def close(self) -> None: ...


class MediaSession:
    """The app's entry in the system's media controls.

    pressed runs on a thread of the system. It has to hand the action over to
    whoever plays.
    """

    def __init__(self, make: Callable[[Pressed], MediaControls | None], pressed: Pressed) -> None:
        self._make = make
        self._pressed = pressed
        self._controls: MediaControls | None = None
        self._failed = False

        # Only the newest request counts. A newer one replaces one not sent yet.
        self._requests: queue.Queue[tuple[str, Any]] = queue.Queue(maxsize=1)
        self._thread = threading.Thread(target=self._run, name="gui-media-session", daemon=True)
        self._thread.start()

    def show(self, now: NowPlaying, window: "Window") -> None:
        """Show now in the system's media controls, for the app's window."""
        self._put(("show", (now, window)))

    def clear(self) -> None:
        """Take the app out of the system's media controls."""
        self._put(("clear", None))

    def close(self) -> None:
        self._put(("close", None))
        self._thread.join(timeout=2)

    def _put(self, request: tuple[str, Any]) -> None:
        while True:
            try:
                self._requests.put_nowait(request)
                return
            except queue.Full:
                try:
                    self._requests.get_nowait()
                except queue.Empty:
                    pass

    def _run(self) -> None:
        while True:
            kind, value = self._requests.get()
            if kind == "close":
                # Controls that were never made have nothing to close.
                if self._controls is not None:
                    self._call(lambda controls: controls.close())
                return

            if kind == "show":
                now, window = value
                self._call(lambda controls, now=now, window=window: controls.show(now, window))
            else:
                self._call(lambda controls: controls.clear())

    def _call(self, call: Callable[[MediaControls], None]) -> None:
        if self._failed:
            return

        try:
            if self._controls is None:
                self._controls = self._make(self._pressed)
            if self._controls is None:
                # This system has no media controls.
                self._failed = True
                return

            call(self._controls)
        except Exception:
            # Media controls are a nicety. Playback goes on without them.
            logger.warning("the system's media controls failed, so they stay off", exc_info=True)
            self._failed = True
