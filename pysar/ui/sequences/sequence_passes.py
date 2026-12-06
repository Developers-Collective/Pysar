import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any
from weakref import WeakKeyDictionary, ref

from pysar_core.model.history import History
from pysar_core.playback.timing import timed_performance
from pysar_core.rendering.instruments import Banks
from pysar_core.sequence.events import Event, NoteOn
from pysar_core.sequence.voices import VoiceInfo
from pysar_core.sounds.timing import Duration

# Number of archive history states retained for undo and redo timing results.
KEPT_STATES = 4

# Retain passes for sounds most recently timed by the player.
MAX_PASSES = 4

# Bound each history state's overview cache, ordered by most recent use.
MAX_OVERVIEWS = 32


class Voices:
    """A bank wrapper that records the voices requested during playback.

    The lengths dictionary maps voice IDs to wave durations in seconds. A
    duration is None if the voice has no known end or the bank has no matching
    voice. The programs dictionary records each track's bank and program pairs
    in the order they were used.
    """

    def __init__(self, banks: Banks) -> None:
        self.banks = banks
        self.lengths: dict[int, float | None] = {}

        # Per track, in first-played order. Dict keys act as an ordered set.
        self.programs: dict[int, dict[tuple[int, int], None]] = {}

    def voice_info(self, note: NoteOn) -> VoiceInfo | None:
        info = self.banks.voice_info(note)
        self.lengths[note.voice] = None if info is None else info.duration
        self.programs.setdefault(note.track, {})[note.bank, note.program] = None
        return info


@dataclass(frozen=True, slots=True, eq=False)
class Pass:
    """The events and voice information captured during a timing pass.

    The played value records how many seconds the sequence player simulated.
    """

    events: list[Event]
    played: float
    voices: Voices


@dataclass(slots=True, eq=False)
class _Flight:
    """An in-progress timing pass that concurrent callers wait on.

    keep is True when at least one caller asked duration() to retain the Pass.
    """

    done: threading.Event = field(default_factory=threading.Event)
    keep: bool = False


# Per history: [(state, {id(item): (item, duration)})], newest state first.
_durations: WeakKeyDictionary[History, list[tuple[object, dict[int, tuple[Any, Duration]]]]] = WeakKeyDictionary()

# id(item) -> (item, weak History ref, state, Pass). Weak ref avoids keeping a
# closed archive alive.
_passes: OrderedDict[int, tuple[Any, ref[History], object, Pass]] = OrderedDict()

# Maps id(item) to (item, _Flight) for the sounds that are being timed now.
_flights: dict[int, tuple[Any, _Flight]] = {}

# Per history: [(state, OrderedDict[sound_id, overview])], newest state first.
_overviews: WeakKeyDictionary[History, list[tuple[object, OrderedDict[int, dict[str, Any]]]]] = WeakKeyDictionary()
_lock = threading.Lock()


def duration(sound: Any, *, keep: bool = False) -> Duration:
    """Return the sound's duration for its current archive state.

    Reuse a cached duration when available. Otherwise simulate playback and
    cache the result if the archive has not changed. Concurrent callers wait
    for an existing timing pass for the same sound. Playback errors propagate
    to the caller.

    Args:
        keep: Retain the events of a newly simulated pass for take_pass(). A
            cached duration does not trigger another pass to collect events.
    """
    item, history = sound.item, sound.archive.history
    while True:
        with _lock:
            state = history.state
            cached = _known_duration(history, state, item)
            if cached is not None:
                return cached

            flying = _flights.get(id(item))
            if flying is None:
                flight = _Flight(keep=keep)
                _flights[id(item)] = (item, flight)
                break

            flying[1].keep = flying[1].keep or keep

        flying[1].done.wait()

    timed: tuple[Duration, Pass | None] | None = None
    try:
        timed = _timed(sound)
    finally:
        with _lock:
            del _flights[id(item)]

            # Skip caching if an edit happened while timing was running.
            if timed is not None and history.state is state and not history.editing:
                _remember(history, state, item, timed[0])
                if timed[1] is not None and flight.keep:
                    _keep(item, history, state, timed[1])

        flight.done.set()

    return timed[0]


def known(history: History, state: object, item: Any) -> Duration | None:
    """Return the cached Duration of item in state, or None if unknown."""
    with _lock:
        return _known_duration(history, state, item)


def remember(history: History, state: object, item: Any, found: Duration) -> None:
    """Cache found as item's Duration if history is still at state."""
    with _lock:
        if history.state is state and not history.editing:
            _remember(history, state, item, found)


def remember_overview(
    history: History,
    state: object,
    sound_id: int,
    overview: dict[str, Any],
) -> None:
    """Cache sound_id's overview if history is still at state."""
    with _lock:
        if history.state is not state or history.editing:
            return

        states = _overviews.setdefault(history, [])
        for each, candidate in states:
            if each is state:
                cached = candidate
                break
        else:
            cached = OrderedDict()
            states.insert(0, (state, cached))
            del states[KEPT_STATES:]

        cached[sound_id] = overview
        cached.move_to_end(sound_id)
        while len(cached) > MAX_OVERVIEWS:
            cached.popitem(last=False)


def overview(history: History, state: object, sound_id: int) -> dict[str, Any] | None:
    """Return the sound's cached overview for the given history state.

    Mark an existing overview as recently used. Return None if no overview is
    cached for this sound and state.
    """
    with _lock:
        for each, cached in _overviews.get(history, ()):
            if each is state:
                found = cached.get(sound_id)
                if found is not None:
                    cached.move_to_end(sound_id)

                return found

    return None


def overviews(history: History, state: object) -> list[tuple[int, dict[str, Any]]]:
    """List cached (sound_id, overview) pairs for state, most recent first."""
    with _lock:
        for each, cached in _overviews.get(history, ()):
            if each is state:
                return list(reversed(cached.items()))

    return []


def take_pass(sound: Any) -> Pass | None:
    """Remove and return the sound's retained timing pass.

    Return None if no pass is retained for the current archive state. Each
    retained pass can only be retrieved once.
    """
    item, history = sound.item, sound.archive.history
    with _lock:
        if not _kept(item, history, history.state):
            return None

        return _passes.pop(id(item))[3]


def _timed(sound: Any) -> tuple[Duration, Pass | None]:
    """Time sound with pysar_core and capture its Pass when supported."""
    voices: list[Voices] = []

    def asked(banks: Banks) -> Voices:
        voices.append(Voices(banks))
        return voices[-1]

    found, performance = timed_performance(
        sound.archive.model,
        sound.item,
        directory=sound.archive.external_files,
        voices=asked,
    )
    if performance is None or not voices:
        return found, None

    return found, Pass(performance.events, performance.duration, voices[0])


def _known_duration(history: History, state: object, item: Any) -> Duration | None:
    """Look up a cached duration. Caller must hold _lock."""
    for each, cached in _durations.get(history, ()):
        if each is state:
            found = cached.get(id(item))
            if found is not None and found[0] is item:
                return found[1]

            return None

    return None


def _kept(item: Any, history: History, state: object) -> bool:
    """Check for a Pass stored for item in state. Caller must hold _lock."""
    kept = _passes.get(id(item))
    return kept is not None and kept[0] is item and kept[1]() is history and kept[2] is state


def _keep(item: Any, history: History, state: object, played: Pass) -> None:
    """Store played and evict dead or oldest passes. Caller must hold _lock."""
    for key, kept in list(_passes.items()):
        if kept[1]() is None:
            del _passes[key]

    # Weakref callbacks could deadlock if GC runs on a thread holding _lock.
    _passes[id(item)] = (item, ref(history), state, played)
    _passes.move_to_end(id(item))
    while len(_passes) > MAX_PASSES:
        _passes.popitem(last=False)


def _remember(history: History, state: object, item: Any, found: Duration) -> None:
    """Store found under state. Caller must hold _lock."""
    states = _durations.setdefault(history, [])
    for each, candidate in states:
        if each is state:
            durations = candidate
            break
    else:
        durations = {}
        states.insert(0, (state, durations))
        del states[KEPT_STATES:]

    durations[id(item)] = (item, found)
