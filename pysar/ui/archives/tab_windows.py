"""Which window each archive's tab is in, and moving tabs between windows.

TabWindows tracks each window's tabs and their order, the active tab per window and the
window in front. The archives of one ROM share a tab (tab_group()). The page switches
between them in the tab, and moving or closing the tab takes all of them along. A tab can move to another window or into a new one of its own. The source
page's handoff (search, selection, drafts) is kept until the target page picks it up.
Hit-testing for a tab dragged out of its strip also lives here.

TabWindows shares its lock with Archives. That lock guards what the pages are shown.
"""

import logging
import math
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, NamedTuple

from gui_lib import Window, calling_window

from pysar.ui.archives.sessions import Session, Sessions

logger = logging.getLogger(__name__)

# Offset in screen points of a tab's new window from its old one when opened from a menu
CASCADE = 28
# Fields of TabDrop in web/shared/archives.ts
DROP = ("x", "y", "windowX", "windowY", "stripTop", "stripBottom")


class Frame(NamedTuple):
    """A new window's position and size in Window.frame() terms.

    None means the default: centered and the usual size.
    """
    x: int | None = None
    y: int | None = None
    width: int | None = None
    height: int | None = None


@dataclass(eq=False)
class Tabs:
    """One archive window and its tabs."""
    window: Window
    # Session ids. order is the user's manual tab order (see TabWindows.sessions_of()).
    active: str | None = None
    order: list[str] = field(default_factory=list)
    # The session each shared tab showed last, by tab_group()
    shown: dict[str, str] = field(default_factory=dict)
    # Archives being opened in this window. The page shows progress while it's above 0.
    opening: int = 0
    # Whether this window's open dialog is up. Only one shows at a time.
    asking: bool = False
    # The title as of the last state sent to the page (title_of())
    title: str = "Pysar"
    # (can undo, can redo) while the page's focused part keeps its own undo. See
    # UndoRouting.set_editor_undo().
    editor_undo: tuple[bool, bool] | None = None


class TabWindows:
    """The archive windows and the tabs of each.

    Args:
        lock: Guards the windows and what the pages are shown. Shared with Archives.
        publish: Sends each window's page its archives' current state.
    """

    def __init__(self, sessions: Sessions, lock: threading.Lock, publish: Callable[[], None]) -> None:
        self._sessions = sessions
        self.lock = lock
        self._publish = publish
        # Creates an archive window at a frame (MainWindows.create). It shows once opened.
        # While it's None tabs can't get a window of their own.
        self.new_window: Callable[[Frame], Window] | None = None
        # Called with a session id after its tab moved to another window. Used to stop playback.
        self.on_move: Callable[[str], None] | None = None
        # Most recently focused window first
        self.entries: list[Tabs] = []
        self.owners: dict[str, Tabs] = {}
        # Handoffs by session id, kept until the target window's page takes them (received())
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

        That's the window whose page is calling, or else the most recently focused one. The
        Mac's menu bar belongs to the whole app. Menu actions have no window of their own.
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
        """Move a window that got focus to the front. Called by MainWindows."""
        with self.lock:
            tabs = self.entry(window)
            if tabs is not None and self.entries[0] is not tabs:
                self.entries.remove(tabs)
                self.entries.insert(0, tabs)

    def remove_window(self, window: Window) -> list[str] | None:
        """Forget a closed window.

        Returns:
            The ids of the sessions whose tabs were in it, or None if it isn't an archive window.
        """
        with self.lock:
            tabs = self.entry(window)
            if tabs is None:
                return None
            self.entries.remove(tabs)
            return [session_id for session_id, owner in self.owners.items() if owner is tabs]

    def entry(self, window: Window | None) -> Tabs | None:
        """Find a window's Tabs. Call with the lock held."""
        return next((tabs for tabs in self.entries if tabs.window is window), None)

    def front(self) -> Tabs | None:
        caller = calling_window()
        with self.lock:
            return self.entry(caller) or (self.entries[0] if self.entries else None)

    def owner_of(self, session_id: str) -> Tabs | None:
        """Get the window a session's tab is in. Call with the lock held.

        A session that isn't in any window yet (opened before there was one) is assigned to
        the window in front.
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
        """Get a window's sessions in tab order, those sharing a tab next to each other.

        Tabs the user moved come in their manual order. Tabs opened since follow in the order
        they opened. With tabs None this returns every session, but only while no windows exist.
        """
        sessions = self._sessions.all()
        with self.lock:
            if tabs is None:
                return [] if self.entries else sessions
            owned = [session for session in sessions if self.owner_of(session.id) is tabs]
            order = {session_id: index for index, session_id in enumerate(tabs.order)}
        # Stable sort. Tabs missing from order keep their opening order. A shared tab sits
        # where its first archive does.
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
        """Get the session a tab shows: the active one, else the one it showed last. Call with the lock held."""
        key = tab_group(group[0])
        ids = [session.id for session in group]
        if tabs.active in ids:
            tabs.shown[key] = tabs.active
        return group[ids.index(tabs.shown[key])] if tabs.shown.get(key) in ids else group[0]

    def group_ids(self, session_id: str) -> list[str]:
        """Get the ids of the sessions sharing a session's tab, session_id included."""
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
        return next((session for session in self._sessions.all() if session.id == active), None)

    def forget(self, session_id: str, tabs: Tabs | None, ids: list[str], close_empty: bool) -> bool:
        """Forget a closed session's tab. Call with the lock held.

        Args:
            ids: The session ids of the tabs in its window in tab order, including session_id.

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
        # A window closes with its last tab, unless it's the only window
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

        The other tabs keep their order. The archives sharing the tab move with it.
        """
        tabs = self.owner(session_id)
        groups = [[session.id for session in group] for group in self.groups_of(tabs)] if tabs is not None else []
        at = next((place for place, group in enumerate(groups) if session_id in group), None)
        if at is None or not isinstance(index, int) or isinstance(index, bool):
            return
        target = max(0, min(index, len(groups) - 1))
        if at == target:
            return
        groups.insert(target, groups.pop(at))
        with self.lock:
            tabs.order = [each for group in groups for each in group]
        self._publish()

    def select_adjacent(self, step: int) -> None:
        """Activate the next (step 1) or previous (step -1) tab in the front window, wrapping around."""
        tabs = self.front()
        groups = self.groups_of(tabs) if tabs is not None else []
        if not groups:
            return
        with self.lock:
            index = next((place for place, group in enumerate(groups) if any(each.id == tabs.active for each in group)), 0)
            shown = self.shown_of(tabs, groups[(index + step) % len(groups)])
        self.select(shown.id)

    def detach(self, session_id: str, handoff: Any = None, drop: Any = None) -> str:
        """Take an archive's tab out of its window.

        Dropped over another window's tab strip, the tab joins that window. Otherwise it gets a
        new window at the drop point, or offset by CASCADE when it came from a menu. A window's
        only tab can't get a window of its own. The archives sharing the tab go along.

        Args:
            handoff: How the source page showed the archive. Passed to the target page unchanged.
            drop: A TabDrop (web/shared/archives.ts) for a tab dragged out of its strip, else None.

        Returns:
            "moved" into another window, "opened" in a new window, or "none".
        """
        source = self.owner(session_id)
        if source is None or not any(session.id == session_id for session in self._sessions.all()):
            return "none"
        handoff = dict(handoff) if isinstance(handoff, dict) else None
        drop = _drop(drop)
        if drop is not None:
            target, x = self._strip_under(source, drop)
            if target is not None:
                # The page uses dropX to place the tab among the others
                self._move_to(session_id, target, {**(handoff or {}), "dropX": x})
                target.window.show()
                return "moved"
        if len(self.groups_of(source)) < 2 or self.new_window is None:
            return "none"
        window = self.new_window(self._frame_for(source, drop))
        with self.lock:
            target = self.entry(window)
        if target is None:
            return "none"
        self._move_to(session_id, target, handoff)
        window.open()
        return "opened"

    def request_detach(self) -> None:
        """Handle the Window menu's Move Tab to New Window.

        The front page is asked for its active tab's handoff (desktop.detachTabRequested) and
        answers with detach().
        """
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
        """Move an archive's tab to the end of another window's tabs and make it active.

        The archives sharing the tab go along. Only session_id gets the handoff.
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
                source.active = _neighbor([each for each in ids if each == session_id or each not in moving], session_id)
            target.order = [*others, *moving]
            target.active = session_id
            if handoff is not None:
                self.handoffs[session_id] = handoff
            else:
                self.handoffs.pop(session_id, None)
            # The source window closes when empty, unless it's the only window
            empty = ids == moving and source in self.entries and len(self.entries) > 1
        if self.on_move is not None:
            for each in moving:
                self.on_move(each)
        self._publish()
        if empty:
            source.window.close(force=True)

    def _strip_under(self, source: Tabs, drop: dict[str, float]) -> tuple[Tabs | None, float]:
        """Find the window whose tab strip a tab was dropped on, and the x in CSS pixels there.

        The pages all have the same layout, so the source's strip band applies to the others.
        A drop on the source window itself finds nothing.
        """
        under = self.window_under(source.window, drop["x"], drop["y"], band=(drop["stripTop"], drop["stripBottom"]))
        if under is None:
            return None, 0
        window, x, _ = under
        with self.lock:
            return self.entry(window), x

    def window_under(self, source: Window, x: float, y: float, band: tuple[float, float] | None = None,
                     frame_of: Callable[[Window], tuple[int, int, int, int]] | None = None
                     ) -> tuple[Window, float, float] | None:
        """Find the other archive window under a point of source's page.

        Windows are checked front to back. Minimized windows and source itself never match.

        Args:
            x: CSS pixels from source's page left. May lie outside the page during a drag.
            y: CSS pixels from source's page top.
            band: Only match between these heights of a window's page, like its tab strip.
            frame_of: Gets a window's frame, Window.frame() by default. Pasting passes cached
                frames while sounds are dragged.

        Returns:
            The window and the point in its page's CSS pixels, or None.
        """
        frame_of = frame_of or (lambda window: window.frame())
        try:
            left, top, width, height = frame_of(source)
        except Exception:
            logger.exception("couldn't tell where the window is")
            return None
        # The page fills the whole window including the title bar it draws itself
        # (TITLEBAR_HEIGHT in web/shared/desktop.ts). Page coordinates are window coordinates.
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
        """Get the frame for a detached tab's new window.

        It's the size of the source window, placed at the drop point or offset by CASCADE.
        A fullscreen source gets the default frame.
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
    """Get the key of the tab a session shows in: its ROM's path for an archive of a ROM, else its id.

    Reads the archive without its lock. Only a save as a standalone file changes these fields.
    """
    archive = session.archive
    return f"rom:{session.path}" if archive.opened_from is not None and archive.path is None else session.id


def _neighbor(ids: list[str], session_id: str) -> str | None:
    """Pick the tab to activate when one leaves: the next one, or else the previous."""
    index = ids.index(session_id)
    rest = ids[:index] + ids[index + 1:]
    return rest[min(index, len(rest) - 1)] if rest else None


def _drop(value: Any) -> dict[str, float] | None:
    """Validate a TabDrop from the page. Returns None if it's malformed."""
    if not isinstance(value, dict):
        return None
    numbers = [value.get(key) for key in DROP]
    if not all(isinstance(number, int | float) and not isinstance(number, bool) and math.isfinite(number)
               for number in numbers):
        return None
    return {key: float(number) for key, number in zip(DROP, numbers)}
