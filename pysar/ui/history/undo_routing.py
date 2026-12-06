import logging
from collections.abc import Callable
from typing import Any

from gui_lib import Window

from pysar.ui.common import is_int
from pysar.ui.history import edit_history
from pysar.ui.sessions.archive_state import StatePublisher
from pysar.ui.sessions.sessions import SessionError, Sessions
from pysar.ui.sessions.tab_windows import TabWindows
from pysar.ui.sounds.sound_finder import Finder
from pysar.ui.sounds.sound_states import known_all
from pysar.ui.wording.edits import BUSY

logger = logging.getLogger(__name__)


class UndoRouting:
    """Route undo and redo requests to archive history or the active editor.

    Menu actions use the editor's undo state while it is active. History view
    requests always apply to the archive's history.

    Args:
        tab_windows: Also provides the lock this class takes.
        publisher: Sends the archives' state to the pages, including
            what undo and redo did.
        states: Works out sound states for the History's list of changed sounds.
        report: Shows the user an error.
        on_changed: Refresh menu titles and enabled states after the editor's
            undo availability changes.
    """

    def __init__(
        self,
        sessions: Sessions,
        tab_windows: TabWindows,
        publisher: StatePublisher,
        states: Finder,
        report: Callable[..., None],
        on_changed: Callable[[], None],
    ) -> None:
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
        """Get the titles of the Edit menu's Undo and Redo items.

        A title names the edit, like "Undo Change SE_JUMP".
        """
        if self._editor_undo() is not None:
            # The editor's edits are MML text changes and have no description.
            return "Undo", "Redo"

        history = self._publisher.active_history()
        undo, redo = "Undo", "Redo"
        if history is not None:
            if history.undo:
                undo = f"Undo {history.undo}"
            if history.redo:
                redo = f"Redo {history.redo}"
        return undo, redo

    def set_editor_undo(self, window: Window, state: Any = None) -> None:
        """Register the editor's undo and redo availability for a window.

        While an editor state is registered, menu actions are sent to the page
        through desktop.editorUndo instead of changing archive history.

        Args:
            state: What the page can undo and redo, like {"undo": True, "redo":
                False}. Pass None when no editor owns undo in this window.
        """
        if state is not None and not (
            isinstance(state, dict) and isinstance(state.get("undo"), bool) and isinstance(state.get("redo"), bool)
        ):
            raise TypeError(f"editor undo state must be {{undo: bool, redo: bool}} or null, got {state!r}")

        scope = None
        if state is not None:
            scope = (state["undo"], state["redo"])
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
        """Send undo or redo to the front window's editor when available.

        Returns:
            True when an editor owns undo, even if it has no edit to undo.
        """
        tabs = self._tab_windows.front()
        with self._lock:
            scope = tabs.editor_undo if tabs is not None else None
        if tabs is None or scope is None:
            return False

        available = scope[1] if redo else scope[0]
        if available:
            tabs.window.content.emit("desktop.editorUndo", {"redo": redo})
        return True

    def _step(self, redo: bool) -> None:
        tabs = self._tab_windows.front()
        session = self._tab_windows.active_session(tabs)
        if session is None:
            return

        verb = "redo" if redo else "undo"
        with session.lock:
            history = session.archive.history
            available = history.can_redo if redo else history.can_undo
            if not available:
                return

            if history.editing:
                # A paste job keeps its edit open until it finishes.
                self._report(
                    f"Couldn't {verb} the last edit", BUSY, notice=True, window=self._tab_windows.window_for(session.id)
                )
                return

            try:
                if redo:
                    description = session.archive.redo()
                else:
                    description = session.archive.undo()
            except Exception as error:
                logger.exception("couldn't %s", verb)
                self._report(f"Couldn't {verb} the last edit", error, window=self._tab_windows.window_for(session.id))
                return

        if description is None:
            return

        with self._lock:
            self._publisher.steps[session.id] = (verb, description)
        self._publisher.publish()

    def edit_history(self, session_id: str) -> dict[str, Any] | None:
        """List an archive's edits for the History view.

        Changed sounds with known state are included immediately. Unknown
        sound states are inspected in the background and reported through
        desktop.soundRowsChanged.

        Returns:
            The page's EditHistory. None if the archive closed or this
            pysar_core doesn't expose its history's edits.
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
            if history.is_modified:
                changed, count = edit_history.changed_sounds(archive, every.bits)
            else:
                changed, count = [], 0
            state, revision, dirty = history.state, history.revision, history.is_modified
        if every.unknown:
            self._states.later(session, [], every.unknown, incomplete=True, state=state)

        rows = []
        for index, (description, settings) in enumerate(zip(steps.descriptions, steps.settings, strict=True), start=1):
            rows.append({"index": index, "description": description, "settings": settings})
        return {
            "steps": rows,
            "current": steps.current,
            "saved": steps.saved,
            "trimmed": steps.trimmed,
            "revision": revision,
            "dirty": dirty,
            "changed": {"sounds": changed, "total": count, "complete": not every.unknown},
        }

    def jump(self, session_id: str, position: Any, revision: Any = None) -> dict[str, Any]:
        """Move archive history to the requested position using undo or redo.

        The page receives one archive-change notification for the completed
        operations. This method always changes archive history independently
        of any editor undo state registered by the page.

        Args:
            position: Number of history steps that should remain applied.
                Zero selects the state before the first step.
            revision: The EditHistory revision the user saw. If given and the
                archive has changed since, nothing is done and the result
                carries an error.

        Returns:
            The page's HistoryJump.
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
                return {"error": BUSY}

            steps = edit_history.steps_of(history)
            if steps is None:
                return {"error": "Edit history isn't available in this version."}

            if position > len(steps.descriptions):
                raise ValueError(f"position {position} is past the last of {len(steps.descriptions)} edits")

            redo, count = position > steps.current, abs(position - steps.current)
            verb = "redo" if redo else "undo"
            try:
                for _ in range(count):
                    if redo:
                        described = archive.redo()
                    else:
                        described = archive.undo()
                    if described is None:
                        break

                    done, last = done + 1, described
            except Exception as error:
                # The edits already stepped over stay undone or redone.
                logger.exception("couldn't %s", verb)
                failed = "all of the edits" if done else "the edit"
                self._report(
                    f"Couldn't {verb} {failed}",
                    error,
                    window=self._tab_windows.window_for(session.id),
                )
        if done:
            description = last if done == 1 else f"{done} edits"
            with self._lock:
                self._publisher.steps[session.id] = (verb, description)
            self._publisher.publish()
        answer = self.edit_history(session_id)
        if answer is None:
            return {"error": "Couldn't load edit history."}

        return {"history": answer}
