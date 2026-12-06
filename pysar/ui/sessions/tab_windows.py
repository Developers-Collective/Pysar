import logging
import math
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, NamedTuple

from gui_lib import Window, calling_window

from pysar.ui.sessions.sessions import Session, Sessions

logger = logging.getLogger(__name__)

# Offset detached windows by 28 screen points when opened through the menu.
CASCADE = 28

# Coordinate fields of the page's TabDrop payload.
DROP = ("x", "y", "windowX", "windowY", "stripTop", "stripBottom")


class Frame(NamedTuple):
    """The requested position and size of a new window in screen points.

    None selects the default for that coordinate or dimension. An empty frame
    creates a centered window with the default size.
    """

    x: int | None = None
    y: int | None = None
    width: int | None = None
    height: int | None = None


@dataclass(eq=False)
class Tabs:
    """One archive window and its tab state.

    active and order hold session IDs. shown retains each shared tab's last
    selected archive. opening counts open operations, including dialogs, so
    the page can disable new requests until they finish. opening_names lists
    pending filenames with the current one first. asking prevents duplicate
    file dialogs. title is the last published window title.
    """

    window: Window
    active: str | None = None
    order: list[str] = field(default_factory=list)
    shown: dict[str, str] = field(default_factory=dict)
    opening: int = 0
    opening_names: list[str] = field(default_factory=list)
    asking: bool = False
    title: str = "Pysar"

    # (can undo, can redo) for a page-owned undo history, such as the sequence
    # editor's. None routes undo back to the archive.
    editor_undo: tuple[bool, bool] | None = None


class TabWindows:
    """Manage window ownership, selection and ordering of archive tabs.

    Archives from the same ROM may share a tab. Moving or detaching that tab
    transfers all of its archives together.

    lock is shared with Archives and guards window ownership and page state.
    publish sends the current archive state to every window.
    """

    def __init__(self, sessions: Sessions, lock: threading.Lock, publish: Callable[[], None]) -> None:
        self._sessions = sessions
        self.lock = lock
        self._publish = publish

        # A detached window is created hidden, then opened after its tab moves.
        self.new_window: Callable[[Frame], Window] | None = None

        # Notify playback after moving a tab so the source window stops playing.
        self.on_move: Callable[[str], None] | None = None

        # Most recently focused window first.
        self.entries: list[Tabs] = []
        self.owners: dict[str, Tabs] = {}

        # Keep handoffs by session ID until the destination page retrieves them.
        self.handoffs: dict[str, dict[str, Any]] = {}

    def add(self, window: Window) -> None:
        """Register an archive window as the one in front."""
        with self.lock:
            self.entries.insert(0, Tabs(window))

    def windows(self) -> list[Window]:
        """Get the archive windows, most recently focused first."""
        with self.lock:
            return [tabs.window for tabs in self.entries]

    def front_window(self) -> Window | None:
        """Get the window the menus and host dialogs act on.

        That's the window whose page is calling, or else the most recently
        focused one. The Mac's menu bar belongs to the whole app. Menu actions
        have no window of their own.
        """
        tabs = self.front()
        return tabs.window if tabs is not None else None

    def window_of(self, session_id: str) -> Window | None:
        with self.lock:
            tabs = self.owners.get(session_id)
            return tabs.window if tabs is not None else None

    def title_of(self, window: Window) -> str:
        """Get a window's title as of the last state its page got."""
        with self.lock:
            tabs = self.entry(window)
            return tabs.title if tabs is not None else "Pysar"

    def window_focused(self, window: Window) -> None:
        """Record the newly focused window as the first window in the list."""
        with self.lock:
            tabs = self.entry(window)
            if tabs is not None and self.entries[0] is not tabs:
                self.entries.remove(tabs)
                self.entries.insert(0, tabs)

    def remove_window(self, window: Window) -> list[str] | None:
        """Forget a closed window and return the session IDs it owned.

        Return None if the window was not registered here.
        """
        with self.lock:
            tabs = self.entry(window)
            if tabs is None:
                return None

            self.entries.remove(tabs)
            return [session_id for session_id, owner in self.owners.items() if owner is tabs]

    def entry(self, window: Window | None) -> Tabs | None:
        """Return a window's Tabs, or None. Call with self.lock held."""
        for tabs in self.entries:
            if tabs.window is window:
                return tabs

        return None

    def front(self) -> Tabs | None:
        caller = calling_window()
        with self.lock:
            tabs = self.entry(caller)
            if tabs is not None:
                return tabs

            if self.entries:
                return self.entries[0]

            return None

    def owner_of(self, session_id: str) -> Tabs | None:
        """Get the window a session's tab is in. Call with the lock held.

        A session that isn't in any window yet (opened before there was one) is
        assigned to the window in front.
        """
        owner = self.owners.get(session_id)
        if owner is None and self.entries:
            owner = self.owners[session_id] = self.entries[0]
        return owner

    def owner(self, session_id: str) -> Tabs | None:
        with self.lock:
            return self.owner_of(session_id)

    def window_for(self, session_id: str) -> Window | None:
        """Get the window to show a session's dialogs and errors in."""
        tabs = self.owner(session_id)
        return tabs.window if tabs is not None else None

    def sessions_of(self, tabs: Tabs | None) -> list[Session]:
        """Get a window's sessions in tab order.

        Sessions sharing a tab stay together. Manually reordered tabs come
        first, then new tabs in opening order. With tabs None, return every
        session while no windows exist and an empty list otherwise.
        """
        sessions = self._sessions.all()
        with self.lock:
            if tabs is None:
                return [] if self.entries else sessions

            owned = [session for session in sessions if self.owner_of(session.id) is tabs]
            order = {session_id: index for index, session_id in enumerate(tabs.order)}

        # Preserve opening order for tabs absent from the manual order. Place
        # shared tabs at the position of their first archive.
        place = {session.id: order.get(session.id, len(order)) for session in owned}
        first: dict[str, int] = {}
        for session in owned:
            group = tab_group(session)
            first[group] = min(first.get(group, place[session.id]), place[session.id])
        return sorted(owned, key=lambda session: (first[tab_group(session)], place[session.id]))

    def groups_of(self, tabs: Tabs | None) -> list[list[Session]]:
        """Get a window's tabs in order, each as the sessions it shows."""
        groups: dict[str, list[Session]] = {}
        for session in self.sessions_of(tabs):
            groups.setdefault(tab_group(session), []).append(session)
        return list(groups.values())

    def shown_of(self, tabs: Tabs, group: list[Session]) -> Session:
        """Get the session a tab shows.

        Prefer the active archive, then the previously shown archive, then the
        first archive in group. Call with self.lock held.
        """
        key = tab_group(group[0])
        shown = group[0]
        previous = tabs.shown.get(key)
        for session in group:
            if session.id == tabs.active:
                tabs.shown[key] = session.id
                return session

            if session.id == previous:
                shown = session

        return shown

    def group_ids(self, session_id: str) -> list[str]:
        """Return IDs sharing session_id's tab, or [] if no session matches."""
        for group in self.groups_of(self.owner(session_id)):
            ids = [session.id for session in group]
            if session_id in ids:
                return ids

        return []

    def tabs_of(self, window: Window | None) -> Tabs | None:
        """Get a window's Tabs, or the front window's if window is None."""
        if window is None:
            return self.front()

        with self.lock:
            return self.entry(window)

    def active_session(self, tabs: Tabs | None) -> Session | None:
        with self.lock:
            active = tabs.active if tabs is not None else None
        for session in self._sessions.all():
            if session.id == active:
                return session

        return None

    def forget(self, session_id: str, tabs: Tabs | None, ids: list[str], close_empty: bool) -> bool:
        """Forget a closed session's tab. Call with self.lock held.

        Args:
            ids: All session IDs in this window's tab order, including
                session_id.
            close_empty: Allow the window to close after its last tab closes.

        Returns:
            Whether the window should close too.
        """
        self.handoffs.pop(session_id, None)
        self.owners.pop(session_id, None)
        if tabs is not None:
            tabs.order = [each for each in tabs.order if each != session_id]
            tabs.shown = {group: shown for group, shown in tabs.shown.items() if shown != session_id}
            if tabs.active == session_id:
                tabs.active = _neighbor(ids, session_id)

        # A window closes with its last tab, unless it's the only window.
        return close_empty and ids == [session_id] and tabs in self.entries and len(self.entries) > 1

    def select(self, session_id: str) -> None:
        """Make an archive the active tab of its window."""
        if not any(session.id == session_id for session in self._sessions.all()):
            return

        with self.lock:
            tabs = self.owner_of(session_id)
            if tabs is None or tabs.active == session_id:
                return

            tabs.active = session_id
        self._publish()

    def move(self, session_id: str, index: int) -> None:
        """Move an archive's tab to index among its window's tabs.

        The archives sharing the tab move together. Other tabs keep their order.
        """
        tabs = self.owner(session_id)
        if tabs is None or not isinstance(index, int) or isinstance(index, bool):
            return

        groups, at = [], None
        for place, group in enumerate(self.groups_of(tabs)):
            ids = [session.id for session in group]
            if session_id in ids:
                at = place
            groups.append(ids)
        if at is None:
            return

        target = max(0, min(index, len(groups) - 1))
        if at == target:
            return

        groups.insert(target, groups.pop(at))
        with self.lock:
            tabs.order = []
            for group in groups:
                tabs.order.extend(group)
        self._publish()

    def select_adjacent(self, step: int) -> None:
        """Activate the next or the previous tab in the front window.

        Pass a step of 1 for the next tab and -1 for the previous one. The
        last tab's next one is the first.
        """
        tabs = self.front()
        if tabs is None:
            return

        groups = self.groups_of(tabs)
        if not groups:
            return

        with self.lock:
            index = 0
            for place, group in enumerate(groups):
                if any(each.id == tabs.active for each in group):
                    index = place
                    break

            shown = self.shown_of(tabs, groups[(index + step) % len(groups)])
        self.select(shown.id)

    def detach(self, session_id: str, handoff: Any = None, drop: Any = None) -> str:
        """Take an archive's tab out of its window.

        Dropped over another window's tab strip, the tab joins that window.
        Otherwise it gets a new window at the drop point, or offset by CASCADE
        when it came from a menu. A window's only tab can't get a window of its
        own. The archives sharing the tab go along.

        Args:
            handoff: The source page's saved view state for the archive. A drop
                on another tab strip adds dropX before the target receives it.
            drop: The page's TabDrop for a tab dragged out of its strip,
                else None.

        Returns:
            "moved" into another window, "opened" in a new window, or "none".
        """
        source = self.owner(session_id)
        if source is None or not any(session.id == session_id for session in self._sessions.all()):
            return "none"

        if isinstance(handoff, dict):
            handoff = dict(handoff)
        else:
            handoff = None
        drop = _drop(drop)
        if drop is not None:
            target, x = self._strip_under(source, drop)
            if target is not None:
                # The page uses dropX to place the tab among the others.
                if handoff is None:
                    handoff = {}
                handoff["dropX"] = x
                self._move_to(session_id, target, handoff)
                target.window.show()
                return "moved"

        if len(self.groups_of(source)) < 2 or self.new_window is None:
            return "none"

        frame = self._frame_for(source, drop)
        window = self.new_window(frame)
        with self.lock:
            target = self.entry(window)
        if target is None:
            return "none"

        self._move_to(session_id, target, handoff)
        window.open()
        return "opened"

    def request_detach(self) -> None:
        """Ask the front page to detach its active tab with its view state."""
        tabs = self.front()
        if tabs is None:
            return

        with self.lock:
            active = tabs.active
        if active is not None and len(self.groups_of(tabs)) > 1:
            tabs.window.content.emit("desktop.detachTabRequested", {"id": active})

    def received(self, session_id: str, window: Window | None = None) -> None:
        """Drop a tab's handoff once the page it moved to has taken it."""
        with self.lock:
            owner = self.owners.get(session_id)
            if owner is not None and (window is None or owner.window is window):
                self.handoffs.pop(session_id, None)

    def _move_to(self, session_id: str, target: Tabs, handoff: dict[str, Any] | None) -> None:
        """Move an archive's tab to the end of another window's tabs.

        The moved tab becomes active and takes its shared archives along.
        Only session_id gets the handoff.
        """
        source = self.owner(session_id)
        if source is None or source is target:
            return

        ids = [session.id for session in self.sessions_of(source)]
        moving = self.group_ids(session_id)
        others = [session.id for session in self.sessions_of(target)]
        with self.lock:
            for each in moving:
                self.owners[each] = target
            source.order = [each for each in ids if each not in moving]
            if source.active in moving:
                neighbors = [each for each in ids if each == session_id or each not in moving]
                source.active = _neighbor(neighbors, session_id)
            target.order = [*others, *moving]
            target.active = session_id
            if handoff is not None:
                self.handoffs[session_id] = handoff
            else:
                self.handoffs.pop(session_id, None)

            # The source window closes when empty, unless it's the only window.
            empty = ids == moving and source in self.entries and len(self.entries) > 1
        if self.on_move is not None:
            for each in moving:
                self.on_move(each)
        self._publish()
        if empty:
            source.window.close(force=True)

    def _strip_under(self, source: Tabs, drop: dict[str, float]) -> tuple[Tabs | None, float]:
        """Find the target tab strip and the drop's x position in CSS pixels.

        Window layouts match, so the source's strip band applies to every
        target. A drop on the source window itself finds nothing.
        """
        band = (drop["stripTop"], drop["stripBottom"])
        under = self.window_under(source.window, drop["x"], drop["y"], band=band)
        if under is None:
            return None, 0

        window, x, _ = under
        with self.lock:
            return self.entry(window), x

    def window_under(
        self,
        source: Window,
        x: float,
        y: float,
        band: tuple[float, float] | None = None,
        frame_of: Callable[[Window], tuple[int, int, int, int]] | None = None,
    ) -> tuple[Window, float, float] | None:
        """Find the other archive window under a point of source's page.

        Windows are checked front to back. Minimized windows and source
        itself never match.

        Args:
            x: CSS pixels from source's page left.
                May lie outside the page during a drag.
            y: CSS pixels from source's page top.
            band: Only match between these heights of a window's
                page, like its tab strip.
            frame_of: Supplies window frames in screen points. Defaults to
                Window.frame(). Pass cached frames during a drag to avoid
                repeated window queries.

        Returns:
            The window and the point in its page's CSS pixels, or None.
        """
        frame_of = frame_of or (lambda window: window.frame())
        try:
            left, top, width, height = frame_of(source)
        except Exception:
            logger.exception("couldn't tell where the window is")
            return None

        # The page includes the title bar, so page coordinates need only the
        # window origin added to become screen coordinates.
        x, y = left + x, top + y
        if left <= x < left + width and top <= y < top + height:
            return None

        with self.lock:
            others = [tabs.window for tabs in self.entries if tabs.window is not source]
        for window in others:
            if window.state.minimized:
                continue

            try:
                left, top, width, height = frame_of(window)
            except Exception:
                logger.debug("couldn't tell where a window is", exc_info=True)
                continue

            low, high = band if band is not None else (0, height)
            if left <= x < left + width and top + low <= y < top + high:
                return window, x - left, y - top

        return None

    def _frame_for(self, source: Tabs, drop: dict[str, float] | None) -> Frame:
        """Return the position and size for a detached tab's new window.

        It's the size of the source window, placed at the drop point or offset
        by CASCADE. A fullscreen source gets the default frame.
        """
        window = source.window
        if window.state.fullscreen:
            return Frame()

        try:
            left, top, width, height = window.frame()
        except Exception:
            logger.exception("couldn't tell where the window is")
            return Frame()

        if drop is not None:
            return Frame(left + round(drop["windowX"]), top + round(drop["windowY"]), width, height)

        return Frame(left + CASCADE, top + CASCADE, width, height)


def tab_group(session: Session) -> str:
    """Return the key used to group sessions into tabs.

    Archives inside the same container share its path as their key. Standalone
    archives use their session ID.

    Read the cached paths without acquiring the archive lock or reloading an
    unloaded archive. Saving as a standalone file may change the group.
    """
    if session.inside is not None and session.archive_path is None:
        return f"rom:{session.path}"

    return session.id


def _neighbor(ids: list[str], session_id: str) -> str | None:
    """Pick the next tab when one leaves, or the previous one if it's last."""
    index = ids.index(session_id)
    if index + 1 < len(ids):
        return ids[index + 1]

    if index:
        return ids[index - 1]

    return None


def _drop(value: Any) -> dict[str, float] | None:
    """Validate a TabDrop from the page. Return None if it's malformed."""
    if not isinstance(value, dict):
        return None

    numbers = [value.get(key) for key in DROP]
    for number in numbers:
        if not isinstance(number, int | float) or isinstance(number, bool) or not math.isfinite(number):
            return None

    return {key: float(number) for key, number in zip(DROP, numbers)}
