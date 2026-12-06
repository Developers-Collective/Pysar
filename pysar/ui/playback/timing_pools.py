import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from pysar_core.model import bank_usage
from pysar_core.model import items as model_items

from pysar.ui.playback import timing_workers
from pysar.ui.sessions import shared_files
from pysar.ui.sessions.sessions import Session

logger = logging.getLogger(__name__)

MOST_FAILURES = 2


@dataclass(eq=False)
class _Entry:
    """A session's timing pool and the saved archive state it serves.

    origin identifies the saved state. stamp and sources detect later changes
    to its files. codes maps each code stamp to a sequence sound in that state
    so unchanged sequences can still use the pool after edits.

    A settled entry keeps one process once the Finder finishes its scan.
    """

    session: Session
    found: Callable[[list[timing_workers.Timed]], None]
    failed: Callable[[str], None]
    pool: timing_workers.TimingPool | None = None
    origin: object = None
    stamp: tuple[Any, ...] | None = None
    sources: timing_workers.StampSources | None = None
    codes: dict[bank_usage.CodeStamp, int] | None = None
    failures: int = 0
    settled: bool = False

    # Held while a pool starts.
    starting: threading.Lock = field(default_factory=threading.Lock)


_entries: dict[str, _Entry] = {}
_lock = threading.Lock()


def register(
    session: Session,
    found: Callable[[list[timing_workers.Timed]], None],
    failed: Callable[[str], None],
) -> None:
    """Register an opened archive for a timing pool.

    Registration does not start workers. The first call to pool_of() starts
    them when the archive is eligible for background timing.

    Args:
        found: Receive each completed Finder batch.
        failed: Receive the reason if a worker fails or refuses the archive.
    """
    with _lock:
        if session.id not in _entries:
            _entries[session.id] = _Entry(session, found, failed)

        pools = []
        if len(_entries) > 1:
            pools = [entry.pool for entry in _entries.values() if entry.pool is not None]

    # Each worker owns an archive model. Limit each pool to one process when
    # several archives are open. Retire excess workers after their current job.
    for pool in pools:
        pool.shrink(1)


def pool_of(session: Session) -> timing_workers.TimingPool | None:
    """Return the pool that serves the archive's current state.

    Start or replace the pool when necessary. Worker processes initialize in
    the background and accept queued work while opening the archive.

    Return None for an unregistered or modified archive. A pool also remains
    unavailable after MOST_FAILURES failures or when memory is short.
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
        # Undoing edits back to the saved state makes the pool usable again.
        return None

    with entry.starting:
        pool = entry.pool
        if pool is not None and pool.alive and session.archive.history.state is entry.origin:
            return pool

        # The archive now matches its files but the pool holds an older state.
        with _lock:
            entry.pool = None
        if pool is not None:
            threading.Thread(target=pool.close, name="pysar-timing-stop", daemon=True).start()

        return _launch(entry)


def serving_codes(
    session: Session, pool: timing_workers.TimingPool | None
) -> tuple[timing_workers.TimingPool, dict[bank_usage.CodeStamp, int]] | None:
    """Return a pool for the saved archive and its sounds by code stamp.

    Pass the pool that serves the archive's current state, or None when the
    archive is edited. A stopped pool can restart if its original files have
    not changed on disk. Return None if no suitable pool can be started or no
    code stamps have been recorded.
    """
    with _lock:
        entry = _entries.get(session.id)
    if entry is None or entry.codes is None:
        return None

    if pool is None or entry.pool is not pool:
        with entry.starting:
            pool = entry.pool
            if pool is None or not pool.alive:
                pool = _relaunch(entry)

    if pool is None:
        return None

    return pool, entry.codes


def settle(session: Session) -> None:
    """Tell the archive's pool that the Finder is done with the archive.

    The pool retains one process. Replacement pools for this session also
    start with one process.
    """
    with _lock:
        entry = _entries.get(session.id)
        if entry is None:
            return

        entry.settled = True
        pool = entry.pool
    if pool is not None:
        pool.settle()


def origin_of(session: Session) -> object:
    """Return the saved state last served by a pool, or None before startup."""
    with _lock:
        entry = _entries.get(session.id)

    return None if entry is None else entry.origin


def close(session_id: str, *, wait: bool = True) -> None:
    """Remove a session's timing pool and stop its worker processes.

    Stopping can take seconds for a process in the middle of a job. Without wait
    it runs on a background thread.
    """
    with _lock:
        entry = _entries.pop(session_id, None)
    if entry is None or entry.pool is None:
        return

    if wait:
        entry.pool.close()
    else:
        threading.Thread(target=entry.pool.close, name="pysar-timing-stop", daemon=True).start()


def close_all() -> None:
    """Stop every pool and wait for its worker processes to exit."""
    with _lock:
        entries = list(_entries.values())
        _entries.clear()

    for entry in entries:
        if entry.pool is not None:
            entry.pool.close()


def _launch(entry: _Entry) -> timing_workers.TimingPool | None:
    """Start a pool if the archive matches its files. Hold entry.starting."""
    session = entry.session
    shared = shared_files.shared_of(session.archive)
    count = timing_workers.worker_count(shared is not None)
    if count == 0:
        return None

    with _lock:
        if len(_entries) > 1:
            count = 1

    with session.lock:
        archive = session.archive
        state = archive.history.state
        sources = None
        codes = None
        if not archive.history.is_modified:
            sources = timing_workers.stamp_sources(archive, session.path)
            codes = _code_stamps(archive.model)

    # Stat the neighbouring files outside the lock. It's slow for archives with
    # hundreds of them, and a clicked sound waits for the lock.
    stamp = timing_workers.stamp_of(sources)
    if stamp is None:
        return None

    return _start(entry, count, state, stamp, sources, codes)


def _relaunch(entry: _Entry) -> timing_workers.TimingPool | None:
    """Start a pool for the saved state of an edited archive.

    Return None if the saved state's files changed on disk. Hold entry.starting.
    """
    if entry.failures >= MOST_FAILURES or entry.stamp is None or entry.sources is None:
        return None

    shared = shared_files.shared_of(entry.session.archive)
    count = timing_workers.worker_count(shared is not None)
    if count == 0 or timing_workers.stamp_of(entry.sources) != entry.stamp:
        return None

    with _lock:
        if len(_entries) > 1:
            count = 1

    return _start(entry, count, entry.origin, entry.stamp, entry.sources, entry.codes)


def _start(
    entry: _Entry,
    count: int,
    state: object,
    stamp: tuple[Any, ...],
    sources: timing_workers.StampSources | None,
    codes: dict[bank_usage.CodeStamp, int] | None,
) -> timing_workers.TimingPool | None:
    """Start and register a pool for a saved archive state and disk stamp.

    Hold entry.starting.
    """
    session = entry.session

    def failed(reason: str) -> None:
        with _lock:
            if entry.pool is pool:
                entry.failures += 1

        entry.failed(reason)

    try:
        inside = _inside(session)
        shared = _shared_block(session, state, stamp)
        pool = timing_workers.TimingPool(
            session.path,
            stamp,
            lambda timed: entry.found(timed),
            failed,
            count,
            inside=inside,
            shared=shared,
            settled=entry.settled,
        )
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
        pool.close()
        return None

    return pool


def _shared_block(session: Session, state: object, stamp: tuple[Any, ...]) -> tuple[str, int] | None:
    """Return the shared memory block the archive opened from, as (name, size).

    The block contains the file's bytes from when the archive was opened.
    Return None if the requested state or file metadata no longer matches
    that snapshot. Workers must then read the file themselves.
    """
    shared = shared_files.shared_of(session.archive)
    if shared is None or shared.state is not state or stamp[0] != shared.stamp:
        return None

    return shared.name, shared.size


def _code_stamps(model: Any) -> dict[bank_usage.CodeStamp, int]:
    """Map each sequence code stamp to one sound index using that code.

    Hold the session's lock.
    """
    sounds = [
        (index, sound) for index, sound in enumerate(model.sounds) if isinstance(sound, model_items.SequenceSound)
    ]
    sequences = [sound for _, sound in sounds]
    stamps = bank_usage.code_stamps(model, sequences)
    codes: dict[bank_usage.CodeStamp, int] = {}
    for (index, _), stamp in zip(sounds, stamps, strict=True):
        if stamp is not None:
            codes.setdefault(stamp, index)

    return codes


def _inside(session: Session) -> str | None:
    """Return the archive's name inside a container, or None if standalone."""
    inside = session.archive.opened_from
    if inside is None or session.archive.path is not None:
        return None

    return inside.name
