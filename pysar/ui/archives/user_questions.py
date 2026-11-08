"""Questions to the user before archives close and before safe mode turns off.

UserQuestions asks about unsaved work in a system message box before an archive closes,
before its window closes and when the app quits. It also confirms turning off an archive's
safe mode. Only one question is up at a time across all windows (UserQuestions.lock).
"""

import logging
import threading
from collections.abc import Callable
from pathlib import Path

from gui_lib import Window

from pysar.ui.archives.archive_files import save_kind
from pysar.ui.archives.archive_state import StatePublisher, inner_of
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.archives.tab_windows import TabWindows

logger = logging.getLogger(__name__)


class UserQuestions:
    """Asks the user about unsaved work and safe mode.

    Args:
        tab_windows: Also provides the lock this class takes for window state.
        publisher: Sends the archives' state to the pages and knows which are unsaved.
        drafts: Counts a session's sequence drafts the editor hasn't applied.
        save: Saves a session by id and returns whether it saved.
        report: Shows the user an error.
    """

    def __init__(self, sessions: Sessions, tab_windows: TabWindows, publisher: StatePublisher,
                 drafts: Callable[[str], int], save: Callable[[str], bool], report: Callable[..., None]) -> None:
        self._sessions = sessions
        self._tab_windows = tab_windows
        self._lock = tab_windows.lock
        self._publisher = publisher
        self._drafts = drafts
        self._save = save
        self._report = report
        # Held while any question is up. Only one shows at a time across all windows.
        self.lock = threading.Lock()

    def unsaved(self, session: Session) -> bool:
        """Whether an archive has unsaved edits or unapplied sequence drafts."""
        drafts = self._drafts(session.id)
        with session.lock:
            return drafts > 0 or session.archive.history.is_modified

    def may_close(self, session: Session) -> bool:
        """Ask about an archive's unsaved work and return whether it may close."""
        if not self.unsaved(session):
            return True
        # Another question is up. Refuse instead of waiting for it.
        if not self.lock.acquire(blocking=False):
            return False
        try:
            return self._ask_to_close(session)
        finally:
            self.lock.release()

    def confirm_close_all(self, window: Window | None = None) -> bool:
        """Ask about unsaved archives before a window closes or the app quits.

        With several unsaved archives the user first chooses whether to review them one by
        one or discard them all.

        Args:
            window: The window that's closing, or None when the app quits.

        Returns:
            Whether the archives may close.
        """
        if not self.lock.acquire(blocking=False):
            return False
        try:
            with self._lock:
                entries = self._tab_windows.entries
                closing = [self._tab_windows.entry(window)] if window is not None else list(entries)
                quitting = window is None or len(entries) < 2
            unsaved = [session for tabs in closing if tabs is not None
                       for session in self._tab_windows.sessions_of(tabs) if self.unsaved(session)]
            asking = next((tabs.window for tabs in closing if tabs is not None), None)
            if len(unsaved) > 1 and asking is not None:
                answer = asking.message_box(
                    f"Review changes to {len(unsaved)} archives before {'quitting' if quitting else 'closing the window'}?",
                    "Discarding loses all unsaved changes.",
                    ("Review changes…", "Discard changes", "Cancel"), default=0, cancel=2, warning=True)
                if answer != 0:
                    return answer == 1
            return all(self._ask_to_close(session) for session in unsaved)
        finally:
            self.lock.release()

    def _ask_to_close(self, session: Session) -> bool:
        """Ask about a closing archive's drafts, then its edits, and save if asked.

        Returns:
            Whether the archive may close.
        """
        window = self._tab_windows.window_for(session.id)
        if window is None:
            return True
        # Show the archive being asked about
        self._tab_windows.select(session.id)
        name = _display_name(session)
        if self._drafts(session.id):
            # Saving wouldn't keep drafts. Only applied MML is part of the archive.
            answer = window.message_box(
                f"Discard unapplied sequence edits to {name}?",
                "Apply these edits before saving to keep them.",
                ("Keep editing", "Discard edits"), default=0, cancel=0, warning=True)
            if answer != 1:
                return False
        with session.lock:
            archive = session.archive
            modified, kind, inside = archive.history.is_modified, save_kind(archive), archive.opened_from
        if not modified:
            return True
        detail = "Unsaved changes will be lost."
        if kind == "container":
            container = inside.container.name if inside is not None else session.title
            detail = f"Saves to {container}. {detail}"
        answer = window.message_box(f"Save changes to {name}?", detail,
                                    ("Save", "Don't save", "Cancel"), default=0, cancel=2, warning=True)
        if answer == 0:
            # Stays open if the save didn't happen, like a cancelled save dialog
            return self._save(session.id)
        return answer == 1

    def window_closing(self, window: Window) -> bool:
        """Decide whether a window may close now, or the app may quit (Window.quitting).

        This runs on the GUI thread and can't wait for answers, since saving may show a save
        dialog. With unsaved work it returns False and asks on a thread. The windows then
        close once the user has answered.
        """
        if window.quitting:
            if not self._publisher.has_unsaved():
                return True
            threading.Thread(target=self._quit, name="pysar-quitting", daemon=True).start()
            return False
        if not self._publisher.has_unsaved(window):
            return True
        threading.Thread(target=self._close_window, args=(window,), name="pysar-closing", daemon=True).start()
        return False

    def _close_window(self, window: Window) -> None:
        try:
            if self.confirm_close_all(window):
                window.close(force=True)
        except Exception as error:
            # Keep the window open so the unsaved work can still be saved
            logger.exception("couldn't ask about the unsaved archives")
            self._report("Couldn't ask about the unsaved changes", error, window=window)

    def _quit(self) -> None:
        try:
            if self.confirm_close_all():
                # The app quits when its last window closes
                for window in self._tab_windows.windows():
                    window.close(force=True)
        except Exception as error:
            logger.exception("couldn't ask about the unsaved archives")
            self._report("Couldn't ask about the unsaved changes", error)

    def set_safe_mode(self, session_id: str, enabled: bool) -> bool:
        """Turn an archive's safe mode on, or off after the user confirms.

        With safe mode off, values the game reads (IDs, file paths) can be changed. Every way
        of turning it off goes through here so none skips the question.

        Returns:
            Whether safe mode is now as asked.
        """
        if not isinstance(enabled, bool):
            raise TypeError(f"enabled must be a bool, got {enabled!r}")
        session = self._sessions.get(session_id)
        with session.lock:
            if session.archive.safe_mode == enabled:
                return True
        if not enabled:
            # Another question is up, like after a second click on the switch. Refuse instead
            # of waiting.
            if not self.lock.acquire(blocking=False):
                return False
            try:
                if not self._ask_to_turn_off_safe_mode(session):
                    return False
            finally:
                self.lock.release()
            try:
                # The archive may have closed while the question was up
                session = self._sessions.get(session_id)
            except SessionError:
                return False
        with session.lock:
            session.archive.safe_mode = enabled
        self._publisher.publish()
        return True

    def _ask_to_turn_off_safe_mode(self, session: Session) -> bool:
        """Ask whether to turn off an archive's safe mode. Without a window the answer is no."""
        window = self._tab_windows.window_for(session.id)
        if window is None:
            return False
        # Show the archive being asked about
        self._tab_windows.select(session.id)
        answer = window.message_box(
            "Turn off safe mode?",
            "IDs and file paths will become editable. Changing them can break the game.",
            ("Turn off", "Cancel"), default=1, cancel=1, warning=True, destructive=0)
        return answer == 0


def _display_name(session: Session) -> str:
    """Name an archive for a question, with its path inside a ROM or container."""
    inner = inner_of(session.archive)
    if inner is not None:
        return f"“{session.title} / {Path(inner).name}”"
    return f"“{session.title}”"
