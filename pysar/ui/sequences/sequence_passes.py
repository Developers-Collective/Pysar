"""Time each sequence sound once and share the result.

The player bar (playback/previews.py), the Finder (archives/sound_finder.py) and the
inspector's overview (sequence_overview.py) all need a silent play-through. pysar_core
times a sequence by playing it to its end or loop end, and the overview needs the same
events. duration() times a sound once for all callers and waits for a timing already in
flight. With keep it also saves the player's events and the banks' answers (Voices) so the
overview can take_pass() them instead of playing again.

Durations also arrive from elsewhere through remember(): the timing worker processes
(playback/timing_workers.py) and the Finder's on-disk cache (archives/sound_states.py).
Each carries Duration.ahead for the renderer, so the sequence needn't be played ahead.
A sound whose duration the Finder knows is never timed again on click.

Results are keyed by the sound's item and the archive's History.state. Every edit changes
the state and undo/redo bring old ones back. Passes can be megabytes of events, so only
MAX_PASSES are kept, and only for sounds the player bar timed. Durations are small and
kept for the last KEPT_STATES states.

All module state is guarded by _lock.
"""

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

# States per archive whose durations are kept, for undo and redo
KEPT_STATES = 4
# Passes kept, from the sounds the player bar timed last
MAX_PASSES = 4


class Voices:
    """Wrap a sound's banks and record what the player asks them.

    lengths has each voice's wave length. programs has each track's (bank, program)
    pairs, including ones that play nothing.
    """

    def __init__(self, banks: Banks) -> None:
        self.banks = banks
        self.lengths: dict[int, float | None] = {}
        # By track, in first-played order. The dict is used as an ordered set.
        self.programs: dict[int, dict[tuple[int, int], None]] = {}

    def voice_info(self, note: NoteOn) -> VoiceInfo | None:
        info = self.banks.voice_info(note)
        self.lengths[note.voice] = None if info is None else info.duration
        self.programs.setdefault(note.track, {})[note.bank, note.program] = None
        return info


@dataclass(frozen=True, slots=True, eq=False)
class Pass:
    """The events of a timing play-through, as pysar_core's perform() gives them.

    played is how far the player got, in seconds.
    """

    events: list[Event]
    played: float
    voices: Voices


@dataclass(slots=True, eq=False)
class _Flight:
    """A timing in progress that other threads wait for."""

    done: threading.Event = field(default_factory=threading.Event)
    # Set if any waiter asked duration() to keep the pass
    keep: bool = False


# Per history: [(state, {id(item): (item, duration)})], newest first.
# States are tokens that compare by identity.
_durations: "WeakKeyDictionary[History, list[tuple[object, dict[int, tuple[Any, Duration]]]]]" = WeakKeyDictionary()
# id(item) -> (item, history ref, state, pass). The history is weak because it can keep
# its closed archive alive.
_passes: "OrderedDict[int, tuple[Any, ref[History], object, Pass]]" = OrderedDict()
# id(item) -> (item, flight) for sounds being timed
_flights: dict[int, tuple[Any, _Flight]] = {}
_lock = threading.Lock()


def duration(sound: Any, *, keep: bool = False) -> Duration:
    """Get how long a sequence sound plays, like sound.duration(), timing it at most once.

    Waits if another thread is already timing it. Raises whatever sound.duration() raises.

    Args:
        keep: Keep the pass for take_pass().
    """
    item, history = sound.item, sound.archive.history
    while True:
        with _lock:
            state = history.state
            known = _known_duration(history, state, item)
            if known is not None:
                return known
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
            # Don't cache across an edit made meanwhile. The next call times it again.
            if timed is not None and history.state is state and not history.editing:
                _remember(history, state, item, timed[0])
                if timed[1] is not None and flight.keep:
                    _keep(item, history, state, timed[1])
        flight.done.set()
    return timed[0]


def known(history: History, state: object, item: Any) -> Duration | None:
    """Get the cached duration of a sound's item for an archive state, None if unknown."""
    with _lock:
        return _known_duration(history, state, item)


def remember(history: History, state: object, item: Any, found: Duration) -> None:
    """Cache a duration computed elsewhere, if the archive is still in that state.

    Sources are the timing worker processes and the Finder's on-disk cache
    (archives/sound_states.py).
    """
    with _lock:
        if history.state is state and not history.editing:
            _remember(history, state, item, found)


def take_pass(sound: Any) -> Pass | None:
    """Take the pass duration() kept for a sound in the archive's current state.

    A pass is handed out once. Returns None if none was kept or it was already taken.
    """
    item, history = sound.item, sound.archive.history
    with _lock:
        if not _kept(item, history, history.state):
            return None
        return _passes.pop(id(item))[3]


def _timed(sound: Any) -> tuple[Duration, Pass | None]:
    """Time a sound with pysar_core and capture its pass.

    The pass is None when there's nothing to capture, as with JAudio1's SE engine or when
    pysar_core can't play it.
    """
    voices: list[Voices] = []

    def asked(banks: Banks) -> Voices:
        voices.append(Voices(banks))
        return voices[-1]

    found, performance = timed_performance(sound.archive.model, sound.item, directory=sound.archive.external_files,
                                           voices=asked)
    if performance is None or not voices:
        return found, None
    return found, Pass(performance.events, performance.duration, voices[0])


def _known_duration(history: History, state: object, item: Any) -> Duration | None:
    """Look up a cached duration. Call with _lock held."""
    for each, known in _durations.get(history, ()):
        if each is state:
            found = known.get(id(item))
            return found[1] if found is not None and found[0] is item else None
    return None


def _kept(item: Any, history: History, state: object) -> bool:
    """Whether a pass is kept for the item in this state. Call with _lock held."""
    kept = _passes.get(id(item))
    return kept is not None and kept[0] is item and kept[1]() is history and kept[2] is state


def _keep(item: Any, history: History, state: object, played: Pass) -> None:
    """Keep a pass and evict closed archives' and the oldest ones. Call with _lock held."""
    for gone in [key for key, kept in _passes.items() if kept[1]() is None]:
        del _passes[gone]
    # No callback on the ref. It would take _lock, and the thread dropping the history may hold it.
    _passes[id(item)] = (item, ref(history), state, played)
    _passes.move_to_end(id(item))
    while len(_passes) > MAX_PASSES:
        _passes.popitem(last=False)


def _remember(history: History, state: object, item: Any, found: Duration) -> None:
    """Cache a duration for a state. Call with _lock held."""
    states = _durations.setdefault(history, [])
    durations = next((durations for each, durations in states if each is state), None)
    if durations is None:
        durations = {}
        states.insert(0, (state, durations))
        del states[KEPT_STATES:]
    durations[id(item)] = (item, found)
