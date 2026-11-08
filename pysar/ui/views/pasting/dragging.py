"""Relaying sound drags from one archive window to another.

A page knows where the pointer is outside its window but not which window is there. DragRelay
finds the window under the pointer and forwards the drag to it. Pasting owns one and forwards
desktop.moveSoundDrag and desktop.dropSounds to it.
"""

import threading
import time
import weakref
from dataclasses import dataclass
from typing import Any

from gui_lib import Window

from pysar.ui.archives.archives import Archives
from pysar.ui.archives.sessions import SessionError, Sessions
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.views.pasting.protocol import moving_of, point_of, transfer_of

# How long a cached window frame stays valid. The page reports the pointer up to 30 times a
# second and on macOS each frame lookup is a trip to the GUI thread.
FRAME_SECONDS = 0.25

Frame = tuple[int, int, int, int]


@dataclass(eq=False)
class _Drag:
    """One window's outgoing sound drag."""
    # The window currently showing the incoming drag
    over: Window | None = None
    # Bumped whenever the drag leaves all windows or ends. A move that started before the
    # latest bump is stale (move_drag()).
    ends: int = 0


# Protocol: the page sends move_drag() with the first few sounds (what its ghost shows) and the
# total count. The window under the pointer gets desktop.soundDragOver with them. The window it
# left gets desktop.soundDragOver with None. On drop() with all the sounds, a window under the
# pointer that has a tab gets desktop.soundsDropped and comes to the front. Its page then plans
# a paste as after Paste.
#
# Windows are found like for a tab dragged out of its strip (Archives.window_under()). The page
# waits for each call before sending the next. Events go out in the order the drag's state
# changes, also when the source window closes. No window is left showing a drag that ended.

class DragRelay:
    """Forwards sound drags to the archive window under the pointer."""

    def __init__(self, sessions: Sessions, archives: Archives) -> None:
        self._sessions = sessions
        self._archives = archives
        self._lock = threading.Lock()
        # By source window
        self._drags: "weakref.WeakKeyDictionary[Window, _Drag]" = weakref.WeakKeyDictionary()
        # Cached Window.frame() results with their monotonic time
        self._frames: "weakref.WeakKeyDictionary[Window, tuple[float, Frame]]" = weakref.WeakKeyDictionary()

    def move_drag(self, source: Window, transfer: Any, point: Any = None) -> None:
        """Tell the window under the pointer about a drag move.

        Args:
            point: A SoundDragPoint on source's page, None when the drag left or ended.
        """
        named = moving_of(transfer)
        where = point_of(point) if point is not None else None
        with self._lock:
            drag = self._drags.setdefault(source, _Drag())
            if where is None:
                left, drag.over = drag.over, None
                drag.ends += 1
                self._tell(left, "desktop.soundDragOver", None)
                return
            ends = drag.ends
        platform = self._platform_of(named["sourceId"])
        under = None
        if platform is not None:
            under = self._archives.window_under(source, *where, frame_of=self._frame)
        with self._lock:
            if drag.ends != ends:
                # Left or ended during the lookup. The page shouldn't allow this, but the
                # window it was over must not show the drag again after hearing None.
                return
            before, drag.over = drag.over, under[0] if under is not None else None
            if before is not None and (under is None or before is not under[0]):
                self._tell(before, "desktop.soundDragOver", None)
            if under is not None:
                window, x, y = under
                family = self._family_of(named["sourceId"])
                self._tell(window, "desktop.soundDragOver",
                           {"transfer": named, "platform": platform, "family": family, "x": x, "y": y})

    def drop(self, source: Window, transfer: Any, point: Any) -> bool:
        """Deliver dropped sounds to the archive window with a tab under point.

        Returns:
            Whether a window took them. If not, the page animates them back.
        """
        named = transfer_of(transfer)
        x, y = point_of(point)
        # Fresh frames, not the cache
        under = self._archives.window_under(source, x, y)
        if under is not None and not self._has_tabs(under[0]):
            under = None
        with self._lock:
            drag = self._drags.setdefault(source, _Drag())
            before, drag.over = drag.over, None
            drag.ends += 1
            # No None for the receiving window. Its ghost animates in from where it is and
            # None would remove it.
            if before is not None and (under is None or before is not under[0]):
                self._tell(before, "desktop.soundDragOver", None)
            if under is not None:
                window, x, y = under
                self._tell(window, "desktop.soundsDropped", {"transfer": named, "x": x, "y": y})
        if under is None:
            return False
        # Outside the lock: macOS brings it to the front on the GUI thread
        under[0].show()
        return True

    def window_closed(self, window: Window) -> None:
        """End the closed window's drag and forget its cached frame."""
        with self._lock:
            drag = self._drags.pop(window, None)
            if drag is not None:
                # Makes a move that's mid-lookup stale
                drag.ends += 1
                self._tell(drag.over, "desktop.soundDragOver", None)
                drag.over = None
            for other in self._drags.values():
                if other.over is window:
                    other.over = None
            self._frames.pop(window, None)

    def _has_tabs(self, window: Window) -> bool:
        """Whether a window has an archive tab to drop sounds into."""
        return any(self._archives.window_of(session.id) is window for session in self._sessions.all())

    def _tell(self, window: Window | None, event: str, payload: Any) -> None:
        """Send an event to a window unless it has closed. Call with self._lock held.

        Holding the lock keeps events in the order the drag's state changes. Content.emit()
        only queues the event. Archives.windows() takes the Archives lock under ours. That's
        safe because Archives never calls into the relay while holding it, and window_under()
        calls frame_of() outside it.
        """
        if window is not None and window in self._archives.windows():
            window.content.emit(event, payload)

    def _frame(self, window: Window) -> Frame:
        """Return a window's frame, cached for FRAME_SECONDS."""
        now = time.monotonic()
        with self._lock:
            kept = self._frames.get(window)
        if kept is not None and now - kept[0] < FRAME_SECONDS:
            return kept[1]
        # Outside the lock: macOS asks the GUI thread
        frame = window.frame()
        with self._lock:
            self._frames[window] = (now, frame)
        return frame

    def _family_of(self, session_id: str) -> str | None:
        """Return the archive's family display name (ArchiveTab.family), None once it's closed.

        Read without the session lock, like _platform_of().
        """
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return None
        return session.archive.family.display_name

    def _platform_of(self, session_id: str) -> str | None:
        """Return the archive's platform badge name, None once it's closed."""
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return None
        # No lock: a paste can hold it for seconds. This reads plain attributes and the
        # model's frozen target. SoundArchive.set_target() only swaps in one of the same
        # platform.
        return platform_name(session.archive)
