from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from pysar_core import Family
from pysar_core.convert.encoding import SampleFormat, sample_formats
from pysar_core.handles import Sound, StreamSound
from pysar_core.model.archive import FIRST_NAME_NUMBER
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.edit_checks import namesakes
from pysar_core.pasting.jaudio_targets import is_jaudio
from pysar_core.pasting.track_mapping import most_stream_tracks

from pysar.ui.common import KIND_NAMES, KINDS, sound_name, type_of
from pysar.ui.sessions.archive_state import document as _document
from pysar.ui.sessions.sessions import Session
from pysar.ui.views.pasting.protocol import NO_SOUNDS
from pysar.ui.views.pasting.suggesting import Suggestion, fill_suggestions

# Copy stored files within one family and platform. Port between different ones.
COPY = "copy"
PORT = "port"

# Encoding labels match the codec names Details shows (audio_info.CODECS).
SAMPLE_FORMATS = {
    SampleFormat.DSP_ADPCM: "DSP-ADPCM",
    SampleFormat.IMA_ADPCM: "IMA-ADPCM",
    SampleFormat.PCM16: "PCM16",
    SampleFormat.PCM8: "PCM8",
    SampleFormat.AFC_ADPCM: "AFC ADPCM4",
}
Finder = Callable[[int, str], tuple[int, Sound[Any]] | None]


@dataclass
class Planned:
    """Source sound and available destination settings for a planned paste.

    sound_id is the index where the sound was found in the source. name and
    sound_type are the page's name and kind for the sound. sound is None if
    the sound isn't in the source anymore.

    kinds lists the kinds the sound can become, with its original kind first
    when supported. A blocked sound has no suggestions.
    """

    sound_id: int
    name: str
    sound_type: str
    sound: Sound[Any] | None
    new_name: str
    kinds: list[str] = field(default_factory=list)
    suggestions: dict[str, Suggestion] = field(default_factory=dict)
    blocked: str | None = None
    warning: str | None = None

    @property
    def kind(self) -> str:
        """Return the source kind if supported or the first available kind.

        For example, a DS archive cannot keep a wave sound in its original
        kind. Blocked sounds with no available kinds keep their source kind.
        """
        if self.sound_type in self.kinds or not self.kinds:
            return self.sound_type

        return self.kinds[0]

    @property
    def suggested(self) -> Suggestion:
        """Return the default kind's suggestion or an empty suggestion."""
        return self.suggestions.get(self.kind) or Suggestion(None, None, [], [], None)

    def page(self) -> dict[str, Any]:
        """Serialize the sound's available settings for the paste sheet.

        The top-level player fields come from the default kind's suggestion.
        """
        own = self.suggested
        suggestions = {kind: each.page() for kind, each in self.suggestions.items()}
        return {
            "soundId": self.sound_id,
            "name": self.name,
            "soundType": self.sound_type,
            "newName": self.new_name,
            "player": own.player,
            "newPlayer": own.new_player,
            "newPlayerGroups": own.new_player_groups,
            "kinds": self.kinds,
            "suggestions": suggestions,
            "blocked": self.blocked,
            "warning": self.warning,
        }


@dataclass
class Plan:
    """Available sounds and destination resources for one paste operation.

    Use with both session locks held. Player and group IDs in the page refer
    to indexes in players and groups. stream_tracks limits the number of
    tracks in each destination stream.
    """

    mode: str
    sounds: list[Planned]
    players: list[Any]
    groups: list[Any]
    player_groups: list[list[int]]
    suggested_groups: list[int]
    sample_formats: tuple[SampleFormat, ...]
    blocked: str | None
    stream_tracks: int


def make_plan(source: Session, target: Session, named: list[dict[str, Any]], suggest: bool = True) -> Plan:
    """Plan the sound conversions and resources needed for a paste.

    The caller must hold both session locks. Same-platform copies reuse
    stored files. Porting between platforms re-encodes them in the target's
    formats and requires the source audio. A missing external stream blocks
    porting but only produces a warning for a copy that preserves its path.

    Args:
        suggest: Choose default players and groups. Pass False when applying
            choices already made by the sheet to avoid searching large group
            lists again.
    """
    old, new = source.archive, target.archive

    mode = PORT
    if old.family is new.family and old.platform is new.platform:
        mode = COPY

    players, groups = list(new.players), list(new.groups)
    player_groups = [[] for _ in players]
    if suggest:
        player_groups = _player_groups(players, groups)

    planned = _planned_sounds(source, target, named, mode)
    going = [each for each in planned if each.blocked is None]
    if suggest:
        fill_suggestions(new, going, players, groups, player_groups)

    suggested: dict[int, None] = {}
    for each in going:
        for group in each.suggested.groups:
            suggested[group] = None
    suggested_groups = list(suggested)
    if not suggested_groups:
        # Without a group, the player's heap must hold the sound's files.
        # Preserve any existing warning when reporting a heap shortfall.
        for each in going:
            each.warning = each.warning or each.suggested.warning

    # Needed for same-platform copies too. Changing kind renders new audio.
    formats = sample_formats(new.family)
    blocked = none_going(planned, target)
    track_limit = most_stream_tracks(new.model)
    return Plan(
        mode,
        planned,
        players,
        groups,
        player_groups,
        suggested_groups,
        formats,
        blocked,
        track_limit,
    )


def _planned_sounds(source: Session, target: Session, named: list[dict[str, Any]], mode: str) -> list[Planned]:
    """Plan each source sound and choose unique names for accepted copies.

    A sound that isn't in the source anymore is planned as blocked. Call
    with both sessions' locks held.
    """
    new = target.archive
    find = _finder(source.archive)

    # Names already used in the target, and the id the next pasted sound gets.
    taken: set[str] | None = None
    next_id = len(new.sounds)
    planned = []
    for each in named:
        found = find(each["soundId"], each["name"])
        if found is None:
            missing = Planned(
                each["soundId"],
                each["name"],
                each["soundType"],
                None,
                each["name"],
                kinds=[each["soundType"]],
                blocked=f"{each['name']} isn't in {source.title} anymore.",
            )
            planned.append(missing)
            continue

        sound_id, sound = found
        each_plan, kinds = _planned_sound(sound_id, sound, target, mode)
        planned.append(each_plan)
        if each_plan.blocked is not None:
            continue

        each_plan.kinds = kinds
        if taken is None:
            taken = {other.name for other in namesakes(new.model, sound.item) if other.name}

        if sound.name is None:
            # pysar_core pastes the sound unnamed too. The sound list then
            # makes up this name for it.
            each_plan.new_name = f"SOUND_{next_id}"
        else:
            each_plan.new_name = _free_name(sound.name, taken)
            taken.add(each_plan.new_name)

        next_id += 1

    return planned


def _player_groups(players: list[Any], groups: list[Any]) -> list[list[int]]:
    """Return one list of suggested group indexes per player.

    Choose the group that loads the most of the player's sounds. A player
    with no suggested group has an empty list.
    """
    group_indexes = {group: index for index, group in enumerate(groups)}
    player_groups: list[list[int]] = [[] for _ in players]
    for index, player in enumerate(players):
        stored = player.suggested_groups()
        if stored:
            player_groups[index] = [group_indexes[stored[0]]]

    return player_groups


def _planned_sound(sound_id: int, sound: Sound[Any], target: Session, mode: str) -> tuple[Planned, list[str]]:
    """Plan one found sound and return it with the kinds it can become.

    Call with both sessions' locks held. The returned plan includes a refusal
    in blocked or a missing-file warning in warning when either applies.
    """
    new = target.archive
    name = sound_name(sound_id, sound)
    own = type_of(sound)[0]
    each_plan = Planned(sound_id, name, own, sound, name, kinds=[own])
    missing = _missing_file(sound)

    # Exclude unsupported kinds, such as wave sounds on the DS.
    kinds = [KIND_NAMES[kind] for kind in sound.pasteable_kinds(new)]
    if new.family is Family.ALTO:
        # Switch games add recordings to a BARS resource. Pasting doesn't
        # pick one.
        each_plan.blocked = "Pasting into Switch games isn't supported."
    elif target.single:
        each_plan.blocked = f"{target.title} is a sound file. It holds one sound."
    elif not kinds:
        each_plan.blocked = f"No compatible sound type for {new.platform.value}."
    elif missing is not None and mode == PORT:
        each_plan.blocked = f"Stream file {missing} is missing. Locate it before converting to {new.platform.value}."
    elif missing is not None:
        each_plan.warning = (
            f"Stream file {missing} is missing. Add it at the same relative path in {target.title}'s folder."
        )
    return each_plan, kinds


def none_going(sounds: list[Planned], target: Session) -> str | None:
    """Return a refusal message or None if at least one sound can be pasted."""
    if not sounds:
        return NO_SOUNDS

    if any(each.blocked is None for each in sounds):
        return None

    if len(sounds) == 1:
        return sounds[0].blocked

    return f"None of these sounds can go into {target.title}."


def plan_page(source: Session, target: Session, plan: Plan) -> dict[str, Any]:
    """Serialize the paste plan with both sessions' locks held."""
    archive = target.archive
    players = []
    for index, player in enumerate(plan.players):
        kinds = [name for name, kind in KINDS.items() if player.plays(kind)]
        players.append(
            {
                "index": index,
                "name": player.name or f"PLAYER_{index}",
                "suggestedGroups": plan.player_groups[index],
                "kinds": kinds,
            }
        )
    groups = [{"index": index, "name": group.name or f"GROUP_{index}"} for index, group in enumerate(plan.groups)]
    formats = [{"value": each.value, "label": SAMPLE_FORMATS.get(each, each.name)} for each in plan.sample_formats]

    # Early Wii streams support fewer encodings: DSP-ADPCM only.
    stream_formats = [each.value for each in archive.sample_formats(StreamSound)]

    # JAudio players occupy fixed sound-table categories.
    new_players = not is_jaudio(archive.model)
    return {
        "source": _archive_page(source),
        "target": _archive_page(target),
        "mode": plan.mode,
        "sounds": [each.page() for each in plan.sounds],
        "players": players,
        "groups": groups,
        "suggestedGroups": plan.suggested_groups,
        "sampleFormats": formats,
        "streamSampleFormats": stream_formats,
        "streamLimits": _stream_limits(archive),
        "blocked": plan.blocked,
        "newPlayers": new_players,
        "editRevision": archive.history.revision,
        "sourceRevision": source.archive.history.revision,
    }


def _archive_page(session: Session) -> dict[str, Any]:
    """Return the archive's ID, title, platform and path inside its ROM."""
    document = _document(session)
    return {key: document[key] for key in ("id", "title", "platform", "inner")}


def _stream_limits(archive: Any) -> dict[str, int]:
    """Return the target's maximum stereo track count and channel count.

    The track limit also accounts for the lower limit in early Wii streams.
    """
    return {"tracks": most_stream_tracks(archive.model), "channels": capabilities_of(archive.model).stream_channels}


def _finder(archive: Any) -> Finder:
    """Return a lookup for transfer sounds by ID and display name.

    The lookup returns (current ID, sound) or None if no sound matches. The
    ID wins if the sound there still has the name. Otherwise use the first
    sound with the name. Hold the session lock while using the lookup.
    """
    sounds = archive.sounds
    by_name: dict[str, int] | None = None

    def find(sound_id: int, name: str) -> tuple[int, Sound[Any]] | None:
        nonlocal by_name
        if sound_id < len(sounds):
            sound = sounds[sound_id]
            if sound_name(sound_id, sound) == name:
                return sound_id, sound

        if by_name is None:
            # Built once, keyed by the names the page shows.
            by_name = {}
            for index, each in enumerate(sounds):
                by_name.setdefault(sound_name(index, each), index)
        index = by_name.get(name)
        if index is None:
            return None

        return index, sounds[index]

    return find


def _missing_file(sound: Sound[Any]) -> str | None:
    """Return the stored path of a stream's missing external file, else None.

    The caller must hold the session lock. Return None if the archive has
    replacement data in memory, even when the original file is missing.
    """
    file = sound.file
    if file is None:
        return None

    item = file.item
    stored = item.external_path
    if stored is None or not item.is_empty:
        return None

    if sound.archive.external_files.find(stored) is None:
        return stored

    return None


def _free_name(name: str, taken: set[str]) -> str:
    """Return name if it is not taken, or the first free numbered variant.

    The variants of SE_JUMP are SE_JUMP_2, SE_JUMP_3 and so on.
    """
    free, number = name, FIRST_NAME_NUMBER
    while free in taken:
        free = f"{name}_{number}"
        number += 1

    return free
