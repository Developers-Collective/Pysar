"""Make background work give way to what the user is waiting for.

The Finder and other background threads call wait_while_held() and wait_for_calls()
between slices of work. Foreground code marks the waits: hold() while a sound starts or
a paste runs, and calling() around each page call (app/windows.py wraps every call).
Background Python competes with those for the GIL. It has to pause rather than just run
at a lower priority.

State is module-global and guarded by one condition variable.
"""

import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager

# Deadline per hold() reason. _calm wakes waiters on release.
_holds: dict[str, float] = {}
_calm = threading.Condition(threading.Lock())
# Page calls in progress, and when the last one ended.
_calls = 0
_last_call = 0.0


def hold(reason: str, seconds: float) -> None:
    """Pause background work until release(reason), or for seconds at most.

    Holding a reason again keeps the later of the two deadlines.
    """
    with _calm:
        _holds[reason] = max(_holds.get(reason, 0.0), time.monotonic() + seconds)


def release(reason: str) -> None:
    with _calm:
        if _holds.pop(reason, None) is not None:
            _calm.notify_all()


def wait_while_held() -> None:
    with _calm:
        while _holds:
            now = time.monotonic()
            for reason in [reason for reason, until in _holds.items() if until <= now]:
                del _holds[reason]
            if _holds:
                _calm.wait(max(_holds.values()) - now)


@contextmanager
def calling() -> Iterator[None]:
    """Mark a page call to the host as in progress for wait_for_calls().

    A page call releases the GIL many times on its way through the bridge. A background
    thread running Python makes it wait for the GIL at every one of those.
    """
    global _calls, _last_call
    with _calm:
        _calls += 1
    try:
        yield
    finally:
        with _calm:
            _calls -= 1
            _last_call = time.monotonic()
            _calm.notify_all()


def wait_for_calls(quiet: float, most: float) -> None:
    """Wait while page calls run and until quiet seconds after the last one.

    Gives up after most seconds. A call can itself take long, and the user can keep the
    page busy indefinitely.
    """
    with _calm:
        end = time.monotonic() + most
        while True:
            now = time.monotonic()
            left = end - now if _calls else min(_last_call + quiet, end) - now
            if left <= 0:
                return
            _calm.wait(left)


def held() -> bool:
    """Whether any hold() is active. Doesn't take the lock."""
    return bool(_holds)
