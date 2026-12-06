import logging
import sys
import threading
import time
from collections.abc import Callable, Hashable, Iterator
from contextlib import contextmanager
from typing import Any

from pysar_core.model import bank_usage
from pysar_core.model import items as model_items
from pysar_core.sounds.timing import Duration

from pysar.ui.playback import timing_pools, timing_workers
from pysar.ui.playback.timing_pools import (
    MOST_FAILURES,
    _shared_block,
    close,
    close_all,
    origin_of,
    pool_of,
    register,
    settle,
)
from pysar.ui.sequences import sequence_passes
from pysar.ui.sessions.sessions import Session

__all__ = [
    "MOST_FAILURES",
    "_shared_block",
    "close",
    "close_all",
    "origin_of",
    "pool_of",
    "register",
    "settle",
]

logger = logging.getLogger(__name__)

# Work/rest split for sliced(): 25% duty cycle while a sound plays.
SLICE_SECONDS = 0.002
REST_SECONDS = 0.006

# The slicer reads the clock every CALLS trace events.
CALLS = 64

# Reduce Python's GIL switch interval from 5 ms. The engine and bridge release
# it often and can wait a full interval to resume. At 5 ms a variations search
# delayed sound startup by roughly 250 ms.
SWITCH_SECONDS = 0.001

# Windows' timer period in ms while background work runs. Its default of
# 15.6 ms also times a thread's wait for the GIL. Page calls and the audio
# callback waited at least 15 ms for each turn while another thread ran
# Python, regardless of the switch interval. Even background work at a 25%
# duty cycle made the callback underrun.
FINE_TIMER_MS = 1


def code_pool(session: Session) -> tuple[timing_workers.TimingPool, dict[bank_usage.CodeStamp, int]] | None:
    """Return a pool for the saved archive and its sounds by code stamp.

    The pool can serve unchanged sequence code while the archive is edited.
    Match a current sound's code stamp to the returned map to find its sound
    ID in the saved archive. Return None if no suitable pool is available.
    """
    pool = pool_of(session)
    return timing_pools.serving_codes(session, pool)


def time_sound(
    session: Session,
    sound_id: int,
    then: Callable[[timing_workers.Answer], None],
    priority: int = timing_workers.CLICK,
) -> bool:
    """Request a sequence's default duration and overview in one worker pass.

    Cache successful results before calling then with an Answer containing
    (Duration, overview). Repeated requests share one job. Return False if no
    pool serves the current state or the sound is not a sequence.
    """
    pool = pool_of(session)
    if pool is None:
        return False

    with session.lock:
        archive = session.archive
        history = archive.history
        state = history.state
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
                sequence_passes.remember_overview(history, state, sound_id, overview)

        then(answer)

    key = (timing_workers.TIMING, sound_id)
    return pool.ask(timing_workers.TIMING, (sound_id,), timed, key=key, priority=priority)


def overview_of(session: Session, sound_id: int) -> dict[str, Any] | None:
    """Return a cached sequence overview for the archive's current state.

    Return None if no overview has been computed or loaded from the disk
    cache. This call does not start a simulation.
    """
    history = session.archive.history
    return sequence_passes.overview(history, history.state, sound_id)


def wait_for(
    session: Session,
    kind: str,
    payload: tuple[Any, ...],
    seconds: float,
    priority: int = timing_workers.SELECTED,
) -> Any:
    """Run a pool job and wait up to seconds for its value.

    Return None if no pool can answer, the job fails or the wait times out.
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
    if answer.error is not None or answer.lost:
        return None

    return answer.value


def ask(
    session: Session,
    kind: str,
    payload: tuple[Any, ...],
    then: Callable[[timing_workers.Answer], None],
    priority: int,
    key: Hashable,
) -> bool:
    """Queue a timing job and pass its Answer to then when it finishes.

    Requests with the same key share one job. Return False if no pool serves
    the archive's current state or the pool has stopped accepting work.
    """
    pool = pool_of(session)
    if pool is None:
        return False

    return pool.ask(kind, payload, then, key=key, priority=priority)


_playing = threading.Event()

# Slicers waiting for playback to start, keyed by thread identifier. These
# threads run without tracing until audio needs priority.
_untraced: "dict[int, _Slicer]" = {}
_TOOL_NAME = "pysar-slicer"

# Maximum Python calls across all threads before disabling the wake callback.
# Threads still waiting on locks will be notified by the next playing(True).
# Monitoring costs about 0.1 microseconds per call, even on the player thread.
WAKE_CALLS = 1_000_000
_wake_calls_left = 0


def playing(on: bool) -> None:
    """Tell sliced() whether a sound is playing or starting."""
    global _wake_calls_left
    if not on:
        _playing.clear()
        return

    _playing.set()
    if _untraced and _tool is not None:
        _wake_calls_left = WAKE_CALLS
        sys.monitoring.set_events(_tool, sys.monitoring.events.PY_START)


def _claim_tool() -> int | None:
    """Reserve a sys.monitoring tool ID to activate waiting thread slicers.

    Return None before Python 3.12 or when other tools hold every free ID.
    sliced() then traces its thread from the start.
    """
    monitoring = getattr(sys, "monitoring", None)
    if monitoring is None:
        return None

    # IDs 0 to 2 and 5 belong to debuggers, coverage, profilers and optimizers.
    for tool in (3, 4):
        holder = monitoring.get_tool(tool)
        if holder == _TOOL_NAME:
            # This module took the ID before, as when a test loads it again.
            monitoring.free_tool_id(tool)
        elif holder is not None:
            continue

        monitoring.use_tool_id(tool, _TOOL_NAME)
        monitoring.register_callback(tool, monitoring.events.PY_START, _slice_this_thread)
        return tool

    return None


def _slice_this_thread(code: Any, offset: int) -> None:
    """Install the calling thread's slicer when playback has started.

    This is the sys.monitoring callback. Only a thread itself can set its
    trace function, so every thread's next Python call arrives here after
    playing() enables the event. Disable the event once no thread waits for
    its slicer or after WAKE_CALLS calls.
    """
    global _wake_calls_left
    slicer = _untraced.pop(threading.get_ident(), None)
    if slicer is not None:
        sys.settrace(slicer)

    _wake_calls_left -= 1
    if not _untraced or _wake_calls_left <= 0:
        sys.monitoring.set_events(_tool, 0)


_tool = _claim_tool()


_fine = 0
_fine_lock = threading.Lock()


def fine_timers(on: bool) -> None:
    """Request finer Windows timers while background work is running.

    Each call with on=True needs a matching call with on=False. Windows'
    default timer resolution would otherwise exceed SWITCH_SECONDS. PortAudio
    requests fine timers for WASAPI streams, but not MME or idle playback.
    Other platforms need no timer adjustment.
    """
    global _fine
    if sys.platform != "win32":
        return

    with _fine_lock:
        before = _fine
        if on:
            _fine += 1
        else:
            _fine = max(0, _fine - 1)

        change = (before == 0) != (_fine == 0)
        if not change:
            return

        try:
            import ctypes

            winmm = ctypes.windll.winmm  # type: ignore[attr-defined]
            if on:
                winmm.timeBeginPeriod(FINE_TIMER_MS)
            else:
                winmm.timeEndPeriod(FINE_TIMER_MS)
        except (OSError, AttributeError):
            logger.debug("couldn't change the timer period", exc_info=True)


def is_playing() -> bool:
    """Return whether a sound is playing or preparing to start."""
    return _playing.is_set()


def switch_quickly() -> None:
    """Lower the interpreter's switch interval to SWITCH_SECONDS.

    An interval that is already shorter stays.
    """
    sys.setswitchinterval(min(sys.getswitchinterval(), SWITCH_SECONDS))


def rest() -> None:
    """Sleep REST_SECONDS if a sound plays.

    Call it from in-process loops that yield on their own every SLICE_SECONDS
    instead of using sliced(), like the sequence overview's loop.
    """
    if _playing.is_set():
        time.sleep(REST_SECONDS)


class _Slicer:
    """A sys.settrace() hook that makes its thread rest while a sound plays.

    The thread sleeps REST_SECONDS after every SLICE_SECONDS of work.
    """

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
    """Periodically pause background work while audio is playing.

    The block runs at full speed until playback starts. A trace hook then
    alternates SLICE_SECONDS of work with REST_SECONDS of sleep. Prefer a
    worker pool when possible because tracing also slows the background code.
    """
    ident = threading.get_ident()
    before = sys.gettrace()

    # Temporarily replace an outer block's waiting slicer so nested blocks
    # restore the outer trace state when they finish.
    outer = _untraced.pop(ident, None)
    _slice_or_wait(_Slicer())
    try:
        yield
    finally:
        _untraced.pop(ident, None)
        sys.settrace(before)
        if outer is not None:
            _slice_or_wait(outer)


@contextmanager
def unsliced() -> Iterator[None]:
    """Temporarily suspend slicing inside an enclosing sliced() block.

    Use this for loops that call rest() themselves. Otherwise those loops
    would pause twice and pay the tracing cost unnecessarily.
    """
    before = sys.gettrace()
    waiting = _untraced.pop(threading.get_ident(), None)
    if isinstance(before, _Slicer):
        sys.settrace(None)

    try:
        yield
    finally:
        sys.settrace(before)
        if waiting is not None:
            _slice_or_wait(waiting)


def _slice_or_wait(slicer: _Slicer) -> None:
    """Install the thread's slicer now or wait until playback starts."""
    ident = threading.get_ident()
    _untraced[ident] = slicer

    # Playback may have started before this thread registered its slicer.
    # Either this check or the monitoring callback installs the slicer.
    if _tool is None or _playing.is_set():
        _untraced.pop(ident, None)
        sys.settrace(slicer)
