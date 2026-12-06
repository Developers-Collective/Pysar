import threading
import time
from collections import Counter
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from typing import Any

from gui_lib import Window, calling_window

from pysar.ui.common import is_int
from pysar.ui.history import edit_history
from pysar.ui.jobs import CANCELLED, DONE, FAILED, ISSUES, Job, Jobs
from pysar.ui.playback import scheduling
from pysar.ui.sessions.archives import Archives
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.views.pasting.applying import Pause, Progress, Stopped, paste_sounds
from pysar.ui.views.pasting.dragging import DragRelay
from pysar.ui.views.pasting.planning import make_plan, plan_page
from pysar.ui.views.pasting.protocol import SOURCE_CLOSED, TARGET_CLOSED, transfer_of
from pysar.ui.views.pasting.tracks import TrackCache
from pysar.ui.wording.words import count, plural

# Sound-list analysis resumes after this many seconds at most. A paste
# releases its hold earlier when it finishes.
PASTE_QUIET_SECONDS = 60.0

# How long a paste lets go of the archives between two sounds. Long enough for a
# waiting thread to take a lock.
PAUSE_SECONDS = 0.01


class Pasting:
    """Manage copied sounds, paste jobs and sound drags across windows.

    Copied sounds stay in this process rather than on the system clipboard.
    Closing their source archive clears the copy. Sound IDs and names are
    stored together so a sound can still be found after its ID changes.

    Args:
        jobs: Run pastes as background jobs. If omitted, the page can only
            use synchronous paste calls.
    """

    def __init__(self, sessions: Sessions, archives: Archives, jobs: Jobs | None = None) -> None:
        self._sessions = sessions
        self._archives = archives
        self._jobs = jobs
        self._lock = threading.Lock()

        self._copied: dict[str, Any] | None = None
        self._dragging = DragRelay(sessions, archives)
        self._tracks = TrackCache(sessions)

        # Pastes working on each archive, by session id. Plans and other pastes
        # wait until there are none.
        self._busy: Counter[str] = Counter()
        self._idle = threading.Condition()

    def expose(self, window: Window) -> None:
        """Register the copy, paste and drag calls on a window's page."""
        expose = window.content.expose
        expose("desktop.copySounds", lambda args: self.copy(*args))
        expose("desktop.getCopiedSounds", lambda args: self.copied())
        expose("desktop.planPaste", lambda args: self.plan(*args))
        expose("desktop.pasteSounds", lambda args: self.paste(*args, window=window))
        if self._jobs is not None:
            expose("desktop.startPasteJob", lambda args: self.start(*args, window=calling_window() or window))
        expose("desktop.getSequenceTracks", lambda args: self.sequence_tracks(*args))
        expose("desktop.moveSoundDrag", lambda args: self.move_drag(window, *args))
        expose("desktop.dropSounds", lambda args: self.drop(window, *args))
        window.closed.connect(self._dragging.window_closed)

    def copy(self, transfer: Any) -> None:
        """Replace the copied sounds for every window.

        Copying no sounds clears them.
        """
        copied = transfer_of(transfer)
        with self._lock:
            self._copied = copied if copied["sounds"] else None

    def copied(self) -> dict[str, Any] | None:
        """Return a copy of the stored sound transfer.

        The result is None if nothing is copied or its archive closed.
        """
        with self._lock:
            copied = self._copied
        if copied is None:
            return None

        sounds = [dict(each) for each in copied["sounds"]]
        return {"sourceId": copied["sourceId"], "sounds": sounds}

    def plan(self, target_id: str, transfer: Any) -> dict[str, Any]:
        """Return the available paste options for a source sound transfer.

        Wait for any paste using either archive to finish before reading
        their sounds and destination resources.

        Returns:
            A PastePlan, or {"error": ...} when one of the archives is closed.
        """
        named = transfer_of(transfer)
        found = self._sessions_of(named["sourceId"], target_id)
        if isinstance(found, str):
            return {"error": found}

        source, target = found

        # A plan made between two sounds of a paste would see half the paste.
        with self._idle:
            self._idle.wait_for(lambda: not self._busy[source.id] and not self._busy[target.id])
        with _locked(source, target):
            closed = _closed(source, target)
            if closed is not None:
                return {"error": closed}

            plan = make_plan(source, target, named["sounds"])
            return plan_page(source, target, plan)

    def paste(
        self,
        target_id: str,
        transfer: Any,
        options: Any,
        revision: Any,
        token: Any = "",
        source_revision: Any = None,
        window: Window | None = None,
        *,
        job: Job | None = None,
        select: bool = True,
    ) -> dict[str, Any]:
        """Paste the selected sounds and settings as one undoable edit.

        Wait for other pastes using either archive to finish. Conversion can
        take seconds per sound, so report progress between sounds and pause
        sound-list state updates while the paste runs.

        Args:
            options: Selected sounds and destination settings from the sheet.
            revision: Destination archive revision used to prepare the plan.
            token: Sent back with each desktop.pasteProgress event.
            source_revision: Source revision used to prepare the plan. When
                given, reject the paste if the source has changed.
            window: Receive progress events. Defaults to the calling window
                or the destination archive's window.
            job: Receive progress instead of a window. Cancelling the job
                stops the paste between sounds and rolls back its changes.
            select: Activate the destination tab after a successful edit.

        Returns:
            Per-sound results with an undo point when the archive changed.
            A rejected paste returns an error. changed and changedArchive
            identify a stale plan that the sheet must request again. stopped
            marks a cancellation or closure that rolled back the paste.
        """
        named = transfer_of(transfer)
        _check_paste_args(revision, source_revision, token)
        found = self._sessions_of(named["sourceId"], target_id)
        if isinstance(found, str):
            return {"error": found}

        source, target = found
        page = window or calling_window() or self._archives.window_of(target.id)
        progress = self._progress(job, page, token)
        pause = _pause_between(source, target, job)

        with _quiet_list(), self._working(source, target), _locked(source, target):
            refused = _refused(source, target, revision, source_revision, job)
            if refused is not None:
                return refused

            history = target.archive.history
            before = history.revision
            result = paste_sounds(
                source,
                target,
                named["sounds"],
                options,
                progress,
                lambda planned: self._tracks.played(source, planned),
                pause,
            )
            changed = history.revision != before
            if changed:
                result["undo"] = edit_history.undo_point(history)

        if changed and target.closed:
            # Closing a tab doesn't wait for its lock. It can close mid-paste.
            return {"error": TARGET_CLOSED}

        if changed:
            # Publish outside the locks, like after every other edit.
            self._archives.publish()
            if select:
                self._archives.select(target.id)
        return result

    def _progress(self, job: Job | None, page: Window | None, token: str) -> Progress:
        # Jobs own their progress UI. Synchronous pastes report to the page.
        def progress(done: int, total: int, current: str | None) -> None:
            if job is not None and self._jobs is not None:
                self._jobs.progress(job, done, total, current)
            elif page is not None:
                page.content.emit(
                    "desktop.pasteProgress", {"token": token, "done": done, "total": total, "current": current}
                )

        return progress

    def start(
        self,
        target_id: str,
        transfer: Any,
        options: Any,
        revision: Any,
        source_revision: Any = None,
        window: Window | None = None,
    ) -> dict[str, Any]:
        """Schedule a paste job owned by the destination archive.

        Return after scheduling the job without waiting for conversion.

        Returns:
            {"jobId": ...}, or {"error": ...} if either archive is closed.

        Raises:
            ValueError: If the transfer or revisions are malformed, or the
                options contain no sound choices.
        """
        if self._jobs is None:
            raise RuntimeError("background pastes need the jobs")

        jobs = self._jobs
        named = transfer_of(transfer)
        if not is_int(revision) or (source_revision is not None and not is_int(source_revision)):
            raise ValueError(f"revisions must be ints, got {revision!r} and {source_revision!r}")

        chosen = None
        if isinstance(options, dict):
            chosen = options.get("sounds")
        if not isinstance(chosen, list) or not chosen or not all(isinstance(each, dict) for each in chosen):
            raise ValueError(f"expected PasteOptions with sounds, got {options!r}")

        found = self._sessions_of(named["sourceId"], target_id)
        if isinstance(found, str):
            return {"error": found}

        source, target = found
        names = {each["soundId"]: each["name"] for each in named["sounds"]}
        first = None
        if len(chosen) == 1:
            first = names.get(chosen[0].get("soundId"))
        title = f"Pasting {first or plural(len(chosen), 'sound')} into {target.title}"

        def work(job: Job) -> None:
            result = self.paste(target.id, named, options, revision, "", source_revision, job=job, select=False)
            if target.closed:
                jobs.finish(job, CANCELLED, f"Cancelled because {target.title} closed. Nothing was pasted.")
            else:
                jobs.finish(job, *_ending(result, named))

        job = jobs.start("paste", target.id, target.title, title, "Pasting", work, window=window, total=len(chosen))
        return {"jobId": job.id}

    def sequence_tracks(self, session_id: Any, sound_id: Any) -> dict[str, Any]:
        """Return played sequence tracks for the stream conversion sheet."""
        return self._tracks.sequence_tracks(session_id, sound_id)

    def close_session(self, session_id: str) -> None:
        """Drop a closed archive's cached sequence tracks and copied sounds."""
        self._tracks.close_session(session_id)
        with self._lock:
            if self._copied is not None and self._copied["sourceId"] == session_id:
                self._copied = None

    def _sessions_of(self, source_id: str, target_id: Any) -> tuple[Session, Session] | str:
        """Return both sessions or an error message if either archive closed."""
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

    @contextmanager
    def _working(self, *sessions: Session) -> Iterator[None]:
        """Reserve the sessions until this paste finishes.

        Wait for other pastes using any of the sessions before reserving
        them. Plans also wait on this reservation to avoid partial results.
        """
        ids = {session.id for session in sessions}
        with self._idle:
            self._idle.wait_for(lambda: not any(self._busy[each] for each in ids))
            self._busy.update(ids)
        try:
            yield
        finally:
            with self._idle:
                self._busy.subtract(ids)
                self._idle.notify_all()

    def move_drag(self, source: Window, transfer: Any, point: Any = None) -> None:
        """Update the drag preview in the window under the pointer."""
        self._dragging.move_drag(source, transfer, point)

    def drop(self, source: Window, transfer: Any, point: Any) -> bool:
        """Deliver a sound drop to the window under the pointer.

        Returns:
            Whether a window with an open archive accepted the drop.
        """
        return self._dragging.drop(source, transfer, point)


def _check_paste_args(revision: Any, source_revision: Any, token: Any) -> None:
    """Raise ValueError for invalid revision numbers or a non-string token."""
    if not is_int(revision):
        raise ValueError(f"revision must be an int, got {revision!r}")

    if source_revision is not None and not is_int(source_revision):
        raise ValueError(f"source_revision must be an int, got {source_revision!r}")

    if not isinstance(token, str):
        raise ValueError(f"token must be a str, got {token!r}")


def _refused(
    source: Session,
    target: Session,
    revision: int,
    source_revision: int | None,
    job: Job | None,
) -> dict[str, Any] | None:
    """Return an error result if the paste cannot start or None if it can.

    A paste can't start when an archive closed, the job was cancelled or
    either archive changed since the plan. Skip the source revision check
    when source_revision is None. Call with both session locks held.
    """
    closed = _closed(source, target)
    if closed is not None:
        return {"error": closed}

    if job is not None and job.cancel.is_set():
        return {"error": "Cancelled. Nothing was pasted.", "stopped": True}

    if target.archive.history.revision != revision:
        return {
            "error": "The destination archive changed. Review the paste options again.",
            "changed": True,
            "changedArchive": target.id,
        }

    if source_revision is not None and source_revision != source.archive.history.revision:
        return {
            "error": "The source archive changed. Review the paste options again.",
            "changed": True,
            "changedArchive": source.id,
        }

    return None


def _pause_between(source: Session, target: Session, job: Job | None) -> Pause:
    # Recheck cancellation after releasing the locks between sounds.
    def pause() -> None:
        _pause(source, target)
        gone = None
        if source.closed:
            gone = source
        elif target.closed:
            gone = target
        if gone is not None:
            raise Stopped(f"Cancelled because {gone.title} closed. Nothing was pasted.")

        if job is not None and job.cancel.is_set():
            raise Stopped("Cancelled. Nothing was pasted.")

    return pause


@contextmanager
def _quiet_list() -> Iterator[None]:
    """Pause sound-list state updates while a paste runs.

    The hold ends after PASTE_QUIET_SECONDS at most.
    """
    # Each paste holds with its own reason. Another paste finishing first
    # mustn't release it.
    quiet = f"paste {threading.get_ident()}"
    scheduling.hold(quiet, PASTE_QUIET_SECONDS)
    try:
        yield
    finally:
        scheduling.release(quiet)


@contextmanager
def _locked(*sessions: Session) -> Iterator[None]:
    """Hold each session's lock once, in session id order.

    The fixed order keeps two pastes in opposite directions from deadlocking.
    """
    with ExitStack() as stack:
        for session in _in_order(*sessions):
            stack.enter_context(session.lock)
        yield


def _in_order(*sessions: Session) -> list[Session]:
    unique = {session.id: session for session in sessions}
    return sorted(unique.values(), key=lambda each: each.id)


def _pause(source: Session, target: Session) -> None:
    """Release both session locks for PAUSE_SECONDS between pasted sounds.

    The caller must hold each lock once. Other work can read the archives
    during the pause. The paste's edit stays open, so temporarily refuse other
    edits until both locks have been reacquired.
    """
    held = _in_order(source, target)
    refused = {
        source.id: f"{source.title} can't change while its sounds are pasted.",
        target.id: f"{target.title} can't change while sounds are pasted into it.",
    }
    before = []
    for session in held:
        history = session.archive.history
        before.append((history, history.refusal))

        # A refusal the archive's history already has stays in place.
        history.refusal = history.refusal or refused[session.id]
    for session in reversed(held):
        session.lock.release()
    try:
        time.sleep(PAUSE_SECONDS)
    finally:
        for session in held:
            session.lock.acquire()
        for history, refusal in before:
            history.refusal = refusal


def _ending(result: dict[str, Any], transfer: dict[str, Any]) -> tuple[str, str, dict[str, Any]]:
    """Return the job state, summary and page data for a completed paste.

    The page data follows PasteJobResult. A paste appends sounds without
    changing the IDs of existing sounds.
    """
    if result.get("stopped"):
        return CANCELLED, result["error"], {}

    if "error" in result:
        return FAILED, result["error"], {"changed": result.get("changed") is True, "transfer": transfer}

    sounds = result["sounds"]
    pasted = [each for each in sounds if each["newSoundId"] is not None]
    skipped = []
    for each in sounds:
        if each["newSoundId"] is None:
            skipped.append({"soundId": each["soundId"], "name": each["name"], "error": each["error"]})
    follow = {
        "description": result["description"],
        "undo": result.get("undo"),
        "sounds": sounds,
        "skipped": skipped,
        "transfer": transfer,
    }
    if not pasted:
        noun = "the sound"
        if len(sounds) != 1:
            noun = f"the {len(sounds):,} sounds"
        return FAILED, f"Couldn't paste {noun}.", follow

    pasted_ids = sorted(each["newSoundId"] for each in pasted)
    ids = _ids(pasted_ids)
    if skipped:
        return (
            ISSUES,
            f"Pasted {len(pasted):,} of {plural(len(sounds), 'sound')} as {ids}. {len(skipped):,} failed. "
            "No game sound moved.",
            follow,
        )
    if len(pasted) == 1:
        return DONE, f"Pasted {pasted[0]['name']} as {ids} {pasted[0]['newName']}. No game sound moved.", follow

    return DONE, f"Pasted {plural(len(pasted), 'sound')} as {ids}. No game sound moved.", follow


def _ids(ids: list[int]) -> str:
    """Format sorted IDs as a range or a label like "#6782 and 2 more"."""
    if len(ids) == 1:
        return f"#{ids[0]}"

    if ids[-1] - ids[0] == len(ids) - 1:
        return f"#{ids[0]}–#{ids[-1]}"

    return f"#{ids[0]} and {count(len(ids) - 1)} more"


def _closed(source: Session, target: Session) -> str | None:
    """Return the UI message for a closed source or target.

    The result is None if both are open.

    A tab can close while another thread waits for its session lock.
    """
    if source.closed:
        return SOURCE_CLOSED

    return TARGET_CLOSED if target.closed else None
