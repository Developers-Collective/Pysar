import heapq
import logging
import threading
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field

from pysar.ui.playback import timing_workers
from pysar.ui.sessions.sessions import Session
from pysar.ui.sounds.sound_states import Shown

logger = logging.getLogger(__name__)


@dataclass(eq=False)
class Pending:
    """Queued sound analysis for one archive, with visible sounds first."""

    session: Session
    urgent: list[int] = field(default_factory=list)
    rest: set[int] = field(default_factory=set)
    incomplete: bool = False
    told: float = 0.0

    # Offscreen analysis waits until this monotonic time after an edit.
    quiet_until: float = 0.0

    # Heap of rest IDs, lowest first. Skip IDs already removed from rest.
    # Searching the set for each batch's lowest ID held the GIL for several
    # milliseconds in archives with tens of thousands of sounds.
    order: list[int] = field(default_factory=list)

    def add_rest(self, ids: set[int]) -> None:
        new = ids - self.rest
        self.rest |= new
        if len(new) > len(self.order):
            self.order = list(self.rest)
            heapq.heapify(self.order)
        else:
            for sound_id in new:
                heapq.heappush(self.order, sound_id)

    def take_rest(self, count: int) -> list[int]:
        """Remove and return up to count of the lowest sound IDs in rest."""
        ids: list[int] = []
        while self.order and len(ids) < count:
            sound_id = heapq.heappop(self.order)
            if sound_id in self.rest:
                self.rest.discard(sound_id)
                ids.append(sound_id)

        return ids


@dataclass(eq=False)
class Flight:
    """Sequence analysis requests currently assigned to timing processes.

    Each sound ID maps to the requested archive state, its previous display
    state and whether it is visible on the page.
    """

    pool: timing_workers.TimingPool
    sounds: dict[int, tuple[object, Shown, bool]] = field(default_factory=dict)


class Landings:
    """Queue completed timing results for storage on a dedicated thread.

    Storing a result may wait for a session lock. Keep that wait off the timing
    pool's thread so it can continue responding to playback requests.

    Args:
        take: Stores one batch of results. It runs on the landing thread.
    """

    def __init__(self, take: Callable[[Session, list[timing_workers.Timed]], None]) -> None:
        self._take = take
        self._waiting: deque[tuple[Session, list[timing_workers.Timed]]] = deque()
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._thread: threading.Thread | None = None

    def add(self, session: Session, timed: list[timing_workers.Timed]) -> None:
        """Queue timing results, and start the landing thread if needed."""
        with self._lock:
            self._waiting.append((session, timed))
            if self._thread is None:
                self._thread = threading.Thread(target=self._run, name="pysar-timing-landings", daemon=True)
                self._thread.start()
            self._wake.notify()

    def __len__(self) -> int:
        """Return the number of queued result batches."""
        with self._lock:
            return len(self._waiting)

    def drop(self, session_id: str) -> None:
        """Discard queued results for a closed or unloaded archive."""
        with self._lock:
            self._waiting = deque(each for each in self._waiting if each[0].id != session_id)

    def _run(self) -> None:
        while True:
            with self._lock:
                while not self._waiting:
                    self._wake.wait()
                session, timed = self._waiting.popleft()

            try:
                self._take(session, timed)
            except Exception:
                logger.exception("taking the timing results for %s failed", session.title)

            del session, timed
