"""Routing of the Edit menu's Undo and Redo for the window in front.

UndoRouting sends Undo and Redo where they belong. While the focused part of the page
keeps its own undo stack (the sequence editor's score, for example) they go to the page.
Otherwise they undo the active archive's edits. It also lists an archive's edits for the
sidebar's History view and jumps to one of them as a single step.
"""

import logging
from collections.abc import Callable
from typing import Any

from gui_lib import Window

from pysar.ui.archives import edit_history
from pysar.ui.archives.archive_state import StatePublisher
from pysar.ui.archives.sessions import SessionError, Sessions
from pysar.ui.archives.sound_finder import Finder
from pysar.ui.archives.sound_states import known_all
from pysar.ui.archives.tab_windows import TabWindows
from pysar.ui.common import is_int

logger = logging.getLogger(__name__)


class UndoRouting:
    """The Edit menu's Undo and Redo, and the History view's jumps.

    Args:
        tab_windows: Also provides the lock this class takes.
        publisher: Sends the archives' state to the pages, including what undo and redo did.
        states: Works out sound states for the History's list of changed sounds.
        report: Shows the user an error.
        on_changed: Called when the menu titles or enabled states should be refreshed.
    """

    def __init__(self, sessions: Sessions, tab_windows: TabWindows, publisher: StatePublisher, states: Finder,
                 report: Callable[..., None], on_changed: Callable[[], None]) -> None:
        self._sessions = sessions
        self._tab_windows = tab_windows
        self._lock = tab_windows.lock
        self._publisher = publisher
        self._states = states
        self._report = report
        self._on_changed = on_changed

    def undo(self) -> None:
        if not self._editor_step(redo=False):
            self._step(redo=False)

    def redo(self) -> None:
        if not self._editor_step(redo=True):
            self._step(redo=True)

    def can_undo(self) -> bool:
        editor = self._editor_undo()
        if editor is not None:
            return editor[0]
        history = self._publisher.active_history()
        return history is not None and history.undo is not None

    def can_redo(self) -> bool:
        editor = self._editor_undo()
        if editor is not None:
            return editor[1]
        history = self._publisher.active_history()
        return history is not None and history.redo is not None

    def edit_titles(self) -> tuple[str, str]:
        """Get the titles for the Edit menu's Undo and Redo, like "Undo Change SE_JUMP"."""
        if self._editor_undo() is not None:
            # The editor's edits are MML text changes and have no description
            return "Undo", "Redo"
        history = self._publisher.active_history()
        undo, redo = (history.undo, history.redo) if history is not None else (None, None)
        return f"Undo {undo}" if undo else "Undo", f"Redo {redo}" if redo else "Redo"

    def set_editor_undo(self, window: Window, state: Any = None) -> None:
        """Record whether the focused part of a window's page keeps its own undo.

        While it does, the Edit menu's Undo and Redo go to the page as desktop.editorUndo
        instead of undoing the archive's edits.

        Args:
            state: {"undo": bool, "redo": bool} saying what the page can do, or None once
                the page's own undo lost focus.
        """
        if state is not None and not (isinstance(state, dict) and isinstance(state.get("undo"), bool)
                                      and isinstance(state.get("redo"), bool)):
            raise TypeError(f"editor undo state must be {{undo: bool, redo: bool}} or null, got {state!r}")
        scope = None if state is None else (state["undo"], state["redo"])
        with self._lock:
            tabs = self._tab_windows.entry(window)
            if tabs is None or tabs.editor_undo == scope:
                return
            tabs.editor_undo = scope
        self._on_changed()

    def _editor_undo(self) -> tuple[bool, bool] | None:
        tabs = self._tab_windows.front()
        with self._lock:
            return tabs.editor_undo if tabs is not None else None

    def _editor_step(self, redo: bool) -> bool:
        """Send undo or redo to the front page's own undo, if it has one.

        Returns:
            Whether the page's undo took the step, even if it had nothing to undo.
        """
        tabs = self._tab_windows.front()
        with self._lock:
            scope = tabs.editor_undo if tabs is not None else None
        if tabs is None or scope is None:
            return False
        if scope[1 if redo else 0]:
            tabs.window.content.emit("desktop.editorUndo", {"redo": redo})
        return True

    def _step(self, redo: bool) -> None:
        session = self._tab_windows.active_session(self._tab_windows.front())
        if session is None:
            return
        verb = "redo" if redo else "undo"
        with session.lock:
            history = session.archive.history
            if not (history.can_redo if redo else history.can_undo):
                return
            try:
                description = session.archive.redo() if redo else session.archive.undo()
            except Exception as error:
                # For example while another edit is in progress
                logger.exception("couldn't %s", verb)
                self._report(f"Couldn't {verb} the last edit", error, window=self._tab_windows.window_for(session.id))
                return
        if description is None:
            return
        with self._lock:
            self._publisher.steps[session.id] = (verb, description)
        self._publisher.publish()

    def edit_history(self, session_id: str) -> dict[str, Any] | None:
        """List an archive's edits for the History view (EditHistory in web/shared/sidebar.ts).

        Sounds changed since the save are included as far as their states are known. The rest
        are worked out in the background and the page hears of them as desktop.soundRowsChanged.

        Returns:
            The EditHistory. None if the archive closed or this pysar_core doesn't expose its history's edits.
        """
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return None
        with session.lock:
            archive = session.archive
            history = archive.history
            steps = edit_history.steps_of(history)
            if steps is None:
                return None
            every = known_all(archive, len(archive.sounds))
            changed, count = edit_history.changed_sounds(archive, every.bits) if history.is_modified else ([], 0)
            state, revision, dirty = history.state, history.revision, history.is_modified
        if every.unknown:
            self._states.later(session, [], every.unknown, incomplete=True, state=state)
        return {
            "steps": [{"index": index + 1, "description": description, "settings": settings}
                      for index, (description, settings) in enumerate(zip(steps.descriptions, steps.settings, strict=True))],
            "current": steps.current, "saved": steps.saved, "trimmed": steps.trimmed, "revision": revision, "dirty": dirty,
            "changed": {"sounds": changed, "total": count, "complete": not every.unknown},
        }

    def jump(self, session_id: str, position: Any, revision: Any = None) -> dict[str, Any]:
        """Undo or redo an archive's edits until position of them are made.

        The user sees it as one step. The page hears of it once as an undo or a redo
        (desktop.archiveChanged). This always moves the archive's history, never the page's
        own undo from set_editor_undo().

        Args:
            position: How many of EditHistory's steps should be made. 0 is before the first.
            revision: The editRevision the user saw. If given and the archive has changed
                since, nothing is done and the result carries an error.

        Returns:
            A HistoryJump (web/shared/sidebar.ts).
        """
        if not is_int(position) or position < 0:
            raise ValueError(f"position must be a non-negative int, got {position!r}")
        session = self._sessions.get(session_id)
        verb, done, last = "undo", 0, None
        with session.lock:
            archive = session.archive
            history = archive.history
            if revision is not None and revision != history.revision:
                return {"error": "The archive changed. Select the edit again."}
            if history.editing:
                return {"error": "Another edit is in progress. Try again shortly."}
            steps = edit_history.steps_of(history)
            if steps is None:
                return {"error": "Edit history isn't available in this version."}
            if position > len(steps.descriptions):
                raise ValueError(f"position {position} is past the last of {len(steps.descriptions)} edits")
            redo, count = position > steps.current, abs(position - steps.current)
            verb = "redo" if redo else "undo"
            try:
                for _ in range(count):
                    described = archive.redo() if redo else archive.undo()
                    if described is None:
                        break
                    done, last = done + 1, described
            except Exception as error:
                # The edits already stepped over stay undone or redone
                logger.exception("couldn't %s", verb)
                self._report(f"Couldn't {verb} {'all of the edits' if done else 'the edit'}", error,
                             window=self._tab_windows.window_for(session.id))
        if done:
            with self._lock:
                self._publisher.steps[session.id] = (verb, last if done == 1 else f"{done} edits")
            self._publisher.publish()
        answer = self.edit_history(session_id)
        return {"history": answer} if answer is not None else {"error": "Couldn't load edit history."}
