import threading
import time
from collections import deque
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any
from weakref import WeakKeyDictionary

from gui_lib import Window

from pysar.ui.common import is_number
from pysar.ui.reports.bundle import scrubber

# Maximum number of entries retained separately for user actions and page
# calls. Frequent page calls must not displace the recorded user actions.
STEPS = 300

# Calls that only report to the host. They would bury everything else.
QUIET_CALLS = frozenset({"desktop.noteActions", "desktop.logPageError"})

# The kinds of step that a page notes, and the longest text a step keeps.
PAGE_KINDS = frozenset({"command", "click", "edit", "error"})
TEXT_LIMIT = 200

# The same call again within this many seconds, among the last few calls,
# adds to the earlier step instead of adding one.
REPEAT_SECONDS = 2.0
REPEAT_LOOKBACK = 8

# Maximum difference between a page timestamp and the host clock, in seconds.
# Timestamps outside this range are replaced with the host's current time.
CLOCK_SLACK = 24 * 60 * 60.0


@dataclass(frozen=True)
class Step:
    """A recorded user action or host call included in a problem report.

    kind is "call" for a page's call to the host, "menu" for a menu command
    and "file" for a file the user picked. A page notes the kinds "command",
    "click", "edit" and "error". window numbers the windows in the order they
    opened, and 0 stands for none.

    at is the first occurrence's start time. last is the latest occurrence's
    time, or its completion time for a host call. Both are in seconds since
    the epoch. A call also keeps its shortest and longest duration in seconds
    and the name of the exception it raised.
    """

    at: float
    window: int
    kind: str
    text: str
    last: float
    count: int = 1
    shortest: float = 0.0
    longest: float = 0.0
    failed: str = ""


@dataclass(frozen=True)
class Stuck:
    """An active operation that exceeded the watchdog's duration threshold."""

    thread: int
    what: str
    seconds: float


class Trail:
    """A bounded history of user actions and host calls for problem reports.

    The host records menu commands, page calls and file selections. Pages
    report their own commands, edits and displayed errors. User actions and
    host calls are retained separately so frequent calls do not hide actions.

    Active operations are also tracked for the watchdog. Threads waiting for
    a dialog response are excluded from stalled-operation reports.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._steps: deque[Step] = deque(maxlen=STEPS)
        self._calls: deque[Step] = deque(maxlen=STEPS)
        self._numbers: WeakKeyDictionary[Window, int] = WeakKeyDictionary()
        self._windows = 0
        self._scrub = scrubber()

        # Track nested operations by thread with monotonic start times. Dialog
        # waits suspend watchdog checks for that thread. The duration restarts
        # when the dialog closes so a dialog wait cannot trigger a report.
        self._running: dict[int, list[tuple[str, float]]] = {}
        self._waiting: set[int] = set()
        self._waited: dict[int, float] = {}

        # Incremented with each entry so the watchdog can detect changes.
        self.revision = 0

    def watch(self, window: Window) -> None:
        """Follow a window's page calls, its dialogs and the files picked."""
        with self._lock:
            self._windows += 1
            self._numbers[window] = self._windows

        content = window.content
        content.call_started.connect(self._start)
        content.call_ended.connect(lambda method, seconds, error: self._called(window, method, seconds, error))
        window.asking.connect(lambda window, asking: self._wait(asking))
        window.files_chosen.connect(self._picked)

    def note(self, window: Window | None, entries: Any) -> None:
        """Add the steps a page noted.

        entries is a list like [{"at": 1764684192000, "kind": "click", "text":
        "Delete…"}], with at in milliseconds since the epoch. Entries of an
        unknown kind or without text are left out.
        """
        if not isinstance(entries, list):
            return

        number = self._number(window)
        now = time.time()
        for entry in entries[:STEPS]:
            if not isinstance(entry, dict):
                continue

            kind, text, at = entry.get("kind"), entry.get("text"), entry.get("at")
            if kind not in PAGE_KINDS or not isinstance(text, str) or not text.strip():
                continue

            when = now
            if is_number(at):
                seconds = at / 1000
                if abs(seconds - now) < CLOCK_SLACK:
                    when = seconds
            text = " ".join(text.split())[:TEXT_LIMIT]
            self._add(Step(when, number, kind, text, when))

    @contextmanager
    def doing(self, what: str) -> Iterator[None]:
        """Note a menu command and count it as running work until it returns."""
        now = time.time()
        self._add(Step(now, 0, "menu", what, now))
        self._start(what)
        try:
            yield
        finally:
            self._finish()

    def steps(self) -> list[Step]:
        """Return every step in the order the steps happened."""
        with self._lock:
            found = [*self._steps, *self._calls]

        return sorted(found, key=lambda step: step.at)

    def stuck(self, seconds: float) -> list[Stuck]:
        """Return active operations that exceed the given duration in seconds.

        Threads waiting for a dialog response are excluded. After a dialog
        closes, duration is measured from that point rather than the original
        start of the operation.
        """
        now = time.monotonic()
        found = []
        with self._lock:
            for thread, running in self._running.items():
                if not running or thread in self._waiting:
                    continue

                what, started = running[0]
                busy = now - max(started, self._waited.get(thread, 0.0))
                if busy > seconds:
                    found.append(Stuck(thread, what, busy))

        return found

    def _number(self, window: Window | None) -> int:
        if window is None:
            return 0

        with self._lock:
            return self._numbers.get(window, 0)

    def _start(self, what: str) -> None:
        thread = threading.get_ident()
        with self._lock:
            running = self._running.setdefault(thread, [])
            running.append((what, time.monotonic()))

    def _finish(self) -> None:
        thread = threading.get_ident()
        with self._lock:
            running = self._running.get(thread)
            if running:
                running.pop()
            if not running:
                self._running.pop(thread, None)
                self._waited.pop(thread, None)

    def _called(self, window: Window, method: str, seconds: float, error: BaseException | None) -> None:
        self._finish()
        if method in QUIET_CALLS:
            return

        now = time.time()
        failed = type(error).__name__ if error is not None else ""
        call = Step(now - seconds, self._number(window), "call", method, now, 1, seconds, seconds, failed)
        with self._lock:
            self._calls.append(_merged(self._calls, call))
            self.revision += 1

    def _wait(self, waiting: bool) -> None:
        thread = threading.get_ident()
        with self._lock:
            if waiting:
                self._waiting.add(thread)
            else:
                self._waiting.discard(thread)
                self._waited[thread] = time.monotonic()

    def _picked(self, window: Window, paths: list[Path]) -> None:
        now = time.time()
        number = self._number(window)
        for _ in paths:
            self._add(Step(now, number, "file", "<Path>", now))

    def _add(self, step: Step) -> None:
        step = replace(step, text=self._scrub(step.text))
        with self._lock:
            self._steps.append(step)
            self.revision += 1


def _merged(calls: deque[Step], call: Step) -> Step:
    """Merge a repeated call with a recent matching entry in calls.

    Matching entries have the same method, window and outcome. Only the last
    REPEAT_LOOKBACK entries within REPEAT_SECONDS are considered. A matched
    entry is removed from calls and returned with updated counts and timings.
    If no entry matches, return the provided call unchanged.
    """
    start = len(calls) - 1
    stop = max(len(calls) - REPEAT_LOOKBACK, 0) - 1
    for index in range(start, stop, -1):
        earlier = calls[index]
        same = (earlier.window, earlier.text, earlier.failed) == (call.window, call.text, call.failed)
        if same and call.at - earlier.last <= REPEAT_SECONDS:
            del calls[index]
            return replace(
                earlier,
                last=call.last,
                count=earlier.count + 1,
                shortest=min(earlier.shortest, call.shortest),
                longest=max(earlier.longest, call.longest),
            )

    return call


def trail_text(steps: list[Step], made: float) -> str:
    """Format recorded actions or host calls as timestamped report lines.

    made is the reference time in seconds since the epoch. Use the report's
    creation time for the current run or the end time of a previous run. Each
    line starts with how long before made the step happened, like "-03:10.1".

    The action follows, like "click    Make it a stream". A call adds its
    repeat count and duration, like "desktop.getSoundPage x37  2-18 ms", plus
    any exception name. A window-number column appears when the steps come
    from several windows.
    """
    windows = len({step.window for step in steps if step.window})
    lines = []
    for step in steps:
        where = f"{step.window or '-':>2}  " if windows > 1 else ""
        text = "<Path>" if step.kind == "file" else step.text
        if step.kind == "call":
            repeats = f" x{step.count}" if step.count > 1 else ""
            failed = f"  {step.failed}" if step.failed else ""
            text = f"{text}{repeats}{failed}  {_duration(step.shortest, step.longest)}"

        lines.append(f"{_before(made - step.at):>10}  {where}{step.kind:<7}  {text}")

    if not lines:
        return ""

    return "\n".join(lines) + "\n"


def _before(seconds: float) -> str:
    """Format elapsed seconds as an offset, like "-03:10.1" or "-1:02:03"."""
    seconds = max(seconds, 0.0)
    hours, rest = divmod(seconds, 3600)
    minutes, rest = divmod(rest, 60)
    if hours:
        return f"-{int(hours)}:{int(minutes):02}:{int(rest):02}"

    return f"-{int(minutes):02}:{rest:04.1f}"


def _duration(shortest: float, longest: float) -> str:
    """Format call durations given in seconds, like "2-18 ms" or "1.2 s"."""
    if longest >= 1:
        low, high = f"{shortest:.1f}", f"{longest:.1f}"
        if low == high:
            return f"{high} s"

        return f"{low}-{high} s"

    shortest_ms, longest_ms = shortest * 1000, longest * 1000
    if round(shortest_ms) == round(longest_ms):
        return f"{longest_ms:.0f} ms"

    return f"{shortest_ms:.0f}-{longest_ms:.0f} ms"
