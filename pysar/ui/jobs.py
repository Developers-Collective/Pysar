import logging
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from gui_lib import Window

from pysar.ui.common import expose_rpcs, rpc

logger = logging.getLogger(__name__)

RUNNING, DONE, ISSUES, FAILED, CANCELLED = "running", "done", "issues", "failed", "cancelled"
ENDINGS = (DONE, ISSUES, FAILED, CANCELLED)

# Maximum number of jobs retained for each window. Running jobs are always
# kept. Failed jobs are retained before jobs that completed without errors.
KEPT = 20

# Minimum interval between progress notifications, in seconds.
PROGRESS_SECONDS = 0.1
JOBS_EVENT = "desktop.jobs"


@dataclass(eq=False)
class Job:
    """The progress and result of a background operation on an archive.

    Progress is stored in share as a fraction between 0.0 and 1.0. An
    indeterminate job has no progress percentage or cancel button in the UI.

    The worker checks cancel to handle cancellation requests and calls
    Jobs.finish() to record its result. The ended event is set when the result
    has been recorded.
    """

    id: str
    kind: str
    title: str
    verb: str
    archive_id: str
    archive_title: str
    window: Window | None
    state: str = RUNNING
    done: int = 0
    total: int = 0
    share: float = 0.0
    current: str | None = None
    summary: str | None = None
    indeterminate: bool = False
    result: dict[str, Any] = field(default_factory=dict)
    cancel: threading.Event = field(default_factory=threading.Event)
    ended: threading.Event = field(default_factory=threading.Event)
    started: float = field(default_factory=time.time)
    finished: float | None = None
    _sent: float = -PROGRESS_SECONDS

    def page(self) -> dict[str, Any]:
        """Serialize the job's current state for the frontend."""
        return {
            "id": self.id,
            "kind": self.kind,
            "title": self.title,
            "verb": self.verb,
            "archiveId": self.archive_id,
            "archiveTitle": self.archive_title,
            "state": self.state,
            "done": self.done,
            "total": self.total,
            "progress": self.share,
            "current": self.current,
            "cancelling": self.state == RUNNING and self.cancel.is_set(),
            "summary": self.summary,
            "result": self.result,
            "started": self.started,
            "finished": self.finished,
            "indeterminate": self.indeterminate,
        }


Work = Callable[[Job], None]


class Jobs:
    """Manage background jobs and publish their state to archive windows.

    Each job runs on its own thread and belongs to the window that displays
    its archive. Finished jobs remain available until dismissed or removed to
    make room for more recent jobs.
    """

    def __init__(self, window_of: Callable[[str], Window | None]) -> None:
        self._window_of = window_of
        self._lock = threading.Lock()
        self._jobs: list[Job] = []

    def expose(self, window: Window) -> None:
        """Bind job RPC methods and window-close cleanup onto window."""
        expose_rpcs(self, window)
        window.closed.connect(self.window_closed)

    def start(
        self,
        kind: str,
        archive_id: str,
        archive_title: str,
        title: str,
        verb: str,
        work: Work,
        *,
        window: Window | None = None,
        total: int = 0,
        wait_at_exit: bool = False,
        indeterminate: bool = False,
    ) -> Job:
        """Create an archive job and run the provided work on its own thread.

        The work function receives the new Job. It must check the job's cancel
        event and call finish() when the operation ends.

        Args:
            window: The window to use if the archive has no window of its own.
            wait_at_exit: Keep the worker alive during shutdown. Use this when
                the operation needs to finish writing or remove partial files.
            indeterminate: Hide the progress percentage and cancel button when
                the operation cannot report progress or handle cancellation.
        """
        job = Job(
            uuid.uuid4().hex,
            kind,
            title,
            verb,
            archive_id,
            archive_title,
            self._window_of(archive_id) or window,
            total=total,
            indeterminate=indeterminate,
        )

        with self._lock:
            self._jobs.append(job)

        self._send(job.window)

        worker = threading.Thread(
            target=self._run,
            args=(job, work),
            name=f"pysar-{kind}-job",
            daemon=not wait_at_exit,
        )
        worker.start()

        return job

    def progress(
        self,
        job: Job,
        done: int,
        total: int,
        current: str | None,
        share: float | None = None,
    ) -> None:
        """Update the job's progress and notify its window at a limited rate.

        Pass share to specify progress as a fraction between 0.0 and 1.0.
        Otherwise progress is calculated from done and total. Notifications
        are sent at most once every PROGRESS_SECONDS.
        """
        job.done, job.total, job.current = done, total, current
        if share is not None:
            computed = share
        elif total:
            computed = done / total
        else:
            computed = 0.0
        job.share = max(0.0, min(1.0, computed))

        now = time.monotonic()
        if now - job._sent >= PROGRESS_SECONDS:
            job._sent = now
            self._send(job.window)

    def finish(self, job: Job, state: str, summary: str, result: dict[str, Any] | None = None) -> None:
        """Move a running job into its final state. Later calls do nothing."""
        if state not in ENDINGS:
            raise ValueError(f"a job ends as one of {', '.join(ENDINGS)}, got {state!r}")

        with self._lock:
            if job.state != RUNNING:
                return

            job.state, job.summary, job.result = state, summary, result or {}
            job.current, job.finished = None, time.time()
            if state == DONE:
                job.share = 1.0

            window = job.window
            if window is None:
                self._jobs.remove(job)
            else:
                self._trim(window)

        job.ended.set()
        self._send(window)

    @rpc("desktop.cancelJob")
    def cancel(self, job_id: Any) -> None:
        """Request cancellation of a running job.

        The worker stops when it checks the job's cancel event. This method
        does not wait for the worker to finish.
        """
        job = self._find(job_id)
        if job is None or job.state != RUNNING or job.cancel.is_set():
            return

        job.cancel.set()
        self._send(job.window)

    @rpc("desktop.dismissJob")
    def dismiss(self, job_id: Any) -> None:
        """Remove a finished job from its window's list."""
        job = self._find(job_id)
        if job is None or job.state == RUNNING:
            return

        with self._lock:
            if job in self._jobs:
                self._jobs.remove(job)

        self._send(job.window)

    @rpc("desktop.getJobs", pass_window=True)
    def listed(self, window: Window) -> list[dict[str, Any]]:
        """Return jobs belonging to window, newest first."""
        with self._lock:
            return [job.page() for job in reversed(self._jobs) if job.window is window]

    def moved(self, *_: Any) -> None:
        """Reassign jobs whose archive tab was moved to another window."""
        with self._lock:
            jobs = list(self._jobs)

        changed: set[Window] = set()
        for job in jobs:
            now = self._window_of(job.archive_id)
            if now is None or now is job.window:
                continue

            with self._lock:
                if job.window is not None:
                    changed.add(job.window)
                job.window = now
                changed.add(now)

        if not changed:
            return

        with self._lock:
            for window in changed:
                self._trim(window)

        for window in changed:
            self._send(window)

    def window_closed(self, window: Window) -> None:
        """Cancel running jobs and drop finished jobs when window closes."""
        with self._lock:
            remaining = []
            for job in self._jobs:
                if job.window is window:
                    job.window = None
                    if job.state != RUNNING:
                        continue

                    job.cancel.set()
                remaining.append(job)
            self._jobs = remaining

    def _run(self, job: Job, work: Work) -> None:
        try:
            work(job)
        except Exception:
            logger.exception("the %s job %r failed", job.kind, job.title)
        else:
            if job.state != RUNNING:
                return

            logger.error("the %s job %r ended without a result", job.kind, job.title)

        self.finish(job, FAILED, f"The {job.kind} stopped. Pysar's log has the details.")

    def _find(self, job_id: Any) -> Job | None:
        if not isinstance(job_id, str):
            raise ValueError(f"expected a job id, got {job_id!r}")

        with self._lock:
            for job in self._jobs:
                if job.id == job_id:
                    return job

        return None

    def _trim(self, window: Window) -> None:
        mine = [job for job in self._jobs if job.window is window]
        extra = len(mine) - KEPT
        if extra <= 0:
            return

        finished = [job for job in mine if job.state != RUNNING]

        # Evict clean completions before jobs that ended with issues or errors.
        finished.sort(key=lambda job: job.state in (ISSUES, FAILED))
        for job in finished[:extra]:
            self._jobs.remove(job)

    def _send(self, window: Window | None) -> None:
        if window is not None:
            window.content.emit(JOBS_EVENT, {"jobs": self.listed(window)})
