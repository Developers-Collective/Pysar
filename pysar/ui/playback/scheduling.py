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
        until = time.monotonic() + seconds
        _holds[reason] = max(_holds.get(reason, 0.0), until)


def release(reason: str) -> None:
    with _calm:
        if _holds.pop(reason, None) is not None:
            _calm.notify_all()


def wait_while_held() -> None:
    with _calm:
        while _holds:
            now = time.monotonic()
            expired = [reason for reason, until in _holds.items() if until <= now]
            for reason in expired:
                del _holds[reason]

            if _holds:
                _calm.wait(max(_holds.values()) - now)


@contextmanager
def calling() -> Iterator[None]:
    """Mark a page call to the host as in progress for wait_for_calls().

    Bridge calls repeatedly release the GIL. Background Python work can delay
    each reacquisition, so cooperating workers yield while calls are active.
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

    Gives up after most seconds. A call can itself take long, and the user can
    keep the page busy indefinitely.
    """
    with _calm:
        end = time.monotonic() + most
        while True:
            now = time.monotonic()
            until = end
            if not _calls:
                until = min(_last_call + quiet, end)

            left = until - now
            if left <= 0:
                return

            _calm.wait(left)


def held() -> bool:
    """Return whether any background-work hold is registered.

    This check does not acquire the scheduling lock. Expired holds remain
    registered until wait_while_held() removes them.
    """
    return bool(_holds)
