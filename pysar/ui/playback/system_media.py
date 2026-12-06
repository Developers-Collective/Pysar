import base64
import re
import threading
from typing import Any

from gui_lib import Application, MediaAction, MediaSession, NowPlaying, Window

from pysar.ui.common import is_number

# A game icon as the page sends it: a base64 PNG or JPEG data URL.
ARTWORK = re.compile(r"data:image/(?:png|jpeg);base64,([A-Za-z0-9+/]+={0,2})")

# The largest picture passed on, in characters of its data URL.
MOST_ARTWORK = 4 * 1024 * 1024


def now_playing(value: Any) -> NowPlaying | None:
    """Convert a page playback report into system media metadata.

    Position and duration are in seconds. Return None when the page sends
    None to clear its playback report.

    Raises:
        TypeError: If the report has another shape.
        ValueError: If the artwork's base64 data is invalid.
    """
    if value is None:
        return None

    if not isinstance(value, dict):
        raise TypeError(f"expected a NowPlaying report or null, got {value!r}")

    texts = ("title", "artist", "album")
    flags = ("playing", "canPrevious", "canNext")
    duration = value.get("duration")
    artwork = value.get("artwork")
    picture = None
    if isinstance(artwork, str) and len(artwork) <= MOST_ARTWORK:
        picture = ARTWORK.fullmatch(artwork)

    if (
        not all(isinstance(value.get(key), str) for key in texts)
        or not all(isinstance(value.get(key), bool) for key in flags)
        or not is_number(value.get("position"))
        or not (duration is None or is_number(duration))
        or not (artwork is None or picture is not None)
    ):
        raise TypeError(f"expected a NowPlaying report or null, got {value!r}")

    position = max(0.0, float(value["position"]))
    duration_seconds = None if duration is None else float(duration)
    artwork_bytes = None
    if picture is not None:
        artwork_bytes = base64.b64decode(picture.group(1))

    return NowPlaying(
        title=value["title"],
        artist=value["artist"],
        album=value["album"],
        playing=value["playing"],
        position=position,
        duration=duration_seconds,
        can_previous=value["canPrevious"],
        can_next=value["canNext"],
        artwork=artwork_bytes,
    )


class SystemMedia:
    """Share one system media session between the app's windows.

    Media actions go to the window that last reported a sound. Only that
    window can clear the report when playback stops.
    """

    def __init__(self, app: Application, session: MediaSession | None = None) -> None:
        self._lock = threading.Lock()
        self._owner: Window | None = None
        self._session = session or app.media_session(self._pressed)

    def expose(self, window: Window) -> None:
        def report(args: list[Any]) -> None:
            value = args[0] if args else None
            self.report(window, value)

        window.content.expose("desktop.setNowPlaying", report)
        window.closed.connect(lambda closed: self.report(closed, None))

    def report(self, window: Window, value: Any) -> None:
        """Update system media controls with a window's playback report.

        A playback report makes window the media owner. Pass None to clear the
        report only if window owns it. Other windows' clear requests do nothing.
        """
        now = now_playing(value)
        with self._lock:
            if now is None and window is not self._owner:
                return

            self._owner = None if now is None else window

        if now is None:
            self._session.clear()
        else:
            self._session.show(now, window)

    def close(self) -> None:
        self._session.close()

    def _pressed(self, action: MediaAction, position: float | None) -> None:
        with self._lock:
            owner = self._owner
        if owner is not None:
            owner.content.emit("desktop.mediaControl", {"action": action.value, "position": position})
