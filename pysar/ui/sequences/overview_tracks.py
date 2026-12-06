from dataclasses import dataclass, field
from typing import Any

from pysar_core import SequenceSound
from pysar_core.model import sources
from pysar_core.model.capabilities import capabilities_of
from pysar_core.sequence.commands import FULL_VOLUME
from pysar_core.sequence.events import (
    Event,
    NoteOff,
    NoteOn,
    PlayerChange,
    PlayerParameter,
    TrackChange,
    TrackParameter,
    TrackStart,
)
from pysar_core.sequence.playing import DEFAULT_TEMPO
from pysar_core.sequence.tracks import MAX_VELOCITY
from pysar_core.sounds.timing import Duration

from pysar.ui.common import index_of
from pysar.ui.sequences.program_labels import program_label, stored_kind
from pysar.ui.sequences.sequence_passes import Voices
from pysar.ui.sequences.sequence_score import note_end, round_seconds

# Bound the response by merging nearby spans and tempo changes.
MAX_SPANS = 64
MAX_TEMPOS = 128

# Analyze at most ten minutes. Longer songs show only that initial portion.
MAX_PASS_SECONDS = 600.0


@dataclass(slots=True)
class _Track:
    """The notes, key range and accumulated loudness of a simulated track.

    The volume fields follow the most recent track events. Loudness is weighted
    by each note's sounding time. The sounding field stores the sum of those
    note durations in seconds, including overlapping notes.
    """

    number: int
    notes: int = 0
    low: int | None = None
    high: int | None = None
    volume: int = FULL_VOLUME
    volume2: int = FULL_VOLUME
    loudness: float = 0.0
    sounding: float = 0.0
    spans: list[list[float]] = field(default_factory=list)


def shaped_overview(
    events: list[Event],
    voices: Voices,
    duration: Duration | None,
    banks: dict[int, str | None],
    played: float,
    cut: bool = False,
) -> dict[str, Any]:
    """Build the page's timing, tempo and track summary from a simulation.

    Args:
        played: The duration simulated by the player, in seconds.
        cut: Whether a work or playback time limit interrupted simulation.
    """
    until = played_until(duration, played)
    tracks, tempo = _tracks(events, voices, until)
    seconds, loop_info, cut_at = None, None, None
    holds = False
    if duration is not None:
        if duration.seconds is not None:
            seconds = round_seconds(duration.seconds)
        holds = duration.holds
        loop = duration.loop

        # Like the player bar, treat a zero-length loop as no loop.
        if loop is not None and loop[1] > loop[0]:
            loop_info = {"start": round_seconds(loop[0]), "end": round_seconds(loop[1])}
    if cut:
        cut_at = round_seconds(played)

    shown_tracks = []
    for number in sorted(tracks):
        shown_tracks.append(_track(tracks[number], voices, banks, until))

    return {
        "seconds": seconds,
        "loop": loop_info,
        "holds": holds,
        "cut": cut_at,
        "tempo": _tempo(tempo, until),
        "tracks": shown_tracks,
    }


def _tracks(events: list[Event], voices: Voices, until: float) -> tuple[dict[int, _Track], list[tuple[float, int]]]:
    """Collect each track's notes and the pass's tempo changes.

    Cap notes still sounding at until seconds. Tempo changes are (seconds,
    BPM) pairs.
    """
    tracks: dict[int, _Track] = {}
    tempo: list[tuple[float, int]] = []
    main_volume = FULL_VOLUME

    # Maps each voice to its note as [start, end, track, loudness].
    notes: dict[int, list[Any]] = {}
    for event in events:
        if isinstance(event, NoteOn):
            track = tracks.get(event.track)
            if track is None:
                track = tracks[event.track] = _Track(event.track)
            key = event.key
            track.low = key if track.low is None else min(track.low, key)
            track.high = key if track.high is None else max(track.high, key)

            # A note continued with another key, like a tie, counts once.
            if not event.continues:
                track.notes += 1
                loudness = event.velocity / MAX_VELOCITY * track.volume / FULL_VOLUME
                loudness = loudness * track.volume2 / FULL_VOLUME * main_volume / FULL_VOLUME
                notes[event.voice] = [event.time, None, track, loudness]
        elif isinstance(event, NoteOff):
            note = notes.get(event.voice)

            # The note's release starts here, or the note stops at once.
            if note is not None and note[1] is None:
                note[1] = event.time
        elif isinstance(event, TrackChange):
            if event.parameter is TrackParameter.VOLUME or event.parameter is TrackParameter.VOLUME2:
                track = tracks.get(event.track)
                if track is None:
                    track = tracks[event.track] = _Track(event.track)
                if event.parameter is TrackParameter.VOLUME:
                    track.volume = event.value
                else:
                    track.volume2 = event.value
        elif isinstance(event, PlayerChange):
            if event.parameter is PlayerParameter.TEMPO:
                tempo.append((event.time, event.value))
            elif event.parameter is PlayerParameter.MAIN_VOLUME:
                main_volume = event.value
        elif isinstance(event, TrackStart):
            tracks.setdefault(event.track, _Track(event.track))
    for voice, (start, end, track, loudness) in notes.items():
        # A note ends at its release, at the wave's own end or at until.
        end = note_end(start, end, voices.lengths.get(voice), until)
        start = min(start, end)
        track.spans.append([start, end])
        track.loudness += loudness * (end - start)
        track.sounding += end - start
    return tracks, tempo


def played_until(duration: Duration | None, played: float) -> float:
    """Return the end time used for notes still sounding after simulation.

    Usually this is played. For sounds that hold notes until the game stops
    them, use duration.seconds when known. A pass at MAX_PASS_SECONDS cannot
    extend beyond played. All times are in seconds.
    """
    seconds = None if duration is None else duration.seconds
    if duration is not None and duration.holds and seconds is not None:
        if seconds <= played:
            return seconds

        if played < MAX_PASS_SECONDS:
            return max(played, seconds)

    return played


def _track(track: _Track, voices: Voices, banks: dict[int, str | None], until: float) -> dict[str, Any]:
    """Build a track's SequenceTrackOverview."""
    spans, covered = _spans(track.spans)

    # Scale average loudness by the fraction of the pass with audible notes.
    loudness = track.loudness / track.sounding if track.sounding > 0 else 0.0
    level = loudness * covered / until if until > 0 else 0.0
    labels: dict[tuple[int, int], tuple[str | None, str | None]] = {}
    programs = []
    for bank, program in voices.programs.get(track.number, ()):
        if (bank, program) not in labels:
            label = program_label(voices.banks, bank, program)
            stored = stored_kind(voices.banks, bank, program)
            labels[bank, program] = (label, stored)
        label, stored = labels[bank, program]
        entry = {"program": program, "bank": banks.get(bank), "label": label}
        if stored:
            entry["stored"] = stored
        programs.append(entry)
    level = min(max(level, 0.0), 1.0)
    return {
        "track": track.number,
        "notes": track.notes,
        "lowKey": track.low,
        "highKey": track.high,
        "programs": programs,
        "spans": [[round_seconds(start), round_seconds(end)] for start, end in spans],
        "level": round(level, 3),
    }


def _spans(spans: list[list[float]]) -> tuple[list[list[float]], float]:
    """Merge note spans into at most MAX_SPANS by closing the shortest gaps.

    Each span is [start, end] in seconds, such as [0.0, 1.5].

    Returns:
        The merged spans and their covered time in seconds before closing
        gaps. Overlapping spans count once toward the covered time.
    """
    merged: list[list[float]] = []
    for start, end in sorted(spans):
        if merged and start <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    covered = sum(end - start for start, end in merged)
    if len(merged) > MAX_SPANS:
        # Merge spans across the narrowest gaps and keep the widest gaps.
        gaps = sorted(range(1, len(merged)), key=lambda after: merged[after][0] - merged[after - 1][1], reverse=True)
        cuts = sorted(gaps[: MAX_SPANS - 1])
        joined = []
        for first, last in zip([0, *cuts], [*cuts, len(merged)], strict=True):
            joined.append([merged[first][0], merged[last - 1][1]])
        merged = joined
    return merged, covered


def _tempo(changes: list[tuple[float, int]], until: float) -> list[dict[str, Any]]:
    """Convert (seconds, BPM) changes to rows such as {"at": 0, "bpm": 120}.

    Start at zero and thin ramps to roughly MAX_TEMPOS entries. Changes closer
    than until / MAX_TEMPOS update the previous entry's BPM at its old time.
    The entry at zero stays separate from later changes.
    """
    closest = until / MAX_TEMPOS
    kept: list[list[Any]] = []
    for at, bpm in changes:
        if kept and kept[-1][1] == bpm:
            continue

        # Never move the tempo change at time 0.
        if kept and (at == kept[-1][0] or at - kept[-1][0] < closest and kept[-1][0] > 0):
            kept[-1][1] = bpm
            if len(kept) > 1 and kept[-2][1] == bpm:
                kept.pop()
            continue

        kept.append([at, bpm])
    if not kept or kept[0][0] > 0:
        kept.insert(0, [0.0, DEFAULT_TEMPO])
    return [{"at": round_seconds(at), "bpm": bpm} for at, bpm in kept]


def nothing() -> dict[str, Any]:
    """Get the overview of a sound that plays nothing."""
    return {
        "seconds": 0,
        "loop": None,
        "holds": False,
        "cut": None,
        "tempo": [{"at": 0, "bpm": DEFAULT_TEMPO}],
        "tracks": [],
    }


def bank_names(sound: SequenceSound) -> dict[int, str | None]:
    """Return display names indexed by the bank numbers used during playback.

    Numbers normally identify the sound's bank slots. For formats that can
    select any archive bank, such as JAudio2, they identify the archive banks
    themselves. Empty slots map to None. Hold the session lock when reading
    a live session's sound.
    """
    model = sound.archive.model
    banks = model.banks
    if capabilities_of(model).archive_banks:
        named = sources.numbered_banks(model).items()
    else:
        named = enumerate(sound.item.banks)

    names = {}
    for number, bank in named:
        name = None
        if bank is not None:
            name = bank.name or f"BANK_{index_of(banks, bank)}"
        names[number] = name

    return names
