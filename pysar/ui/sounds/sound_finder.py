import logging
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Iterable
from typing import Any

from pysar_core.errors import UnsupportedError
from pysar_core.model import sources
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.jaudio_game.profiles import game_profile
from pysar_core.playback.renderers import renderer_for

from pysar.ui.playback import scheduling, simulations, timing_workers
from pysar.ui.sessions.sessions import Session
from pysar.ui.sounds import header_workers
from pysar.ui.sounds.finder_queue import Flight, Landings, Pending
from pysar.ui.sounds.finder_work import find_quick, find_slow, most_played, store_timed
from pysar.ui.sounds.sound_facts import UNREADABLE, SequenceJob, run
from pysar.ui.sounds.sound_states import Shown, known_all, persist

_Pending = Pending

logger = logging.getLogger(__name__)

# Analyse 64 sounds per batch. Notification intervals are measured in seconds.
# Visible rows update sooner than offscreen sounds, whose results affect only
# filter counts. Refreshing those counts scans the archive in Python and can
# delay audio callbacks in large archives, so playback uses a longer interval.
BATCH = 64
TELL_SECONDS = 0.5
TELL_REST_SECONDS = 3.0
TELL_REST_PLAYING_SECONDS = 10.0

# Minimum interval between partial cache writes, in seconds.
KEEP_SECONDS = 15.0

# Delay analysis while the host handles calls from the page. Visible sounds
# wait only for an active call, while offscreen sounds also wait for a quiet
# interval. Cap each wait so analysis still progresses during continuous use.
URGENT_WAIT_SECONDS = 0.25
REST_WAIT_SECONDS = 1.0
QUIET_SECONDS = 0.3

# Delay offscreen analysis after an edit, in seconds.
EDIT_QUIET_SECONDS = 1.0

# Wait for the opening calls to finish before warming playback caches. The
# interval is measured in seconds.
WARM_QUIET_SECONDS = 0.1


def _warm_up(session: Session) -> None:
    """Start timing workers and warm playback caches for an archive.

    For archives whose sequences can play any bank, decode the banks and a
    sound from the most-referenced sequence file to reduce the first playback
    delay. Also preload game metadata when the archive has a known game profile.

    Capture archive references under the session lock. Decode outside the
    lock because decoding does not modify the archive.
    """
    # Warmup affects the first playback, so give it the same priority as
    # analysis of visible sound rows.
    scheduling.wait_while_held()
    scheduling.wait_for_calls(WARM_QUIET_SECONDS, URGENT_WAIT_SECONDS)
    with session.lock:
        archive = session.archive
        model = archive.model
        sound = most_played(archive)
        if sound is None:
            return

        warm_banks = capabilities_of(model).archive_banks
        item, where = sound.item, archive.external_files

    # Create the shared pool now, outside the session lock. Later clicks reuse
    # it with its memory limits. DS, CTR and CAFE archives need the pool but
    # not the bank warmup below.
    simulations.pool_of(session)
    if not warm_banks:
        return

    try:
        renderer_for(model, item, directory=where).load()
        sources.code_of(model, item)
    except (*UNREADABLE, UnsupportedError):
        # Playing the sound reports the error.
        pass
    if game_profile(model) is not None:
        # Warm the game metadata cache used by archive details.
        simulations.ask(
            session,
            timing_workers.GAME_INFO,
            (0,),
            lambda answer: None,
            timing_workers.REST,
            (timing_workers.GAME_INFO, 0),
        )


class Finder:
    """Resolve sound states in the background and notify affected pages.

    Visible sounds take priority over offscreen sounds. Quick checks hold the
    session lock in short slices. Slow sequence analysis and header reads run
    outside the lock or in helper processes to keep playback responsive.

    Args:
        found: Receives the session ID on Finder's threads when results or
            completion need a page refresh. Ongoing visible work uses
            TELL_SECONDS between updates. Offscreen work uses TELL_REST_SECONDS
            or TELL_REST_PLAYING_SECONDS during playback. Completion can notify
            sooner.
    """

    def __init__(self, found: Callable[[str], None]) -> None:
        self._found = found
        self._pending: OrderedDict[str, Pending] = OrderedDict()
        self._changed: dict[str, bool] = {}
        self._states: dict[str, object] = {}
        self._kept: dict[str, float] = {}
        self._warming: OrderedDict[str, Session] = OrderedDict()
        self._opened: dict[str, Session] = {}
        self._flights: dict[str, Flight] = {}

        self._landings = Landings(self._landed)
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._thread: threading.Thread | None = None
        self._timing_finely = False

    def later(
        self,
        session: Session,
        urgent: Iterable[int],
        rest: Iterable[int] = (),
        *,
        incomplete: bool = False,
        state: object = None,
    ) -> None:
        """Queue visible sounds as urgent work and other sounds as rest.

        Args:
            incomplete: Notify the page when previously unknown sounds have
                completed analysis.
            state: The archive state that produced this request. A change from
                the previous request delays offscreen work by EDIT_QUIET_SECONDS
                so a burst of edits does not restart analysis each time. None
                leaves the remembered state and quiet period unchanged.
        """
        urgent = list(dict.fromkeys(urgent))
        rest = set(rest)
        if not urgent and not rest:
            return

        hurried: list[int] = []
        with self._lock:
            now = time.monotonic()
            pending = self._pending.get(session.id)
            if pending is None:
                pending = self._pending[session.id] = Pending(session, told=now)
            if state is not None:
                before = self._states.get(session.id)
                if before is not None and before is not state:
                    pending.quiet_until = now + EDIT_QUIET_SECONDS
                self._states[session.id] = state
            flight = self._flights.get(session.id)
            if flight is not None:
                # Timing processes already own these sounds. Raise the priority
                # of visible sounds without queuing their analysis twice.
                hurried = [sound_id for sound_id in urgent if sound_id in flight.sounds]
                urgent = [sound_id for sound_id in urgent if sound_id not in flight.sounds]
                rest.difference_update(flight.sounds)
            pending.urgent = list(dict.fromkeys([*urgent, *pending.urgent]))
            pending.add_rest(rest.difference(urgent))
            pending.incomplete |= incomplete
            self._start()
            self._wake.notify()
        if hurried and flight is not None:
            flight.pool.time(hurried, timing_workers.PAGE)

    def _start(self) -> None:
        """Start the thread if needed. Call with self._lock held."""
        if self._thread is None:
            simulations.switch_quickly()
            self._thread = threading.Thread(target=self._work, name="pysar-sound-states", daemon=True)
            self._thread.start()

    def warm(self, session: Session) -> None:
        """Register an opened archive and queue playback preparation.

        Preparation runs after visible sound analysis. Uncached sounds are
        queued even when the archive is in a background tab. Notify its page
        as their results become available.
        """
        self._register(session, warm=True)

    def woke(self, session: Session) -> None:
        """Register an archive reloaded after its idle session was unloaded.

        Analyse only sounds missing from the restored cache. Skip playback
        preparation and start timing processes only when requested.
        """
        self._register(session, warm=False)

    def _register(self, session: Session, warm: bool) -> None:
        simulations.register(session, lambda timed: self._land(session, timed), lambda reason: self._ground(session))
        with session.lock:
            every = known_all(session.archive, len(session.archive.sounds))
        with self._lock:
            if warm:
                self._warming[session.id] = session
            self._opened[session.id] = session
            self._start()
            self._wake.notify()
        if not every.unknown:
            # The cache had every sound. Its timing processes only serve clicks.
            simulations.settle(session)
        self.later(session, [], every.unknown, incomplete=bool(every.unseen))

    def forget(self, session_id: str) -> None:
        """Release analysis work for an archive that closes or unloads.

        Preserve completed analysis and cached durations when the archive
        still matches its source file. Closed archives are cached on a separate
        thread. Archives about to unload are cached before releasing their data.
        """
        with self._lock:
            self._warming.pop(session_id, None)
            session = self._opened.pop(session_id, None)
            pending = self._pending.pop(session_id, None)
            self._changed.pop(session_id, None)
            self._states.pop(session_id, None)
            self._kept.pop(session_id, None)
            self._flights.pop(session_id, None)
            self._landings.drop(session_id)

        # Don't block the thread that closes the tab.
        simulations.close(session_id, wait=False)
        if session is None and pending is not None:
            session = pending.session
        if session is None or session.sleeping:
            return

        if session.closed:
            # Not a daemon, so quitting waits for the write.
            threading.Thread(target=self._keep, args=(session,), name="pysar-sound-states-keep").start()
        else:
            # Cache before unloading the archive. Reading the archive afterward
            # would reload it.
            self._keep(session)

    def close(self) -> None:
        """Stop all sequence timing processes and the header helper."""
        with self._lock:
            sessions = list(self._opened)
            self._flights.clear()
        for session_id in sessions:
            simulations.close(session_id)
        header_workers.stop()

    def _work(self) -> None:
        while True:
            with self._lock:
                pending = self._next()
                if not isinstance(pending, Session):
                    urgent = bool(pending.urgent)
                    if urgent:
                        ids, pending.urgent = pending.urgent[:BATCH], pending.urgent[BATCH:]
                    else:
                        ids = pending.take_rest(BATCH)
                    pending.rest.difference_update(ids)
                    session = pending.session
            if isinstance(pending, Session):
                try:
                    # Run even while a sound plays. The first click would wait
                    # for this decoding otherwise.
                    _warm_up(pending)
                except Exception:
                    logger.exception("reading ahead the sounds of %s failed", pending.title)
                del pending
                continue

            try:
                found = self._find(session, ids, urgent)
            except Exception:
                logger.exception("working out the sounds of %s failed", session.title)
                found = False
            if self._tell(session.id, found, urgent):
                self._done(session)
            elif not urgent and self._keeping_due(session.id):
                # Preserve progress if the archive closes before analysis ends.
                self._keep(session)
            del pending, session

    def _done(self, session: Session) -> None:
        """Cache completed analysis and return timing processes to playback."""
        self._keep(session, partial=False)
        simulations.settle(session)

    def _keeping_due(self, session_id: str) -> bool:
        with self._lock:
            if session_id not in self._pending:
                # Closed meanwhile. forget() already wrote it.
                return False

            now = time.monotonic()
            last = self._kept.setdefault(session_id, now)
            if now - last < KEEP_SECONDS:
                return False

            self._kept[session_id] = now
            return True

    def _keep(self, session: Session, partial: bool = True) -> None:
        try:
            persist(session, partial=partial)
        except Exception:
            logger.exception("caching the sound states of %s failed", session.title)

    def _next(self) -> "Pending | Session":
        """Wait for queued analysis or archive warmup work.

        Call with self._lock held. Visible sounds take priority over warmup.
        Offscreen sounds come last, ordered by request age and delayed after
        edits until their quiet period ends.
        """
        while True:
            now = time.monotonic()
            for pending in self._pending.values():
                if pending.urgent:
                    self._fine(True)
                    return pending

            if self._warming:
                self._fine(True)
                return self._warming.popitem(last=False)[1]

            for pending in self._pending.values():
                if pending.rest and pending.quiet_until <= now:
                    self._fine(True)
                    return pending

            waits = [each.quiet_until - now for each in self._pending.values() if each.rest]
            timeout = None
            if waits:
                timeout = max(0.0, min(waits))

            # Timing processes and the header helper may still have work
            # while this thread has no queued analysis ready to run.
            self._fine(False)
            self._wake.wait(timeout)

    def _fine(self, on: bool) -> None:
        """Enable or disable finer Windows timers for this worker.

        Call with self._lock held.
        """
        if on != self._timing_finely:
            self._timing_finely = on
            simulations.fine_timers(on)

    def _tell(self, session_id: str, found: bool, urgent: bool = False) -> bool:
        """Notify the page of new results and return whether analysis is done.

        Notify after visible sounds finish, at intervals during remaining work
        and when the archive finishes. Skip notifications with no new results.
        """
        with self._lock:
            pending = self._pending.get(session_id)
            changed = self._changed.get(session_id, False) or found
            flight = self._flights.get(session_id)
            flying = flight is not None and bool(flight.sounds)

            # Visible analysis is complete only after the timing processes
            # return their outstanding results for visible sounds.
            page_flying = flight is not None and any(page for _, _, page in flight.sounds.values())
            done = (pending is None or (not pending.urgent and not pending.rest)) and not flying
            incomplete = pending is not None and pending.incomplete
            now = time.monotonic()
            due = (
                done
                or (urgent and pending is not None and not pending.urgent and not page_flying)
                or (pending is not None and now - pending.told >= _tell_gap(urgent))
            )
            if done:
                self._pending.pop(session_id, None)
            if not due or not (changed or (done and incomplete)):
                self._changed[session_id] = changed
                return done

            # Refreshing the page queues another request if results are missing.
            self._changed[session_id] = False
            if not done and pending is not None:
                pending.told, pending.incomplete = now, False
        try:
            self._found(session_id)
        except Exception:
            logger.exception("telling the page about the sounds of %s failed", session_id)
        return done

    def _find(self, session: Session, ids: list[int], urgent: bool = True) -> bool:
        """Analyse sounds in ID order and return whether a shown row changed.

        Sequences go to the archive's timing processes if it has them. Otherwise
        non-page sequences that need timing get TIMED_SHARE of the time.
        """
        with self._lock:
            flight = self._flights.get(session.id)
            flying = set(flight.sounds) if flight is not None else set()
        pending = sorted(set(ids) - flying, reverse=True)

        if urgent:
            waits = (0.0, URGENT_WAIT_SECONDS)
        else:
            waits = (QUIET_SECONDS, REST_WAIT_SECONDS)

        found, later = find_quick(session, pending, waits)
        later = self._offload(session, later, urgent)
        slow_found, edited = find_slow(session, later, waits, urgent, run)
        if edited:
            # An edit invalidated these results while analysis was running.
            if urgent:
                self.later(session, edited)
            else:
                self.later(session, [], edited)

        return slow_found or found

    def _offload(
        self, session: Session, later: list[tuple[int, object, Any, Shown]], urgent: bool
    ) -> list[tuple[int, object, Any, Shown]]:
        """Hand the sequence jobs to the archive's timing processes.

        Queue requests even while the processes are starting. Send sequences
        with decoded commands too: static analysis cannot classify every
        sequence, and timing the rest here competes with playback for the GIL.

        Returns:
            The jobs not handed off.
        """
        sequences = [each for each in later if isinstance(each[2], SequenceJob)]
        if not sequences:
            return later

        flight = self._flight(session)
        if flight is None:
            return later

        with self._lock:
            if self._flights.get(session.id) is not flight:
                return later

            for sound_id, state, _, before in sequences:
                flight.sounds[sound_id] = (state, before, urgent)
        ids = [sound_id for sound_id, *_ in sequences]
        priority = timing_workers.PAGE if urgent else timing_workers.REST
        flight.pool.time(ids, priority)
        return [each for each in later if not isinstance(each[2], SequenceJob)]

    def _flight(self, session: Session) -> Flight | None:
        """Return requests for the current timing pool, or None if unavailable.

        Start or replace the pool if needed. Requeue sounds assigned to the
        previous pool when it has stopped.
        """
        pool = simulations.pool_of(session)
        with self._lock:
            flight = self._flights.get(session.id)
            if flight is not None and flight.pool is pool:
                return flight

            left = list(flight.sounds) if flight is not None else []
            if pool is None:
                self._flights.pop(session.id, None)
                flight = None
            else:
                flight = self._flights[session.id] = Flight(pool)
        if left:
            self.later(session, [], left)
        return flight

    def _land(self, session: Session, timed: list[timing_workers.Timed]) -> None:
        """Queue timing results for the landing thread."""
        self._landings.add(session, timed)

    def _landed(self, session: Session, timed: list[timing_workers.Timed]) -> None:
        """Store sound facts and durations for playback from timing results."""
        with self._lock:
            flight = self._flights.get(session.id)
        if flight is None:
            return

        def take(sound_id: int) -> tuple[object, Shown, bool] | None:
            with self._lock:
                return flight.sounds.pop(sound_id, None)

        found, urgent, again = store_timed(session, timed, take)
        if again:
            self.later(session, [], again)
        if self._tell(session.id, found, urgent):
            self._done(session)

    def _ground(self, session: Session) -> None:
        """Requeue unfinished sounds when their timing processes stop."""
        with self._lock:
            flight = self._flights.pop(session.id, None)
            left = list(flight.sounds) if flight is not None else []
        if left:
            self.later(session, [], left)


def _tell_gap(urgent: bool) -> float:
    """Return the notification interval in seconds for unfinished analysis."""
    if urgent:
        return TELL_SECONDS

    if simulations.is_playing():
        return TELL_REST_PLAYING_SECONDS

    return TELL_REST_SECONDS
