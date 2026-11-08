"""The host side of the archive tabs in every window.

Archives is the facade the windows, the menus and the pages talk to. It ties together the
tab windows (tab_windows.py), the published tab state (archive_state.py), opening and saving
(archive_files.py), questions to the user (user_questions.py), undo routing
(undo_routing.py) and the sound list (sound_list.py). Each open archive is a session in the
shared Sessions registry. Archives.expose() registers the page's desktop.* calls.

Events sent to the pages:

- desktop.archiveState after every change, with each window's own tabs. The revision only
  grows so the page can tell a stale answer from a newer push (web/src/shell/useArchiveTabs.ts).
- desktop.archiveChanged after an edit, undo or redo (ArchiveChange in web/shared/archives.ts).
- desktop.archiveError for errors, and as a notice when a ROM opened without some of its
  archives (web/src/shell/ArchiveErrors.tsx).
- desktop.soundRowsChanged once more sound states are known. Sound rows come back with
  what's known so far (sound_states.py). Worked-out states are cached per file
  (state_cache.py) so a reopened archive has them from the first page on.

A tab can move to another window together with its unsaved work and undo history. The page
it leaves hands over its view state (TabHandoff in web/shared/archives.ts) until the new
page confirms it. A window left without tabs closes unless it's the only one.

Unsaved edits and sequence drafts are asked about before closing an archive or a window, and
for every window on quit. Archives open in safe mode. Turning it off asks first wherever it
comes from (user_questions.py). Turning it on doesn't ask. The menus act on the active
archive of the front window (front_window()).
"""

import logging
import threading
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

from gui_lib import Event, Window

from pysar.ui.app.recents import Recents
from pysar.ui.archives.archive_files import ArchiveFiles
from pysar.ui.archives.archive_names import TabNames
from pysar.ui.archives.archive_state import StatePublisher
from pysar.ui.archives.mod_folders import ModFolders
from pysar.ui.archives.sessions import Session, SessionError, Sessions, error_message
from pysar.ui.archives.sound_list import ALL_TYPES, SoundList
from pysar.ui.archives.sound_search import Indexes
from pysar.ui.archives.sound_finder import Finder
from pysar.ui.archives.tab_windows import Frame, TabWindows
from pysar.ui.archives.undo_routing import UndoRouting
from pysar.ui.archives.user_questions import UserQuestions
from pysar.ui.common import sound_name, type_of

logger = logging.getLogger(__name__)


class Archives:
    """The open archives' tabs, windows, files and sound lists.

    Args:
        sessions: The shared session registry.
        on_close: Called with a session id after it closes, for other holders like previews.
        recents: The Open Recent list, None to not remember files.
        tab_names: Stored tab renames. Without one, renames last only while Pysar runs.
        mod_folders: Where Switch games save their mods. Without one, they last only while Pysar runs.
    """

    def __init__(self, sessions: Sessions, on_close: Callable[[str], None] | None = None,
                 recents: Recents | None = None, tab_names: TabNames | None = None,
                 mod_folders: ModFolders | None = None) -> None:
        self._sessions = sessions
        self._on_close = on_close
        # Unapplied sequence drafts per session id (Sequences.draft_count). They count as unsaved.
        self.sequence_drafts: Callable[[str], int] = lambda session_id: 0
        # Guards the windows and the published state. Each session has its own lock too.
        self._lock = threading.Lock()
        # Emitted with self after each published state, for the menus
        self.changed = Event("archives changed")
        # Works out sound states for the list's rows (sound_states.py)
        self._states = Finder(self._found_empty)
        self._tab_windows = TabWindows(sessions, self._lock, self.publish)
        tab_names = tab_names if tab_names is not None else TabNames()
        self._publisher = StatePublisher(sessions, self._tab_windows, tab_names, self._drafts, self._changed)
        self._files = ArchiveFiles(sessions, self._tab_windows, self._publisher, self._states, recents, self.report,
                                   self._found_empty, mod_folders)
        # Emitted with (session, hashing) for each newly opened archive and with (session, path, hashing) after a save
        self.opened = self._files.opened
        self.saved = self._files.saved
        self.saving = self._files.saving
        self._asking = UserQuestions(sessions, self._tab_windows, self._publisher, self._drafts, self.save, self.report)
        self._undo = UndoRouting(sessions, self._tab_windows, self._publisher, self._states, self.report, self._changed)
        self._sounds = SoundList(sessions, self._states, Indexes(sound_name, lambda sound: type_of(sound)[1]))

    @property
    def recents(self) -> Recents | None:
        """The Open Recent list, None if files aren't remembered."""
        return self._files.recents

    @property
    def tab_names(self) -> TabNames:
        """The user's tab renames."""
        return self._publisher.tab_names

    @property
    def new_window(self) -> Callable[[Frame], Window] | None:
        """Factory for new archive windows at a given frame (TabWindows.new_window)."""
        return self._tab_windows.new_window

    @new_window.setter
    def new_window(self, new_window: Callable[[Frame], Window] | None) -> None:
        self._tab_windows.new_window = new_window

    @property
    def on_move(self) -> Callable[[str], None] | None:
        """Called with a session id after its tab moved to another window (TabWindows.on_move)."""
        return self._tab_windows.on_move

    @on_move.setter
    def on_move(self, on_move: Callable[[str], None] | None) -> None:
        self._tab_windows.on_move = on_move

    def _drafts(self, session_id: str) -> int:
        return self.sequence_drafts(session_id)

    def _changed(self) -> None:
        self.changed.emit(self)

    def expose(self, window: Window) -> None:
        """Register a window as an archive window and expose the archive calls to its page.

        The window becomes the front window. The page calls these as desktop.<name> with
        its arguments in order as `args`.
        """
        self._tab_windows.add(window)
        expose = window.content.expose
        expose("desktop.getArchiveState", lambda args: self.state(window=window))
        expose("desktop.openArchive", lambda args: self.open_archive(window))
        expose("desktop.selectArchive", lambda args: self.select(*args))
        expose("desktop.closeArchive", lambda args: self.close(*args))
        expose("desktop.closeOtherArchives", lambda args: self.close_others(*args))
        expose("desktop.moveArchiveTab", lambda args: self.move(*args))
        expose("desktop.detachArchiveTab", lambda args: self.detach(*args))
        expose("desktop.receivedArchiveTab", lambda args: self.received(*args, window=window))
        expose("desktop.revealArchive", lambda args: self.reveal(*args))
        expose("desktop.renameArchiveTab", lambda args: self.rename(*args))
        expose("desktop.setSafeMode", lambda args: self.set_safe_mode(*args))
        expose("desktop.saveArchive", lambda args: self.save(*args))
        expose("desktop.getSoundPage", lambda args: self.sound_page(*args))
        expose("desktop.getSoundRow", lambda args: self.sound_row(*args))
        expose("desktop.getSoundFilters", lambda args: self.sound_filters(*args))
        expose("desktop.setEditorUndo", lambda args: self.set_editor_undo(window, *args))
        # The History view (edit_history.py)
        expose("desktop.getHistory", lambda args: self.edit_history(*args))
        expose("desktop.jumpToHistory", lambda args: self.jump(*args))
        # Asks about unsaved work before the window closes, also on quit
        window.closing.connect(self._asking.window_closing)

    def windows(self) -> list[Window]:
        """List the archive windows, most recently focused first."""
        return self._tab_windows.windows()

    def front_window(self) -> Window | None:
        """Get the window the menus and host dialogs act on (TabWindows.front_window())."""
        return self._tab_windows.front_window()

    def window_of(self, session_id: str) -> Window | None:
        """Get the window an archive's tab is in."""
        return self._tab_windows.window_of(session_id)

    def title_of(self, window: Window) -> str:
        """Get a window's title for its active archive, as of the last published state."""
        return self._tab_windows.title_of(window)

    def window_focused(self, window: Window) -> None:
        """Make a window that got focus the front window. Called by MainWindows."""
        self._tab_windows.window_focused(window)

    def window_closed(self, window: Window) -> None:
        """Close a closed window's archives. Called by MainWindows.

        Doesn't ask about unsaved work. That was asked while the window was closing.
        """
        owned = self._tab_windows.remove_window(window)
        if owned is None:
            return
        for session_id in owned:
            self._remove(session_id, close_empty=False)
        # Updates windowCount and the menus
        self.publish()

    def window_under(self, source: Window, x: float, y: float, band: tuple[float, float] | None = None,
                     frame_of: Callable[[Window], tuple[int, int, int, int]] | None = None
                     ) -> tuple[Window, float, float] | None:
        """Find another archive window under a point of source's page (TabWindows.window_under())."""
        return self._tab_windows.window_under(source, x, y, band=band, frame_of=frame_of)

    def state(self, revision: int | None = None, window: Window | None = None) -> dict[str, Any]:
        """Build a window's ArchiveState, the front window's by default (StatePublisher.state())."""
        return self._publisher.state(revision, window)

    def publish(self) -> None:
        """Send every page its current archive state (StatePublisher.publish())."""
        self._publisher.publish()

    def rename(self, session_id: str, name: Any = None) -> None:
        """Rename an archive's tab, or reset it with None (StatePublisher.rename())."""
        self._publisher.rename(session_id, name)

    def report(self, title: str, error: BaseException | str, *, notice: bool = False,
               window: Window | None = None) -> None:
        """Show the user an error (web/src/shell/ArchiveErrors.tsx).

        Args:
            title: The headline, like "Couldn't open x.brsar".
            error: The exception or message shown under the title.
            notice: Show it as a notice, for something that only partly failed.
            window: The window to show it in. Defaults to the front window.
        """
        message = (error_message(error) if isinstance(error, BaseException) else error) or type(error).__name__
        # Also logged because files from the command line can fail before the page listens
        logger.warning("%s: %s", title, message)
        window = window or self.front_window()
        if window is not None:
            window.content.emit("desktop.archiveError", {"title": title, "message": message,
                                                         "kind": "notice" if notice else "error"})

    def open_archive(self, window: Window | None = None) -> None:
        """Show the open dialog and open the chosen archives (ArchiveFiles.open_archive())."""
        self._files.open_archive(window)

    def open_folder(self, window: Window | None = None) -> None:
        """Show the folder dialog and open the chosen folder archive (ArchiveFiles.open_folder())."""
        self._files.open_folder(window)

    def open_paths(self, paths: Iterable[str | Path], window: Window | None = None) -> None:
        """Open files in a window, the front one by default (ArchiveFiles.open_paths())."""
        self._files.open_paths(paths, window)

    def open_recent(self, path: str, window: Window | None = None) -> None:
        """Open an Open Recent entry (ArchiveFiles.open_recent())."""
        self._files.open_recent(path, window)

    def open_recovered(self, path: Path, data: bytes, window: Window | None = None,
                       saved: bool = False) -> Session | None:
        """Open recovered unsaved work as the archive at path (ArchiveFiles.open_recovered())."""
        return self._files.open_recovered(path, data, window, saved)

    def clear_recents(self) -> None:
        self._files.clear_recents()

    def select(self, session_id: str) -> None:
        """Make an archive the active tab of its window."""
        self._tab_windows.select(session_id)

    def move(self, session_id: str, index: int) -> None:
        """Move an archive's tab to index within its window (TabWindows.move())."""
        self._tab_windows.move(session_id, index)

    def select_adjacent(self, step: int) -> None:
        """Activate the next (step 1) or previous (step -1) tab of the front window."""
        self._tab_windows.select_adjacent(step)

    def close(self, session_id: str) -> bool:
        """Close an archive's tab and the archives sharing it. Asks about unsaved work first.

        The next tab becomes active, or else the previous one. A window left without tabs
        closes unless it's the only one.

        Returns:
            Whether the tab is closed. True if it was already closed. A tab whose archives the
            user keeps partly open stays.
        """
        for each in self._tab_windows.group_ids(session_id) or [session_id]:
            try:
                session = self._sessions.get(each)
            except SessionError:
                # Already closed, like after a double click on the close button
                continue
            if not self._asking.may_close(session):
                return False
            self._remove(each)
        return True

    def discard(self, session_id: str) -> None:
        """Close an archive's tab without asking about unsaved work. The window stays open."""
        self._remove(session_id, close_empty=False)

    def tab_index(self, session_id: str) -> int | None:
        """The place of an archive's tab among its window's tabs, None if it's not open."""
        tabs = self._tab_windows.owner(session_id)
        groups = self._tab_windows.groups_of(tabs) if tabs is not None else []
        return next((index for index, group in enumerate(groups) if any(each.id == session_id for each in group)), None)

    def close_others(self, session_id: str) -> bool:
        """Close the other tabs of an archive's window one by one (Close Other Tabs).

        Stops at the first tab the user keeps open.

        Returns:
            Whether all of them closed.
        """
        tabs = self._tab_windows.owner(session_id)
        own = self._tab_windows.group_ids(session_id)
        others = ([group[0].id for group in self._tab_windows.groups_of(tabs) if group[0].id not in own]
                  if tabs is not None else [])
        for other in others:
            if not self.close(other):
                return False
        return True

    def _remove(self, session_id: str, close_empty: bool = True) -> None:
        tabs = self._tab_windows.owner(session_id)
        ids = [session.id for session in self._tab_windows.sessions_of(tabs)] if tabs is not None else []
        try:
            self._sessions.close(session_id)
        except SessionError:
            return
        if self._on_close is not None:
            self._on_close(session_id)
        self._states.forget(session_id)
        with self._lock:
            self._publisher.forget(session_id)
            self._files.forget(session_id)
            empty = self._tab_windows.forget(session_id, tabs, ids, close_empty)
        self.publish()
        if empty:
            tabs.window.close(force=True)

    def open_tabs(self) -> list[dict[str, Any]]:
        """Describe each window's tabs by their opened files, the front window first.

        Returns:
            One {"paths": [...], "active": path} per window with tabs. A ROM's archives share
            one path. active is None if no tab is active.
        """
        with self._lock:
            windows = list(self._tab_windows.entries)
        layout = []
        for tabs in windows:
            groups = self._tab_windows.groups_of(tabs)
            with self._lock:
                active = tabs.active
            paths: list[str] = []
            current = None
            for group in groups:
                path = str(group[0].path)
                if path not in paths:
                    paths.append(path)
                if any(session.id == active for session in group):
                    current = path
            if paths:
                layout.append({"paths": paths, "active": current})
        return layout

    def restore(self, layout: list[dict[str, Any]], window: Window | None = None) -> None:
        """Open the tabs that open_tabs() described, each window's tabs in a window of their own.

        The first window's tabs open in window. Files that are gone are reported like any file
        that doesn't open.
        """
        for index, tabs in enumerate(layout):
            target = window if index == 0 or self.new_window is None else self.new_window(Frame())
            self.open_paths(tabs["paths"], target)
            active = tabs.get("active")
            found = self._sessions.find(Path(active)) if active else []
            if found:
                self.select(found[0].id)
            if target is not window:
                target.open()

    def detach(self, session_id: str, handoff: Any = None, drop: Any = None) -> str:
        """Move an archive's tab into another window or a new one (TabWindows.detach())."""
        return self._tab_windows.detach(session_id, handoff, drop)

    def request_detach(self) -> None:
        """Handle the Window menu's Move Tab to New Window (TabWindows.request_detach())."""
        self._tab_windows.request_detach()

    def received(self, session_id: str, window: Window | None = None) -> None:
        """Mark a moved tab's handoff as taken by the receiving page (TabWindows.received())."""
        self._tab_windows.received(session_id, window)

    def unsaved(self, session: Session) -> bool:
        """Whether an archive has unsaved edits or unapplied sequence drafts."""
        return self._asking.unsaved(session)

    def has_unsaved(self, window: Window | None = None) -> bool:
        """Whether any archive had unsaved work in the last published state (StatePublisher.has_unsaved())."""
        return self._publisher.has_unsaved(window)

    def confirm_close_all(self, window: Window | None = None) -> bool:
        """Ask about unsaved work before a window closes, or every window's on quit.

        Returns:
            Whether they may close (UserQuestions.confirm_close_all()).
        """
        return self._asking.confirm_close_all(window)

    def active_id(self) -> str | None:
        session = self._tab_windows.active_session(self._tab_windows.front())
        return session.id if session is not None else None

    def close_active(self) -> None:
        active = self.active_id()
        if active is not None:
            self.close(active)

    def tab_count(self) -> int:
        """Count the front window's tabs."""
        tabs = self._tab_windows.front()
        return len(self._tab_windows.groups_of(tabs)) if tabs is not None else len(self._sessions.all())

    def save_active(self, save_as: bool = False) -> bool:
        active = self.active_id()
        return active is not None and self.save(active, save_as)

    def set_active_safe_mode(self, enabled: bool) -> bool:
        """Set the active archive's safe mode, for the Edit menu."""
        active = self.active_id()
        return active is not None and self.set_safe_mode(active, enabled)

    def active_safe_mode(self) -> bool | None:
        """Whether the active archive was in safe mode in the last published state.

        Takes no archive locks. Safe for the menus. None without an archive.
        """
        history = self._publisher.active_history()
        return history.safe_mode if history is not None else None

    def undo(self) -> None:
        self._undo.undo()

    def redo(self) -> None:
        self._undo.redo()

    def can_undo(self) -> bool:
        return self._undo.can_undo()

    def can_redo(self) -> bool:
        return self._undo.can_redo()

    def edit_titles(self) -> tuple[str, str]:
        """Get the Edit menu's Undo and Redo titles, like "Undo Change SE_JUMP"."""
        return self._undo.edit_titles()

    def set_editor_undo(self, window: Window, state: Any = None) -> None:
        """Record that a focused editor on a page has its own undo, None once it loses focus.

        See UndoRouting.set_editor_undo().
        """
        self._undo.set_editor_undo(window, state)

    def edit_history(self, session_id: str) -> dict[str, Any] | None:
        """Get an archive's edits for the History view (UndoRouting.edit_history())."""
        return self._undo.edit_history(session_id)

    def jump(self, session_id: str, position: Any, revision: Any = None) -> dict[str, Any]:
        """Undo or redo to a position in the history as one step (UndoRouting.jump())."""
        return self._undo.jump(session_id, position, revision)

    def set_safe_mode(self, session_id: str, enabled: bool) -> bool:
        """Turn safe mode on, or off after the user confirms (UserQuestions.set_safe_mode()).

        Returns:
            Whether safe mode is now as requested.
        """
        return self._asking.set_safe_mode(session_id, enabled)

    def save(self, session_id: str, save_as: bool = False) -> bool:
        """Save an archive, or with save_as to a file the user picks (ArchiveFiles.save()).

        Returns:
            Whether it was saved.
        """
        return self._files.save(session_id, save_as)

    def reveal(self, session_id: str) -> None:
        """Show an archive's file in the file manager (ArchiveFiles.reveal())."""
        self._files.reveal(session_id)

    def sound_page(self, session_id: str, offset: int, limit: int, query: Any = "",
                   types: int = ALL_TYPES) -> dict[str, Any]:
        """Get a page of the sounds a search finds (SoundList.sound_page())."""
        return self._sounds.sound_page(session_id, offset, limit, query, types)

    def sound_row(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Get a sound's current SoundRow (SoundList.sound_row())."""
        return self._sounds.sound_row(session_id, sound_id)

    def sound_filters(self, session_id: str) -> dict[str, Any]:
        """Get the search chips' suggestions for an archive (SoundList.sound_filters())."""
        return self._sounds.sound_filters(session_id)

    def work_out(self, session: Session, sound_ids: Iterable[int], state: object = None) -> None:
        """Queue sound states to be worked out for views other than the sound list (SoundList.work_out())."""
        self._sounds.work_out(session, sound_ids, state)

    def _found_empty(self, session_id: str) -> None:
        """Tell the page to refetch an archive's rows because more sound states are known."""
        window = self._tab_windows.window_for(session_id)
        if window is not None:
            window.content.emit("desktop.soundRowsChanged", {"id": session_id})
