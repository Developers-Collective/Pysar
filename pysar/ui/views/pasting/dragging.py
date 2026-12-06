import threading
import time
import weakref
from dataclasses import dataclass
from typing import Any

from gui_lib import Window

from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.archives import Archives
from pysar.ui.sessions.sessions import SessionError, Sessions
from pysar.ui.views.pasting.protocol import moving_of, point_of, transfer_of

# How long a cached window frame stays valid. The page reports the pointer up to
# 30 times a second and on macOS each frame lookup is a trip to the GUI thread.
FRAME_SECONDS = 0.25

Frame = tuple[int, int, int, int]


@dataclass(eq=False)
class _Drag:
    """One window's outgoing sound drag.

    over is the window currently showing the incoming drag. ends increments
    when the source clears or ends the drag. Ignore window lookups started
    before the latest increment so they cannot restore an ended preview.
    """

    over: Window | None = None
    ends: int = 0


class DragRelay:
    """Forward sound drags to the archive window under the pointer.

    Drag moves carry a few preview sounds and the full selection count. The
    window under the pointer receives desktop.soundDragOver. A window that
    the pointer leaves receives the same event with None to clear its preview.

    Drops carry the complete selection. A receiving window with an open tab
    gets desktop.soundsDropped and comes to the front to plan the paste.

    The page waits for each relay call before sending the next. The relay
    lock keeps events in order even when the source window closes during a
    window lookup. Ending a drag clears its last receiving window.
    """

    def __init__(self, sessions: Sessions, archives: Archives) -> None:
        self._sessions = sessions
        self._archives = archives
        self._lock = threading.Lock()

        self._drags: weakref.WeakKeyDictionary[Window, _Drag] = weakref.WeakKeyDictionary()

        # Cached Window.frame() results with the monotonic time they were read.
        self._frames: weakref.WeakKeyDictionary[Window, tuple[float, Frame]] = weakref.WeakKeyDictionary()

    def move_drag(self, source: Window, transfer: Any, point: Any = None) -> None:
        """Tell the window under the pointer about a drag move.

        Args:
            point: Pointer coordinates on the source page. Pass None when
                the drag leaves the page or ends.
        """
        named = moving_of(transfer)
        where = None
        if point is not None:
            where = point_of(point)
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
                # The drag ended during the lookup. Do not restore a preview
                # after its receiving window has already cleared it.
                return

            before = drag.over
            drag.over = None
            if under is not None:
                drag.over = under[0]
            if before is not None and (under is None or before is not under[0]):
                self._tell(before, "desktop.soundDragOver", None)
            if under is not None:
                window, x, y = under
                family = self._family_of(named["sourceId"])
                self._tell(
                    window,
                    "desktop.soundDragOver",
                    {"transfer": named, "platform": platform, "family": family, "x": x, "y": y},
                )

    def drop(self, source: Window, transfer: Any, point: Any) -> bool:
        """Deliver dropped sounds to an open archive window under point.

        point contains coordinates in CSS pixels on the source page. The
        receiving window must have at least one archive tab.

        Returns:
            Whether a window accepted the drop. If not, the source page
            animates the dragged sounds back to their original positions.
        """
        named = transfer_of(transfer)
        x, y = point_of(point)

        # A drop reads fresh window frames instead of the cached ones.
        under = self._archives.window_under(source, x, y)
        if under is not None and not self._has_tabs(under[0]):
            under = None
        with self._lock:
            drag = self._drags.setdefault(source, _Drag())
            before, drag.over = drag.over, None
            drag.ends += 1

            # Keep the receiving window's preview for its drop animation.
            # Sending None would remove the preview before it can animate.
            if before is not None and (under is None or before is not under[0]):
                self._tell(before, "desktop.soundDragOver", None)
            if under is not None:
                window, x, y = under
                self._tell(window, "desktop.soundsDropped", {"transfer": named, "x": x, "y": y})
        if under is None:
            return False

        # Show the window outside the lock. macOS brings it to the front on
        # the GUI thread.
        under[0].show()
        return True

    def window_closed(self, window: Window) -> None:
        """End the closed window's drag and forget its cached frame."""
        with self._lock:
            drag = self._drags.pop(window, None)
            if drag is not None:
                # Invalidate any drag move still looking up a target window.
                drag.ends += 1
                self._tell(drag.over, "desktop.soundDragOver", None)
                drag.over = None
            for other in self._drags.values():
                if other.over is window:
                    other.over = None
            self._frames.pop(window, None)

    def _has_tabs(self, window: Window) -> bool:
        """Return whether the window has an archive tab for dropped sounds."""
        return any(self._archives.window_of(session.id) is window for session in self._sessions.all())

    def _tell(self, window: Window | None, event: str, payload: Any) -> None:
        """Send an event to a window unless it has closed.

        Call with self._lock held.

        Holding the lock keeps events in the order the drag's state changes.
        Content.emit() only queues the event. Archives.windows() takes the
        Archives lock under ours. Archives never calls the relay with that
        lock held, and window_under() calls frame_of() outside it. This lock
        order prevents the relay and Archives from waiting on each other.
        """
        if window is not None and window in self._archives.windows():
            window.content.emit(event, payload)

    def _frame(self, window: Window) -> Frame:
        """Return (left, top, width, height), cached for FRAME_SECONDS.

        Coordinates and dimensions are in screen points.
        """
        now = time.monotonic()
        with self._lock:
            kept = self._frames.get(window)
        if kept is not None and now - kept[0] < FRAME_SECONDS:
            return kept[1]

        # Read the frame outside the lock. macOS asks the GUI thread for it.
        frame = window.frame()
        with self._lock:
            self._frames[window] = (now, frame)
        return frame

    def _family_of(self, session_id: str) -> str | None:
        """Return the archive's family display name (ArchiveTab.family).

        Return None once the archive is closed. Reading the family does not
        need the session lock because edits cannot change it.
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

        # No lock: a paste can hold it for seconds. This reads plain attributes
        # and the model's frozen target. SoundArchive.set_target() only swaps
        # in one of the same platform.
        return platform_name(session.archive)
