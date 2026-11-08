"""Decide where sequences get simulated: a timing pool, or sliced in the app's process.

Each archive the Finder registers (archives/sound_finder.py, register()) gets a lazily
started TimingPool (timing_workers.py). A pool serves the archive as its files hold it,
its origin: the state it opened or was last saved in. pool_of() returns the pool only
while the archive is in that state. Callers fall back to in-process work while it's
edited. A pool that went stale after a save, or failed, starts anew. After MOST_FAILURES
none starts for that archive.

In-process simulation, for edited archives or low memory, competes for the GIL with the
feeder, page calls and the audio callback. So while a sound plays (playing()) it runs in
slices under sliced(): SLICE_SECONDS of work, then REST_SECONDS of sleep.
"""

import logging
import sys
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Hashable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any

from pysar_core.model import bank_usage
from pysar_core.model import items as model_items
from pysar_core.sounds.timing import Duration

from pysar.ui.sequences import sequence_passes
from pysar.ui.playback import timing_workers
from pysar.ui.archives.sessions import Session

logger = logging.getLogger(__name__)

# Work/rest split for sliced(): 25% duty cycle while a sound plays.
SLICE_SECONDS = 0.002
REST_SECONDS = 0.006
# The slicer reads the clock every CALLS trace events.
CALLS = 64
MOST_FAILURES = 2
# sys.setswitchinterval() value, down from Python's 5 ms. pysar_core's engine and page
# calls release the GIL often and wait up to the interval each time to get it back. With
# 5 ms a sound took ~0.25 s to start during a variations search.
SWITCH_SECONDS = 0.001


@dataclass(eq=False)
class _Entry:
    """An archive's pool and the Finder's callbacks for it."""
    session: Session
    found: Callable[[list[timing_workers.Timed]], None]
    failed: Callable[[str], None]
    pool: timing_workers.TimingPool | None = None
    # The archive state its files hold. The pool serves that state.
    origin: object = None
    # The origin's disk stamp, what it was made of and its sequence sounds by code stamp (code_pool())
    stamp: tuple[Any, ...] | None = None
    sources: timing_workers.StampSources | None = None
    codes: dict[bank_usage.CodeStamp, int] | None = None
    failures: int = 0
    # Held while a pool starts.
    starting: threading.Lock = field(default_factory=threading.Lock)


_entries: dict[str, _Entry] = {}
_lock = threading.Lock()


def register(session: Session, found: Callable[[list[timing_workers.Timed]], None],
             failed: Callable[[str], None]) -> None:
    """Register an opened archive for a timing pool, started lazily by pool_of().

    Args:
        found: Gets each batch the pool timed for the Finder.
        failed: Called when the pool stops without timing what it was handed.
    """
    with _lock:
        if session.id not in _entries:
            _entries[session.id] = _Entry(session, found, failed)
        pools = [entry.pool for entry in _entries.values() if entry.pool is not None] if len(_entries) > 1 else []
    # Each worker holds a copy of its archive. With several archives open each pool keeps
    # one process. Excess workers retire once their current job is done.
    for pool in pools:
        pool.shrink(1)


def pool_of(session: Session) -> timing_workers.TimingPool | None:
    """Return the pool serving the archive's current state, starting one if needed.

    Starting takes a few ms. Its processes are ready a few tenths of a second later and
    queue work meanwhile. A stale pool (after a save) or a failed one is replaced. Returns
    None while the archive is edited, after MOST_FAILURES, or when memory is short.
    """
    with _lock:
        entry = _entries.get(session.id)
    if entry is None:
        return None
    history = session.archive.history
    pool = entry.pool
    if pool is not None and pool.alive and history.state is entry.origin:
        return pool
    if entry.failures >= MOST_FAILURES or history.is_modified:
        # Edited: the pool becomes usable again after undoing back to the file's state.
        return None
    with entry.starting:
        pool = entry.pool
        if pool is not None and pool.alive and session.archive.history.state is entry.origin:
            return pool
        # The archive matches its files again (like after a save) but the pool is stale.
        with _lock:
            entry.pool = None
        if pool is not None:
            threading.Thread(target=pool.close, name="pysar-timing-stop", daemon=True).start()
        return _launch(entry)


def code_pool(session: Session) -> tuple[timing_workers.TimingPool, dict[bank_usage.CodeStamp, int]] | None:
    """Return a pool and its origin's sequence sounds by code stamp, also while the archive is edited.

    The pool's answers are for the origin. A sound of the archive's current state whose code stamp is among
    these plays the same code as that origin sound. A pool that stopped while the archive was edited starts
    again as long as the origin's files are unchanged on the disk.
    """
    pool = pool_of(session)
    with _lock:
        entry = _entries.get(session.id)
    if entry is None or entry.codes is None:
        return None
    if pool is None or entry.pool is not pool:
        with entry.starting:
            pool = entry.pool
            if pool is None or not pool.alive:
                pool = _relaunch(entry)
    return None if pool is None else (pool, entry.codes)


def origin_of(session: Session) -> object:
    """Return the archive state the pool serves, None without one."""
    with _lock:
        entry = _entries.get(session.id)
    return None if entry is None else entry.origin


def close(session_id: str, *, wait: bool = True) -> None:
    """Stop a closed archive's pool.

    Stopping can take seconds for a process in the middle of a job. Without wait it runs
    on a background thread.
    """
    with _lock:
        entry = _entries.pop(session_id, None)
        for key in [key for key in _overviews if key[0] == session_id]:
            del _overviews[key]
    if entry is not None and entry.pool is not None:
        if wait:
            entry.pool.close()
        else:
            threading.Thread(target=entry.pool.close, name="pysar-timing-stop", daemon=True).start()


def close_all() -> None:
    """Stop every pool, at app exit."""
    with _lock:
        entries = list(_entries.values())
        _entries.clear()
        _overviews.clear()
    for entry in entries:
        if entry.pool is not None:
            entry.pool.close()


def _launch(entry: _Entry) -> timing_workers.TimingPool | None:
    """Start a pool if the archive matches its files. Hold entry.starting."""
    session = entry.session
    count = timing_workers.worker_count()
    if count == 0:
        return None
    with _lock:
        if len(_entries) > 1:
            count = 1
    with session.lock:
        archive = session.archive
        state = archive.history.state
        modified = archive.history.is_modified
        sources = None if modified else timing_workers.stamp_sources(archive, session.path)
        codes = None if modified else _code_stamps(archive.model)
    # Stat the neighbouring files outside the lock. It's slow for archives with hundreds
    # of them, and a clicked sound waits for the lock.
    stamp = timing_workers.stamp_of(sources)
    if stamp is None:
        return None
    return _start(entry, count, state, stamp, sources, codes)


def _relaunch(entry: _Entry) -> timing_workers.TimingPool | None:
    """Start a pool for the origin of an edited archive if its files still match. Hold entry.starting."""
    if entry.failures >= MOST_FAILURES or entry.stamp is None or entry.sources is None:
        return None
    count = timing_workers.worker_count()
    if count == 0 or timing_workers.stamp_of(entry.sources) != entry.stamp:
        return None
    with _lock:
        if len(_entries) > 1:
            count = 1
    return _start(entry, count, entry.origin, entry.stamp, entry.sources, entry.codes)


def _start(entry: _Entry, count: int, state: object, stamp: tuple[Any, ...],
           sources: timing_workers.StampSources | None,
           codes: dict[bank_usage.CodeStamp, int] | None) -> timing_workers.TimingPool | None:
    """Start a pool serving state, whose files have the stamp. Hold entry.starting."""
    session = entry.session

    def failed(reason: str) -> None:
        with _lock:
            if entry.pool is pool:
                entry.failures += 1
        entry.failed(reason)

    try:
        pool = timing_workers.TimingPool(session.path, stamp, lambda timed: entry.found(timed), failed, count,
                                         inside=_inside(session))
        pool.start()
    except Exception:
        logger.exception("couldn't start timing processes for %s", session.title)
        with _lock:
            entry.failures += 1
        return None
    with _lock:
        closing = _entries.get(session.id) is not entry
        if not closing:
            entry.pool, entry.origin = pool, state
            entry.stamp, entry.sources, entry.codes = stamp, sources, codes
    if closing:
        # The archive closed meanwhile.
        pool.close()
        return None
    return pool


def _code_stamps(model: Any) -> dict[bank_usage.CodeStamp, int]:
    """Map the code stamps of the sequence sounds to their indexes. Quick. Hold the session's lock."""
    sounds = [(index, sound) for index, sound in enumerate(model.sounds) if isinstance(sound, model_items.SequenceSound)]
    stamps = bank_usage.code_stamps(model, [sound for _, sound in sounds])
    codes: dict[bank_usage.CodeStamp, int] = {}
    for (index, _), stamp in zip(sounds, stamps, strict=True):
        if stamp is not None:
            codes.setdefault(stamp, index)
    return codes


def _inside(session: Session) -> str | None:
    """Return the archive's name inside its ROM or container, None for a standalone file."""
    inside = session.archive.opened_from
    return None if inside is None or session.archive.path is not None else inside.name


# Overviews from time_sound() for the inspector: (session id, sound id) -> (state, overview).
_overviews: OrderedDict[tuple[str, int], tuple[object, dict[str, Any]]] = OrderedDict()
MAX_OVERVIEWS = 32


def time_sound(session: Session, sound_id: int, then: Callable[[timing_workers.Answer], None],
               priority: int = timing_workers.CLICK) -> bool:
    """Have the pool time a sequence's own way and build its overview in one pass.

    then(answer) runs on the pool's thread with answer.value as (Duration, overview). By
    then the Duration is in sequence_passes and the overview in overview_of(). Repeated
    requests share one job. Returns False without a pool or for a non-sequence sound.
    """
    pool = pool_of(session)
    if pool is None:
        return False
    with session.lock:
        archive = session.archive
        history, state = archive.history, archive.history.state
        try:
            item = session.sound(sound_id).item
        except LookupError:
            return False
        if not isinstance(item, model_items.SequenceSound) or state is not origin_of(session):
            return False

    def timed(answer: timing_workers.Answer) -> None:
        if answer.error is None and isinstance(answer.value, tuple):
            duration, overview = answer.value
            if isinstance(duration, Duration):
                sequence_passes.remember(history, state, item, duration)
            if isinstance(overview, dict):
                with _lock:
                    _overviews[session.id, sound_id] = (state, overview)
                    _overviews.move_to_end((session.id, sound_id))
                    while len(_overviews) > MAX_OVERVIEWS:
                        _overviews.popitem(last=False)
        then(answer)

    return pool.ask(timing_workers.TIMING, (sound_id,), timed, key=(timing_workers.TIMING, sound_id),
                    priority=priority)


def overview_of(session: Session, sound_id: int) -> dict[str, Any] | None:
    """Return the time_sound() overview for the archive's current state, if any."""
    state = session.archive.history.state
    with _lock:
        found = _overviews.get((session.id, sound_id))
    return found[1] if found is not None and found[0] is state else None


def wait_for(session: Session, kind: str, payload: tuple[Any, ...], seconds: float,
             priority: int = timing_workers.SELECTED) -> Any:
    """Run a pool job and wait up to seconds for its value.

    Returns None without a pool, on timeout, on error, or if the pool stopped.
    """
    done = threading.Event()
    answers: list[timing_workers.Answer] = []

    def answered(answer: timing_workers.Answer) -> None:
        answers.append(answer)
        done.set()

    if not ask(session, kind, payload, answered, priority, (kind, *payload)):
        return None
    if not done.wait(seconds):
        return None
    answer = answers[0]
    return None if answer.error is not None or answer.lost else answer.value


def ask(session: Session, kind: str, payload: tuple[Any, ...], then: Callable[[timing_workers.Answer], None],
        priority: int, key: Hashable) -> bool:
    """Queue a pool job like timing_workers.DURATION or VARIATIONS. False without a pool."""
    pool = pool_of(session)
    return pool is not None and pool.ask(kind, payload, then, key=key, priority=priority)


_playing = threading.Event()


def playing(on: bool) -> None:
    """Tell sliced() whether a sound is playing or starting."""
    if on:
        _playing.set()
    else:
        _playing.clear()


def switch_quickly() -> None:
    """Lower the interpreter's switch interval to SWITCH_SECONDS. Never raises it."""
    sys.setswitchinterval(min(sys.getswitchinterval(), SWITCH_SECONDS))


def rest() -> None:
    """Sleep REST_SECONDS if a sound plays.

    For in-process loops that yield on their own every SLICE_SECONDS instead of using
    sliced(), like the inspector overview (sequences/sequence_overview.py).
    """
    if _playing.is_set():
        time.sleep(REST_SECONDS)


class _Slicer:
    """sys.settrace() hook that sleeps REST_SECONDS after every SLICE_SECONDS while a sound plays."""

    __slots__ = ("calls", "until")

    def __init__(self) -> None:
        self.calls = 0
        self.until = 0.0

    def __call__(self, frame: Any, event: str, arg: Any) -> None:
        self.calls += 1
        if self.calls % CALLS:
            return None
        if not _playing.is_set():
            self.until = 0.0
            return None
        now = time.monotonic()
        if not self.until:
            self.until = now + SLICE_SECONDS
        elif now >= self.until:
            time.sleep(REST_SECONDS)
            self.until = time.monotonic() + SLICE_SECONDS
        return None


@contextmanager
def sliced() -> Iterator[None]:
    """Run the block in slices while a sound plays (see the module).

    Installs a trace function for the current thread. That roughly doubles the block's
    run time. That's fine for background work. Prefer a pool where one is available.
    """
    before = sys.gettrace()
    sys.settrace(_Slicer())
    try:
        yield
    finally:
        sys.settrace(before)
