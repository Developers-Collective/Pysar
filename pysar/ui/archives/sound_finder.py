"""The background thread that works out the sound list's states (sound_states.py).

Finder takes the page's sounds first, then the rest of each archive for the filters' counts.
Quick work runs under the session's lock in slices of SLICE_SECONDS. Slow work runs outside
it: timing a sequence and reading a stream file's header. An unedited archive's sequences
go to its timing processes (simulations.py, timing_workers.py). They start as it opens.
Archives without them, like edited ones, are timed here in slices while a sound plays
(simulations.sliced()). Sequences beyond the page's then get only TIMED_SHARE of the time.

Finder has to stay out of the page's way. While a thread runs Python, a page call has to win
back the GIL every time it releases it. At Python's default 5 ms switch interval that made
page calls several times slower. So Finder lowers the interval (simulations.switch_quickly())
and waits while the page is calling (scheduling.calling()). It also waits while
scheduling.hold() is in effect, as when the user waits for a sound to start.

Results are cached on disk when an archive is done, every KEEP_SECONDS meanwhile, and on
close (sound_states.persist()).
"""

import heapq
import logging
import threading
import time
from collections import Counter, OrderedDict, deque
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import Any

from pysar_core.errors import UnsupportedError
from pysar_core.model import items as model_items
from pysar_core.model import sources
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.jaudio_game.profiles import game_profile
from pysar_core.playback.renderers import renderer_for
from pysar_core.sounds.timing import Duration

from pysar.ui.playback import empty_sounds, scheduling, simulations, timing_workers
from pysar.ui.sequences import sequence_passes
from pysar.ui.archives.sessions import Session, SessionError
from pysar.ui.archives.sound_facts import UNREADABLE, Facts, HeaderJob, SequenceJob, run
from pysar.ui.archives.sound_states import Shown, known_all, persist, shown, store, work_out

logger = logging.getLogger(__name__)

# Longest hold of the session's lock per slice, and the pause between slices
SLICE_SECONDS = empty_sounds.SLICE_SECONDS
YIELD_SECONDS = empty_sounds.YIELD_SECONDS
# Sounds per batch. The TELL constants are the shortest gaps between updates to the page
# for its own sounds and for the rest. The rest only show in the filters' counts. Finder
# also tells the page once it's done.
BATCH = 64
TELL_SECONDS = 0.5
TELL_REST_SECONDS = 3.0
# Shortest gap between partial cache writes while Finder works through an archive
KEEP_SECONDS = 15.0
# Finder waits out the page's calls (scheduling.calling()). With the page's sounds it waits
# while a call runs. With the rest it waits until QUIET_SECONDS after the last call. Each wait
# is capped per sound so Finder still gets through while the user keeps the page busy.
URGENT_WAIT_SECONDS = 0.25
REST_WAIT_SECONDS = 1.0
QUIET_SECONDS = 0.3
# How long the rest of an archive waits after an edit (see Finder.later())
EDIT_QUIET_SECONDS = 1.0
# Quiet time before reading ahead a new archive's first sound (_warm_up()). The calls that
# show an archive come back to back.
WARM_QUIET_SECONDS = 0.1
# Share of the time spent timing sequences beyond the page's here, without timing processes.
# Finder rests as long again after each so the app and playback keep their pace.
TIMED_SHARE = 0.5


def _warm_up(session: Session) -> None:
    """Start an archive's timing processes and read ahead what its first sound plays.

    For archives whose sequences can play any of their banks (JAudio), this decodes every
    bank and the most-played sequence file. pysar_core keeps them, so the first click
    starts in milliseconds. It also has the timing processes read the game's tables. The
    slow part runs outside the session's lock since pysar_core only reads the archive.
    """
    # The first click needs this as much as the page's sounds. So wait only for the calls
    # that show the archive, not the longer quiet the rest waits for.
    scheduling.wait_while_held()
    scheduling.wait_for_calls(WARM_QUIET_SECONDS, URGENT_WAIT_SECONDS)
    with session.lock:
        archive = session.archive
        model = archive.model
        sound = _most_played(archive)
        if sound is None:
            return
        warm_banks = capabilities_of(model).archive_banks
        item, where = sound.item, archive.external_files
    # Create the shared pool now, outside the session lock. Later clicks reuse it with its
    # memory limits. DS, CTR and CAFE archives need the pool but not the bank warmup below.
    simulations.pool_of(session)
    if not warm_banks:
        return
    try:
        renderer_for(model, item, directory=where).load()
        sources.code_of(model, item)
    except (*UNREADABLE, UnsupportedError):
        # Playing the sound reports the error
        pass
    if game_profile(model) is not None:
        # The game's tables for the inspector (archive_info.py), read by the timing processes
        simulations.ask(session, timing_workers.GAME_INFO, (0,), lambda answer: None, timing_workers.REST,
                        (timing_workers.GAME_INFO, 0))


def _most_played(archive: Any) -> Any:
    """Get the first sound of the most-played sequence file, skipping JAudio1's SE engine.

    None if there's no such sound. Call with the session's lock held.
    """
    items = archive.model.sounds
    files = Counter(id(item.file) for item in items if isinstance(item, model_items.SequenceSound))
    if not files:
        return None
    most = files.most_common(1)[0][0]
    for sound_id, item in enumerate(items):
        if isinstance(item, model_items.SequenceSound) and id(item.file) == most:
            sound = archive.sounds[sound_id]
            if not sound.se_engine:
                return sound
    return None


@dataclass(eq=False)
class _Pending:
    session: Session
    # The page's sounds in order, and the rest of the archive
    urgent: list[int] = field(default_factory=list)
    rest: set[int] = field(default_factory=set)
    # Whether the page saw unknown sounds, and when it was last told
    incomplete: bool = False
    told: float = 0.0
    # After an edit the rest wait until this monotonic time
    quiet_until: float = 0.0


@dataclass(eq=False)
class _Flight:
    """An archive's sounds that are out with its timing processes.

    Maps each sound id to the archive state it was sent for, what the list showed then, and
    whether it's one of the page's sounds.
    """
    pool: timing_workers.TimingPool
    sounds: dict[int, tuple[object, Shown, bool]] = field(default_factory=dict)


class Finder:
    """Works out unknown sound states on a background thread.

    See the module docstring for how it shares the lock and the GIL. Timing processes get
    the page's sequences at timing_workers.PAGE priority and the rest after.

    Args:
        found: Called with a session id when the page should ask for that archive's rows
            again. That's at most every TELL_SECONDS for the page's sounds, every
            TELL_REST_SECONDS for the rest, and once when done. Called on Finder's threads.
    """

    def __init__(self, found: Callable[[str], None]) -> None:
        self._found = found
        self._pending: OrderedDict[str, _Pending] = OrderedDict()
        # By session: whether there's news the page hasn't heard, and the archive state of
        # the last request
        self._changed: dict[str, bool] = {}
        self._states: dict[str, object] = {}
        # By session: when the cache was last written
        self._kept: dict[str, float] = {}
        # Archives that just opened and wait for _warm_up()
        self._warming: OrderedDict[str, Session] = OrderedDict()
        # Open archives, and the sounds out with their timing processes
        self._opened: set[str] = set()
        self._flights: dict[str, _Flight] = {}
        # Timing results are taken on their own thread. The pool's thread has to stay free
        # to answer clicked sounds even while someone holds the session's lock.
        self._landings: deque[tuple[Session, list[timing_workers.Timed]]] = deque()
        self._landing: threading.Thread | None = None
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._thread: threading.Thread | None = None

    def later(self, session: Session, urgent: Iterable[int], rest: Iterable[int] = (), *, incomplete: bool = False,
              state: object = None) -> None:
        """Queue sounds to work out: urgent (the page's) first, then rest.

        Args:
            incomplete: The page saw unknown sounds and should hear once they're known.
            state: The archive state the page asked in. When it differs from the last one,
                the rest wait EDIT_QUIET_SECONDS. A burst of edits then doesn't redo the
                whole archive each time.
        """
        urgent, rest = list(dict.fromkeys(urgent)), set(rest)
        if not urgent and not rest:
            return
        hurried: list[int] = []
        with self._lock:
            now = time.monotonic()
            pending = self._pending.get(session.id)
            if pending is None:
                pending = self._pending[session.id] = _Pending(session, told=now)
            if state is not None:
                before = self._states.get(session.id)
                if before is not None and before is not state:
                    pending.quiet_until = now + EDIT_QUIET_SECONDS
                self._states[session.id] = state
            flight = self._flights.get(session.id)
            if flight is not None:
                # Sounds already out with the timing processes come back from there
                # (_offload()). The page's ones get bumped.
                hurried = [sound_id for sound_id in urgent if sound_id in flight.sounds]
                urgent = [sound_id for sound_id in urgent if sound_id not in flight.sounds]
                rest.difference_update(flight.sounds)
            pending.urgent = list(dict.fromkeys([*urgent, *pending.urgent]))
            pending.rest |= rest.difference(urgent)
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
        """Register a just-opened archive with simulations.py and queue its _warm_up().

        The warmup runs after any page's sounds. The sounds the cache didn't have are queued as the rest, so
        a tab in the background counts too. Its page hears once they're known, like after asking for them.
        """
        simulations.register(session, lambda timed: self._land(session, timed), lambda reason: self._ground(session))
        with session.lock:
            every = known_all(session.archive, len(session.archive.sounds))
        with self._lock:
            self._warming[session.id] = session
            self._opened.add(session.id)
            self._start()
            self._wake.notify()
        self.later(session, [], every.unknown, incomplete=bool(every.unseen))

    def forget(self, session_id: str) -> None:
        """Drop a closed archive. Writes a partial cache entry if it wasn't done."""
        with self._lock:
            self._warming.pop(session_id, None)
            self._opened.discard(session_id)
            pending = self._pending.pop(session_id, None)
            self._changed.pop(session_id, None)
            self._states.pop(session_id, None)
            self._kept.pop(session_id, None)
            self._flights.pop(session_id, None)
            self._landings = deque(landing for landing in self._landings if landing[0].id != session_id)
        # Don't block the thread that closes the tab
        simulations.close(session_id, wait=False)
        if pending is not None:
            self._keep(pending.session)

    def close(self) -> None:
        """Stop all sequence timing processes when the app quits."""
        with self._lock:
            sessions = list(self._opened)
            self._flights.clear()
        for session_id in sessions:
            simulations.close(session_id)

    def _work(self) -> None:
        while True:
            with self._lock:
                pending = self._next()
                if not isinstance(pending, Session):
                    urgent = bool(pending.urgent)
                    if urgent:
                        ids, pending.urgent = pending.urgent[:BATCH], pending.urgent[BATCH:]
                    else:
                        ids = heapq.nsmallest(BATCH, pending.rest)
                    pending.rest.difference_update(ids)
                    session = pending.session
            if isinstance(pending, Session):
                try:
                    # Run even while a sound plays. The first click would wait for this
                    # decoding otherwise.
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
                # Done with the archive. Cache it for next time.
                self._keep(session, partial=False)
            elif not urgent and self._keeping_due(session.id):
                # Save slow work in case the archive closes before Finder is done
                self._keep(session)
            del pending, session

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

    def _next(self) -> "_Pending | Session":
        """Wait for the next piece of work and return it. Call with self._lock held.

        Any archive's page sounds come first. Then a new archive's warmup. Then the rest of
        the archive asked for longest ago that isn't waiting after an edit.
        """
        while True:
            now = time.monotonic()
            pending = next((each for each in self._pending.values() if each.urgent), None)
            if pending is None and self._warming:
                return self._warming.popitem(last=False)[1]
            pending = pending or next((each for each in self._pending.values() if each.rest and each.quiet_until <= now), None)
            if pending is not None:
                return pending
            waits = [each.quiet_until - now for each in self._pending.values() if each.rest]
            self._wake.wait(max(0.0, min(waits)) if waits else None)

    def _tell(self, session_id: str, found: bool, urgent: bool = False) -> bool:
        """Tell the page about new results when it's due.

        It's due once the page's sounds are done, now and then while work remains, and when
        the archive is done.

        Returns:
            Whether the archive is done.
        """
        with self._lock:
            pending = self._pending.get(session_id)
            changed = self._changed.get(session_id, False) or found
            flight = self._flights.get(session_id)
            flying = flight is not None and bool(flight.sounds)
            # The page's sounds still out with the timing processes. They're told together
            # with the rest of the page's.
            page_flying = flight is not None and any(page for _, _, page in flight.sounds.values())
            done = (pending is None or (not pending.urgent and not pending.rest)) and not flying
            incomplete = pending is not None and pending.incomplete
            now = time.monotonic()
            due = (done or (urgent and pending is not None and not pending.urgent and not page_flying)
                   or (pending is not None and now - pending.told >= (TELL_SECONDS if urgent else TELL_REST_SECONDS)))
            if done:
                self._pending.pop(session_id, None)
            if not due or not (changed or (done and incomplete)):
                self._changed[session_id] = changed
                return done
            # The page asks for its rows again. Its next later() sets incomplete if needed.
            self._changed[session_id] = False
            if not done and pending is not None:
                pending.told, pending.incomplete = now, False
        try:
            self._found(session_id)
        except Exception:
            logger.exception("telling the page about the sounds of %s failed", session_id)
        return done

    def _find(self, session: Session, ids: list[int], urgent: bool = True) -> bool:
        """Work out the sounds, the lowest id first.

        Sequences go to the archive's timing processes if it has them. Otherwise non-page
        sequences that need timing get TIMED_SHARE of the time.

        Returns:
            Whether any shown row changed.
        """
        with self._lock:
            # Sounds already out with the timing processes (_offload())
            flight = self._flights.get(session.id)
            flying = set(flight.sounds) if flight is not None else set()
        pending = sorted(set(ids) - flying, reverse=True)
        # How long to wait out page calls before each sound
        waits = (0.0, URGENT_WAIT_SECONDS) if urgent else (QUIET_SECONDS, REST_WAIT_SECONDS)
        found, later = _find_quick(session, pending, waits)
        later = self._offload(session, later, urgent)
        slow_found, edited = _find_slow(session, later, waits, urgent)
        if edited:
            # Worked out for a state an edit replaced meanwhile
            self.later(session, edited if urgent else [], [] if urgent else edited)
        return slow_found or found

    def _offload(self, session: Session, later: list[tuple[int, object, Any, Shown]], urgent: bool
                 ) -> list[tuple[int, object, Any, Shown]]:
        """Hand the sequence jobs to the archive's timing processes.

        Works while the processes are still starting. Readable code goes too, since
        sequence_loops() can't settle every sequence and timing the rest here competes with
        playback for the GIL.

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
        flight.pool.time([sound_id for sound_id, *_ in sequences], timing_workers.PAGE if urgent else timing_workers.REST)
        return [each for each in later if not isinstance(each[2], SequenceJob)]

    def _flight(self, session: Session) -> _Flight | None:
        """Get the archive's current _Flight, or None without timing processes.

        Sounds sent to processes that have stopped since are queued again.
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
                flight = self._flights[session.id] = _Flight(pool)
        if left:
            self.later(session, [], left)
        return flight

    def _land(self, session: Session, timed: list[timing_workers.Timed]) -> None:
        """Queue timing results for the landing thread."""
        with self._lock:
            self._landings.append((session, timed))
            if self._landing is None:
                self._landing = threading.Thread(target=self._take_landings, name="pysar-timing-landings",
                                                 daemon=True)
                self._landing.start()
            self._wake.notify_all()

    def _take_landings(self) -> None:
        while True:
            with self._lock:
                while not self._landings:
                    self._wake.wait()
                session, timed = self._landings.popleft()
            try:
                self._landed(session, timed)
            except Exception:
                logger.exception("taking the timing results for %s failed", session.title)
            del session, timed

    def _landed(self, session: Session, timed: list[timing_workers.Timed]) -> None:
        """Store timing results like _find() does, plus their durations for the player bar.

        The durations go to sequence_passes.py.
        """
        found = urgent = False
        again = []
        with self._lock:
            flight = self._flights.get(session.id)
        if flight is None:
            return
        with session.lock:
            archive = session.archive
            for sound_id, kept, duration in timed:
                with self._lock:
                    taken = flight.sounds.pop(sound_id, None)
                if taken is None:
                    continue
                state, before, page = taken
                urgent = urgent or page
                try:
                    sound = session.sound(sound_id)
                except SessionError:
                    continue
                if sound.archive.history.state is not state or kept is None:
                    # Edited meanwhile, so work it out again
                    again.append(sound_id)
                    continue
                store(archive, sound_id, facts=Facts(*kept))
                if isinstance(duration, Duration):
                    sequence_passes.remember(archive.history, state, sound.item, duration)
                found = shown(sound_id, sound).look != before.look or found
        if again:
            self.later(session, [], again)
        if self._tell(session.id, found, urgent):
            self._keep(session, partial=False)

    def _ground(self, session: Session) -> None:
        """Requeue what an archive's timing processes held when they stopped.

        New processes or this thread work them out instead.
        """
        with self._lock:
            flight = self._flights.pop(session.id, None)
            left = list(flight.sounds) if flight is not None else []
        if left:
            self.later(session, [], left)


def _find_quick(session: Session, pending: list[int], waits: tuple[float, float]
                ) -> tuple[bool, list[tuple[int, object, SequenceJob | HeaderJob, Shown]]]:
    """Do the quick work for the pending sounds in lock slices (see Finder._find()).

    Pops from the end of pending.

    Returns:
        Whether any shown row changed, and the slow jobs left over.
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
                    # Gone since, e.g. after an undo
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


def _find_slow(session: Session, later: list[tuple[int, object, Any, Shown]], waits: tuple[float, float],
               urgent: bool) -> tuple[bool, list[int]]:
    """Run the slow jobs outside the session's lock (see Finder._find()).

    Returns:
        Whether any shown row changed, and the sounds an edit made meanwhile left to work out again.
    """
    found = False
    edited: list[int] = []
    for sound_id, state, job, before in later:
        scheduling.wait_while_held()
        scheduling.wait_for_calls(*waits)
        # pysar_core only reads the archive here. A result for a state an edit replaced is
        # dropped and worked out again.
        started = time.monotonic()
        try:
            timed = isinstance(job, SequenceJob)
            if timed:
                with simulations.sliced():
                    facts = run(job)
            else:
                facts = run(job)
            if timed and job.sequence is None and not urgent:
                time.sleep((time.monotonic() - started) * (1 / TIMED_SHARE - 1))
        except Exception:
            if session.archive.history.state is not state:
                edited.append(sound_id)
                continue
            # Store empty facts so it isn't retried forever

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
