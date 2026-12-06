import logging
import threading
from collections.abc import Callable
from pathlib import Path

from gui_lib import Window

from pysar.ui.sessions.archive_saving import save_kind
from pysar.ui.sessions.archive_state import StatePublisher, inner_of
from pysar.ui.sessions.sessions import Session
from pysar.ui.sessions.tab_windows import TabWindows
from pysar.ui.wording import questions

logger = logging.getLogger(__name__)

# Wait up to 0.2 seconds for an archive lock before using published edit state.
LOCK_WAIT = 0.2


class UserQuestions:
    """Coordinate confirmation dialogs for unsaved archives and drafts.

    Only one confirmation may be active across all windows. The archive stays
    open if the user cancels or saving does not complete.

    Args:
        tab_windows: Also provides the lock this class takes for window state.
        publisher: Sends the archives' state to the pages and
            knows which are unsaved.
        drafts: Counts a session's sequence drafts the editor hasn't applied.
        save: Saves a session by id and returns whether it saved.
        report: Shows the user an error.
    """

    def __init__(
        self,
        tab_windows: TabWindows,
        publisher: StatePublisher,
        drafts: Callable[[str], int],
        save: Callable[[str], bool],
        report: Callable[..., None],
    ) -> None:
        self._tab_windows = tab_windows
        self._lock = tab_windows.lock
        self._publisher = publisher
        self._drafts = drafts
        self._save = save
        self._report = report

        # Allow only one unsaved-work question across all windows at a time.
        self.lock = threading.Lock()

    def unsaved(self, session: Session) -> bool:
        """Return whether the archive has unsaved edits or sequence drafts.

        Use the last published edit state if another operation holds the
        archive lock beyond LOCK_WAIT. Every edit publishes its current state.
        """
        drafts = self._drafts(session.id)
        if session.lock.acquire(timeout=LOCK_WAIT):
            try:
                return drafts > 0 or session.archive.history.is_modified
            finally:
                session.lock.release()
        history = self._publisher.histories.get(session.id)
        return drafts > 0 or history is None or history.unsaved

    def may_close(self, session: Session) -> bool:
        """Ask whether an archive's unsaved work may be saved or discarded.

        Return True for an archive without unsaved work. Otherwise wait for
        the user's answer on the calling thread, or return False if another
        confirmation is already open.

        Returns:
            Whether the archive may close.
        """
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

        With several unsaved archives the user first chooses whether to review
        them one by one or discard them all. The calling thread waits for the
        user to answer.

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
                if window is None:
                    closing = list(entries)
                else:
                    closing = []
                    tabs = self._tab_windows.entry(window)
                    if tabs is not None:
                        closing.append(tabs)

                quitting = window is None or len(entries) < 2

            unsaved = []
            asking = None
            for tabs in closing:
                if asking is None:
                    asking = tabs.window
                for session in self._tab_windows.sessions_of(tabs):
                    if self.unsaved(session):
                        unsaved.append(session)

            if len(unsaved) > 1 and asking is not None:
                asked = questions.review_unsaved(len(unsaved), quitting)
                answer = asking.message_box(asked.title, asked.detail, asked.buttons, default=0, cancel=2, warning=True)
                if answer != 0:
                    return answer == 1

            return all(self._ask_to_close(session) for session in unsaved)
        finally:
            self.lock.release()

    def _ask_to_close(self, session: Session) -> bool:
        """Ask about a closing archive's drafts, then about its edits.

        Save the archive if requested.

        Returns:
            Whether the archive may close.
        """
        window = self._tab_windows.window_for(session.id)
        if window is None:
            return True

        self._tab_windows.select(session.id)
        name = _display_name(session)
        if self._drafts(session.id):
            # Saving excludes unapplied drafts, so ask about discarding them.
            asked = questions.discard_drafts(name)
            answer = window.message_box(asked.title, asked.detail, asked.buttons, default=0, cancel=0, warning=True)
            if answer != 1:
                return False

        with session.lock:
            archive = session.archive
            modified, kind, inside = archive.history.is_modified, save_kind(archive), archive.opened_from
        if not modified:
            return True

        container = None
        if kind == "container":
            container = inside.container.name if inside is not None else session.title
        asked = questions.save_before_closing(name, container)
        answer = window.message_box(asked.title, asked.detail, asked.buttons, default=0, cancel=2, warning=True)
        if answer == 0:
            # The archive stays open if the save didn't happen, like after a
            # cancelled save dialog.
            return self._save(session.id)

        return answer == 1

    def window_closing(self, window: Window) -> bool:
        """Return whether the window may close without a confirmation dialog.

        If Window.quitting is set, check every archive across all windows.

        This method runs on the GUI thread and must not wait for answers.
        When unsaved work requires confirmation, return False and ask on a
        worker thread. Confirmed windows are then closed by that worker.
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
            # Keep the window open so the unsaved work can still be saved.
            logger.exception("couldn't ask about the unsaved archives")
            self._report("Couldn't ask about the unsaved changes", error, window=window)

    def _quit(self) -> None:
        try:
            if self.confirm_close_all():
                # The app quits when its last window closes.
                for window in self._tab_windows.windows():
                    window.close(force=True)
        except Exception as error:
            logger.exception("couldn't ask about the unsaved archives")
            self._report("Couldn't ask about the unsaved changes", error)


def _display_name(session: Session) -> str:
    """Name an archive for a question.

    Include the container and inner filename, like "pit.nds / sound_data.sdat".
    """
    inner = inner_of(session.archive)
    if inner is not None:
        return f"{session.title} / {Path(inner).name}"

    return session.title
