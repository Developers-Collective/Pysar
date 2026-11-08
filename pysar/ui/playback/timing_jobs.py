"""Timing jobs shared by the timing processes and the app's process.

timing_workers.py runs these in worker processes. The app's process runs the same code
when no worker serves an archive. Both give identical results. Keep the imports to
pysar_core and sequences/sequence_passes.py: a worker process imports this without the
UI's other modules. The sound list's facts come from archives/sound_facts.py instead.
"""

from typing import Any

from pysar_core import PysarCoreError, SequenceSound, Variation
from pysar_core.sounds.timing import Duration

from pysar.ui.sequences import sequence_passes


def duration(sound: Any, variation: Variation | None) -> Duration:
    """Time a sound in a variation without rendering it.

    Args:
        variation: None for the sound's own way. A sequence's own way goes through
            sequence_passes.duration() so the Finder and the inspector overview share one pass.
    """
    if variation is None:
        if isinstance(sound, SequenceSound):
            return sequence_passes.duration(sound, keep=True)
        return sound.duration()
    return sound.duration(variation=variation)


def searcher(sound: Any) -> list[Variation]:
    """Find a sequence sound's variations, minus the game's own way.

    The page lists the game's own way as Variation 1. Returns [] if the search fails.
    """
    try:
        return [variation for variation in sound.variations() if _differs(variation)]
    except PysarCoreError:
        return []


def _differs(variation: Variation) -> bool:
    """Whether a variation differs from how the game starts the sound.

    Variables and draws count, as do the game-side ports, muted tracks and layers. Older
    pysar_core versions lack the game-side fields, hence the getattr().
    """
    game = getattr(variation, "ports", None) or getattr(variation, "muted", None) is not None
    return bool(variation.variables or variation.choices or game or getattr(variation, "layers", None) is not None)
