from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pysar_core.convert.encoding import SampleFormat
from pysar_core.handles import Fidelity
from pysar_core.model.items import kind_name

from pysar.ui.common import KINDS, is_int
from pysar.ui.views.pasting.planning import Plan, Planned

FIDELITIES = {fidelity.value: fidelity for fidelity in Fidelity}

Played = Callable[[Planned], set[int] | None]


@dataclass(frozen=True)
class Chosen:
    """Validated destination settings for one sound selected in the paste sheet.

    player is the index of a target player, or the name of a new player.

    stream_tracks is set only for a sequence that becomes a stream. Each entry
    lists the sequence tracks mixed into one stereo stream track, such as
    ((0, 1), (2,)). Unlisted tracks are omitted. None mixes all tracks into one.
    """

    planned: Planned
    player: int | str
    kind: str
    stream_tracks: tuple[tuple[int, ...], ...] | None = None


@dataclass(frozen=True)
class Choices:
    """Validated paste options with selected sounds in the plan's order."""

    sounds: tuple[Chosen, ...]
    groups: tuple[int, ...]
    fidelity: Fidelity
    sample_format: SampleFormat | None


class TracksChanged(ValueError):
    """Raised when a stream layout uses a track the sequence no longer plays.

    The source changed after the sheet requested its tracks. Reporting this
    as PasteResult.changed makes the sheet request a new plan.
    """


def read_choices(value: Any, plan: Plan, played: Played = lambda planned: None) -> Choices:
    """Validate the sheet's PasteOptions against the available paste plan.

    The caller must hold both session locks.

    Args:
        played: Returns the track numbers of a planned sequence or None if
            unknown. A returned set is used to validate the stream layout.
            The default callback returns None and skips that check.

    Raises:
        ValueError: If the options are malformed or select a destination
            setting that the plan does not offer.
        TracksChanged: If a stream layout uses a track the sequence no
            longer plays.
    """
    if not isinstance(value, dict):
        raise ValueError(f"expected PasteOptions, got {type(value).__name__}")

    sounds, groups = value.get("sounds"), value.get("groups", [])
    fidelity, sample_format = value.get("fidelity", Fidelity.SEMANTIC.value), value.get("sampleFormat")
    if not isinstance(sounds, list):
        raise ValueError(f"PasteOptions sounds must be a list, got {sounds!r}")

    if not isinstance(groups, list) or not all(is_int(group) and 0 <= group < len(plan.groups) for group in groups):
        raise ValueError(f"groups must be indexes below {len(plan.groups)}, got {groups!r}")

    if fidelity not in FIDELITIES:
        raise ValueError(f"unknown fidelity {fidelity!r} (have: {', '.join(FIDELITIES)})")

    formats = {each.value: each for each in plan.sample_formats}
    if sample_format is not None and sample_format not in formats:
        raise ValueError(f"target can't encode new waves as {sample_format!r} (have: {', '.join(formats)})")

    # Repeated sound ids represent separate copies. Match each choice to the
    # first unused plan entry with that id.
    left: dict[int, list[Planned]] = {}
    for each in plan.sounds:
        left.setdefault(each.sound_id, []).append(each)
    chosen = [_chosen(each, left, plan, played) for each in sounds]
    order = {id(each): index for index, each in enumerate(plan.sounds)}
    chosen.sort(key=lambda each: order[id(each.planned)])
    chosen_sounds = tuple(chosen)
    chosen_groups = tuple(dict.fromkeys(groups))
    encoding = None
    if sample_format is not None:
        encoding = formats.get(sample_format)

    return Choices(chosen_sounds, chosen_groups, FIDELITIES[fidelity], encoding)


def _chosen(value: Any, left: dict[int, list[Planned]], plan: Plan, played: Played) -> Chosen:
    """Validate one sound's settings and remove its matched entry from left.

    The caller must hold both session locks. Repeated sound IDs use the first
    remaining plan entry so each copy keeps its own settings.
    """
    if not (isinstance(value, dict) and is_int(value.get("soundId")) and left.get(value["soundId"])):
        raise ValueError(f"no planned sound left for choice {value!r}")

    players = plan.players
    planned = left[value["soundId"]].pop(0)
    player, kind = value.get("player"), value.get("kind")
    if isinstance(player, dict) and isinstance(player.get("newName"), str):
        player = player["newName"]
    elif not (is_int(player) and 0 <= player < len(players)):
        raise ValueError(f"no player {player!r} in the target (have {len(players)})")

    if kind not in planned.kinds:
        raise ValueError(f"{planned.name!r} can't become {kind!r} (can become: {', '.join(planned.kinds)})")

    if isinstance(player, int) and not players[player].plays(KINDS[kind]):
        named = players[player].name or f"PLAYER_{player}"
        raise ValueError(f"player {named!r} can't play {planned.name!r} as a {kind_name(KINDS[kind])}")

    stream_tracks = _laid_out(value.get("streamTracks"), planned, kind, plan.stream_tracks, played)
    return Chosen(planned, player, kind, stream_tracks)


def _laid_out(
    value: Any, planned: Planned, kind: str, limit: int, played: Played
) -> tuple[tuple[int, ...], ...] | None:
    """Check PasteSoundChoice.streamTracks for a sequence that becomes a stream.

    A layout has at most limit stream tracks. Each one is a non-empty list of
    sequence tracks and each sequence track appears once at most. None (no
    layout) mixes everything into one track.

    Raises:
        TracksChanged: If a selected track no longer plays. The sheet only
            offers known tracks, so this means the source changed.
    """
    if value is None:
        return None

    if planned.sound_type != "SEQ" or kind != "STRM":
        if planned.sound_type != "SEQ":
            what = f"is {_kind_noun(planned.sound_type)}"
        elif kind == "SEQ":
            what = f"stays {_kind_noun(kind)}"
        else:
            what = f"becomes {_kind_noun(kind)}"
        raise ValueError(f"only a sequence that becomes a stream takes streamTracks, but {planned.name!r} {what}")

    if not isinstance(value, list) or not value:
        raise ValueError(f"streamTracks of {planned.name!r} must be a non-empty list, got {value!r}")

    if len(value) > limit:
        tracks = "1 track" if limit == 1 else f"{limit} tracks"
        raise ValueError(f"stream of {planned.name!r} can have at most {tracks}, got {len(value)}")

    seen: set[int] = set()
    for entry in value:
        if not isinstance(entry, list) or not entry or not all(is_int(track) for track in entry):
            raise ValueError(
                f"stream tracks of {planned.name!r} must be non-empty lists of track numbers, got {entry!r}"
            )
        for track in entry:
            if track in seen:
                raise ValueError(f"track {track} of {planned.name!r} appears more than once in streamTracks")

            seen.add(track)
    known = played(planned)
    if known is not None:
        unknown = sorted(seen - known)
        if unknown:
            raise TracksChanged(f"The source archive changed: {planned.name} doesn't play track {unknown[0]} anymore")

    return tuple(tuple(entry) for entry in value)


def _kind_noun(kind: str) -> str:
    """Name a page kind with an article, like "a wave sound"."""
    return f"a {kind_name(KINDS[kind])}"
