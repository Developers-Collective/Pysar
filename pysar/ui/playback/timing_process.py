import logging
import multiprocessing
import os
import sys
import threading
import traceback
from pathlib import Path
from typing import Any

from pysar.ui.playback.disk_stamps import disk_stamp, stamp_digest
from pysar.ui.playback.system_memory import footprint
from pysar.ui.wording.errors import sentence

logger = logging.getLogger(__name__)

# Lower worker priority through os.nice() or Windows SetPriorityClass().
NICENESS = 10
BELOW_NORMAL_PRIORITY_CLASS = 0x4000

# TIMING returns both the default playback duration and the sequence overview.
FACTS, DURATION, TIMING, VARIATIONS = "facts", "duration", "timing", "variations"

# Metadata read from game tables for sound Details.
GAME_INFO = "game info"

# Key usage jobs return results and unprocessed IDs. Like FACTS batches, they
# yield between sounds when a higher-priority request arrives.
KEYS = "keys"

# (missing reason, empty reason, holds, loops) as in sound_facts.Facts.
FactsTuple = tuple[str | None, str | None, bool, bool]

# Per batch sound: (sound id, facts or None if gone, Duration or None).
# Return computed durations so the app can reuse them without another pass.
Timed = tuple[int, FactsTuple | None, Any]

# REFUSED carries a reason. TIMED carries results and unprocessed sound ids.
READY, REFUSED, TIMED, ANSWER = "ready", "refused", "timed", "answer"


def _serve(
    path: str,
    stamp: str,
    connection: Any,
    inside: str | None = None,
    shared: tuple[str, int] | None = None,
) -> None:
    """Open the archive and serve jobs until None arrives.

    This is the process's entry point. It sends READY with its footprint once
    the archive is open, or REFUSED with the reason.

    Args:
        stamp: Digest of the archive's file metadata when the pool started.
            Refuse work if the files have changed since that snapshot.
        inside: The archive's name inside a ROM or container. Pass None for a
            standalone file.
        shared: The name and size of the shared memory block to open the
            archive from. Pass None to read the file.
    """
    lower_priority()
    follow_parent()
    try:
        archive = _open(path, inside, shared)
        opened_stamp = disk_stamp(archive, Path(path))
        if stamp_digest(opened_stamp) != stamp:
            connection.send((REFUSED, "The archive's files changed on the disk since it opened"))
            return

        sounds = archive.sounds
    except Exception:
        connection.send((REFUSED, traceback.format_exc(limit=4)))
        return

    ready_bytes = footprint()
    connection.send((READY, ready_bytes))
    while True:
        try:
            message = connection.recv()
        except (EOFError, OSError):
            return

        if message is None:
            return

        kind, payload = message
        _run(archive, sounds, kind, payload, connection)


def _open(path: str, inside: str | None, shared: tuple[str, int] | None) -> Any:
    """Open the archive from shared memory or fall back to reading the file."""
    import pysar_core

    opened = _attach(path, shared) if shared is not None else None
    if opened is None:
        opened = pysar_core.open(path)

    if isinstance(opened, pysar_core.File):
        # Match the app's archive wrapper for a standalone sound file.
        opened = pysar_core.file_archive(opened)

    archive = opened
    if inside is not None:
        # A ROM with a single archive opens as that Archive directly.
        if isinstance(opened, pysar_core.Container):
            archive = opened.sound_archive(inside)
        elif not (
            isinstance(opened, pysar_core.Archive)
            and opened.opened_from is not None
            and opened.opened_from.name == inside
        ):
            raise LookupError(f"{path} has no sound archive named {inside!r}")

    return archive


def _run(archive: Any, sounds: Any, kind: str, payload: Any, connection: Any) -> None:
    """Run one job and send its answer back."""
    count = len(sounds)
    if kind == FACTS:
        left = list(payload)
        timed: list[Timed] = []
        while left:
            sound_id = left.pop(0)
            facts = _facts_of(sounds, count, sound_id)
            timed.append(facts)

            # Yield to a more urgent job.
            if left and connection.poll():
                break

        used_bytes = footprint()
        connection.send((TIMED, (timed, left, used_bytes)))
        return

    if kind == KEYS:
        left = list(payload)
        keys = _keys_of(archive, count, left, connection)
        connection.send((ANSWER, (keys, None)))
        return

    try:
        value = _answer(sounds, count, kind, payload)
        answer: tuple[Any, str | None] = (value, None)
    except Exception as error:
        answer = (None, sentence(error))

    try:
        connection.send((ANSWER, answer))
    except Exception as error:
        # Sending can fail when the result cannot be pickled.
        connection.send((ANSWER, (None, f"The answer can't be handed back: {error}")))


def _attach(path: str, shared: tuple[str, int]) -> Any:
    """Open the archive from the app's shared memory block.

    Return None if attachment fails so the caller can read the file instead.
    """
    from pysar_core import PysarCoreError

    from pysar.ui.sessions import shared_files

    try:
        return shared_files.attach(*shared, Path(path))
    except (OSError, ValueError, PysarCoreError) as error:
        logger.info("timing process reads %s itself: %s", path, error)
        return None


def _facts_of(sounds: Any, count: int, sound_id: int) -> Timed:
    """Read a sequence sound's missing, empty and playback flags.

    Return (sound_id, flags, duration). flags holds the missing and empty
    reasons followed by the holds and loops booleans. duration is the cached
    Duration, or None if no timing pass has completed. An out-of-range sound
    ID returns (sound_id, None, None).

    Run static checks first and simulate only sounds that still need timing.
    """
    from pysar.ui.sequences import sequence_passes
    from pysar.ui.sounds.sound_facts import Facts, examine_sequence, sequence_facts

    if not 0 <= sound_id < count:
        return sound_id, None, None

    sound = sounds[sound_id]
    try:
        found = examine_sequence(sound_id, sound)
        if isinstance(found, Facts):
            facts = found
        else:
            facts = sequence_facts(found)
    except Exception:
        logger.exception("couldn't work out sound %s", sound_id)
        facts = Facts()

    history = sound.archive.history
    duration = sequence_passes.known(history, history.state, sound.item)
    flags = (facts.missing, facts.empty, facts.holds, facts.loops)
    return sound_id, flags, duration


def _keys_of(archive: Any, count: int, left: list[int], connection: Any) -> tuple[dict[int, Any], list[int]]:
    """Read the keys sequence sounds play until a more urgent job arrives.

    Returns:
        Key usage by sound id, with None for missing or non-sequence sounds
        and sounds that cannot be read. The second result lists sound ids
        not processed before yielding.
    """
    from pysar_core import PysarCoreError
    from pysar_core.model import SequenceSound, bank_usage

    model = archive.model
    found: dict[int, Any] = {}
    while left:
        sound_id = left.pop(0)
        sound = model.sounds[sound_id] if 0 <= sound_id < count else None
        try:
            keys = None
            if isinstance(sound, SequenceSound):
                keys = bank_usage.sound_keys(model, sound)

            found[sound_id] = keys
        except (PysarCoreError, ValueError):
            found[sound_id] = None

        if left and connection.poll():
            break

    return found, left


def _answer(sounds: Any, count: int, kind: str, payload: Any) -> Any:
    """Run one non-batch job the same way the app's process would."""
    sound_id = payload[0]
    if not 0 <= sound_id < count:
        raise LookupError(f"no sound with id {sound_id} (archive has {count})")

    sound = sounds[sound_id]
    if kind == DURATION:
        from pysar.ui.playback.preview_facts import duration

        return duration(sound, payload[1])

    if kind == TIMING:
        from pysar.ui.sequences.sequence_overview import own_overview

        return own_overview(sound, sound_id)

    if kind == VARIATIONS:
        from pysar.ui.playback.preview_facts import searcher

        return searcher(sound)

    if kind == GAME_INFO:
        from pysar.ui.sessions.archive_info import _game_info

        return _game_info(sound)

    raise ValueError(f"unknown job kind {kind!r}")


def lower_priority() -> None:
    """Lower this process's scheduling priority if the platform permits it."""
    try:
        if sys.platform == "win32":
            import ctypes

            kernel = ctypes.windll.kernel32  # type: ignore[attr-defined]
            process = kernel.GetCurrentProcess()
            kernel.SetPriorityClass(process, BELOW_NORMAL_PRIORITY_CLASS)
        else:
            os.nice(NICENESS)
    except (OSError, AttributeError):
        pass


def follow_parent() -> None:
    """Watch the parent process and exit if it terminates unexpectedly."""
    parent = multiprocessing.parent_process()
    if parent is None:
        return

    def watch() -> None:
        from multiprocessing.connection import wait

        wait([parent.sentinel])
        os._exit(0)

    threading.Thread(target=watch, name="pysar-timing-parent", daemon=True).start()
