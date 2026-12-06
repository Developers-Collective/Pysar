import logging
import multiprocessing
import os
import threading
import time
from collections import deque
from collections.abc import Callable, Hashable, Iterable
from dataclasses import dataclass, field
from multiprocessing.connection import wait
from pathlib import Path
from typing import Any

from pysar.ui.playback.disk_stamps import (
    StampSources,
    disk_stamp,
    holder,
    stamp_digest,
    stamp_of,
    stamp_sources,
)
from pysar.ui.playback.system_memory import memory
from pysar.ui.playback.timing_process import (
    ANSWER,
    DURATION,
    FACTS,
    GAME_INFO,
    KEYS,
    READY,
    REFUSED,
    TIMED,
    TIMING,
    VARIATIONS,
    FactsTuple,
    Timed,
    _keys_of,
    _serve,
    follow_parent,
    lower_priority,
)
from pysar.ui.playback.timing_queue import BATCH, Answer, Job, JobQueue, answer_all

__all__ = [
    "ANSWER",
    "BATCH",
    "DURATION",
    "GAME_INFO",
    "TIMING",
    "VARIATIONS",
    "FactsTuple",
    "StampSources",
    "_keys_of",
    "disk_stamp",
    "follow_parent",
    "holder",
    "lower_priority",
    "stamp_of",
    "stamp_sources",
]

logger = logging.getLogger(__name__)

# Use at most half the CPUs. Multiple workers need MANY_WORKERS_MEMORY total
# and twice their estimated memory available. Below FEWEST_AVAILABLE no
# workers start. The estimates cover the largest archive measured: Galaxy 2
# peaked at about 175 MB per worker when opened from the app's shared block.
# Workers that read the file themselves need a larger allowance.
DEFAULT_WORKERS = 2
MAX_WORKERS = 3
WORKER_BYTES = 400_000_000
SHARED_WORKER_BYTES = 200_000_000
MANY_WORKERS_MEMORY = 8 << 30
FEWEST_AVAILABLE = 512 << 20

# Replace a process that grew by more than this since startup once the Finder
# finishes. Galaxy 2's workers grew by about 85 MB.
GROWN_BYTES = 48 << 20

# Collector poll interval and shutdown waits before terminate() and kill().
POLL_SECONDS = 0.2
STOP_SECONDS = 0.1
JOIN_SECONDS = 2.0

# Each worker holds its own archive model. Keep workers for nearby requests,
# then stop them. The next request starts a new pool.
IDLE_SECONDS = 30.0

# Priorities for playback, selection, options, visible page and other sounds.
# Lower numbers run first.
CLICK, SELECTED, OPTIONS, PAGE, REST = range(5)

# Job kinds that a process breaks off between two sounds for a more urgent job.
_YIELDING = frozenset({FACTS, KEYS})


def worker_count(shared: bool = False) -> int:
    """Choose a worker count from the available memory and CPU count.

    Return zero when memory is too low to start a worker. If memory usage
    cannot be read, use one worker.

    Args:
        shared: Whether the processes open the archive from the app's shared
            memory block instead of reading the file.
    """
    cpus = os.cpu_count() or 2
    count = min(DEFAULT_WORKERS, MAX_WORKERS, cpus // 2)
    count = max(1, count)
    found = memory()
    if found is None:
        return 1

    total, available = found
    if available < FEWEST_AVAILABLE:
        return 0

    each = SHARED_WORKER_BYTES if shared else WORKER_BYTES
    if total < MANY_WORKERS_MEMORY or available < 2 * count * each:
        return 1

    return count


@dataclass(eq=False)
class _Process:
    """One worker process of a pool and the parent's end of its pipe.

    other is the child's end of the pipe. The parent closes it once the
    process starts. jobs holds the jobs sent but not answered yet, in order.
    ready_bytes and bytes are the process's memory footprint at startup and
    after the latest batch, None if unknown.
    """

    process: Any
    connection: Any
    other: Any
    ready: bool = False
    jobs: deque[Job] = field(default_factory=deque)
    retiring: bool = False
    ready_bytes: int | None = None
    bytes: int | None = None


def _ignore(*args: Any) -> None:
    """Discard late results after a pool releases its callbacks."""


class TimingPool:
    """Worker processes that simulate one archive's sequences.

    found(timed) receives each completed Finder batch as Timed tuples.
    failed(reason) is called once if a worker fails or refuses the archive.
    ask() callers get an Answer on the collector thread. Closing the pool
    gives outstanding ask() callers lost Answers on the thread that closes
    it. Finder callbacks are cleared when closing starts.

    A settled pool keeps one idle process and starts more for urgent jobs.

    Args:
        shared: The name and size of a shared memory block that holds the
            archive's file matching stamp. Pass None to have the processes
            read the file themselves.
        settled: Start with one process, like after settle(). Pass True for
            an archive the Finder is already done with.
    """

    def __init__(
        self,
        path: Path,
        stamp: tuple[Any, ...],
        found: Callable[[list[Timed]], None],
        failed: Callable[[str], None],
        count: int | None = None,
        *,
        inside: str | None = None,
        shared: tuple[str, int] | None = None,
        settled: bool = False,
    ) -> None:
        # spawn writes arguments to a pipe that the child reads only after
        # importing the app. Galaxy's 84 KB stamp exceeds the pipe buffer and
        # made start() wait about 1 s per process. Send its digest instead.
        digest = stamp_digest(stamp)
        self._arguments = (str(path), digest, inside, shared)
        self._count = count or worker_count(shared is not None)
        initial = 1 if settled else self._count
        self._processes: list[_Process] = [self._process() for _ in range(initial)]
        self._found = found
        self._failed = failed
        self._jobs = JobQueue()

        # Idle retention target and maximum concurrent process count.
        self._keep: int | None = 1 if settled else None
        self._most = self._count

        self._settled = settled
        self._replaced: _Process | None = None
        self._starting = False
        self._ready = False
        self._idle_since: float | None = None
        self._closed = False
        self._stopped: str | None = None
        self._lock = threading.Lock()
        self._collector = threading.Thread(target=self._collect, name="pysar-timing-results", daemon=True)

    @property
    def waiting(self) -> int:
        """Return the number of Finder batches not timed yet."""
        with self._lock:
            return self._jobs.batches

    @property
    def ready(self) -> bool:
        """Return whether any worker has finished opening the archive."""
        with self._lock:
            return self._ready

    @property
    def alive(self) -> bool:
        """Return whether the pool is still accepting work."""
        with self._lock:
            return not self._closed and self._stopped is None

    def start(self) -> None:
        """Start the processes and the thread that collects their results."""
        for each in self._processes:
            each.process.start()

            # Keeping this copy open would hide EOF when the child exits.
            each.other.close()

        self._collector.start()

    def _process(self) -> _Process:
        """Create a worker and its pipe without starting the process."""
        context = multiprocessing.get_context("spawn")
        mine, theirs = context.Pipe()
        path, stamp, inside, shared = self._arguments
        process = context.Process(
            target=_serve,
            args=(path, stamp, theirs, inside, shared),
            name="pysar-timing",
            daemon=True,
        )

        return _Process(process, mine, theirs)

    def _add(self) -> None:
        """Start and register one worker from a background thread.

        Starting a process takes tens of milliseconds on Windows.
        """
        try:
            each = self._process()
            each.process.start()
            each.other.close()
        except Exception:
            logger.exception("couldn't start another timing process")
            with self._lock:
                self._starting = False
                self._replaced = None
            return

        with self._lock:
            self._starting = False
            closed = self._closed or self._stopped is not None
            if not closed:
                # The collector waits for the new process from its next round.
                self._processes.append(each)
        if closed:
            each.connection.close()
            each.process.terminate()

    def time(self, sound_ids: Iterable[int], priority: int = REST) -> None:
        """Queue sounds for the Finder in batches of up to BATCH sound IDs.

        Sounds already waiting at a lower priority move to this one.
        """
        with self._lock:
            if self._closed or self._stopped is not None:
                return

            self._jobs.time(sound_ids, priority)
            self._dispatch()

    def ask(
        self,
        kind: str,
        payload: Any,
        then: Callable[[Answer], None],
        *,
        key: Hashable,
        priority: int = CLICK,
    ) -> bool:
        """Queue a job and pass its Answer to then when it finishes.

        Requests with the same key share one job. Until sent to a worker, the
        job takes the most urgent priority requested by its callers. Return
        False if the pool no longer accepts work.

        Results arrive on the collector thread. Closing the pool calls then
        with a lost Answer on the thread that calls close().
        """
        with self._lock:
            if self._closed or self._stopped is not None:
                return False

            if self._jobs.ask(kind, payload, then, key, priority):
                self._dispatch()

            return True

    def shrink(self, count: int) -> None:
        """Limit future work to count processes, keeping at least one.

        Processes beyond that limit retire once they're idle.
        """
        with self._lock:
            self._keep = self._most = max(1, count)
            self._dispatch()

    def settle(self) -> None:
        """Keep one process once idle, now that the Finder is done.

        That process is replaced with a fresh one if its memory grew by more
        than GROWN_BYTES.
        """
        with self._lock:
            self._settled = True
            self._keep = 1
            self._dispatch()

    def close(self) -> None:
        """Stop the processes, even mid-job.

        Outstanding ask() callers receive lost Answers. Wait for each worker
        to exit, terminating or killing workers that do not stop promptly.
        """
        with self._lock:
            if self._closed:
                return

            self._closed = True
            lost = self._take_asked()

            # Callbacks often refer back to the pool and its archive. Release
            # them so a closed archive need not wait for Python's next full
            # garbage collection. An idle app can go minutes without one.
            self._found = self._failed = _ignore

        for each in self._processes:
            try:
                each.connection.send(None)
            except (OSError, ValueError):
                pass
        answer_all(lost, Answer(error="The archive's timing processes stopped", lost=True))

        # Workers only read the archive. Killing one mid-job is safe.
        for each in self._processes:
            process = each.process
            if process.pid is not None:
                process.join(STOP_SECONDS)
                if process.is_alive():
                    process.terminate()
                    process.join(JOIN_SECONDS)
                if process.is_alive():
                    process.kill()
                    process.join()
            each.connection.close()

    def _dispatch(self) -> None:
        """Send jobs to idle processes and retire surplus ones.

        A job more urgent than PAGE can also go to a process busy with a
        Finder batch or KEYS job. The busy job yields to the urgent one
        between two sounds. Call with the pool's lock held.
        """
        working = [each for each in self._processes if each.ready and not each.retiring]
        for each in working:
            if not each.jobs and (job := self._jobs.peek()) is not None:
                self._send(each, job)

        job = self._jobs.peek()
        if job is not None and job.priority < PAGE:
            for each in working:
                if len(each.jobs) != 1:
                    continue

                current = each.jobs[0]
                if current.kind in _YIELDING and current.priority > job.priority:
                    self._send(each, job)
                    break

        job = self._jobs.peek()
        if job is not None and job.priority < PAGE and not self._starting and not self._closed:
            # No existing process can take this job yet. Start another process.
            # The new one or the first free one takes the job.
            live = [each for each in self._processes if not each.retiring]
            if working and all(each.jobs for each in working) and len(live) < self._most:
                self._grow()

        if self._keep is not None and self._jobs.peek() is None:
            idle = [each for each in working if not each.jobs]
            if self._replaced is not None:
                # Retire the grown process only when its replacement is ready.
                if self._replaced in idle and len(working) > 1:
                    idle = [self._replaced]
                else:
                    idle = []
            else:
                # Retire the processes that use the most memory first.
                idle.sort(key=lambda each: -(each.bytes or 0))
            surplus = max(0, len(working) - self._keep)
            for each in idle[:surplus]:
                self._retire(each)

            remaining = [each for each in working if not each.retiring]
            self._renew(remaining)

    def _renew(self, working: list[_Process]) -> None:
        """Replace a settled pool's worker if its memory usage grew too much.

        Replace the worker when it has grown by more than GROWN_BYTES since
        startup. Call with the pool's lock held.
        """
        if not self._settled or self._replaced is not None or self._starting or self._closed or len(working) != 1:
            return

        (each,) = working
        if each.jobs or each.bytes is None or each.ready_bytes is None:
            return

        if each.bytes - each.ready_bytes <= GROWN_BYTES:
            return

        if any(not other.ready and not other.retiring for other in self._processes):
            return

        self._replaced = each
        self._grow()

    def _grow(self) -> None:
        """Start a process on a background thread. Hold the pool's lock."""
        self._starting = True
        threading.Thread(target=self._add, name="pysar-timing-start", daemon=True).start()

    def _retire(self, process: _Process) -> None:
        """Ask an idle worker to exit. Hold the pool's lock."""
        process.retiring = True
        if process is self._replaced:
            self._replaced = None

        try:
            process.connection.send(None)
        except (OSError, ValueError):
            pass

    def _send(self, process: _Process, job: Job) -> None:
        self._idle_since = None
        self._jobs.sent(job)
        process.jobs.append(job)
        try:
            process.connection.send((job.kind, job.payload))
        except (OSError, ValueError) as error:
            # The process is gone. The collector thread reports it.
            logger.debug("timing process didn't take a job: %s", error)

    def _take_asked(self) -> list[Job]:
        """Remove queued and running jobs and return unanswered requests.

        Hold the pool's lock.
        """
        for each in self._processes:
            each.jobs.clear()

        return self._jobs.take_asked()

    def _collect(self) -> None:
        """Collector thread: route results and detect dead processes."""
        while True:
            with self._lock:
                if self._closed or self._stopped is not None:
                    return

                now = time.monotonic()
                if not self._ready or self._jobs.asked or self._jobs.batches:
                    self._idle_since = None
                elif self._idle_since is None:
                    self._idle_since = now

                expired = self._idle_since is not None and now - self._idle_since >= IDLE_SECONDS
                if expired:
                    # Mark stopped under lock so callers can start a new pool.
                    self._stopped = "The idle timing processes stopped"
                waited = {each.connection: each for each in self._processes}
                ended = {each.process.sentinel: each for each in self._processes}
            if expired:
                self.close()
                return

            try:
                found = wait([*waited, *ended], timeout=POLL_SECONDS)
            except (OSError, ValueError):
                return

            for ready in found:
                each = waited.get(ready) or ended[ready]
                if ready in waited:
                    try:
                        message = each.connection.recv()
                    except (EOFError, OSError, ValueError):
                        message = None
                    if message is not None:
                        self._take(each, *message)
                        continue

                if not self._gone(each):
                    return

    def _gone(self, process: _Process) -> bool:
        """Handle a worker's exit and return whether the pool can keep running.

        A retired process with no jobs is fine. Anything else fails the pool.
        """
        with self._lock:
            if process.retiring and not process.jobs:
                if process in self._processes:
                    self._processes.remove(process)
                return True

        code = process.process.exitcode
        self._fail(f"A timing process stopped with exit code {code}")
        return False

    def _take(self, process: _Process, kind: str, value: Any) -> None:
        if kind == READY:
            with self._lock:
                process.ready = self._ready = True
                process.ready_bytes = process.bytes = value
                self._dispatch()
            return

        if kind == REFUSED:
            self._fail(value)
            return

        with self._lock:
            if self._closed or not process.jobs:
                return

            job = process.jobs.popleft()
            if kind == TIMED:
                timed, left, *more = value
                if more:
                    process.bytes = more[0]
                self._jobs.timed(job, left)
            else:
                self._jobs.answered(job)
            self._dispatch()
        if kind == TIMED:
            try:
                self._found(timed)
            except Exception:
                logger.exception("found() callback of the timing pool failed")
        else:
            found, error = value
            answer_all([job], Answer(found, error))

    def _fail(self, reason: str) -> None:
        with self._lock:
            if self._closed or self._stopped is not None:
                return

            self._stopped = reason
            lost = self._take_asked()
        logger.info("timing processes stopped: %s", reason)
        answer_all(lost, Answer(error=reason, lost=True))
        try:
            self._failed(reason)
        except Exception:
            logger.exception("failed() callback of the timing pool failed")
        threading.Thread(target=self.close, name="pysar-timing-stop", daemon=True).start()
