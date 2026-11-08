"""Find sounds that play nothing, for the page's Empty mark.

A sound is empty when nothing it plays is audible, regardless of its settings. The page
offers no Play for it. A sound with volume 0 isn't empty, since volume is a setting.

- A sequence is empty when no note is reachable from its start. The check follows every
  path the player could take (Sound.flow()): both branches of every comparison, into
  opened tracks and calls. A note that only some paths reach counts, one after the fin
  doesn't. Games keep many of these as labels stacked on a fin.
- JAudio1's SE engine (LuigiSe.bms in Luigi's Mansion) only waits for the game. It
  plays nothing by itself and isn't timed (pysar_core's SequenceSound.se_engine).
- A wave sound is empty when its entry has no note.
- A stream is empty when it has no samples. Only its file tells, and the list doesn't
  read it. The stream inspector checks it instead (stream_reason()).

Notes with no matching instrument in the sound's banks don't make it empty. Playing the
sound reports that.

why_empty() is the entry point. Results are cached per archive state (History.state) for
the last KEPT_STATES states. Undo and redo hit the cache. archives/sound_finder.py
fills in the rest of the list in the background, and archives/state_cache.py persists the
results between sessions (remember_all()).

Thread safety: the cache has its own lock. Functions that take a sound expect the
session's lock held.
"""

import logging
import threading
from typing import Any
from weakref import WeakKeyDictionary

from pysar_core import PysarCoreError
from pysar_core.handles import SequenceSound, WaveSound
from pysar_core.model import sources
from pysar_core.model.history import History
from pysar_core.sequence.commands import Note, Opcode, Simple

from pysar.ui.sequences.listings import listed

logger = logging.getLogger(__name__)

# UI text: the page shows these as the Empty hint.
SEQUENCE_ENDS = "Plays no notes: the sequence ends before any note"
SEQUENCE_NEVER = "Plays no notes: the sequence never gets to one"
NO_WAVE = "Plays no wave: its entry has no note"
NO_SAMPLES = "Plays nothing: the stream has no samples"
SE_ENGINE = "Plays nothing by itself: it's the SE engine, which the sound effects play in"
# Cache the last few states. Undo and redo move between them.
KEPT_STATES = 4
# How long sound_finder.Finder holds the session's lock per slice, and how long it lets go
# after. Python's locks aren't fair: without the pause the Finder takes the lock straight
# back and a clicked sound waits for a whole page. A single slow sound still holds it longer.
SLICE_SECONDS = 0.004
YIELD_SECONDS = 0.001

# known() returns this for a sound that isn't worked out yet.
UNKNOWN: Any = object()

# Per archive history: (state, reasons by sound id), newest first. States compare by identity.
_known: "WeakKeyDictionary[History, list[tuple[object, dict[int, str | None]]]]" = WeakKeyDictionary()
_lock = threading.Lock()


def why_empty(sound_id: int, sound: Any) -> str | None:
    """Return why a sound plays nothing, or None if it plays something or can't be read.

    Call with the session's lock held.
    """
    reason = known(sound_id, sound)
    if reason is UNKNOWN:
        reason = _reason(sound)
        with _lock:
            _reasons(sound)[sound_id] = reason
    return reason


def known(sound_id: int, sound: Any) -> str | None:
    """Return the cached why_empty() result for the current state, else UNKNOWN.

    Call with the session's lock held.
    """
    with _lock:
        return _reasons(sound).get(sound_id, UNKNOWN)


def remember(sound_id: int, sound: Any, reason: str | None) -> None:
    """Cache a why_empty() result worked out elsewhere, like by archives/sound_facts.py.

    Call with the session's lock held.
    """
    with _lock:
        _reasons(sound)[sound_id] = reason


def remember_all(archive: Any, reasons: dict[int, str | None]) -> None:
    """Seed the cache with reasons by sound id saved last session (sound_states.restore()).

    Reasons already worked out this session win. Call with the session's lock held.
    """
    with _lock:
        known = _reasons_of(archive.history)
        for sound_id, reason in reasons.items():
            known.setdefault(sound_id, reason)


def _reasons(sound: Any) -> dict[int, str | None]:
    # Hold _lock.
    return _reasons_of(sound.archive.history)


def _reasons_of(history: History) -> dict[int, str | None]:
    state = history.state
    states = _known.setdefault(history, [])
    reasons = next((reasons for known_state, reasons in states if known_state is state), None)
    if reasons is None:
        reasons = {}
        states.insert(0, (state, reasons))
        del states[KEPT_STATES:]
    return reasons


def stream_reason(samples: int) -> str | None:
    """Return the Empty reason for a stream with this many samples, None if it plays."""
    return NO_SAMPLES if samples == 0 else None


def _reason(sound: Any) -> str | None:
    try:
        if isinstance(sound, SequenceSound):
            return SE_ENGINE if sound.se_engine else _sequence_reason(sound)
        if isinstance(sound, WaveSound):
            data = sources.wave_sound_data_of(sound.archive.model, sound.item)
            return NO_WAVE if data.entries[sound.item.index].wave is None else None
    except (PysarCoreError, ValueError, LookupError):
        # Unreadable isn't empty. Playing it shows the actual error.
        return None
    return None


def _sequence_reason(sound: SequenceSound) -> str | None:
    # runs_from() is a fast over-approximation of sound.flow(). flow() tracks call stacks
    # and loops separately and never finishes for some sequences. runs_from() reaches at
    # least what flow() reaches. No note there means empty for sure.
    from pysar.ui.sequences.sequence_flow import runs_from as _runs
    if listed(sound):
        # Only SEQ code is followed (sequences/listings.py). pysar_core would slowly decode
        # a listed sequence just to refuse it.
        return None
    sequence, start = sources.sequence_of(sound.archive.model, sound.item)
    commands = sequence.commands
    ran = [commands[place] for place in _runs(sequence, start)]
    if any(isinstance(command, Note) for command in ran):
        return None
    if any(isinstance(command, Simple) and command.opcode == Opcode.FIN for command in ran):
        return SEQUENCE_ENDS
    return SEQUENCE_NEVER
