import logging
import multiprocessing
import threading
import time
import traceback
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from pysar.ui.sounds import sound_facts
from pysar.ui.sounds.sound_facts import Facts, HeaderJob

logger = logging.getLogger(__name__)

# Helper idle timeout, matching the timing worker pool.
IDLE_SECONDS = 30.0

# Batch reply timeout before treating the helper as stuck.
ANSWER_SECONDS = 60.0

# After this many helper failures, read headers in the main process.
MOST_FAILURES = 3

# Minimum interval for logging repeat error counts, and distinct kinds tracked.
ERRORS_SECONDS = 60.0
KINDS = 5
OTHER = "other errors"

# Per-file reply: (size, mtime_ns) or None, Facts fields tuple or None, and an
# unexpected traceback string when fields are None.
Read = tuple[tuple[int, int] | None, tuple[Any, ...] | None, str | None]


class _Errors:
    """Log the first unexpected error of each kind and count repeats later.

    Tracks at most KINDS distinct final traceback lines so errors that embed a
    file path do not flood the log.
    """

    def __init__(self) -> None:
        self._seen: dict[str, int] = {}
        self._told: dict[str, int] = {}
        self._last = 0.0
        self._lock = threading.Lock()

    def report(self, failures: list[str]) -> None:
        """Log new failure tracebacks and periodic counts of repeats."""
        if not failures:
            return

        first: list[str] = []
        with self._lock:
            for text in failures:
                kind = _kind(text)
                if kind not in self._seen and len(self._seen) >= KINDS:
                    kind = OTHER
                if kind not in self._seen:
                    self._seen[kind], self._told[kind] = 0, 1
                    first.append(text)
                self._seen[kind] += 1

            now = time.monotonic()
            more = {}
            if now - self._last >= ERRORS_SECONDS:
                self._last = now
                more = {kind: seen - self._told[kind] for kind, seen in self._seen.items() if seen > self._told[kind]}
                self._told.update(self._seen)

        for text in first:
            logger.error("couldn't read a stream file's header. More errors like it are only counted.\n%s", text)

        for kind, count in more.items():
            logger.error("couldn't read %s more stream file headers: %s", count, kind)


def _kind(text: str) -> str:
    """Return the final line of a traceback: its exception type and message."""
    lines = text.strip().splitlines()
    return lines[-1] if lines else text


_errors = _Errors()


class _Helper:
    """Own a stream header child process and the parent end of its pipe."""

    def __init__(self) -> None:
        context = multiprocessing.get_context("spawn")
        self.connection, theirs = context.Pipe()
        self.process = context.Process(target=_serve, args=(theirs,), name="pysar-headers", daemon=True)
        self.process.start()

        # Close our copy of the child's pipe end so recv() sees EOF on exit.
        theirs.close()

    def ask(self, batch: list[tuple[Any, Any, list[str]]]) -> list[Read] | None:
        """Return batch replies, or None if the helper fails or times out."""
        try:
            self.connection.send(batch)
            if not self.connection.poll(ANSWER_SECONDS):
                logger.warning("the stream header helper took over %s s to answer", ANSWER_SECONDS)
                return None

            return self.connection.recv()
        except (EOFError, OSError, ValueError):
            # Exited while idle, or crashed mid-batch.
            return None

    def stop(self) -> None:
        try:
            self.connection.send(None)
        except (OSError, ValueError):
            pass

        self.process.join(0.5)
        if self.process.is_alive():
            self.process.kill()
            self.process.join(1.0)

        self.connection.close()


_helper: _Helper | None = None
_failures = 0

# Serializes batches across Finder threads.
_lock = threading.Lock()


def facts_of(jobs: Sequence[HeaderJob]) -> list[Facts]:
    """Read stream metadata for the supplied jobs, preserving their order.

    Reuse cached facts and read remaining files in a helper process. The
    calling thread waits for all results and must not hold the session lock.
    """
    names = [str(job.path) for job in jobs]
    found: list[Facts | None] = [sound_facts.known_header(name) for name in names]
    unread = [index for index, facts in enumerate(found) if facts is None]

    if unread:
        # Share identical Facts instances across files with the same flags.
        made: dict[tuple[Any, ...], Facts] = {}
        remaining = [jobs[index] for index in unread]
        reads = _read(remaining, names, unread)
        for index, (stamp, fields, _) in zip(unread, reads, strict=True):
            if fields is None:
                # Empty facts let Finder finish analysis instead of retrying.
                found[index] = Facts()
                continue

            facts = made.get(fields)
            if facts is None:
                facts = made[fields] = Facts(*fields)
            sound_facts.keep_header(names[index], stamp, facts)
            found[index] = facts

    results = []
    for job, facts in zip(jobs, found, strict=True):
        results.append(sound_facts.with_tracks(job, facts or Facts()))

    return results


def _read(jobs: list[HeaderJob], names: list[str], indexes: list[int]) -> list[Read]:
    """Read jobs' headers in the helper, falling back to this process.

    names contains paths for the original batch. indexes selects one path for
    each job. Return results in jobs' order.
    """
    batch, order = _pack_batch(jobs, names, indexes)
    answered = _ask_helper(batch, order, len(jobs))
    if answered is not None:
        return answered

    from pysar.ui.playback import simulations

    with simulations.sliced():
        read = [_file_facts(names[index], job.family, job.platform) for index, job in zip(indexes, jobs, strict=True)]

    errors = [error for _, _, error in read if error is not None]
    _errors.report(errors)
    return read


def _pack_batch(
    jobs: list[HeaderJob], names: list[str], indexes: list[int]
) -> tuple[list[tuple[Any, Any, list[str]]], list[int]]:
    groups: dict[tuple[Any, Any], list[int]] = {}
    for at, job in enumerate(jobs):
        groups.setdefault((job.family, job.platform), []).append(at)

    batch = []
    order = []
    for (family, platform), positions in groups.items():
        paths = [names[indexes[at]] for at in positions]
        batch.append((family, platform, paths))
        order.extend(positions)

    return batch, order


def _ask_helper(batch: list[tuple[Any, Any, list[str]]], order: list[int], total: int) -> list[Read] | None:
    global _helper, _failures
    with _lock:
        # Retry once so an idle helper that exited cleanly is respawned.
        for _ in range(2):
            if _failures >= MOST_FAILURES:
                break

            if _helper is None:
                try:
                    _helper = _Helper()
                except Exception:
                    logger.exception("couldn't start the stream header helper")
                    _failures += 1
                    continue

            answered = _helper.ask(batch)
            if answered is not None and len(answered) == total:
                failures = [error for _, _, error in answered if error is not None]
                _errors.report(failures)
                if len(failures) < total or total < 2:
                    read: list[Read | None] = [None] * total
                    for at, each in zip(order, answered, strict=True):
                        read[at] = each
                    return read  # type: ignore[return-value]

                logger.warning("the stream header helper failed on every file, so the app reads them itself")
                _failures = MOST_FAILURES

            helper, _helper = _helper, None
            helper.stop()
            if helper.process.exitcode != 0:
                _failures += 1

    return None


def stop() -> None:
    """Stop the stream header helper process if one is running."""
    global _helper
    with _lock:
        helper, _helper = _helper, None

    if helper is not None:
        helper.stop()


def _serve(connection: Any) -> None:
    """Answer header batches until sent None or idle for IDLE_SECONDS."""
    from pysar.ui.playback.timing_workers import follow_parent, lower_priority

    lower_priority()
    follow_parent()

    while True:
        try:
            if not connection.poll(IDLE_SECONDS):
                return

            batch = connection.recv()
        except (EOFError, OSError):
            return

        if batch is None:
            return

        read = []
        for family, platform, paths in batch:
            for path in paths:
                read.append(_file_facts(path, family, platform))

        connection.send(read)


def _file_facts(path: str, family: Any, platform: Any) -> Read:
    """Return a file stamp, header fields and an unexpected traceback.

    The traceback is None on success. Unexpected errors return None for both
    the stamp and fields.
    """
    try:
        stamp, facts = sound_facts.file_facts(Path(path), family, platform)
    except Exception:
        return None, None, f"{path}\n{traceback.format_exc(limit=8)}"

    return stamp, (facts.missing, facts.empty, facts.holds, facts.loops, facts.tracks), None
