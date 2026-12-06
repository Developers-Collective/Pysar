import logging
import threading
import time
from collections import OrderedDict, deque
from collections.abc import Callable, Collection, Hashable
from functools import partial
from typing import Any

from pysar_core import PysarCoreError, SequenceSound, Variation
from pysar_core.sounds.timing import Duration

from pysar.ui.playback import simulations
from pysar.ui.sequences import sequence_passes
from pysar.ui.sessions.sessions import Session, SessionError

logger = logging.getLogger(__name__)

# Cache size per Facts.
MAX_FACTS = 512

# Facts starts no job while a sound starts. They'd compete for the GIL. go_on()
# usually ends the pause after a few ms. This is the upper bound.
QUIET_SECONDS = 0.25


class Facts:
    """A worker thread that computes per-sound facts and caches them.

    The cache keeps facts per archive state, including results supplied by
    timing processes. The session lock protects sound lookup. Computation
    reads the archive outside the lock and retries if an edit changes it.

    Jobs wait while a sound starts. During playback they run in slices so the
    audio callback gets the GIL.
    """

    def __init__(self, name: str) -> None:
        self._name = name

        # Maps (kind, session id, sound id, way) to (archive state, value).
        self._known: OrderedDict[tuple[str, str, int, Hashable], tuple[object, Any]] = OrderedDict()

        # Queued jobs as (session, key, compute, callbacks).
        self._jobs: deque[
            tuple[Session, tuple[str, str, int, Hashable], Callable[[Any], Any], list[Callable[[Any], None]]]
        ] = deque()
        self._lock = threading.Lock()

        self._wake = threading.Condition(self._lock)
        self._thread: threading.Thread | None = None
        self._quiet_until = 0.0

    def keep_quiet(self, seconds: float = QUIET_SECONDS) -> None:
        """Start no new job until go_on(), or for seconds at most."""
        with self._lock:
            self._quiet_until = max(self._quiet_until, time.monotonic() + seconds)

    def go_on(self) -> None:
        """End a keep_quiet() pause."""
        with self._lock:
            self._quiet_until = 0.0
            self._wake.notify_all()

    def _quiet_for(self) -> float:
        """Return seconds left in the pause with self._lock held."""
        return self._quiet_until - time.monotonic()

    def known(self, session: Session, key: tuple[str, str, int, Hashable], default: Any = None) -> Any:
        state = session.archive.history.state
        with self._lock:
            found = self._known.get(key)
            if found is None or found[0] is not state:
                return default

            self._known.move_to_end(key)
            return found[1]

    def remember(self, key: tuple[str, str, int, Hashable], state: object, value: Any) -> None:
        """Cache a value computed elsewhere for an archive state."""
        with self._lock:
            self._known[key] = (state, value)
            self._known.move_to_end(key)
            while len(self._known) > MAX_FACTS:
                self._known.popitem(last=False)

    def later(
        self,
        session: Session,
        key: tuple[str, str, int, Hashable],
        compute: Callable[[Any], Any],
        then: Callable[[Any], None],
        *,
        first: bool = False,
    ) -> None:
        """Calculate a sound's value on the worker thread and report the result.

        Requests already queued with the same key share one computation. Each
        callback receives the result on the worker thread, or None if the
        session closes or computation fails. A queued request cancelled by
        forget() receives None on the thread calling forget().

        Args:
            compute: Called with the sound identified by key.
            then: Receives the computed value when the request finishes.
            first: Place a new request before the other queued requests.
        """
        with self._lock:
            for job in self._jobs:
                if job[1] == key:
                    job[3].append(then)
                    return

            job = (session, key, compute, [then])
            if first:
                self._jobs.appendleft(job)
            else:
                self._jobs.append(job)
            if self._thread is None:
                self._thread = threading.Thread(target=self._work, name=self._name, daemon=True)
                self._thread.start()
            self._wake.notify()

    def now(self, session: Session, key: tuple[str, str, int, Hashable], compute: Callable[[Any], Any]) -> Any:
        """Return a cached value or calculate it on the calling thread.

        Use this only for computations that finish quickly. Return None if the
        session is closed or pysar_core cannot calculate the value. Other
        exceptions propagate to the caller.
        """
        missing = object()
        value = self.known(session, key, missing)
        if value is not missing:
            return value

        try:
            return self._work_out(session, key, compute)
        except (SessionError, PysarCoreError):
            return None

    def forget(self, session_id: str, sound_ids: Collection[int] | None = None) -> None:
        """Drop cached values and queued jobs for an archive.

        Pass sound_ids to restrict removal to selected sounds. Cancelled job
        callbacks receive None.
        """
        with self._lock:
            for key in list(self._known):
                if key[1] == session_id and (sound_ids is None or key[2] in sound_ids):
                    del self._known[key]
            cancelled, pending = [], deque()
            for job in self._jobs:
                if job[1][1] == session_id and (sound_ids is None or job[1][2] in sound_ids):
                    cancelled.append(job)
                else:
                    pending.append(job)
            self._jobs = pending
        for _, key, _, thens in cancelled:
            for then in thens:
                try:
                    then(None)
                except Exception:
                    logger.exception("cancelling %s failed", key)

    def _work(self) -> None:
        while True:
            with self._lock:
                # Pause while a sound starts. go_on() wakes the thread.
                while True:
                    if not self._jobs:
                        self._wake.wait()
                        continue

                    wait = self._quiet_for()
                    if wait <= 0:
                        break

                    self._wake.wait(wait)
                self._quiet_until = 0.0
                session, key, compute, thens = self._jobs.popleft()
            try:
                missing = object()
                value = self.known(session, key, missing)
                if value is missing:
                    with simulations.sliced():
                        value = self._work_out(session, key, compute)
            except SessionError:
                value = None
            except Exception:
                logger.exception("working out %s failed", key)
                value = None
            for then in thens:
                try:
                    then(value)
                except Exception:
                    logger.exception("callback for %s failed", key)

            # Release references before the worker waits for another job.
            thens.clear()
            then = None
            del session, compute, thens, value

    def _work_out(self, session: Session, key: tuple[str, str, int, Hashable], compute: Callable[[Any], Any]) -> Any:
        # Limit retries when concurrent edits invalidate the analysis.
        for _ in range(3):
            with session.lock:
                state = session.archive.history.state
                sound = session.sound(key[2])
            try:
                value = compute(sound)
            except Exception:
                # Reading while an edit changes the archive can fail.
                if session.archive.history.state is state:
                    raise

                continue

            with session.lock:
                if session.archive.history.state is not state:
                    continue

            self.remember(key, state, value)
            return value

        raise PysarCoreError(f"archive kept changing while working out {key}")


def timer(variation: Variation | None) -> Callable[[Any], Duration | None]:
    """Return a Facts compute function that times a sound.

    The function returns None when the sound can't play.
    """
    return partial(_timed, variation=variation)


def _timed(sound: Any, variation: Variation | None) -> Duration | None:
    try:
        return duration(sound, variation)
    except PysarCoreError:
        return None


def duration(sound: Any, variation: Variation | None) -> Duration:
    """Time a sound in a variation without rendering it.

    Args:
        variation: None for default playback. The resulting sequence pass is
            cached so the sound list and Details overview can share it.
    """
    if variation is None:
        if isinstance(sound, SequenceSound):
            return sequence_passes.duration(sound, keep=True)

        return sound.duration()

    return sound.duration(variation=variation)


def searcher(sound: Any) -> list[Variation]:
    """Find a sequence sound's variations, excluding default playback.

    The page reserves Variation 1 for default playback. Return [] if the
    search fails.
    """
    try:
        return [variation for variation in sound.variations() if _differs(variation)]
    except PysarCoreError:
        return []


def _differs(variation: Variation) -> bool:
    """Return whether a variation changes how the game starts the sound.

    Check variables and random draws along with game-side ports, muted tracks
    and layers. getattr() handles core versions without those game-side fields.
    """
    game = getattr(variation, "ports", None) or getattr(variation, "muted", None) is not None
    return bool(variation.variables or variation.choices or game or getattr(variation, "layers", None) is not None)
