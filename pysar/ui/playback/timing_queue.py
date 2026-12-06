import heapq
import itertools
import logging
from collections.abc import Callable, Hashable, Iterable
from dataclasses import dataclass, field
from typing import Any

from pysar.ui.playback.timing_process import FACTS

logger = logging.getLogger(__name__)

# Sounds per Finder batch.
BATCH = 16


@dataclass(frozen=True, slots=True)
class Answer:
    """The result of a timing job, including failure or cancellation.

    error describes a failed job. lost means the pool stopped before answering
    and the caller should compute the result in the app's process instead.
    """

    value: Any = None
    error: str | None = None
    lost: bool = False


@dataclass(eq=False)
class Job:
    """A timing request tracked from queuing until a process answers.

    Finder batches carry sound IDs in payload. Other jobs carry arguments for
    their job kind and share a result with every callback registered in thens.
    """

    priority: int
    kind: str
    payload: Any

    # The ask() key, None for a batch.
    key: Hashable | None = None
    thens: list[Callable[[Answer], None]] = field(default_factory=list)

    # Heap entries are skipped once sent or dropped.
    sent: bool = False
    dropped: bool = False


class JobQueue:
    """Pending timing jobs and requests awaiting a worker's answer.

    peek() returns the most urgent job. Jobs of the same priority come in the
    order they were queued. Lower priority numbers run first. asked maps
    request keys to unanswered jobs. batches counts all unfinished Finder
    batches, including those already sent. Hold the pool's lock for every call.
    """

    def __init__(self) -> None:
        self._heap: list[tuple[int, int, Job]] = []
        self._order = itertools.count()
        self.asked: dict[Hashable, Job] = {}

        # A sound can move to a higher-priority batch until its job is sent.
        self._waiting: dict[int, Job] = {}
        self.batches = 0

    def time(self, sound_ids: Iterable[int], priority: int) -> None:
        """Queue sounds for the Finder in batches of up to BATCH sound IDs.

        Sounds already waiting at a lower priority move to this one.
        """
        ids = []
        for sound_id in dict.fromkeys(sound_ids):
            waiting = self._waiting.get(sound_id)
            if waiting is not None:
                if waiting.priority <= priority:
                    continue

                self._unwait(waiting, sound_id)
            ids.append(sound_id)

        for first in range(0, len(ids), BATCH):
            batch = ids[first : first + BATCH]
            self.push(Job(priority, FACTS, batch))

    def ask(self, kind: str, payload: Any, then: Callable[[Answer], None], key: Hashable, priority: int) -> bool:
        """Queue a request or share an existing request with the same key.

        then receives the job's answer. Until sent to a worker, a shared job
        takes the most urgent priority requested by any of its callers.

        Returns:
            Whether the pool needs to dispatch or reprioritize a pending job.
        """
        job = self.asked.get(key)
        if job is None:
            job = Job(priority, kind, payload, key, [then])
            self.asked[key] = job
            self.push(job)
            return True

        job.thens.append(then)
        if job.sent or priority >= job.priority:
            return False

        job.priority = priority
        order = next(self._order)
        heapq.heappush(self._heap, (priority, order, job))
        return True

    def push(self, job: Job, *, first: bool = False) -> None:
        """Queue a job after the others of its priority.

        Pass first to queue it before them instead.
        """
        if job.kind == FACTS:
            self.batches += 1
            for sound_id in job.payload:
                self._waiting[sound_id] = job

        order = next(self._order)
        if first:
            order = -order

        heapq.heappush(self._heap, (job.priority, order, job))

    def peek(self) -> Job | None:
        """Return the next pending job, or None when none remain."""
        while self._heap:
            priority, _, job = self._heap[0]
            if not job.sent and not job.dropped and priority == job.priority:
                return job

            heapq.heappop(self._heap)

        return None

    def sent(self, job: Job) -> None:
        """Mark a job as handed to a process."""
        job.sent = True
        if job.kind == FACTS:
            for sound_id in job.payload:
                self._waiting.pop(sound_id, None)

    def timed(self, job: Job, left: list[int]) -> None:
        """Mark a batch as complete and requeue its unfinished sounds.

        A process leaves sounds when it yields to a more urgent job. Queue
        those sounds ahead of other jobs with the batch's original priority.
        """
        self.batches -= 1
        if left:
            remaining = list(left)
            self.push(Job(job.priority, FACTS, remaining), first=True)

    def answered(self, job: Job) -> None:
        """Forget an asked job once a process answered it."""
        if job.key is not None:
            self.asked.pop(job.key, None)

    def take_asked(self) -> list[Job]:
        """Empty the queue and return the asked jobs that weren't answered."""
        asked = list(self.asked.values())
        self.asked.clear()
        self._heap.clear()
        self._waiting.clear()
        return asked

    def _unwait(self, job: Job, sound_id: int) -> None:
        """Remove a sound from an unsent batch."""
        del self._waiting[sound_id]
        job.payload.remove(sound_id)
        if not job.payload:
            job.dropped = True
            self.batches -= 1


def answer_all(jobs: list[Job], answer: Answer) -> None:
    """Call every callback of the jobs with the same answer.

    A callback that raises is logged. The others still run.
    """
    for job in jobs:
        for then in job.thens:
            try:
                then(answer)
            except Exception:
                logger.exception("timing answer callback failed")
