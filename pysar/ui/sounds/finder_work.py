import logging
import time
from collections import Counter
from collections.abc import Callable
from typing import Any

from pysar_core.model import items as model_items
from pysar_core.sounds.timing import Duration

from pysar.ui.playback import empty_sounds, scheduling, simulations, timing_workers
from pysar.ui.sequences import sequence_passes
from pysar.ui.sessions.sessions import Session, SessionError
from pysar.ui.sounds import header_workers
from pysar.ui.sounds.sound_facts import Facts, HeaderJob, SequenceJob
from pysar.ui.sounds.sound_states import Shown, shown, store, work_out

logger = logging.getLogger(__name__)

# Longest hold of the session's lock per slice, and the pause between slices.
SLICE_SECONDS = empty_sounds.SLICE_SECONDS
YIELD_SECONDS = empty_sounds.YIELD_SECONDS


# Without worker processes, spend half the time on offscreen sequences and
# half yielding to the app and playback threads.
TIMED_SHARE = 0.5


def most_played(archive: Any) -> Any:
    """Return a sound from the file referenced by the most sequence sounds.

    Choose the first sound of that file that does not use JAudio1's SE engine.
    Return None if no sound qualifies. Call with the session's lock held.
    """
    items = archive.model.sounds
    files = Counter(id(item.file) for item in items if isinstance(item, model_items.SequenceSound))
    if not files:
        return None

    most, _ = files.most_common(1)[0]
    for sound_id, item in enumerate(items):
        if isinstance(item, model_items.SequenceSound) and id(item.file) == most:
            sound = archive.sounds[sound_id]
            if not sound.se_engine:
                return sound

    return None


def find_quick(
    session: Session, pending: list[int], waits: tuple[float, float]
) -> tuple[bool, list[tuple[int, object, SequenceJob | HeaderJob, Shown]]]:
    """Resolve inexpensive sound facts while holding the lock in short slices.

    Consume sound IDs from the end of pending until the list is empty.

    Args:
        waits: Seconds of quiet after the last page call and the maximum
            wait, applied before each slice.

    Returns:
        Whether any shown row changed, and the slow jobs left over. Each job
        entry pairs a sound ID and history state with its work item and previous
        display state.
    """
    found = False
    later: list[tuple[int, object, SequenceJob | HeaderJob, Shown]] = []
    while pending:
        scheduling.wait_while_held()
        scheduling.wait_for_calls(*waits)

        # Python's locks aren't fair. Pause so other waiters get a turn.
        time.sleep(YIELD_SECONDS)
        with session.lock:
            end = time.monotonic() + SLICE_SECONDS
            while pending and time.monotonic() < end and not scheduling.held():
                sound_id = pending.pop()
                try:
                    sound = session.sound(sound_id)
                except SessionError:
                    # The sound was removed while queued, such as by an undo.
                    continue

                before = shown(sound_id, sound)
                if before.exact:
                    continue

                job = work_out(session, sound_id, sound)
                if job is not None:
                    later.append((sound_id, sound.archive.history.state, job, before))
                else:
                    found = shown(sound_id, sound).look != before.look or found

    return found, later


def find_slow(
    session: Session,
    later: list[tuple[int, object, Any, Shown]],
    waits: tuple[float, float],
    urgent: bool,
    run: Callable[[Any], Facts],
) -> tuple[bool, list[int]]:
    """Run the slow jobs outside the session's lock, then store their facts.

    Args:
        later: The slow jobs that find_quick() left over.
        waits: Seconds of quiet after the last page call and the maximum
            wait, applied before each job.
        urgent: Whether the jobs are for visible sounds. Other sequences
            get only TIMED_SHARE of the time.
        run: Analyze one sequence job and return its facts.

    Returns:
        Whether a displayed row changed and the sound IDs requiring another
        analysis because an edit invalidated their results.
    """
    headers = [each for each in later if isinstance(each[2], HeaderJob)]
    found, edited = _find_headers(session, headers, waits)
    for sound_id, state, job, before in later:
        if isinstance(job, HeaderJob):
            continue

        scheduling.wait_while_held()
        scheduling.wait_for_calls(*waits)

        # pysar_core only reads the archive here. Discard and retry the result
        # if an edit changes the archive while the job runs.
        started = time.monotonic()
        try:
            with simulations.sliced():
                facts = run(job)
            if job.sequence is None and not urgent:
                elapsed = time.monotonic() - started
                time.sleep(elapsed * (1 / TIMED_SHARE - 1))
        except Exception:
            if session.archive.history.state is not state:
                edited.append(sound_id)
                continue

            # Store empty facts so the sound isn't retried forever.
            logger.exception("couldn't work out sound %s of %s", sound_id, session.title)
            facts = Facts()

        with session.lock:
            try:
                sound = session.sound(sound_id)
            except SessionError:
                continue

            if sound.archive.history.state is not state:
                edited.append(sound_id)
                continue

            store(sound.archive, sound_id, facts=facts)
            found = shown(sound_id, sound).look != before.look or found

    return found, edited


def _find_headers(
    session: Session, later: list[tuple[int, object, HeaderJob, Shown]], waits: tuple[float, float]
) -> tuple[bool, list[int]]:
    """Read stream headers in a helper process and store the returned facts.

    Returns:
        Whether a displayed row changed and the sound IDs requiring another
        analysis because an edit invalidated their results.
    """
    if not later:
        return False, []

    scheduling.wait_while_held()
    scheduling.wait_for_calls(*waits)
    try:
        jobs = [job for _, _, job, _ in later]
        read = header_workers.facts_of(jobs)
    except Exception:
        logger.exception("couldn't read the stream headers of %s", session.title)

        # Store empty facts so the sounds aren't retried forever.
        read = [Facts()] * len(later)

    found = False
    edited: list[int] = []
    left = list(zip(later, read, strict=True))
    left.reverse()
    while left:
        scheduling.wait_while_held()
        scheduling.wait_for_calls(*waits)
        time.sleep(YIELD_SECONDS)
        with session.lock:
            end = time.monotonic() + SLICE_SECONDS
            while left and time.monotonic() < end and not scheduling.held():
                (sound_id, state, _, before), facts = left.pop()
                try:
                    sound = session.sound(sound_id)
                except SessionError:
                    continue

                if sound.archive.history.state is not state:
                    edited.append(sound_id)
                    continue

                store(sound.archive, sound_id, facts=facts)
                found = shown(sound_id, sound).look != before.look or found

    return found, edited


def store_timed(
    session: Session,
    timed: list[timing_workers.Timed],
    take: Callable[[int], tuple[object, Shown, bool] | None],
) -> tuple[bool, bool, list[int]]:
    """Store the facts and durations that the timing processes sent back.

    Args:
        take: Remove an outstanding request and return its archive state,
            previous display state and visible-row flag. Return None if the
            sound no longer has an outstanding request.

    Returns:
        Whether a displayed row changed, whether any result belongs to a
        visible sound and the sound IDs to analyze again.
    """
    found = urgent = False
    again = []
    with session.lock:
        archive = session.archive
        for sound_id, kept, duration in timed:
            taken = take(sound_id)
            if taken is None:
                continue

            state, before, page = taken
            urgent = urgent or page
            try:
                sound = session.sound(sound_id)
            except SessionError:
                continue

            if sound.archive.history.state is not state or kept is None:
                # The worker may hold an older archive without this sound.
                # Retry against the current archive state.
                again.append(sound_id)
                continue

            facts = Facts(*kept)
            store(archive, sound_id, facts=facts)
            if isinstance(duration, Duration):
                sequence_passes.remember(archive.history, state, sound.item, duration)
            found = shown(sound_id, sound).look != before.look or found

    return found, urgent, again
