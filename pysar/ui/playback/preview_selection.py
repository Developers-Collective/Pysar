"""Translate the page's PreviewSelection into what pysar_core renders.

The page picks which tracks of a stream or sequence to hear and which variation of a
sequence to play. way() turns that into a track list and a Variation. The other helpers
build the page's PreviewOptions (what can be picked) and PreviewLoop. The page-side types
are in web/shared/playback.ts.
"""

import re
import threading
from collections import OrderedDict
from collections.abc import Collection, Hashable
from dataclasses import replace
from typing import Any

from pysar_core import PysarCoreError, SequenceSound, StreamSound, Variation
from pysar_core.playback.sequences import played_sequence
from pysar_core.rendering.systems import SOUND_SYSTEMS

from pysar.ui.sequences import listings
from pysar.ui.common import UserError, is_int
from pysar.ui.archives.sessions import Session
from pysar.ui.playback.preview_drafts import Draft

# Variation ids as the page knows them (variation_id()): comma-separated parts.
# Variables and draws look like "v20=12" or "v16=1,d0=2". JAudio game-side parts
# (pysar_core's game_audio/jaudio/info.py) are ports "p12=20", muted tracks "m=0.1.2" and multi BGM
# layer gains "l=1/0".
VARIATION_PART = re.compile(r"([vdp])(\d+)=(-?\d+)")
MUTED_PART = re.compile(r"m=((?:\d+(?:\.\d+)*)?)")
LAYERS_PART = re.compile(r"l=(\d+(?:\.\d+)?(?:/\d+(?:\.\d+)?)*)")


def way(sound: Any, selection: Any, draft: Draft | None = None) -> tuple[list[int] | None, Variation | None]:
    """Return (tracks, variation) for a PreviewSelection, None meaning the default.

    With a draft, the variation plays the draft in place of the sound's sequence.
    """
    selection = selection or {}
    if not isinstance(selection, dict):
        raise TypeError(f"selection must be a dict, got {type(selection).__name__}")
    tracks, variation = selection.get("tracks"), selection.get("variation")
    picked: list[int] | None = None
    if tracks is not None:
        if not isinstance(sound, StreamSound | SequenceSound):
            raise UserError(f"{sound.name} has no tracks to pick.")
        if not isinstance(tracks, list) or not tracks or not all(is_int(track) for track in tracks):
            raise UserError("Pick at least one track to play.")
        picked = sorted(set(tracks))
        layers = multi_layers(sound) if draft is None else None
        known = (range(len(stream_tracks(sound))) if isinstance(sound, StreamSound)
                 else [layer["id"] for layer in layers] if layers is not None
                 else sequence_tracks(sound, draft))
        if any(track not in known for track in picked):
            raise UserError(f"{sound.name} has no such track.")
    chosen = None
    if variation is not None:
        if not isinstance(sound, SequenceSound):
            raise UserError(f"{sound.name} has no variations.")
        chosen = variation_of(variation)
    if draft is not None:
        chosen = replace(chosen or Variation(), start=draft.start, sequence=draft.sequence)
    # No pick means "All tracks", including those the game only turns on while playing.
    if picked is None and isinstance(sound, StreamSound):
        picked = list(range(len(stream_tracks(sound)))) or None
    return picked, chosen


def sequence_tracks(sound: SequenceSound, draft: Draft | None) -> list[int]:
    """Return the track numbers a sequence sound reserves, or a draft from its label.

    Reads the sound's track flags, or a draft's alloctrack. That's quick.
    pysar_core's Sound.sequence_tracks() plays the sequence through instead (used by the
    paste sheet). Listed sequences like Super Mario Galaxy's (sequences/listings.py) open
    tracks as a tree while they play. There's nothing to pick and this returns [].
    """
    if listings.listed(sound):
        return []
    if draft is None:
        mask = sound.track_flags
    else:
        mask = played_sequence(sound.archive.model, sound.item, Variation(draft.start, draft.sequence)).tracks
    return [number for number in range(mask.bit_length()) if mask >> number & 1]


def stream_tracks(sound: StreamSound) -> list[Any]:
    """Return the tracks of a stream sound that its platform plays.

    This reads the stream file. The last KEPT_TRACKS results are cached per archive state
    and external file locations. Hold the session's lock.
    """
    archive = sound.archive
    where = archive.external_files
    key = (id(archive.history), id(sound.item), tuple(where.folders), tuple(sorted(where.picked.items())))
    state = archive.history.state
    with _tracks_lock:
        kept = _tracks.get(key)
        if kept is not None and kept[0] is state and kept[1] is sound.item:
            _tracks.move_to_end(key)
            return kept[2]
    played = SOUND_SYSTEMS[archive.family].stream_tracks
    found = sound.stream_tracks()[:played]
    with _tracks_lock:
        _tracks[key] = (state, sound.item, found)
        while len(_tracks) > KEPT_TRACKS:
            _tracks.popitem(last=False)
    return found


# stream_tracks() cache, keyed by history id, item id and external file locations.
_tracks: OrderedDict[Hashable, tuple[object, Any, list[Any]]] = OrderedDict()
_tracks_lock = threading.Lock()
KEPT_TRACKS = 64


def forget_other_tracks(histories: Collection[int]) -> None:
    """Drop cached stream tracks of every archive whose History id isn't in histories."""
    with _tracks_lock:
        for key in [key for key in _tracks if key[0] not in histories]:
            del _tracks[key]


def stream_track_options(sound: StreamSound) -> list[dict[str, Any]]:
    """Return a stream sound's tracks as PreviewOptions entries. Hold the session's lock."""
    return [{"id": number, "label": f"Track {number + 1}", "channels": list(track.channels)}
            for number, track in enumerate(stream_tracks(sound))]


def sequence_track_options(sound: SequenceSound, draft: Draft | None) -> list[dict[str, Any]]:
    """Return a sequence sound's tracks, or a draft's, as PreviewOptions entries.

    Hold the session's lock.
    """
    # Labelled by the number the MML opens them with. A multi BGM lists its stream's layers
    # instead (pysar_core's game_audio/jaudio/music.py).
    layers = multi_layers(sound) if draft is None else None
    return [{"id": number, "label": f"Track {number}", "channels": []}
            for number in sequence_tracks(sound, draft)] if layers is None else layers


def duration_key(session: Session, sound_id: int, selection: dict[str, Any]) -> tuple[str, str, int, Hashable]:
    """Return the cache key for a duration. Track picks don't change a duration."""
    return "duration", session.id, sound_id, (selection.get("sequenceDraft"), selection.get("variation"))


def sequence_options(tracks: list[dict[str, Any]], variations: list[Variation], *, complete: bool) -> dict[str, Any]:
    """Build a sequence's PreviewOptions. complete is False while variations are still searched."""
    found = [{"id": variation_id(variation), "label": f"Variation {number + 2}", "description": variation.description}
             for number, variation in enumerate(variations)]
    return {"kind": "variations", "tracks": tracks, "variations": found, "complete": complete}


def loop_info(duration: float | None, loop: tuple[float, float] | None, sequence: bool, *,
               holds: bool = False) -> dict[str, Any] | None:
    """Build the page's PreviewLoop, None for an untimed sound.

    Args:
        holds: The loop is of the notes the sound holds at its end until the game
            stops it.
    """
    if loop is None:
        return None if duration is None else {"kind": "repeat", "start": 0, "end": duration}
    start, end = loop
    if sequence:
        info: dict[str, Any] = {"kind": "sequence", "start": start, "end": end, "oneShotDuration": duration}
    else:
        info = {"kind": "region", "start": start, "end": end}
    if holds:
        info["holds"] = True
    return info


def variation_id(variation: Variation) -> str:
    """Return the page's id for a variation (format above VARIATION_PART)."""
    parts = [f"v{number}={value}" for number, value in sorted(variation.variables.items())]
    parts += [f"d{number}={value}" for number, value in sorted(variation.choices.items())]
    parts += [f"p{number}={value}" for number, value in sorted(getattr(variation, "ports", {}).items())]
    muted = getattr(variation, "muted", None)
    if muted is not None:
        parts.append("m=" + ".".join(str(track) for track in muted))
    layers = getattr(variation, "layers", None)
    if layers is not None:
        parts.append("l=" + "/".join(f"{gain:g}" for gain in layers))
    return ",".join(parts)


def variation_of(identifier: Any) -> Variation:
    variables: dict[int, int] = {}
    choices: dict[int, int] = {}
    ports: dict[int, int] = {}
    game: dict[str, Any] = {}
    parts = identifier.split(",") if isinstance(identifier, str) and identifier else []
    for part in parts:
        muted, layers = MUTED_PART.fullmatch(part), LAYERS_PART.fullmatch(part)
        if muted is not None:
            game["muted"] = tuple(int(track) for track in muted.group(1).split(".") if track)
            continue
        if layers is not None:
            game["layers"] = tuple(float(gain) for gain in layers.group(1).split("/"))
            continue
        match = VARIATION_PART.fullmatch(part)
        if match is None:
            raise ValueError(f"invalid variation id {identifier!r}")
        kind, number, value = match.groups()
        {"v": variables, "d": choices, "p": ports}[kind][int(number)] = int(value)
    if not parts:
        raise ValueError(f"invalid variation id {identifier!r}")
    if ports:
        game["ports"] = ports
    return Variation(variables=variables, choices=choices, **game)


def multi_layers(sound: Any) -> list[dict[str, Any]] | None:
    """Return a multi BGM's stream layers as pickable tracks (pysar_core's game_audio/jaudio/music.py).

    None for other sounds and for pysar_core versions without game_music. Hold the
    session's lock.
    """
    try:
        from pysar_core.game_audio.jaudio.music import multi_parts
        from pysar_core.model import sources
    except ImportError:
        return None
    archive = sound.archive
    try:
        parts = multi_parts(archive.model, sound.item)
        if parts is None:
            return None
        found = sources.stream_tracks(archive.model, parts.stream, archive.external_files)
    except PysarCoreError:
        return None
    played = SOUND_SYSTEMS[archive.family].stream_tracks
    return [{"id": number, "label": f"Layer {chr(ord('A') + number)}", "channels": list(track.channels)}
            for number, track in enumerate(found[:played])]
