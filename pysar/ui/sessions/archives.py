import logging
import threading
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

from gui_lib import Event, Window

from pysar.ui.app.recents import Recents
from pysar.ui.checks.diagnoses import Diagnoses
from pysar.ui.common import sound_name, type_of
from pysar.ui.history.undo_routing import UndoRouting
from pysar.ui.sessions.archive_errors import ArchiveErrors
from pysar.ui.sessions.archive_files import ArchiveFiles
from pysar.ui.sessions.archive_names import TabNames
from pysar.ui.sessions.archive_state import StatePublisher
from pysar.ui.sessions.archive_windows import ArchiveWindows
from pysar.ui.sessions.mod_folders import ModFolders
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.sessions.tab_windows import TabWindows
from pysar.ui.sessions.user_questions import UserQuestions
from pysar.ui.sounds.sound_finder import Finder
from pysar.ui.sounds.sound_list import ALL_TYPES, SoundList
from pysar.ui.sounds.sound_search import Indexes

logger = logging.getLogger(__name__)


class Archives(ArchiveWindows):
    """Manage archive tabs and their file, history and sound-list operations.

    This service coordinates the shared session registry with each window's
    page. Archive data is protected by session locks. A separate lock protects
    window ownership and published state. Never wait for a session lock while
    holding the window-state lock.

    Args:
        sessions: The shared session registry.
        on_close: Called with a session ID after it closes so other services
            can release their references to the archive.
        recents: The Open Recent list, None to not remember files.
        tab_names: Stored tab renames. Without one, renames last only while
            Pysar runs.
        mod_folders: Stored save destinations for Switch mods. Without one,
            destinations are remembered only while Pysar runs.
    """

    def __init__(
        self,
        sessions: Sessions,
        on_close: Callable[[str], None] | None = None,
        recents: Recents | None = None,
        tab_names: TabNames | None = None,
        mod_folders: ModFolders | None = None,
    ) -> None:
        self._sessions = sessions
        self._on_close = on_close
        self._lock = threading.Lock()
        self._errors = ArchiveErrors(self.front_window)

        # Startup replaces this callback after wiring the services. Resolve it
        # when called so unapplied sequence drafts count as unsaved work.
        self.sequence_drafts: Callable[[str], int] = lambda session_id: 0

        # Release rebuildable caches before unloading an archive.
        self.release_session: Callable[[str], None] = lambda session_id: None

        # Emitted with self after each published state, for the menus.
        self.changed = Event("archives changed")

        self._states = Finder(self._found_empty)
        self._tab_windows = TabWindows(sessions, self._lock, self.publish)
        if tab_names is None:
            tab_names = TabNames()
        self._publisher = StatePublisher(sessions, self._tab_windows, tab_names, self._drafts, self._changed)

        self.diagnoses = Diagnoses(sessions, self.publish)
        self._publisher.problems = self.diagnoses.problems
        self._files = ArchiveFiles(
            sessions,
            self._tab_windows,
            self._publisher,
            self._states,
            recents,
            self.report,
            self._found_empty,
            mod_folders,
        )

        # opened carries (session, hashing). saved adds the destination path
        # between those arguments. Mod-folder saves do not emit saved.
        self.opened = self._files.opened
        self.saved = self._files.saved
        self.saving = self._files.saving
        self._asking = UserQuestions(self._tab_windows, self._publisher, self._drafts, self.save, self.report)
        self._undo = UndoRouting(sessions, self._tab_windows, self._publisher, self._states, self.report, self._changed)
        indexes = Indexes(sound_name, lambda sound: type_of(sound)[1])
        self._sounds = SoundList(sessions, self._states, indexes)

    @property
    def recents(self) -> Recents | None:
        """The Open Recent list, None if files aren't remembered."""
        return self._files.recents

    @property
    def tab_names(self) -> TabNames:
        """The user's tab renames."""
        return self._publisher.tab_names

    def _drafts(self, session_id: str) -> int:
        return self.sequence_drafts(session_id)

    def _changed(self) -> None:
        self.changed.emit(self)

    def expose(self, window: Window) -> None:
        """Register an archive window and expose the archive calls to its page.

        The window becomes the front window. The page calls these as
        desktop.<name> with its arguments in order as `args`.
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
        expose("desktop.takeArchiveErrors", lambda args: self.take_errors(window))
        expose("desktop.saveArchive", lambda args: self.save(*args))
        expose("desktop.getSoundPage", lambda args: self.sound_page(*args))
        expose("desktop.getSoundRow", lambda args: self.sound_row(*args))
        expose("desktop.getSoundFilters", lambda args: self.sound_filters(*args))
        expose("desktop.setEditorUndo", lambda args: self.set_editor_undo(window, *args))

        expose("desktop.getHistory", lambda args: self.edit_history(*args))
        expose("desktop.jumpToHistory", lambda args: self.jump(*args))

        window.closing.connect(self._asking.window_closing)

    def state(self, revision: int | None = None, window: Window | None = None) -> dict[str, Any]:
        """Build a window's ArchiveState, the front window's by default.

        Use revision as the state's revision number. None keeps the last
        published revision.
        """
        return self._publisher.state(revision, window)

    def publish(self) -> None:
        """Send every page its current archive state."""
        self._publisher.publish()

    def rename(self, session_id: str, name: Any = None) -> None:
        """Rename an archive's tab, or reset its name with None."""
        self._publisher.rename(session_id, name)

    def report(
        self,
        title: str,
        error: BaseException | str,
        *,
        notice: bool = False,
        window: Window | None = None,
        details: str | None = None,
        repairs: list[dict[str, Any]] | None = None,
    ) -> None:
        """Show an error or notice in window, or in the front archive window.

        Exceptions are converted to user-facing text. Technical details stay
        under Details. Pass repairs to offer Try to repair… for damaged files.
        Retain the message until the page subscribes if it is still loading.
        """
        self._errors.report(title, error, notice=notice, window=window, details=details, repairs=repairs)

    def take_errors(self, window: Window) -> list[dict[str, Any]]:
        """Return pending errors and subscribe the page to later errors."""
        return self._errors.take_errors(window)

    def open_archive(self, window: Window | None = None) -> None:
        """Show the open dialog and open the chosen archives."""
        self._files.open_archive(window)

    def open_folder(self, window: Window | None = None) -> None:
        """Show the folder dialog and open the chosen folder archive."""
        self._files.open_folder(window)

    def open_paths(self, paths: Iterable[str | Path], window: Window | None = None) -> None:
        """Open files in a window, the front one by default.

        Activate the first archive from each path. If already open elsewhere,
        bring its window forward. Report failures to the page.
        """
        self._files.open_paths(paths, window)

    def open_recent(self, path: str, window: Window | None = None) -> None:
        """Open a recent file, removing its entry if the file is missing."""
        self._files.open_recent(path, window)

    def open_recovered(
        self, path: Path, data: bytes, window: Window | None = None, saved: bool = False
    ) -> Session | None:
        """Open recovered data as the archive at path, or report its failure.

        Set saved when data already matches path. Otherwise keep the archive
        unsaved until written there. Return the new session, or None.
        """
        return self._files.open_recovered(path, data, window, saved)

    def open_new(self, path: Path, archive: Any, window: Window | None = None) -> Session | None:
        """Open a new archive or sound file in window and return its session.

        Return None after reporting an opening failure.
        """
        return self._files.open_new(path, archive, window)

    def open_damaged(self, path: Path, archive: Any, window: Window | None = None) -> Session | None:
        """Open recovered data in an unsaved tab, retaining path for saving.

        Return the new session, or None after reporting an opening failure.
        """
        return self._files.open_damaged(path, archive, window)

    def clear_recents(self) -> None:
        if self.recents is not None:
            self.recents.clear()

    def close(self, session_id: str) -> bool:
        """Close an archive's tab and the archives sharing it.

        Ask about unsaved work first. The next tab becomes active, or else the
        previous one. A window left without tabs closes unless it's the only
        one.

        Returns:
            Whether the tab is closed. True if it was already closed. A tab
            whose archives the user keeps partly open stays.
        """
        for each in self._tab_windows.group_ids(session_id) or [session_id]:
            try:
                session = self._sessions.get(each)
            except SessionError:
                # Already closed, like after a double click on the close button.
                continue

            if not self._asking.may_close(session):
                return False

            self._remove(each)
        return True

    def discard(self, session_id: str) -> None:
        """Close an archive's tab without asking about unsaved work.

        The window stays open.
        """
        self._remove(session_id, close_empty=False)

    def close_others(self, session_id: str) -> bool:
        """Close the other tabs of an archive's window one by one.

        Stop at the first tab the user keeps open.

        Returns:
            Whether all of them closed.
        """
        tabs = self._tab_windows.owner(session_id)
        if tabs is None:
            return True

        own = self._tab_windows.group_ids(session_id)
        others = [group[0].id for group in self._tab_windows.groups_of(tabs) if group[0].id not in own]
        for other in others:
            if not self.close(other):
                return False

        return True

    def _remove(self, session_id: str, close_empty: bool = True) -> None:
        tabs = self._tab_windows.owner(session_id)
        ids = []
        if tabs is not None:
            ids = [session.id for session in self._tab_windows.sessions_of(tabs)]
        try:
            self._sessions.close(session_id)
        except SessionError:
            return

        if self._on_close is not None:
            self._on_close(session_id)
        self._states.forget(session_id)
        self.diagnoses.forget(session_id)
        with self._lock:
            self._publisher.forget(session_id)
            self._files.stamps.pop(session_id, None)
            empty = self._tab_windows.forget(session_id, tabs, ids, close_empty)
        self.publish()
        if empty:
            tabs.window.close(force=True)

    def unsaved(self, session: Session) -> bool:
        """Whether an archive has unsaved edits or unapplied sequence drafts."""
        return self._asking.unsaved(session)

    def has_unsaved(self, window: Window | None = None) -> bool:
        """Whether any archive had unsaved work in the last published state.

        Pass window to check only its tabs. This is safe on the GUI thread.
        """
        return self._publisher.has_unsaved(window)

    def confirm_close_all(self, window: Window | None = None) -> bool:
        """Ask about unsaved work and return whether the archives may close.

        Pass window when it closes, or None when quitting. Block the calling
        thread until the user answers.
        """
        return self._asking.confirm_close_all(window)

    def active_id(self) -> str | None:
        tabs = self._tab_windows.front()
        session = self._tab_windows.active_session(tabs)
        return session.id if session is not None else None

    def active_is_file(self) -> bool:
        """Whether the front window's active tab is a single sound file.

        Takes no archive locks.
        """
        tabs = self._tab_windows.front()
        session = self._tab_windows.active_session(tabs)
        return session is not None and session.single

    def close_active(self) -> None:
        active = self.active_id()
        if active is not None:
            self.close(active)

    def tab_count(self) -> int:
        """Count the front window's tabs, or all sessions without a window."""
        tabs = self._tab_windows.front()
        if tabs is None:
            return len(self._sessions.all())

        groups = self._tab_windows.groups_of(tabs)
        return len(groups)

    def save_active(self, save_as: bool = False) -> bool:
        active = self.active_id()
        return active is not None and self.save(active, save_as)

    def undo(self) -> None:
        self._undo.undo()

    def redo(self) -> None:
        self._undo.redo()

    def can_undo(self) -> bool:
        return self._undo.can_undo()

    def can_redo(self) -> bool:
        return self._undo.can_redo()

    def edit_titles(self) -> tuple[str, str]:
        """Get the Edit menu's Undo and Redo titles.

        A title names the edit, like "Undo Change SE_JUMP".
        """
        return self._undo.edit_titles()

    def set_editor_undo(self, window: Window, state: Any = None) -> None:
        """Route Undo and Redo to the page's editor while its state is present.

        state has undo and redo boolean keys. Pass None when the page no longer
        owns undo, such as when its sequence editor closes.
        """
        self._undo.set_editor_undo(window, state)

    def edit_history(self, session_id: str) -> dict[str, Any] | None:
        """Return the page's EditHistory, or None if history is unavailable."""
        return self._undo.edit_history(session_id)

    def jump(self, session_id: str, position: Any, revision: Any = None) -> dict[str, Any]:
        """Undo or redo until position history steps remain applied.

        Pass EditHistory.revision as revision to reject a stale request.
        Return the page's HistoryJump result, including any refusal message.
        """
        return self._undo.jump(session_id, position, revision)

    def save(self, session_id: str, save_as: bool = False) -> bool:
        """Save an archive and return whether it was written.

        With save_as, ask for a new destination.
        """
        return self._files.save(session_id, save_as)

    def reveal(self, session_id: str) -> None:
        """Show an archive's file in the file manager."""
        self._files.reveal(session_id)

    def sound_page(
        self, session_id: str, offset: int, limit: int, query: Any = "", types: int = ALL_TYPES
    ) -> dict[str, Any]:
        """Return up to limit matching sound rows, starting at offset."""
        return self._sounds.sound_page(session_id, offset, limit, query, types)

    def sound_row(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Return the sound's current row data for display in the sound list."""
        return self._sounds.sound_row(session_id, sound_id)

    def sound_filters(self, session_id: str) -> dict[str, Any]:
        """Get the search chips' suggestions for an archive."""
        return self._sounds.sound_filters(session_id)

    def work_out(self, session: Session, sound_ids: Iterable[int], state: object = None) -> None:
        """Queue sound analysis and notify the page as results arrive.

        Pass the request's history state to defer offscreen analysis after a
        change. None leaves the remembered state and delay unchanged.
        """
        self._sounds.work_out(session, sound_ids, state)

    def sleep(self, session_id: str) -> bool:
        """Unload an inactive archive if all of its state can be restored.

        The caller must exclude archives visible or used for playback. Unsaved
        edits, history entries and sequence drafts prevent unloading.
        Cache resolved sound states before releasing the archive so reopening
        can reuse them. If another operation holds the session lock, leave the
        archive loaded.

        Returns:
            Whether the archive was unloaded.
        """
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return False

        if session.reload is None or session.sleeping or session.closed or self._drafts(session_id):
            return False

        # Cache resolved states and stop timing processes before taking the
        # session lock. Finder acquires that lock while holding its own lock.
        self._states.forget(session_id)

        self.release_session(session_id)
        if not session.lock.acquire(blocking=False):
            return False

        try:
            history = session.archive.history
            if history.is_modified or history.can_undo or history.can_redo or self._drafts(session_id):
                return False

            self._publisher.keep_sleeping(session)
            self._sounds.forget(session)
            session.woke = self._woke
            session.sleep()

            # Diagnosis findings retain the archive. Release those references
            # while keeping the published problem count.
            self.diagnoses.release(session_id)
        finally:
            session.lock.release()
        logger.info("%s sleeps", session.title)
        return True

    def _woke(self, session: Session) -> None:
        """Restore a woken archive's sound states from the cache.

        Run with the session lock held. The page then reads the archive's rows
        again.
        """
        self._files.restore_states(session)
        thread = threading.Thread(target=self._after_waking, args=(session.id,), name="pysar-woke", daemon=True)
        thread.start()

    def _after_waking(self, session_id: str) -> None:
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return

        # Register the reloaded archive and queue missing cached states. Timing
        # processes start only when work needs them.
        self._states.woke(session)
        self.publish()
        self._found_empty(session_id)

    def _found_empty(self, session_id: str) -> None:
        """Notify the page that newly resolved sound states are available."""
        window = self._tab_windows.window_for(session_id)
        if window is not None:
            window.content.emit("desktop.soundRowsChanged", {"id": session_id})
