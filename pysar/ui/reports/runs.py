import faulthandler
import json
import logging
import os
import sys
import threading
import time
import traceback
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import IO, Any

from pysar.ui.common import write_atomically
from pysar.ui.reports.trail import Step, Trail

logger = logging.getLogger(__name__)

TICK_SECONDS = 1.0
SAVE_SECONDS = 5.0

# Work that runs this long without waiting for the user counts as stuck. The
# watchdog then writes the stacks of every thread to the log.
STUCK_SECONDS = 15.0

# Record of the previous crash or freeze, retained until reported or dismissed.
LAST = "last.json"


@dataclass(frozen=True)
class Ended:
    """Diagnostic record of a previous run that crashed or stopped responding.

    The kind is "crash" when an error was recorded or "freeze" when the app
    ended with a stalled operation. The at field is the last modification
    time of the run's files in seconds since the epoch. The record retains
    the error or thread stacks and the most recently saved activity history.
    """

    kind: str
    at: float
    version: str
    stacks: str
    steps: list[Step]


class Run:
    """Persistent diagnostic state for one running instance of Pysar.

    A lock file identifies the process as active. Fatal error stacks are
    written to a crash file. A separate state file stores the activity history
    and records how much crash output the running process has already seen.

    A watchdog periodically saves this state and records stalled operations.
    A normal exit removes all three files. Files left after a crash can be
    collected when Pysar starts again.
    """

    def __init__(self, folder: Path, version: str, trail: Trail) -> None:
        self.folder = folder
        self._version = version
        self._trail = trail
        self._name = f"{time.strftime('%Y%m%d-%H%M%S')}-{os.getpid()}"
        self._stop = threading.Event()

        # Held while the state file is written. A crash record must not race
        # the watchdog's save.
        self._saving = threading.Lock()
        self._lock_file: IO[bytes] | None = None
        self._crash_file: IO[str] | None = None
        self._crashed = False
        self._freeze: str | None = None
        self._stuck: tuple[int, str] | None = None
        self._saved: tuple[int, int] = (-1, -1)
        self._saved_at = 0.0

    def begin(self) -> None:
        """Initialize diagnostic files and start the background watchdog.

        Previous crash and freeze records are collected first. Fatal error
        reporting and uncaught thread exception logging are then registered.
        """
        self.folder.mkdir(parents=True, exist_ok=True)
        collect_ended(self.folder)
        self._lock_file = self._path(".lock").open("w+b")
        if not _lock(self._lock_file):
            logger.warning("couldn't lock %s", self._path(".lock").name)

        self._crash_file = self._path(".crash").open("w", encoding="utf-8", newline="\n")
        faulthandler.enable(self._crash_file, all_threads=True)
        threading.excepthook = _log_thread_error
        self._save()
        threading.Thread(target=self._watch, name="pysar-watchdog", daemon=True).start()

    def crashed(self, error: str) -> None:
        """Record an error that ends Pysar, for the next start to report."""
        self._stop.set()
        with self._saving:
            # The state notes how far the crash file went before the error,
            # so the next start reads only the error.
            self._crashed = True
            self._write_state()
            if self._crash_file is not None:
                self._crash_file.write(error)
                self._crash_file.flush()

    def end(self) -> None:
        """Delete this run's files, unless the run crashed."""
        self._stop.set()
        with self._saving:
            if self._crashed:
                return

            faulthandler.disable()
            for file in (self._lock_file, self._crash_file):
                if file is not None:
                    file.close()
            _delete_run(self.folder, self._name)

    def _path(self, suffix: str) -> Path:
        return self.folder / f"{self._name}{suffix}"

    def _watch(self) -> None:
        # A grown crash file is saved at once. The run lived on after what
        # faulthandler wrote, so the next start mustn't take it for a crash.
        while not self._stop.wait(TICK_SECONDS):
            changed = self._check_stuck()
            grew = self._crash_size() != self._saved[1]
            news = self._trail.revision != self._saved[0]
            due = time.monotonic() - self._saved_at >= SAVE_SECONDS
            if changed or grew or (news and due):
                self._save()

    def _check_stuck(self) -> bool:
        """Update the stall record and return whether it changed.

        Capture stacks when the first stalled operation changes. Clear the
        record when no operation exceeds STUCK_SECONDS outside a dialog wait.
        """
        stuck = self._trail.stuck(STUCK_SECONDS)
        if not stuck:
            changed = self._freeze is not None
            self._freeze = self._stuck = None
            return changed

        first = stuck[0]
        if (first.thread, first.what) == self._stuck:
            return False

        self._stuck = (first.thread, first.what)
        stacks = all_stacks()
        self._freeze = f"{first.what} ran for {first.seconds:.0f} s.\n\n{stacks}"
        logger.warning("%s has run for %.0f s. The stacks of every thread:\n%s", first.what, first.seconds, stacks)
        return True

    def _crash_size(self) -> int:
        """Return the crash file's size on disk.

        faulthandler writes to the file descriptor directly, past Python's
        buffer.
        """
        if self._crash_file is None or self._crash_file.closed:
            return 0

        return os.fstat(self._crash_file.fileno()).st_size

    def _save(self) -> None:
        with self._saving:
            if not self._stop.is_set():
                self._write_state()

    def _write_state(self) -> None:
        """Save the state file. Call with the saving lock held."""
        size = self._crash_size()
        state = {
            "version": self._version,
            "crashBytes": size,
            "crashed": self._crashed,
            "freeze": self._freeze,
            "steps": [asdict(step) for step in self._trail.steps()],
        }
        try:
            write_atomically(self._path(".state"), json.dumps(state))
        except OSError:
            logger.warning("couldn't save the run's state", exc_info=True)
            return

        self._saved = (self._trail.revision, size)
        self._saved_at = time.monotonic()


def collect_ended(folder: Path) -> None:
    """Collect records from ended processes and remove their diagnostic files.

    An unlocked run file identifies a process that has ended. The most recent
    crash or freeze found is saved in last.json. Files belonging to a process
    that still holds its lock are left unchanged.
    """
    found = []
    for lock in folder.glob("*.lock"):
        if not _free(lock):
            continue

        ended = _ending_of(lock)
        if ended is not None:
            found.append(ended)
        _delete_run(folder, lock.stem)

    if found:
        newest = max(found, key=lambda ended: ended.at)
        record = asdict(newest)
        write_atomically(folder / LAST, json.dumps(record))


def last_ended(folder: Path) -> Ended | None:
    """Return the saved crash or freeze record, or None if unavailable."""
    try:
        text = (folder / LAST).read_text(encoding="utf-8")
        record = json.loads(text)
        steps = [Step(**step) for step in record.pop("steps")]
        return Ended(**record, steps=steps)
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return None


def drop_ended(folder: Path) -> None:
    """Remove the saved crash or freeze record after reporting or dismissal."""
    try:
        (folder / LAST).unlink(missing_ok=True)
    except OSError:
        logger.warning("couldn't delete %s", LAST, exc_info=True)


def all_stacks() -> str:
    """Format the current stack of every thread, each under its name."""
    names = {thread.ident: thread.name for thread in threading.enumerate()}
    stacks = []
    for ident, frame in sys._current_frames().items():
        stack = "".join(traceback.format_stack(frame))
        stacks.append(f"Thread {names.get(ident, ident)}:\n{stack}")

    return "\n".join(stacks)


def _ending_of(lock: Path) -> Ended | None:
    """Read a run's crash or freeze record from the files beside its lock.

    A recorded error or crash output added after the last state save indicates
    a crash. On Windows, faulthandler also records exceptions handled by a
    library. The watchdog saves the larger file size if the process continues
    so those exceptions are excluded from the crash record.

    Return None if neither a crash nor a stalled operation was recorded.
    This includes a process stopped by a debugger without either condition.
    """
    try:
        crash = lock.with_suffix(".crash").read_bytes()
    except OSError:
        crash = b""

    state = _state_of(lock.with_suffix(".state"))
    seen = state.get("crashBytes")
    start = seen if isinstance(seen, int) else 0
    stacks = crash[start:].decode("utf-8", errors="replace")
    if state.get("crashed") or stacks.strip():
        kind = "crash"
    elif isinstance(state.get("freeze"), str):
        kind, stacks = "freeze", state["freeze"]
    else:
        return None

    version = state.get("version")
    version = version if isinstance(version, str) else ""
    return Ended(kind, _modified(lock), version, stacks, _steps(state))


def _state_of(path: Path) -> dict[str, Any]:
    try:
        text = path.read_text(encoding="utf-8")
        state = json.loads(text)
    except (OSError, ValueError):
        return {}

    return state if isinstance(state, dict) else {}


def _steps(state: dict[str, Any]) -> list[Step]:
    found = []
    for step in state.get("steps") or []:
        try:
            found.append(Step(**step))
        except TypeError:
            continue

    return found


def _modified(lock: Path) -> float:
    """Return the latest run file timestamp in seconds since the epoch."""
    times = []
    for suffix in (".crash", ".state", ".lock"):
        try:
            times.append(lock.with_suffix(suffix).stat().st_mtime)
        except OSError:
            continue

    return max(times, default=time.time())


def _delete_run(folder: Path, name: str) -> None:
    """Delete a run's files, with any temporary file left by a save."""
    for path in folder.glob(f"*{name}.*"):
        try:
            path.unlink()
        except OSError:
            logger.warning("couldn't delete %s", path.name, exc_info=True)


def _free(lock: Path) -> bool:
    """Return whether the run's lock file can be opened and locked."""
    try:
        with lock.open("r+b") as file:
            if not _lock(file):
                return False

            _unlock(file)
            return True
    except OSError:
        return False


def _lock(file: IO[bytes]) -> bool:
    """Lock a run's lock file without waiting. Return whether that worked.

    The system drops the lock when the process ends, in a crash too.
    """
    try:
        if sys.platform == "win32":
            import msvcrt

            file.seek(0)
            msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return False

    return True


def _unlock(file: IO[bytes]) -> None:
    if sys.platform == "win32":
        import msvcrt

        file.seek(0)
        msvcrt.locking(file.fileno(), msvcrt.LK_UNLCK, 1)
    else:
        import fcntl

        fcntl.flock(file.fileno(), fcntl.LOCK_UN)


def _log_thread_error(args: threading.ExceptHookArgs) -> None:
    """Log an exception that ended a thread. Python only prints those."""
    if args.exc_type is SystemExit:
        return

    name = args.thread.name if args.thread is not None else "a thread"
    logger.error("%s stopped on an error", name, exc_info=(args.exc_type, args.exc_value, args.exc_traceback))
