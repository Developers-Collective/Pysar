import re
import threading
from collections import OrderedDict
from collections.abc import Collection, Hashable
from dataclasses import replace
from typing import Any

from pysar_core import PysarCoreError, SequenceSound, StreamSound, Variation
from pysar_core.playback.sequences import played_sequence
from pysar_core.rendering.systems import SOUND_SYSTEMS

from pysar.ui.common import UserError, is_int
from pysar.ui.playback.preview_drafts import Draft
from pysar.ui.sequences import listings
from pysar.ui.sessions.sessions import Session

# Variation IDs contain comma-separated parts such as "v20=12" or "v16=1,d0=2".
# JAudio game-side parts are ports "p12=20", muted tracks "m=0.1.2" and multi
# BGM layer gains "l=1/0".
VARIATION_PART = re.compile(r"([vdp])(\d+)=(-?\d+)")
MUTED_PART = re.compile(r"m=((?:\d+(?:\.\d+)*)?)")
LAYERS_PART = re.compile(r"l=(\d+(?:\.\d+)?(?:/\d+(?:\.\d+)?)*)")


def way(sound: Any, selection: Any, draft: Draft | None = None) -> tuple[list[int] | None, Variation | None]:
    """Return (tracks, variation) for a PreviewSelection.

    None in either place means the default. With a draft, the variation plays
    the draft in place of the sound's sequence.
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
        layers = None
        if draft is None:
            layers = multi_layers(sound)
        if isinstance(sound, StreamSound):
            tracks = stream_tracks(sound)
            known = range(len(tracks))
        elif layers is not None:
            known = [layer["id"] for layer in layers]
        else:
            known = sequence_tracks(sound, draft)
        if any(track not in known for track in picked):
            raise UserError(f"{sound.name} has no such track.")

    chosen = None
    if variation is not None:
        if not isinstance(sound, SequenceSound):
            raise UserError(f"{sound.name} has no variations.")

        chosen = variation_of(variation)
    if draft is not None:
        chosen = replace(chosen or Variation(), start=draft.start, sequence=draft.sequence)

    # "All tracks" includes tracks the game enables only during playback.
    if picked is None and isinstance(sound, StreamSound):
        picked = list(range(len(stream_tracks(sound)))) or None
    return picked, chosen


def sequence_tracks(sound: SequenceSound, draft: Draft | None) -> list[int]:
    """Return the track numbers that a sequence sound reserves.

    With a draft, the tracks are those the draft reserves from its label.

    Reads the sound's track flags, or a draft's alloctrack. That's quick.
    pysar_core's Sound.sequence_tracks() plays the sequence through instead.

    Listed sequences like Super Mario Galaxy's open tracks as a tree while
    they play. They have no tracks to pick, so this returns [] for them.
    """
    if listings.listed(sound):
        return []

    if draft is None:
        mask = sound.track_flags
    else:
        variation = Variation(draft.start, draft.sequence)
        played = played_sequence(sound.archive.model, sound.item, variation)
        mask = played.tracks

    return [number for number in range(mask.bit_length()) if mask >> number & 1]


def stream_tracks(sound: StreamSound) -> list[Any]:
    """Return the tracks of a stream sound that its platform plays.

    This reads the stream file. The last KEPT_TRACKS results are cached per
    archive state and external file locations. Hold the session's lock.
    """
    archive = sound.archive
    where = archive.external_files
    folders = tuple(where.folders)
    picked = tuple(sorted(where.picked.items()))
    key = (id(archive.history), id(sound.item), folders, picked)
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


# Key cached stream tracks by history id, item id and external file locations.
_tracks: OrderedDict[Hashable, tuple[object, Any, list[Any]]] = OrderedDict()
_tracks_lock = threading.Lock()
KEPT_TRACKS = 64


def forget_other_tracks(histories: Collection[int]) -> None:
    """Drop the cached stream tracks of every archive not in histories.

    histories holds the History ids of the archives to keep.
    """
    with _tracks_lock:
        for key in list(_tracks):
            if key[0] not in histories:
                del _tracks[key]


def stream_track_options(sound: StreamSound) -> list[dict[str, Any]]:
    """Return a stream sound's tracks as PreviewOptions entries.

    Hold the session's lock.
    """
    rows = []
    for number, track in enumerate(stream_tracks(sound)):
        channels = list(track.channels)
        rows.append({"id": number, "label": f"Track {number + 1}", "channels": channels})

    return rows


def sequence_track_options(sound: SequenceSound, draft: Draft | None) -> list[dict[str, Any]]:
    """Return a sequence sound's tracks as PreviewOptions entries.

    With a draft, the tracks are the draft's.

    Hold the session's lock.
    """
    # MML track numbers label sequences. A multi BGM lists stream layers.
    if draft is None:
        layers = multi_layers(sound)
        if layers is not None:
            return layers

    tracks = sequence_tracks(sound, draft)
    return [{"id": number, "label": f"Track {number}", "channels": []} for number in tracks]


def duration_key(session: Session, sound_id: int, selection: dict[str, Any]) -> tuple[str, str, int, Hashable]:
    """Return the cache key for a duration.

    The key holds the session and sound IDs plus the draft and variation IDs.
    Track picks aren't part of the key. They don't change a duration.
    """
    return "duration", session.id, sound_id, (selection.get("sequenceDraft"), selection.get("variation"))


def sequence_options(tracks: list[dict[str, Any]], variations: list[Variation], *, complete: bool) -> dict[str, Any]:
    """Build a sequence's PreviewOptions.

    Pass complete=False while the search for variations is still running.
    """
    found = []
    for number, variation in enumerate(variations):
        identifier = variation_id(variation)
        found.append({"id": identifier, "label": f"Variation {number + 2}", "description": variation.description})

    return {"kind": "variations", "tracks": tracks, "variations": found, "complete": complete}


def loop_info(
    duration: float | None, loop: tuple[float, float] | None, sequence: bool, *, holds: bool = False
) -> dict[str, Any] | None:
    """Describe the sound's loop region or full-length repeat for the page.

    All positions and durations are in seconds. Return None if neither a loop
    nor a playback duration is known.

    Args:
        holds: The loop belongs to notes that remain held until the game stops
            the sound.
    """
    if loop is None:
        if duration is None:
            return None

        return {"kind": "repeat", "start": 0, "end": duration}

    start, end = loop
    if sequence:
        info: dict[str, Any] = {"kind": "sequence", "start": start, "end": end, "oneShotDuration": duration}
    else:
        info = {"kind": "region", "start": start, "end": end}
    if holds:
        info["holds"] = True

    return info


def variation_id(variation: Variation) -> str:
    """Encode a playback variation as the identifier used by the page.

    Variables, random choices and ports become comma-separated assignments,
    such as "v16=1,d0=2". Muted tracks use "m=0.1.2" and layer gains use
    "l=1/0". A variation without any choices produces an empty string.
    """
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
    """Return the Variation that a page id from variation_id() stands for.

    Raises:
        ValueError: The id is empty or has a part that doesn't parse.
    """
    if not isinstance(identifier, str) or not identifier:
        raise ValueError(f"invalid variation id {identifier!r}")

    variables: dict[int, int] = {}
    choices: dict[int, int] = {}
    ports: dict[int, int] = {}
    game: dict[str, Any] = {}
    targets = {"v": variables, "d": choices, "p": ports}
    for part in identifier.split(","):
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
        targets[kind][int(number)] = int(value)

    if ports:
        game["ports"] = ports
    return Variation(variables=variables, choices=choices, **game)


def multi_layers(sound: Any) -> list[dict[str, Any]] | None:
    """Return a multi BGM's stream layers as tracks the page can pick.

    Return None for other sounds, unreadable layers or an installed core that
    lacks layer support. Call with the session's lock held.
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
    rows = []
    for number, track in enumerate(found[:played]):
        letter = chr(ord("A") + number)
        channels = list(track.channels)
        rows.append({"id": number, "label": f"Layer {letter}", "channels": channels})

    return rows
