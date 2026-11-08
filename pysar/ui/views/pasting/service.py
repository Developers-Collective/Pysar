"""The Pasting service behind the desktop.* calls of web/shared/pasting.ts.

Pasting keeps the copied sounds, plans and runs pastes for the paste sheet and relays sound
drags between windows. expose() registers the calls on a window. Plans and pastes hold the
locks of both archives (see _locked()).
"""

import threading
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from typing import Any

from gui_lib import Window, calling_window

from pysar.ui.archives.archives import Archives
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.common import is_int
from pysar.ui.playback import scheduling
from pysar.ui.views.pasting.applying import paste_sounds
from pysar.ui.views.pasting.dragging import DragRelay
from pysar.ui.views.pasting.planning import make_plan, plan_page
from pysar.ui.views.pasting.protocol import SOURCE_CLOSED, TARGET_CLOSED, transfer_of
from pysar.ui.views.pasting.tracks import TrackCache

# Upper bound on how long a paste holds back the sound list's state work (scheduling.hold()).
# The paste releases it earlier when it's done.
PASTE_QUIET_SECONDS = 60.0


class Pasting:
    def __init__(self, sessions: Sessions, archives: Archives) -> None:
        self._sessions = sessions
        self._archives = archives
        self._lock = threading.Lock()
        # The last SoundTransfer from Copy, shared by every window's Paste
        self._copied: dict[str, Any] | None = None
        self._dragging = DragRelay(sessions, archives)
        self._tracks = TrackCache(sessions)

    def expose(self, window: Window) -> None:
        """Register the copy, paste and drag calls on a window's page."""
        expose = window.content.expose
        expose("desktop.copySounds", lambda args: self.copy(*args))
        expose("desktop.getCopiedSounds", lambda args: self.copied())
        expose("desktop.planPaste", lambda args: self.plan(*args))
        expose("desktop.pasteSounds", lambda args: self.paste(*args, window=window))
        expose("desktop.getSequenceTracks", lambda args: self.sequence_tracks(*args))
        expose("desktop.moveSoundDrag", lambda args: self.move_drag(window, *args))
        expose("desktop.dropSounds", lambda args: self.drop(window, *args))
        window.closed.connect(self._dragging.window_closed)

    # Copied sounds live here, not on the system clipboard. They belong to an archive open in
    # this process and stop being pasteable once it closes. Each sound is named by id and
    # name. The name finds it again if its id changed, for example after undoing an earlier
    # paste.

    def copy(self, transfer: Any) -> None:
        """Replace the copied sounds for every window. Copying no sounds clears them."""
        copied = transfer_of(transfer)
        with self._lock:
            self._copied = copied if copied["sounds"] else None

    def copied(self) -> dict[str, Any] | None:
        """Return the copied SoundTransfer, or None if nothing is copied or its archive closed."""
        with self._lock:
            copied = self._copied
        if copied is None:
            return None
        return {"sourceId": copied["sourceId"], "sounds": [dict(each) for each in copied["sounds"]]}

    def plan(self, target_id: str, transfer: Any) -> dict[str, Any]:
        """Plan pasting a transfer into an archive.

        Returns:
            A PastePlan, or {"error": ...} when one of the archives is closed.
        """
        named = transfer_of(transfer)
        found = self._sessions_of(named["sourceId"], target_id)
        if isinstance(found, str):
            return {"error": found}
        source, target = found
        with _locked(source, target):
            closed = _closed(source, target)
            if closed is not None:
                return {"error": closed}
            plan = make_plan(source, target, named["sounds"])
            return plan_page(source, target, plan)

    # Porting a stream to another platform can take seconds per sound. The paste reports
    # progress per sound (desktop.pasteProgress) and holds back the sound list's state work
    # meanwhile (scheduling.hold()).

    def paste(self, target_id: str, transfer: Any, options: Any, revision: Any, token: Any = "",
              source_revision: Any = None, window: Window | None = None) -> dict[str, Any]:
        """Paste sounds as the sheet chose, as one undoable edit, and select the target.

        Args:
            options: The sheet's PasteOptions.
            revision: The target's editRevision the plan was made at.
            token: Sent back with each desktop.pasteProgress event.
            source_revision: The plan's sourceRevision. When given, any change to the source
                refuses the paste.
            window: Gets the progress events. Defaults to the calling window.

        Returns:
            A PasteResult, or {"error": ...}. If either archive changed since its revision
            the error comes with changed and changedArchive so the sheet plans again.
        """
        named = transfer_of(transfer)
        if not is_int(revision):
            raise ValueError(f"revision must be an int, got {revision!r}")
        if source_revision is not None and not is_int(source_revision):
            raise ValueError(f"source_revision must be an int, got {source_revision!r}")
        if not isinstance(token, str):
            raise ValueError(f"token must be a str, got {token!r}")
        found = self._sessions_of(named["sourceId"], target_id)
        if isinstance(found, str):
            return {"error": found}
        source, target = found
        page = window or calling_window() or self._archives.window_of(target.id)

        def progress(done: int, total: int, current: str | None) -> None:
            if page is not None:
                page.content.emit("desktop.pasteProgress", {"token": token, "done": done, "total": total,
                                                            "current": current})

        # Each paste holds with its own reason. Another paste finishing first mustn't release it.
        quiet = f"paste {threading.get_ident()}"
        scheduling.hold(quiet, PASTE_QUIET_SECONDS)
        try:
            with _locked(source, target):
                closed = _closed(source, target)
                if closed is not None:
                    return {"error": closed}
                history = target.archive.history
                before = history.revision
                if before != revision:
                    return {"error": "The destination archive changed. Review the paste options again.",
                            "changed": True, "changedArchive": target.id}
                if source_revision is not None and source_revision != source.archive.history.revision:
                    return {"error": "The source archive changed. Review the paste options again.", "changed": True, "changedArchive": source.id}
                result = paste_sounds(source, target, named["sounds"], options, progress,
                                      lambda planned: self._tracks.played(source, planned))
                changed = history.revision != before
        finally:
            scheduling.release(quiet)
        if changed and target.closed:
            # Closing a tab doesn't wait for its lock. It can close mid-paste.
            return {"error": TARGET_CLOSED}
        if changed:
            # Outside the locks, like after every other edit
            self._archives.publish()
            self._archives.select(target.id)
        return result

    def sequence_tracks(self, session_id: Any, sound_id: Any) -> dict[str, Any]:
        """Return SequenceTracks for a sequence sound (TrackCache.sequence_tracks())."""
        return self._tracks.sequence_tracks(session_id, sound_id)

    def close_session(self, session_id: str) -> None:
        """Drop a closed archive's cached sequence tracks and copied sounds."""
        self._tracks.close_session(session_id)
        with self._lock:
            if self._copied is not None and self._copied["sourceId"] == session_id:
                self._copied = None

    def _sessions_of(self, source_id: str, target_id: Any) -> tuple[Session, Session] | str:
        """Return the source and target sessions, or the UI message for a closed one."""
        if not isinstance(target_id, str):
            raise ValueError(f"target_id must be a str, got {target_id!r}")
        try:
            source = self._sessions.get(source_id)
        except SessionError:
            return SOURCE_CLOSED
        try:
            target = self._sessions.get(target_id)
        except SessionError:
            return TARGET_CLOSED
        return source, target

    def move_drag(self, source: Window, transfer: Any, point: Any = None) -> None:
        """Forward a drag move to DragRelay.move_drag()."""
        self._dragging.move_drag(source, transfer, point)

    def drop(self, source: Window, transfer: Any, point: Any) -> bool:
        """Forward a drop to DragRelay.drop(). Returns whether another window took the sounds."""
        return self._dragging.drop(source, transfer, point)


@contextmanager
def _locked(*sessions: Session) -> Iterator[None]:
    """Hold each session's lock once, in session id order.

    The fixed order keeps two pastes in opposite directions from deadlocking.
    """
    with ExitStack() as stack:
        for session in sorted({session.id: session for session in sessions}.values(), key=lambda each: each.id):
            stack.enter_context(session.lock)
        yield


def _closed(source: Session, target: Session) -> str | None:
    """Return the UI message for a closed source or target, None if both are open.

    A tab can close while its lock is waited for.
    """
    if source.closed:
        return SOURCE_CLOSED
    return TARGET_CLOSED if target.closed else None
