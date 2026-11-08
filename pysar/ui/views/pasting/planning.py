"""Planning a paste for the paste sheet before anything changes.

make_plan() finds the transferred sounds in the source and works out the kinds each can
become in the target. It suggests a player and groups for each, and records why a sound
can't go in. plan_page() turns the Plan into the PastePlan the page gets. applying reuses
make_plan() without suggestions to check the sheet's choices.
"""

from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from pysar_core import Family
from pysar_core.binary import align_up
from pysar_core.convert.encoding import SampleFormat, sample_formats
from pysar_core.formats import FileKind
from pysar_core.handles import Sound, StreamSound
from pysar_core.model import items as model_items
from pysar_core.model.archive import FIRST_NAME_NUMBER
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.edit_checks import namesakes
from pysar_core.model.group_loads import group_files, needed_files
from pysar_core.model.items import describe
from pysar_core.model.nitro.memory import HEAP_ALIGNMENT, HEAP_BLOCK_HEADER
from pysar_core.model.nitro.sequences import sequence_archive_of
from pysar_core.model.players import PlayerNeeds, shortfalls
from pysar_core.model.safe_mode import protected
from pysar_core.model.safe_mode.rules import Rule, rule_of
from pysar_core.pasting.jaudio_targets import is_jaudio
from pysar_core.pasting.track_mapping import most_stream_tracks

from pysar.ui.archives.archive_state import document as _document
from pysar.ui.archives.sessions import Session
from pysar.ui.common import sound_name, type_of
from pysar.ui.views.pasting.protocol import KIND_NAMES, KINDS, NO_SOUNDS, SAFE_MODE, sentence

# PastePlan.mode: same family and platform, or another one
COPY = "copy"
PORT = "port"
# Page labels, matching the stream inspector (details.CODECS)
SAMPLE_FORMATS = {SampleFormat.DSP_ADPCM: "DSP-ADPCM", SampleFormat.IMA_ADPCM: "IMA-ADPCM",
                  SampleFormat.PCM16: "PCM16", SampleFormat.PCM8: "PCM8",
                  SampleFormat.AFC_ADPCM: "AFC ADPCM4"}
# File kinds a sound brings that a group may need to load (_Grouped). For sequences that's
# the sequence (or the DS sequence archive) and banks. For wave sounds it's the data. Wave
# archives come along with either and aren't counted. Stream data lives outside the archive.
GROUPED = {model_items.SequenceSound: frozenset({FileKind.SEQUENCE, FileKind.SEQUENCE_ARCHIVE, FileKind.BANK}),
           model_items.WaveSound: frozenset({FileKind.WAVE_SOUND})}

Finder = Callable[[int, str], tuple[int, Sound[Any]] | None]


@dataclass
class _Suggestion:
    """Default player and groups for a sound pasted as one kind (PasteSuggestion)."""
    # Index of the closest matching target player, else None with a new player's name
    player: int | None
    new_player: str | None
    # Groups for the suggested player, and for a new player
    groups: list[int]
    new_player_groups: list[int]
    # Why it wouldn't load in-game with the suggested player unless a group loads its files
    # (_unloaded())
    warning: str | None

    def page(self) -> dict[str, Any]:
        return {"player": self.player, "newPlayer": self.new_player, "newPlayerGroups": self.new_player_groups,
                "groups": self.groups, "warning": self.warning}


@dataclass
class Planned:
    """One sound of a paste, as planned."""
    # Id where it was found in the source, and the page's name and kind for it
    sound_id: int
    name: str
    sound_type: str
    # None if it isn't in the source anymore
    sound: Sound[Any] | None
    new_name: str
    # Page kinds it can become in the target, its own first. Empty suggestions for a
    # blocked sound.
    kinds: list[str] = field(default_factory=list)
    suggestions: dict[str, _Suggestion] = field(default_factory=dict)
    blocked: str | None = None
    warning: str | None = None

    @property
    def kind(self) -> str:
        """The default kind: its own, or the first kind the target offers (a wave sound into the DS)."""
        return self.sound_type if self.sound_type in self.kinds or not self.kinds else self.kinds[0]

    @property
    def suggested(self) -> _Suggestion:
        """The suggestion for the default kind."""
        return self.suggestions.get(self.kind) or _Suggestion(None, None, [], [], None)

    def page(self) -> dict[str, Any]:
        """Build PasteSoundPlan. The top-level player fields come from the default kind's suggestion."""
        own = self.suggested
        return {"soundId": self.sound_id, "name": self.name, "soundType": self.sound_type, "newName": self.new_name,
                "player": own.player, "newPlayer": own.new_player, "newPlayerGroups": own.new_player_groups,
                "kinds": self.kinds, "suggestions": {kind: each.page() for kind, each in self.suggestions.items()},
                "blocked": self.blocked, "warning": self.warning}


@dataclass
class Plan:
    """A planned paste. Use with both sessions' locks held."""
    mode: str
    sounds: list[Planned]
    # Target players and groups (the page uses their indexes) and each player's default
    # groups
    players: list[Any]
    groups: list[Any]
    player_groups: list[list[int]]
    suggested_groups: list[int]
    sample_formats: tuple[SampleFormat, ...]
    blocked: str | None
    # Most tracks a target stream can have
    stream_tracks: int


# Archive.paste() in pysar_core does the work. On the same platform it copies the stored
# files. Across platforms it re-encodes into the target's formats with the picked sample
# format and adds notes on playback differences. The plan blocks a sound up front when:
# - the target has no kind it can become (no wave sounds on the DS)
# - it's a stream whose file is missing and it's being ported (porting needs the samples)
# - safe mode is on and a DS copy within the same archive would join a game sequence
#   archive (_kept_set(), pysar_core's model/transfer.py)
# A missing stream file copied within the same platform only gets a warning. The copy
# refers to the file by path.

def make_plan(source: Session, target: Session, named: list[dict[str, Any]], suggest: bool = True) -> Plan:
    """Plan pasting the named sounds into target. Call with both sessions' locks held.

    Args:
        suggest: Work out default players and groups. Slow in archives with many groups.
            Applying a paste turns it off since the sheet already chose them.
    """
    old, new = source.archive, target.archive
    # pysar_core's paste_sound() keeps stored files only within one family and platform
    mode = COPY if old.family is new.family and old.platform is new.platform else PORT
    players, groups = list(new.players), list(new.groups)
    player_groups = _player_groups(players, groups) if suggest else [[] for _ in players]
    find = _finder(old)
    # Names already used in the target, and the id the next pasted sound gets
    taken: set[str] | None = None
    next_id = len(new.sounds)
    planned = []
    for each in named:
        found = find(each["soundId"], each["name"])
        if found is None:
            planned.append(Planned(each["soundId"], each["name"], each["soundType"], None, each["name"],
                                   kinds=[each["soundType"]],
                                   blocked=f"{each['name']} isn't in {source.title} anymore."))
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
            # pysar_core pastes it unnamed too, and the list makes up this name
            each_plan.new_name = f"SOUND_{next_id}"
        else:
            each_plan.new_name = _free_name(sound.name, taken)
            taken.add(each_plan.new_name)
        next_id += 1
    going = [each for each in planned if each.blocked is None]
    if suggest:
        _suggest(new, going, players, groups, player_groups)
    # Union of the suggested groups, in sound order
    suggested_groups = list(dict.fromkeys(group for each in going for group in each.suggested.groups))
    if not suggested_groups:
        # No group to go to. A sound whose player heap can't hold its files wouldn't load
        # in-game. Show that warning unless the sound has one already.
        for each in going:
            each.warning = each.warning or each.suggested.warning
    # Needed for same-platform copies too. Changing kind renders new audio.
    formats = sample_formats(new.family)
    return Plan(mode, planned, players, groups, player_groups, suggested_groups, formats,
                none_going(planned, target), most_stream_tracks(new.model))


def _player_groups(players: list[Any], groups: list[Any]) -> list[list[int]]:
    """Return each player's default group: the one storing most of its sounds' files."""
    group_indexes = {group: index for index, group in enumerate(groups)}
    player_groups: list[list[int]] = [[] for _ in players]
    for index, player in enumerate(players):
        stored = player.suggested_groups()
        player_groups[index] = [group_indexes[stored[0]]] if stored else []
    return player_groups


def _planned_sound(sound_id: int, sound: Sound[Any], target: Session, mode: str) -> tuple[Planned, list[str]]:
    """Plan one found sound and return it with the kinds it can become in target.

    Call with both sessions' locks held. Sets blocked or warning on the Planned.
    """
    new = target.archive
    name = sound_name(sound_id, sound)
    own = type_of(sound)[0]
    each_plan = Planned(sound_id, name, own, sound, name, kinds=[own])
    missing = _missing_file(sound)
    kept = _kept_set(sound, new) if mode == COPY else None
    # Kinds the target lacks (wave sounds on the DS) are left out. The sheet offers the rest.
    kinds = [KIND_NAMES[kind] for kind in sound.pasteable_kinds(new)]
    if new.family is Family.ALTO:
        # Switch games add recordings to a BARS resource, which pasting doesn't pick
        each_plan.blocked = "Pasting into Switch games isn't supported."
    elif not kinds:
        each_plan.blocked = f"No compatible sound type for {new.platform.value}."
    elif missing is not None and mode == PORT:
        each_plan.blocked = (f"Stream file {missing} is missing. Locate it before converting to {new.platform.value}.")
    elif kept is not None:
        named_set = f" {kept.name}" if kept.name else ""
        each_plan.blocked = (f"Safe mode protects sequence archive{named_set}. {SAFE_MODE}")
    elif missing is not None:
        each_plan.warning = (f"Stream file {missing} is missing. Add it at the same relative path in {target.title}'s folder.")
    return each_plan, kinds


# Suggestions come from pysar_core. The default kind is the sound's own if the target has it
# (Sound.pasteable_kinds()). The player is the target's closest match (music with music,
# effects with effects) or a new one named by Sound.new_player_name(). There's a suggestion
# per kind because the player depends on it. On the DS a stream sound needs a stream player
# (Player.plays(), Archive.add_player()).
#
# Files go to the one group storing most of the player's sounds' files. That's where the game
# loads similar files from. Adding them to every group with some would duplicate them many
# times: an effects player can have a group per level. A new player has no sounds. It uses
# the group of the player with the most target sounds of that kind (_like_kind()).

def _suggest(target: Any, sounds: list[Planned], players: list[Any], groups: list[Any],
             player_groups: list[list[int]]) -> None:
    """Fill in each sound's suggestion per kind. Call with both sessions' locks held.

    Asks Archive.suggested_players() once per kind for all sounds. Asking per sound is much
    slower in large archives. Groups come from player_groups, or from _Grouped when the
    player's heap can't hold the files.
    """
    indexes = {player: index for index, player in enumerate(players)}
    like_kind = _like_kind(target, players)
    grouped = _Grouped(target, groups)
    for name, kind in KINDS.items():
        asked = [(each, each.sound) for each in sounds if name in each.kinds and each.sound is not None]
        if not asked:
            continue
        found = target.suggested_players([sound for _, sound in asked], kinds=[kind] * len(asked))
        like = like_kind(kind)
        like_groups = player_groups[like] if like is not None else []
        for (each, sound), player in zip(asked, found, strict=True):
            index = indexes.get(player) if player is not None else None
            # Also for a new player, the alternative the sheet offers
            unloaded = _unloaded(target, None, kind, sound, each.new_name)
            new_groups = grouped.fitting(like_groups, kind, unloaded)
            if index is None:
                each.suggestions[name] = _Suggestion(None, sound.new_player_name(target, kind=kind), new_groups,
                                                     new_groups, unloaded)
                continue
            unloaded = _unloaded(target, players[index], kind, sound, each.new_name)
            each.suggestions[name] = _Suggestion(index, None, grouped.fitting(player_groups[index], kind, unloaded),
                                                 new_groups, unloaded)


# Some players have no default group, or one with none of the file kinds a sound brings. A
# music player that only plays streams is an example: groups store nothing of streams. If
# the player's heap can't hold the files either, the sound wouldn't load in-game. Then the
# files go to the group storing the most target files of those kinds (_Grouped).
#
# _unloaded() predicts pysar_core's post-paste shortfalls() (model/players.py) from the
# sound's current files. New players get a heap that fits. On the Wii a heap holds only a
# sequence, and banks and wave data always come from groups. If no group stores those kinds
# the plan warns that the sound wouldn't load.

class _Grouped:
    """Picks groups for files a player's heap can't hold. Use with the session's lock held.

    Counts the file kinds each group loads (group_loads.group_files()) lazily on first use.
    That's slow in archives with many groups.
    """

    def __init__(self, archive: Any, groups: list[Any]) -> None:
        self._model = archive.model
        self._groups = groups
        self._counts: list[Counter[FileKind | None]] | None = None
        self._most: dict[type, int | None] = {}

    def fitting(self, groups: list[int], kind: type, unloaded: str | None) -> list[int]:
        """Return group indexes for a sound pasted as kind, given its player's groups.

        Keeps the player's groups unless the heap can't hold the files (unloaded) and none of
        those groups loads their kinds. Then it's the group loading the most of those kinds.
        If no group does, the player's groups are kept.
        """
        kinds = GROUPED.get(kind)
        if unloaded is None or kinds is None or self._loads(groups, kinds):
            return list(groups)
        if kind not in self._most:
            counts = [sum(counted[each] for each in kinds) for counted in self._counted()]
            # Ties go to the first group
            most = max(range(len(counts)), key=counts.__getitem__, default=None)
            self._most[kind] = most if most is not None and counts[most] else None
        most = self._most[kind]
        return [most] if most is not None else list(groups)

    def _loads(self, groups: list[int], kinds: frozenset[FileKind]) -> bool:
        """Whether any of the groups loads files of the given kinds."""
        counts = self._counted()
        return any(counts[index][each] for index in groups for each in kinds)

    def _counted(self) -> list[Counter[FileKind | None]]:
        if self._counts is None:
            self._counts = [Counter(file.kind for file in group_files(self._model, group.item))
                            for group in self._groups]
        return self._counts


def _unloaded(target: Any, player: Any | None, kind: type, sound: Sound[Any], name: str) -> str | None:
    """Predict why the pasted sound wouldn't load in-game unless a group loads its files.

    Call with both sessions' locks held. The message matches pysar_core's shortfalls()
    (model/players.py) after the paste. New or editor-added players get a fitting heap
    (fitted() in pysar_core's pasting/players.py). The game's own players keep theirs. On
    the Wii a heap holds only a sequence and banks and wave data always come from groups.

    Args:
        player: A target player, None for a new one.

    Returns:
        The warning sentence, None if the heap holds the files or there are none.
    """
    family = target.family
    # Stand-in for the pasted sound. pysar_core's messages name it.
    pasted = kind(name=name, file=None, player=None)
    if player is not None and not target.model.provenance.added(player.item):
        notes = shortfalls(player.item, pasted, PlayerNeeds(heap_size=_heap_need(sound, kind, family)))
        if notes:
            return sentence(notes[0])
    if family is not Family.NW4R or kind not in GROUPED:
        return None
    if kind is model_items.SequenceSound:
        item = sound.item
        if kind is type(item) and not any(bank is not None for bank in item.banks):
            return None
        return sentence(f"No group loads the banks of {describe(pasted)}, which the Wii loads from groups only")
    return sentence(f"No group loads the data of {describe(pasted)}, which the Wii loads from groups only")


def _heap_need(sound: Sound[Any], kind: type, family: Family) -> int:
    """Estimate the heap bytes the pasted sound needs when no group loads its files.

    Call with the session's lock held. Approximates pysar_core's needs() after the paste
    from the sound's current files (a port re-encodes to about the same size). Each file
    counts as a DS-style heap block. On the Wii only the sequence counts. When the kind
    changes the size isn't known yet. It returns 1 if the new kind uses the heap, 0 for
    streams and for non-sequences on the Wii.
    """
    item = sound.item
    if kind is not type(item):
        heaped = kind is model_items.SequenceSound if family is Family.NW4R else kind is not model_items.StreamSound
        return 1 if heaped else 0
    files = needed_files(sound.archive.model, item)
    if family is Family.NW4R:
        files = [file for file in files if file is item.file] if isinstance(item, model_items.SequenceSound) else []
    # A Wii bank's waves are inside its file. A port splits them into a file of their own.
    parts = [part for file in files for part in (file, getattr(file, "wave_archive", None)) if part is not None]
    return sum(HEAP_BLOCK_HEADER + align_up(part.size, HEAP_ALIGNMENT) for part in parts)


def none_going(sounds: list[Planned], target: Session) -> str | None:
    """Return the UI message if none of the sounds can go into target, else None."""
    if not sounds:
        return NO_SOUNDS
    if any(each.blocked is None for each in sounds):
        return None
    return sounds[0].blocked if len(sounds) == 1 else f"None of these sounds can go into {target.title}."


def _like_kind(archive: Any, players: list[Any]) -> Callable[[type], int | None]:
    """Return a lookup from model kind to the index of the player with most sounds of it.

    Falls back to the first player that plays the kind, then None. Call with the session's
    lock held. Its group is the default for sounds on a new player (see the notes above
    _suggest()).
    """
    indexes = {player.item: index for index, player in enumerate(players)}
    found: dict[type, int | None] = {}

    def like(kind: type) -> int | None:
        if kind not in found:
            # Once per kind, from model items (cheap)
            counts = Counter(item.player for item in archive.model.sounds
                             if type(item) is kind and item.player is not None)
            first = next((index for index, player in enumerate(players) if player.plays(kind)), None)
            found[kind] = next((indexes[player] for player, _ in counts.most_common() if player in indexes), first)
        return found[kind]

    return like


def plan_page(source: Session, target: Session, plan: Plan) -> dict[str, Any]:
    """Build the PastePlan. Call with both sessions' locks held."""
    archive = target.archive
    return {
        "source": _archive_page(source),
        "target": _archive_page(target),
        "mode": plan.mode,
        "sounds": [each.page() for each in plan.sounds],
        "players": [{"index": index, "name": player.name or f"PLAYER_{index}",
                     "suggestedGroups": plan.player_groups[index],
                     "kinds": [name for name, kind in KINDS.items() if player.plays(kind)]}
                    for index, player in enumerate(plan.players)],
        "groups": [{"index": index, "name": group.name or f"GROUP_{index}"} for index, group in enumerate(plan.groups)],
        "suggestedGroups": plan.suggested_groups,
        "sampleFormats": [{"value": each.value, "label": SAMPLE_FORMATS.get(each, each.name)}
                          for each in plan.sample_formats],
        # Fewer than sampleFormats on the Wii. Its streams are DSP-ADPCM only.
        "streamSampleFormats": [each.value for each in archive.sample_formats(StreamSound)],
        "streamLimits": _stream_limits(archive),
        "blocked": plan.blocked,
        "safeMode": archive.safe_mode,
        # JAudio players are sound table categories and the table has no room for more
        "newPlayers": not is_jaudio(archive.model),
        "editRevision": archive.history.revision,
        "sourceRevision": source.archive.history.revision,
    }


def _archive_page(session: Session) -> dict[str, Any]:
    """Build PasteArchive from the tab's document."""
    document = _document(session)
    return {key: document[key] for key in ("id", "title", "platform", "inner")}


def _stream_limits(archive: Any) -> dict[str, int]:
    """Build PastePlan.streamLimits: most stereo tracks and channels a target stream can have.

    pysar_core's most_stream_tracks() knows the platform limits, including the lower one for
    early Wii stream versions.
    """
    return {"tracks": most_stream_tracks(archive.model), "channels": capabilities_of(archive.model).stream_channels}


def _finder(archive: Any) -> Finder:
    """Return a lookup for transfer sounds by id and name. Use with the session's lock held.

    The id wins if the sound there still has the name. Otherwise the first sound with the
    name is used.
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
            # Built once, keyed by the names the page shows
            by_name = {}
            for index, each in enumerate(sounds):
                by_name.setdefault(sound_name(index, each), index)
        index = by_name.get(name)
        return (index, sounds[index]) if index is not None else None

    return find


def _kept_set(sound: Sound[Any], target: Any) -> Any | None:
    """Return the game sequence archive a copy would join under safe mode, else None.

    Call with both sessions' locks held. Within one DS archive, pysar_core adds a copy of a
    sequence archive member to that same sequence archive (_Copier._join_sequence_archive()
    in model/transfer.py). Safe mode keeps it as the game has it when it's protected and its
    sounds rule is Rule.GAME, the same check the sound inspector uses (details.py).
    """
    model = target.model
    if sound.archive.model is not model:
        return None
    sound_set = sequence_archive_of(model, sound.item)
    if sound_set is None or not protected(model, sound_set):
        return None
    return sound_set if rule_of(type(sound_set), "sounds") is Rule.GAME else None


def _missing_file(sound: Sound[Any]) -> str | None:
    """Return the stored path of a missing external file (a stream's), else None.

    Call with the session's lock held. None also when the archive holds new data for it.
    The path is what pysar_core's sources.stored_file_data would read.
    """
    file = sound.file
    if file is None:
        return None
    item = file.item
    stored = item.external_path
    if stored is None or not item.is_empty:
        return None
    return stored if sound.archive.external_files.find(stored) is None else None


def _free_name(name: str, taken: set[str]) -> str:
    """Return name or the first free variant, like SoundArchive.free_name(): SE_JUMP_2, SE_JUMP_3."""
    free, number = name, FIRST_NAME_NUMBER
    while free in taken:
        free = f"{name}_{number}"
        number += 1
    return free
