from typing import Any

from pysar_core.codec.audio import Audio
from pysar_core.convert.encoding import Loop

from pysar.ui.common import is_int
from pysar.ui.sessions.edits import Refused


def loop_edit(audio: Audio, looping: bool, start: int, end: int) -> dict[str, Any]:
    """Return loop settings and audio metadata for an editing sheet.

    start and end are sample positions, with end excluded from the loop.
    They remain visible in the loop fields even when looping is disabled.
    """
    return {
        "sampleRate": audio.sample_rate,
        "samples": audio.sample_count,
        "looping": looping,
        "start": start,
        "end": end,
    }


def chosen_loop(audio: Audio, choice: Any) -> Loop:
    """Validate the sheet's loop choice and return a pysar_core loop value.

    Args:
        choice: None keeps the audio's own loop. False plays the audio once.
            {"start": ..., "end": ...} loops from start up to but excluding
            end. Samples from end onward are not stored.

    Raises:
        Refused: If the loop positions are invalid or outside the audio.
    """
    if choice is None:
        return True

    if choice is False:
        return False

    start, end = None, None
    if isinstance(choice, dict):
        start, end = choice.get("start"), choice.get("end")

    if not is_int(start) or not is_int(end) or not 0 <= start < end <= audio.sample_count:
        raise Refused(f"The loop must lie inside the audio's {audio.sample_count:,} samples, its start before its end.")

    return start, end


def looped(audio: Audio, loop: Loop) -> Audio:
    """Return audio with the chosen loop and no samples after the loop end.

    True preserves the original loop and False removes it. A pair of sample
    positions sets a new loop. Playback repeats at the end of the supplied
    audio, so samples after the loop end must be removed. The input audio is
    not changed.
    """
    if loop is True:
        points = audio.loop
    else:
        points = loop or None
    if points is None:
        if audio.loop is None:
            return audio

        return Audio(audio.channels, audio.sample_rate)

    end = points[1]
    channels = audio.channels
    if end < audio.sample_count:
        channels = [samples[:end] for samples in channels]

    return Audio(channels, audio.sample_rate, points)
