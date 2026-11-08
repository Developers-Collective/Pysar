"""Worker processes that simulate sequences so the app's process doesn't while audio plays.

A TimingPool spawns low-priority processes (lower_priority()) that each open the archive
read-only from its file and serve jobs (_serve()): the Finder's sound facts
(archives/sound_facts.py), durations with what a renderer needs to skip simulating ahead
(timing_jobs.py, Duration.ahead), the inspector overview (sequences/sequence_overview.py),
variations and the keys sequences play for the bank editor (views/bank_usage.py).
pysar_core is deterministic. The results match what the app's process would compute. In-process, this Python competed for the GIL with page calls, the
feeder and the audio callback, and the callback came back up to 65 ms late.

Jobs have priorities, most urgent first: the clicked sound (CLICK), the selected one
(SELECTED), its variations (OPTIONS), the visible list rows (PAGE), everything else
(REST). Each process works on one job at a time. A Finder batch or KEYS job yields to a more
urgent job between two sounds, and the rest of it is requeued. Jobs asked for under the
same key are worked out once (ask()).

Only an unedited archive whose files match disk_stamp() goes to the processes, and they
check the stamp too. Their results are for that state, and simulations.py routes
everything else to the app's process. KEYS answers stay usable for an edited archive's
sounds whose code is unchanged (simulations.code_pool()). A process that can't open the
archive, fails or dies makes the pool report failed, answer what's left as lost and stop.

Processes use the spawn start method on every platform. A packaged app needs
multiprocessing.freeze_support() for that (__main__.py). They exit when the pool closes,
after IDLE_SECONDS without work, or when the app's process dies (_follow_parent()). With
one archive open, the second process lets a click be timed during a long variations
search. With several, simulations.py keeps one per archive (shrink()).
"""

import heapq
import itertools
import logging
import multiprocessing
import os
import subprocess
import sys
import threading
import time
import traceback
from collections import deque
from collections.abc import Callable, Hashable, Iterable
from dataclasses import dataclass, field
from multiprocessing.connection import wait
from pathlib import Path
from typing import Any

from pysar_core.model import items as model_items

logger = logging.getLogger(__name__)

# Worker count rules (worker_count()): at most half the CPUs. The default count needs
# MANY_WORKERS_MEMORY total and twice WORKER_BYTES per worker available, else one worker.
# None below FEWEST_AVAILABLE. WORKER_BYTES is the peak of the largest archive seen.
DEFAULT_WORKERS = 2
MAX_WORKERS = 3
WORKER_BYTES = 400_000_000
MANY_WORKERS_MEMORY = 8 << 30
FEWEST_AVAILABLE = 1 << 30
# How long a memory() reading is reused, and the last one as (monotonic time, reading)
MEMORY_SECONDS = 5.0
_measured: tuple[float, tuple[int, int] | None] | None = None
_measured_lock = threading.Lock()
# Sounds per Finder batch.
BATCH = 16
# Collector poll interval, and how long close() waits before terminate() and kill().
POLL_SECONDS = 0.2
STOP_SECONDS = 0.1
JOIN_SECONDS = 2.0
# Each worker holds a copy of its archive. Keep it warm for nearby requests, then stop.
# simulations.pool_of() starts a new pool when needed.
IDLE_SECONDS = 30.0
# os.nice() increment, and Windows' BELOW_NORMAL_PRIORITY_CLASS for SetPriorityClass().
NICENESS = 10
BELOW_NORMAL_PRIORITY_CLASS = 0x4000
# Job priorities, most urgent first (see the module).
CLICK, SELECTED, OPTIONS, PAGE, REST = range(5)
# Job kinds. TIMING is a sound's own-way duration plus its overview.
FACTS, DURATION, TIMING, VARIATIONS = "facts", "duration", "timing", "variations"
# Game-side info for a sound from the game's tables (archives/archive_info.py).
GAME_INFO = "game info"
# The keys sequence sounds play (views/bank_usage.py). It answers (keys by sound id, ids left) and leaves the rest
# when a more urgent job arrives, like a Finder batch.
KEYS = "keys"
# Jobs a process breaks off between two sounds for a more urgent one
_YIELDING = frozenset({FACTS, KEYS})
# (missing reason, empty reason, holds, loops) as in sound_facts.Facts.
FactsTuple = tuple[str | None, str | None, bool, bool]
# Per batch sound: (sound id, facts or None if gone, Duration or None). The app stores the
# Duration with sequence_passes.remember() instead of timing it again.
Timed = tuple[int, FactsTuple | None, Any]
# Messages from the processes. REFUSED carries the reason, TIMED the batch and leftover ids.
READY, REFUSED, TIMED, ANSWER = "ready", "refused", "timed", "answer"


def worker_count() -> int:
    """Return how many processes a pool should have, 0 for none (see WORKER_BYTES)."""
    count = max(1, min(DEFAULT_WORKERS, MAX_WORKERS, (os.cpu_count() or 2) // 2))
    found = memory()
    if found is None:
        return 1
    total, available = found
    if available < FEWEST_AVAILABLE:
        return 0
    if total < MANY_WORKERS_MEMORY or available < 2 * count * WORKER_BYTES:
        return 1
    return count


def memory() -> tuple[int, int] | None:
    """Return (total, available) physical memory in bytes, None if unknown.

    Measured at most every MEMORY_SECONDS. A pool that can't start is asked for again on
    every click, and on macOS measuring runs vm_stat.
    """
    global _measured
    with _measured_lock:
        if _measured is not None and time.monotonic() - _measured[0] < MEMORY_SECONDS:
            return _measured[1]
    found = _measure_memory()
    with _measured_lock:
        _measured = (time.monotonic(), found)
    return found


def _measure_memory() -> tuple[int, int] | None:
    try:
        if sys.platform == "win32":
            return _windows_memory()
        if sys.platform == "darwin":
            return _mac_memory()
        return _linux_memory()
    except (OSError, ValueError, AttributeError, IndexError, subprocess.SubprocessError):
        return None


def _mac_memory() -> tuple[int, int]:
    # Count free pages plus those the system reclaims at once.
    total = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    text = subprocess.run(["vm_stat"], capture_output=True, text=True, timeout=2, check=True).stdout
    page = int(text.split("page size of ")[1].split(" ")[0])
    counts = {name.strip(): int(value.strip().rstrip(".")) for name, value in
              (line.split(":", 1) for line in text.splitlines()[1:] if ":" in line)}
    free = sum(counts.get(name, 0) for name in ("Pages free", "Pages inactive", "Pages speculative", "Pages purgeable"))
    return total, free * page


def _linux_memory() -> tuple[int, int]:
    values = {}
    for line in Path("/proc/meminfo").read_text().splitlines():
        name, _, value = line.partition(":")
        values[name] = int(value.split()[0]) * 1024
    return values["MemTotal"], values["MemAvailable"]


def _windows_memory() -> tuple[int, int]:
    import ctypes

    class MemoryStatus(ctypes.Structure):
        _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]

    status = MemoryStatus()
    status.dwLength = ctypes.sizeof(MemoryStatus)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):  # type: ignore[attr-defined]
        raise OSError("GlobalMemoryStatusEx failed")
    return status.ullTotalPhys, status.ullAvailPhys


def disk_stamp(archive: Any, opened: Path | None = None) -> tuple[Any, ...] | None:
    """Return a stamp of the files an archive reads, None if it has no file.

    Covers the archive's file and external files it reads data from, like Super Mario
    Galaxy's Seqs/JaiSeq.arc and .aw files, by size and mtime. An archive inside a ROM or
    container is stamped by that file (opened) and its name inside. Hold the session's
    lock, or split the work with stamp_sources() and stamp_of().
    """
    return stamp_of(stamp_sources(archive, opened))


@dataclass(frozen=True)
class StampSources:
    """The inputs of disk_stamp(), captured under the session's lock."""
    path: Path
    inside: str | None
    stored: tuple[str, ...]
    where: Any
    archive: Any


def stamp_sources(archive: Any, opened: Path | None = None) -> StampSources | None:
    """Capture disk_stamp()'s inputs. Quick. Hold the session's lock.

    stamp_of() does the slow file lookups afterwards, outside the lock.
    """
    path = archive.path
    inside = archive.opened_from
    if path is None and inside is not None and opened is not None:
        return StampSources(Path(opened), inside.name, (), None, archive)
    if path is None or inside is not None:
        return None
    model = archive.model
    streams = {id(item.file) for item in model.sounds if isinstance(item, model_items.StreamSound)}
    stored = tuple(each.external_path for each in [*model.files, *model.wave_archives]
                   if each.is_external and not each.is_empty and id(each) not in streams)
    return StampSources(Path(path), None, stored, archive.external_files, archive)


def stamp_of(sources: StampSources | None) -> tuple[Any, ...] | None:
    """Compute disk_stamp() from stamp_sources()' result. Touches the disk."""
    if sources is None:
        return None
    if sources.inside is not None:
        return _file_stamp(sources.path), ("inside", sources.inside)
    found: list[Any] = [_file_stamp(sources.path)]
    holders: dict[str, Any] = {}
    for stored in sources.stored:
        where = sources.where.find(stored) or holder(sources.archive, stored, holders)
        found.append((stored, None if where is None else _file_stamp(Path(where))))
    return tuple(found)


def holder(archive: Any, stored: str, holders: dict[str, Path | None]) -> Path | None:
    """Return the container file holding a stored path, None if there's none.

    For example Seqs/JaiSeq.arc for Seqs/JaiSeq.arc/smg_jingle01.szs in Super Mario Galaxy.

    Args:
        holders: Lookup cache by folder path. Updated in place.
    """
    parts = stored.replace("\\", "/").split("/")[:-1]
    while parts:
        inside = "/".join(parts)
        if inside not in holders:
            holders[inside] = archive.external_files.find(inside)
        if holders[inside] is not None:
            return holders[inside]
        parts.pop()
    return None


def _file_stamp(path: Path) -> tuple[str, int, int] | None:
    try:
        info = path.stat()
    except OSError:
        return None
    return str(path), info.st_size, info.st_mtime_ns


@dataclass(frozen=True, slots=True)
class Answer:
    """A job's result.

    error is set when there's no value. lost means the pool stopped first, and the caller
    should compute it in the app's process instead.
    """
    value: Any = None
    error: str | None = None
    lost: bool = False


@dataclass(eq=False)
class _Job:
    priority: int
    kind: str
    # A batch's sound ids, or the job's arguments.
    payload: Any
    # The ask() key, None for a batch.
    key: Hashable | None = None
    thens: list[Callable[[Answer], None]] = field(default_factory=list)
    # Heap entries are skipped once sent or dropped.
    sent: bool = False
    dropped: bool = False


@dataclass(eq=False)
class _Process:
    process: Any
    connection: Any
    # The child's end of the pipe. Closed in the parent once the process starts.
    other: Any
    ready: bool = False
    # Jobs sent but not answered yet, in order.
    jobs: deque[_Job] = field(default_factory=deque)
    retiring: bool = False


class TimingPool:
    """Worker processes serving one archive (see the module).

    found(timed) gets each Finder batch timed via time(), as Timed tuples. failed(reason)
    is called once if the processes stop with work outstanding. ask() callers get an
    Answer. After close(), only outstanding ask() callers are called, with lost Answers.
    Callbacks run on the pool's collector thread.
    """

    def __init__(self, path: Path, stamp: tuple[Any, ...], found: Callable[[list[Timed]], None],
                 failed: Callable[[str], None], count: int | None = None, *, inside: str | None = None) -> None:
        context = multiprocessing.get_context("spawn")
        self._processes: list[_Process] = []
        for _ in range(count or worker_count()):
            mine, theirs = context.Pipe()
            process = context.Process(target=_serve, args=(str(path), stamp, theirs, inside), name="pysar-timing",
                                      daemon=True)
            self._processes.append(_Process(process, mine, theirs))
        self._found = found
        self._failed = failed
        # Heap of (priority, order, job). _asked maps ask() keys to unanswered jobs and
        # _waiting maps sound ids to their unsent batch.
        self._queue: list[tuple[int, int, _Job]] = []
        self._order = itertools.count()
        self._asked: dict[Hashable, _Job] = {}
        self._waiting: dict[int, _Job] = {}
        # Batches not timed yet, sent or not.
        self._batches = 0
        # Processes to keep once idle (shrink()).
        self._keep: int | None = None
        self._ready = False
        self._idle_since: float | None = None
        self._closed = False
        self._stopped: str | None = None
        self._lock = threading.Lock()
        self._collector = threading.Thread(target=self._collect, name="pysar-timing-results", daemon=True)

    @property
    def waiting(self) -> int:
        """Number of batches not timed yet."""
        with self._lock:
            return self._batches

    @property
    def ready(self) -> bool:
        """Whether a process has opened the archive."""
        with self._lock:
            return self._ready

    @property
    def alive(self) -> bool:
        """Whether the pool accepts work: not closed and not failed."""
        with self._lock:
            return not self._closed and self._stopped is None

    def start(self) -> None:
        for each in self._processes:
            each.process.start()
            # Close our copy of the child's end so recv() sees EOF when the child dies.
            each.other.close()
        self._collector.start()

    def time(self, sound_ids: Iterable[int], priority: int = REST) -> None:
        """Queue sounds for the Finder in batches of BATCH.

        Sounds already waiting at a lower priority move to this one.
        """
        with self._lock:
            if self._closed or self._stopped is not None:
                return
            ids = []
            for sound_id in dict.fromkeys(sound_ids):
                waiting = self._waiting.get(sound_id)
                if waiting is not None:
                    if waiting.priority <= priority:
                        continue
                    self._unwait(waiting, sound_id)
                ids.append(sound_id)
            for first in range(0, len(ids), BATCH):
                self._push(_Job(priority, FACTS, ids[first:first + BATCH]))
            self._dispatch()

    def ask(self, kind: str, payload: Any, then: Callable[[Answer], None], *, key: Hashable,
            priority: int = CLICK) -> bool:
        """Queue a job and call then(answer) on the pool's thread when it's done.

        Requests with the same key share one job. It runs at the most urgent priority
        asked for. Returns False if the pool no longer accepts work.
        """
        with self._lock:
            if self._closed or self._stopped is not None:
                return False
            job = self._asked.get(key)
            if job is not None:
                job.thens.append(then)
                if not job.sent and priority < job.priority:
                    job.priority = priority
                    heapq.heappush(self._queue, (priority, next(self._order), job))
                    self._dispatch()
                return True
            job = self._asked[key] = _Job(priority, kind, payload, key, [then])
            self._push(job)
            self._dispatch()
            return True

    def shrink(self, count: int) -> None:
        """Retire processes beyond count once they're idle."""
        with self._lock:
            self._keep = max(1, count)
            self._dispatch()

    def close(self) -> None:
        """Stop the processes, even mid-job. Outstanding ask() callers get lost Answers.

        Blocks for up to STOP_SECONDS + JOIN_SECONDS per process.
        """
        with self._lock:
            if self._closed:
                return
            self._closed = True
            lost = self._take_asked()
        for each in self._processes:
            try:
                each.connection.send(None)
            except (OSError, ValueError):
                pass
        _answer_all(lost, Answer(error="The archive's timing processes stopped", lost=True))
        # They only read the archive. Killing one mid-job is safe.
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

    def _push(self, job: _Job, *, first: bool = False) -> None:
        """Queue a job after others of its priority, or before them with first. Hold the lock."""
        if job.kind == FACTS:
            self._batches += 1
            for sound_id in job.payload:
                self._waiting[sound_id] = job
        order = next(self._order)
        heapq.heappush(self._queue, (job.priority, -order if first else order, job))

    def _unwait(self, job: _Job, sound_id: int) -> None:
        """Remove a sound from an unsent batch. Hold the lock."""
        del self._waiting[sound_id]
        job.payload.remove(sound_id)
        if not job.payload:
            job.dropped = True
            self._batches -= 1

    def _peek(self) -> _Job | None:
        while self._queue:
            priority, _, job = self._queue[0]
            if not job.sent and not job.dropped and priority == job.priority:
                return job
            heapq.heappop(self._queue)
        return None

    def _dispatch(self) -> None:
        """Send jobs to idle processes and retire surplus ones. Hold the lock.

        A job more urgent than PAGE can also go to a process busy with a Finder batch or KEYS.
        That job yields to it between two sounds.
        """
        working = [each for each in self._processes if each.ready and not each.retiring]
        for each in working:
            if not each.jobs and (job := self._peek()) is not None:
                self._send(each, job)
        job = self._peek()
        if job is not None and job.priority < PAGE:
            busy = [each for each in working if len(each.jobs) == 1 and each.jobs[0].kind in _YIELDING
                    and each.jobs[0].priority > job.priority]
            if busy:
                self._send(busy[0], job)
        if self._keep is not None and self._peek() is None:
            idle = [each for each in working if not each.jobs]
            for each in idle[:max(0, len(working) - self._keep)]:
                each.retiring = True
                try:
                    each.connection.send(None)
                except (OSError, ValueError):
                    pass

    def _send(self, process: _Process, job: _Job) -> None:
        self._idle_since = None
        job.sent = True
        if job.kind == FACTS:
            for sound_id in job.payload:
                self._waiting.pop(sound_id, None)
        process.jobs.append(job)
        try:
            process.connection.send((job.kind, job.payload))
        except (OSError, ValueError) as error:
            # The process is gone. The collector thread reports it.
            logger.debug("timing process didn't take a job: %s", error)

    def _take_asked(self) -> list[_Job]:
        asked = list(self._asked.values())
        self._asked.clear()
        self._queue.clear()
        self._waiting.clear()
        for each in self._processes:
            each.jobs.clear()
        return asked

    def _collect(self) -> None:
        """Collector thread: route results and detect dead processes."""
        while True:
            with self._lock:
                if self._closed or self._stopped is not None:
                    return
                now = time.monotonic()
                if not self._ready or self._asked or self._batches:
                    self._idle_since = None
                elif self._idle_since is None:
                    self._idle_since = now
                expired = self._idle_since is not None and now - self._idle_since >= IDLE_SECONDS
                if expired:
                    # Refuse new work under the lock. Callers can start a fresh pool.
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
        """Handle a process that exited. Returns whether the pool goes on.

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
                timed, left = value
                self._batches -= 1
                if left:
                    # It yielded to a more urgent job. Requeue the rest first in line.
                    self._push(_Job(job.priority, FACTS, list(left)), first=True)
            elif job.key is not None:
                self._asked.pop(job.key, None)
            self._dispatch()
        if kind == TIMED:
            try:
                self._found(timed)
            except Exception:
                logger.exception("found() callback of the timing pool failed")
        else:
            found, error = value
            _answer_all([job], Answer(found, error))

    def _fail(self, reason: str) -> None:
        with self._lock:
            if self._closed or self._stopped is not None:
                return
            self._stopped = reason
            lost = self._take_asked()
        logger.info("timing processes stopped: %s", reason)
        _answer_all(lost, Answer(error=reason, lost=True))
        try:
            self._failed(reason)
        except Exception:
            logger.exception("failed() callback of the timing pool failed")
        threading.Thread(target=self.close, name="pysar-timing-stop", daemon=True).start()


def _answer_all(jobs: list[_Job], answer: Answer) -> None:
    for job in jobs:
        for then in job.thens:
            try:
                then(answer)
            except Exception:
                logger.exception("timing answer callback failed")


# Everything below runs in the worker processes.

def _serve(path: str, stamp: tuple[Any, ...], connection: Any, inside: str | None = None) -> None:
    """Worker process entry point: open the archive and serve jobs until None arrives.

    Args:
        inside: The archive's name inside a ROM or container, None for a standalone file.
    """
    lower_priority()
    _follow_parent()
    try:
        import pysar_core
        opened = pysar_core.open(path)
        archive = opened
        if inside is not None:
            if isinstance(opened, pysar_core.Container):
                archive = opened.sound_archive(inside)
            elif not (isinstance(opened, pysar_core.Archive) and
                      opened.opened_from is not None and opened.opened_from.name == inside):
                raise LookupError(f"{path} has no sound archive named {inside!r}")
            # A ROM with a single archive opens as that Archive directly.
        archive.safe_mode = True
        if disk_stamp(archive, Path(path)) != stamp:
            connection.send((REFUSED, "The archive's files changed on the disk since it opened"))
            return
        sounds = archive.sounds
        count = len(sounds)
    except Exception:
        connection.send((REFUSED, traceback.format_exc(limit=4)))
        return
    connection.send((READY, None))
    while True:
        try:
            message = connection.recv()
        except (EOFError, OSError):
            return
        if message is None:
            return
        kind, payload = message
        if kind == FACTS:
            left = list(payload)
            timed: list[Timed] = []
            while left:
                timed.append(_facts_of(sounds, count, left.pop(0)))
                # Yield to a more urgent job.
                if left and connection.poll():
                    break
            connection.send((TIMED, (timed, left)))
            continue
        if kind == KEYS:
            connection.send((ANSWER, (_keys_of(archive, count, list(payload), connection), None)))
            continue
        try:
            answer: tuple[Any, str | None] = (_answer(sounds, count, kind, payload), None)
        except Exception as error:
            answer = (None, str(error) or type(error).__name__)
        try:
            connection.send((ANSWER, answer))
        except Exception as error:
            # Like a value that doesn't pickle.
            connection.send((ANSWER, (None, f"The answer can't be handed back: {error}")))


def _facts_of(sounds: Any, count: int, sound_id: int) -> Timed:
    """Work out a sequence sound's facts like the Finder does, plus its Duration if it got timed.

    Uses sound_facts.examine_sequence(), then sequence_facts() for sounds that need timing.
    """
    from pysar.ui.sequences import sequence_passes
    from pysar.ui.archives.sound_facts import Facts, examine_sequence, sequence_facts

    if not 0 <= sound_id < count:
        return sound_id, None, None
    sound = sounds[sound_id]
    try:
        found = examine_sequence(sound_id, sound)
        facts = found if isinstance(found, Facts) else sequence_facts(found)
    except Exception:
        logger.exception("couldn't work out sound %s", sound_id)
        facts = Facts()
    history = sound.archive.history
    duration = sequence_passes.known(history, history.state, sound.item)
    return sound_id, (facts.missing, facts.empty, facts.holds, facts.loops), duration


def _keys_of(archive: Any, count: int, left: list[int], connection: Any) -> tuple[dict[int, Any], list[int]]:
    """Read the keys sequence sounds play until a more urgent job arrives.

    Returns:
        The KeyUsage of each sound read, None for one that can't be read, and the ids left.
    """
    from pysar_core import PysarCoreError
    from pysar_core.model import SequenceSound, bank_usage

    model = archive.model
    found: dict[int, Any] = {}
    while left:
        sound_id = left.pop(0)
        sound = model.sounds[sound_id] if 0 <= sound_id < count else None
        try:
            found[sound_id] = bank_usage.sound_keys(model, sound) if isinstance(sound, SequenceSound) else None
        except (PysarCoreError, ValueError):
            found[sound_id] = None
        if left and connection.poll():
            break
    return found, left


def _answer(sounds: Any, count: int, kind: str, payload: Any) -> Any:
    """Run one non-batch job the same way the app's process would."""
    sound_id = payload[0]
    if not 0 <= sound_id < count:
        raise LookupError(f"no sound with id {sound_id} (archive has {count})")
    sound = sounds[sound_id]
    if kind == DURATION:
        from pysar.ui.playback.timing_jobs import duration
        return duration(sound, payload[1])
    if kind == TIMING:
        from pysar.ui.sequences.sequence_overview import own_overview
        return own_overview(sound, sound_id)
    if kind == VARIATIONS:
        from pysar.ui.playback.timing_jobs import searcher
        return searcher(sound)
    if kind == GAME_INFO:
        from pysar.ui.archives.archive_info import _game_info
        return _game_info(sound)
    raise ValueError(f"unknown job kind {kind!r}")



def lower_priority() -> None:
    """Lower this process's priority below the app's. Best effort."""
    try:
        if sys.platform == "win32":
            import ctypes
            kernel = ctypes.windll.kernel32  # type: ignore[attr-defined]
            kernel.SetPriorityClass(kernel.GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS)
        else:
            os.nice(NICENESS)
    except (OSError, AttributeError):
        pass


def _follow_parent() -> None:
    """Exit this process once the parent dies, like after a crash."""
    parent = multiprocessing.parent_process()
    if parent is None:
        return

    def watch() -> None:
        from multiprocessing.connection import wait
        wait([parent.sentinel])
        os._exit(0)

    threading.Thread(target=watch, name="pysar-timing-parent", daemon=True).start()
