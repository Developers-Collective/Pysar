import logging
import threading
import time
import weakref
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from pysar_core import Finding

from pysar.ui.jobs import CANCELLED, DONE, FAILED, Jobs
from pysar.ui.playback import simulations
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.wording.words import plural

logger = logging.getLogger(__name__)

# Delay checks by 0.2 seconds so the first page of sounds can load first.
OPENED_DELAY = 0.2

# Wait 0.5 seconds after an edit to diagnose a burst of edits once.
EDITED_DELAY = 0.5

# Checks lasting more than one second appear in the jobs list.
LONG = 1.0

# Cache problem counts for up to 64 archive states across undo and redo.
KEPT_COUNTS = 64

# Certainty.CERTAIN identifies lossless layout-only fixes.
CERTAIN = "certain"


@dataclass(frozen=True)
class Problems:
    """Summary of an archive's diagnosed problems for the page."""

    count: int

    # True when every problem is a warning whose fix only normalizes stored
    # layout without losing data, such as padding left by another tool.
    stored_only: bool

    def page(self) -> dict[str, Any]:
        """Return the page payload, such as {"count": 2, "storedOnly": True}."""
        return {"count": self.count, "storedOnly": self.stored_only}


def problems_of(findings: list[Finding]) -> Problems:
    """Count findings and flag when all are lossless layout warnings.

    An empty list has stored_only=False.
    """
    count = len(findings)
    for finding in findings:
        if finding.severity.value != "warning" or finding.fix is None or finding.fix.certainty.value != CERTAIN:
            return Problems(count, False)

    return Problems(count, bool(findings))


@dataclass
class _Entry:
    """Cached diagnosis state for one archive session.

    model retrieves the current archive model without keeping it alive when
    weak references are supported. Waking an unloaded archive replaces that
    model. Counts are keyed by history revision, and shown keeps the last
    result visible while another check runs.
    """

    model: Callable[[], object | None] = lambda: None
    revision: int | None = None
    findings: list[Finding] | None = None
    counts: dict[int, Problems] = field(default_factory=dict)
    shown: Problems | None = None

    # Monotonic deadline for the next queued run, or None.
    due: float | None = None


class Diagnoses:
    """Schedule structural checks and cache findings for open archives.

    Checks are delayed after opening or editing an archive so foreground work
    can finish first. Counts are cached by history revision for undo and redo.
    The previously shown count remains available while a new check is running.

    The condition lock protects cached entries and worker scheduling. The
    session lock protects the archive snapshot taken before each check.

    Args:
        publish: Pushes updated archive state to open windows. Called from the
            worker thread with no lock held.
    """

    def __init__(self, sessions: Sessions, publish: Callable[[], None]) -> None:
        self._sessions = sessions
        self._publish = publish
        self._entries: dict[str, _Entry] = {}
        self._lock = threading.Condition()
        self._thread: threading.Thread | None = None
        self._stopped = False
        self._publish_due = False
        self._running = False

        # Hook that registers a long diagnosis as a visible job and returns a
        # callback to finish it (receiving None on failure or cancellation).
        self.long_running: Callable[[Session], Callable[[Problems | None], None]] | None = None

    def problems(self, session: Session) -> Problems | None:
        """Return the problem summary shown for session, or None if unknown.

        Call with session.lock held. Queues a background check when the archive
        changed since the last run without waking a sleeping session.
        """
        if session.sleeping:
            with self._lock:
                entry = self._entries.get(session.id)
                return entry.shown if entry is not None else None

        archive = session.archive
        model, revision = archive.model, archive.history.revision
        with self._lock:
            entry = self._entry(session.id, model)
            known = entry.counts.get(revision)
            if known is not None:
                entry.shown = known
                return known

            delay = OPENED_DELAY if entry.shown is None else EDITED_DELAY
            self._queue(entry, delay)
            return entry.shown

    def findings(self, session: Session) -> list[Finding]:
        """Return findings for session's current revision, diagnosing if needed.

        Call with session.lock held.
        """
        archive = session.archive
        model, revision = archive.model, archive.history.revision
        with self._lock:
            entry = self._entry(session.id, model)
            if entry.revision == revision and entry.findings is not None:
                return entry.findings

        findings = archive.diagnose()
        self._store(session.id, model, revision, findings)

        return findings

    def refresh(self, session_id: str, delay: float = 0.0) -> None:
        """Reschedule a tracked session's diagnosis after delay seconds.

        A revision already checked is reused. An untracked session is ignored.
        """
        with self._lock:
            entry = self._entries.get(session_id)
            if entry is not None:
                entry.due = None
                self._queue(entry, delay)

    def release(self, session_id: str) -> None:
        """Release cached findings before unloading an archive.

        The displayed count is retained so the tab can still show its last
        known result while the archive is unloaded.
        """
        with self._lock:
            entry = self._entries.get(session_id)
            if entry is not None:
                entry.findings, entry.revision, entry.due = None, None, None
                entry.model = lambda: None
                entry.counts.clear()

    def forget(self, session_id: str) -> None:
        """Remove a closed archive's entry and ignore any in-flight check."""
        with self._lock:
            self._entries.pop(session_id, None)

    def wait(self, timeout: float = 10.0) -> bool:
        """Wait for all queued checks, active checks and pending notifications.

        Return True when all work has finished or False if timeout seconds
        elapse first.
        """
        end = time.monotonic() + timeout
        with self._lock:
            while self._running or self._publish_due or any(entry.due is not None for entry in self._entries.values()):
                left = end - time.monotonic()
                if left <= 0:
                    return False

                self._lock.wait(min(left, 0.05))

            return True

    def stop(self) -> None:
        """Request worker shutdown without waiting for an active check."""
        with self._lock:
            self._stopped = True
            self._lock.notify_all()

    def _entry(self, session_id: str, model: object) -> _Entry:
        """Get session_id's entry, clearing revision caches if model changed."""
        entry = self._entries.get(session_id)
        if entry is None:
            entry = self._entries[session_id] = _Entry()
        if entry.model() is not model:
            try:
                entry.model = weakref.ref(model)
            except TypeError:
                entry.model = lambda: model
            entry.revision, entry.findings = None, None
            entry.counts.clear()

        return entry

    def _queue(self, entry: _Entry, delay: float) -> None:
        """Schedule entry in delay seconds unless already queued."""
        if entry.due is not None:
            return

        entry.due = time.monotonic() + delay
        if self._thread is None:
            self._thread = threading.Thread(target=self._work, name="pysar-diagnoses", daemon=True)
            self._thread.start()
        self._lock.notify_all()

    def _store(self, session_id: str, model: object, revision: int, findings: list[Finding]) -> None:
        """Store findings and queue a publish when the shown summary changes."""
        found = problems_of(findings)
        with self._lock:
            entry = self._entries.get(session_id)
            if entry is None or entry.model() is not model:
                # Closed or put to sleep while diagnosis ran.
                return

            entry.revision, entry.findings = revision, findings
            entry.counts[revision] = found
            while len(entry.counts) > KEPT_COUNTS:
                del entry.counts[next(iter(entry.counts))]
            if entry.shown != found:
                entry.shown = found
                self._publish_due = True
                self._lock.notify_all()

    def _work(self) -> None:
        while True:
            with self._lock:
                session_id = self._next()
                if session_id is None:
                    return

                publish = session_id == ""
                if publish:
                    self._publish_due = False
                self._running = True
            try:
                if publish:
                    self._publish()
                else:
                    self._diagnose(session_id)
            except Exception:
                logger.exception("couldn't diagnose an archive")
            finally:
                with self._lock:
                    self._running = False
                    self._lock.notify_all()

    def _next(self) -> str | None:
        """Wait for work and return the session ID of the next scheduled check.

        Return an empty string when counts need publishing or None when the
        worker has stopped. The caller must hold the condition lock.
        """
        while not self._stopped:
            now = time.monotonic()
            due = []
            for session_id, entry in self._entries.items():
                if entry.due is not None:
                    due.append((entry.due, session_id))
            first = min(due, default=None)
            if first is not None and first[0] <= now:
                _, session_id = first
                self._entries[session_id].due = None
                return session_id

            if self._publish_due:
                return ""

            delay = None
            if first is not None:
                delay = first[0] - now
            self._lock.wait(delay)

        return None

    def _diagnose(self, session_id: str) -> None:
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            self.forget(session_id)
            return

        if session.closed or session.sleeping:
            return

        run = _Run()
        timer = threading.Timer(LONG, self._long, args=(session, run))
        timer.daemon = True
        timer.start()
        found: Problems | None = None
        failed = False
        state: object = None
        try:
            snapshot = self._snapshot(session)
            if snapshot is None:
                return

            archive, model, revision, state = snapshot
            started = time.monotonic()
            with simulations.sliced():
                findings = archive.diagnose()
            if not _unchanged(session, state):
                self.refresh(session_id, EDITED_DELAY)
                return

            logger.debug(
                "diagnosed %s in %.2f s: %d problems", session.title, time.monotonic() - started, len(findings)
            )
            found = problems_of(findings)
            self._store(session_id, model, revision, findings)
        except Exception:
            if state is None or _unchanged(session, state):
                failed = True
                logger.exception("couldn't diagnose %s", session.title)
            else:
                # An edit mutated the archive while diagnosis read it.
                self.refresh(session_id, EDITED_DELAY)
        finally:
            timer.cancel()

            # Pass None to mark the job failed or cancelled when closed.
            known = found or self.shown(session_id) or Problems(0, False)
            if failed or session.closed:
                known = None
            run.finish(known)

    def _snapshot(self, session: Session) -> tuple[Any, object, int, object] | None:
        """Capture the archive and history state needed for a pending check.

        Acquire the session lock to capture the archive, model, revision and
        history state. Return None if the archive is unavailable or already
        checked. An edit in progress postpones the check.
        """
        with session.lock:
            if session.closed or session.sleeping:
                return None

            archive = session.archive
            if archive.history.editing:
                # Wait for the open edit to finish before diagnosing.
                self.refresh(session.id, EDITED_DELAY)
                return None

            model, revision, state = archive.model, archive.history.revision, archive.history.state
            with self._lock:
                entry = self._entries.get(session.id)
                if entry is None or (entry.model() is model and entry.revision == revision):
                    return None

            return archive, model, revision, state

    def _long(self, session: Session, run: "_Run") -> None:
        """Show a slow diagnosis in the jobs list unless it already ended."""
        start = self.long_running
        if start is None or session.closed or run.done:
            return

        try:
            end = start(session)
        except Exception:
            logger.exception("couldn't show the diagnosis of %s as a job", session.title)
            return

        run.ends(end)

    def shown(self, session_id: str) -> Problems | None:
        """Return the latest available problem summary, or None."""
        with self._lock:
            entry = self._entries.get(session_id)
            return entry.shown if entry is not None else None


def as_jobs(jobs: Jobs) -> Callable[[Session], Callable[[Problems | None], None]]:
    """Create a Diagnoses.long_running hook that reports slow checks in jobs.

    Completed checks dismiss themselves immediately. Failed checks remain in the
    jobs list so the failure stays visible.
    """
    return lambda session: _start_check_job(jobs, session)


def _start_check_job(jobs: Jobs, session: Session) -> Callable[[Problems | None], None]:
    ended = threading.Event()
    job = jobs.start(
        "check",
        session.id,
        session.title,
        f"Checking {session.title}",
        "Checking",
        lambda job: ended.wait(),
        indeterminate=True,
    )

    def end(found: Problems | None) -> None:
        if found is not None or session.closed:
            status = DONE if found is not None else CANCELLED
            jobs.finish(job, status, _summary(found))
            jobs.dismiss(job.id)
        else:
            jobs.finish(job, FAILED, f"Couldn't check {session.title}. Pysar's log has the details.")
        ended.set()

    return end


def _summary(found: Problems | None) -> str:
    if found is None:
        return "Closed before the check ended."

    if not found.count:
        return "No problems found."

    return f"{plural(found.count, 'problem')} found."


class _Run:
    """Coordinate a diagnosis run with its optional delayed job entry."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.done = False
        self._found: Problems | None = None
        self._end: Callable[[Problems | None], None] | None = None

    def finish(self, found: Problems | None) -> None:
        with self._lock:
            self.done, self._found, end = True, found, self._end
        if end is not None:
            end(found)

    def ends(self, end: Callable[[Problems | None], None]) -> None:
        """Call end with the result, immediately if the run has ended."""
        with self._lock:
            self._end, done, found = end, self.done, self._found
        if done:
            end(found)


def _unchanged(session: Session, state: object) -> bool:
    """Return True when session is open and awake on the given history state."""
    with session.lock:
        return not session.closed and not session.sleeping and session.archive.history.state is state
