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

# How long sound_finder.Finder holds the session's lock per slice, and how long
# it lets go after. Python's locks aren't fair: without the pause the Finder
# takes the lock straight back and a clicked sound waits for a whole page.
# A single slow sound still holds it longer.
SLICE_SECONDS = 0.004
YIELD_SECONDS = 0.001

# A sound with no cached result differs from one known to play normally.
UNKNOWN: Any = object()

# Cache reasons by history state, newest first. Compare states by identity.
_known: "WeakKeyDictionary[History, list[tuple[object, dict[int, str | None]]]]" = WeakKeyDictionary()
_lock = threading.Lock()


def why_empty(sound_id: int, sound: Any) -> str | None:
    """Return the hint explaining why a sound plays nothing.

    Return None if the sound plays something or cannot be read. Call with
    the session's lock held.
    """
    reason = known(sound_id, sound)
    if reason is UNKNOWN:
        reason = _reason(sound)
        with _lock:
            reasons = _reasons_of(sound.archive.history)
            reasons[sound_id] = reason
    return reason


def known(sound_id: int, sound: Any) -> str | None:
    """Return the cached empty-sound hint for the current archive state.

    Return UNKNOWN when no result is cached, or None when no hint applies.
    Call with the session's lock held.
    """
    with _lock:
        reasons = _reasons_of(sound.archive.history)
        return reasons.get(sound_id, UNKNOWN)


def remember(sound_id: int, sound: Any, reason: str | None) -> None:
    """Cache an empty-sound hint computed outside this module.

    Pass None when no hint applies. Call with the session's lock held.
    """
    with _lock:
        reasons = _reasons_of(sound.archive.history)
        reasons[sound_id] = reason


def remember_all(archive: Any, reasons: dict[int, str | None]) -> None:
    """Seed the cache with the reasons saved last session, by sound id.

    Preserve reasons already computed this session. Call with the session's
    lock held.
    """
    with _lock:
        known = _reasons_of(archive.history)
        for sound_id, reason in reasons.items():
            known.setdefault(sound_id, reason)


def _reasons_of(history: History) -> dict[int, str | None]:
    """Return the reason cache for the history's state with _lock held."""
    state = history.state
    states = _known.setdefault(history, [])
    for known_state, reasons in states:
        if known_state is state:
            return reasons

    reasons = {}
    states.insert(0, (state, reasons))
    del states[KEPT_STATES:]
    return reasons


def stream_reason(samples: int) -> str | None:
    """Return an empty-stream hint, or None if the stream has samples."""
    return NO_SAMPLES if samples == 0 else None


def _reason(sound: Any) -> str | None:
    try:
        if isinstance(sound, SequenceSound):
            if sound.se_engine:
                return SE_ENGINE

            return _sequence_reason(sound)

        if isinstance(sound, WaveSound):
            data = sources.wave_sound_data_of(sound.archive.model, sound.item)
            if data.entries[sound.item.index].wave is None:
                return NO_WAVE
    except (PysarCoreError, ValueError, LookupError):
        # Unreadable isn't empty. Playing it shows the actual error.
        return None

    return None


def _sequence_reason(sound: SequenceSound) -> str | None:
    # runs_from() overestimates reachability but terminates where sound.flow()
    # can keep exploring call stacks and loops forever. If even that broader
    # set contains no note, the sequence is certainly empty.
    from pysar.ui.sequences.sequence_flow import runs_from as _runs

    if listed(sound):
        # Only SEQ code is followed. pysar_core would slowly decode a listed
        # sequence just to refuse it.
        return None

    sequence, start = sources.sequence_of(sound.archive.model, sound.item)
    commands = sequence.commands
    ran = [commands[place] for place in _runs(sequence, start)]
    if any(isinstance(command, Note) for command in ran):
        return None

    if any(isinstance(command, Simple) and command.opcode == Opcode.FIN for command in ran):
        return SEQUENCE_ENDS

    return SEQUENCE_NEVER
