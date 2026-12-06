from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from pysar_core import Family
from pysar_core.binary import align_up
from pysar_core.formats import FileKind
from pysar_core.handles import Sound
from pysar_core.model import items as model_items
from pysar_core.model.group_loads import group_files, needed_files
from pysar_core.model.items import describe
from pysar_core.model.nitro.memory import HEAP_ALIGNMENT, HEAP_BLOCK_HEADER
from pysar_core.model.players import PlayerNeeds, shortfalls

from pysar.ui.common import KINDS
from pysar.ui.views.pasting.protocol import sentence

if TYPE_CHECKING:
    from pysar.ui.views.pasting.planning import Planned

# Count sequence files and banks, or wave-sound data, when matching groups.
# Wave archives accompany those files and are not counted separately. Stream
# data lives outside the archive.
GROUPED = {
    model_items.SequenceSound: frozenset({FileKind.SEQUENCE, FileKind.SEQUENCE_ARCHIVE, FileKind.BANK}),
    model_items.WaveSound: frozenset({FileKind.WAVE_SOUND}),
}


@dataclass
class Suggestion:
    """Default destination player and groups for one sound kind.

    player is an existing player's index or None when new_player names a new
    player instead. groups contains indexes for the suggested player's groups.
    new_player_groups provides the alternative if the user creates a player.
    warning explains why the sound needs a group to load its files in-game.
    """

    player: int | None
    new_player: str | None
    groups: list[int]
    new_player_groups: list[int]
    warning: str | None

    def page(self) -> dict[str, Any]:
        return {
            "player": self.player,
            "newPlayer": self.new_player,
            "newPlayerGroups": self.new_player_groups,
            "groups": self.groups,
            "warning": self.warning,
        }


def fill_suggestions(
    target: Any, sounds: "list[Planned]", players: list[Any], groups: list[Any], player_groups: list[list[int]]
) -> None:
    """Choose default players and groups for each sound's destination kinds.

    The caller must hold both session locks. A suggestion is needed for each
    kind because a player may only support some kinds. For example, DS streams
    need different players from sequences.

    Match music with music players and effects with effects players. Query
    player suggestions once per kind instead of once per sound to avoid
    repeated scans of large archives.

    Prefer the group that loads the most of a player's sounds. Loading files
    in every matching group would duplicate them across levels. New players
    use the groups of the player with the most sounds of their kind. If the
    heap cannot hold the files, look for a group storing similar file kinds.
    """
    indexes = {player: index for index, player in enumerate(players)}
    like_kind = _like_kind(target, players)
    grouped = _Grouped(target, groups)
    for name, kind in KINDS.items():
        asked = [(each, each.sound) for each in sounds if name in each.kinds and each.sound is not None]
        if not asked:
            continue

        source_sounds = [sound for _, sound in asked]
        found = target.suggested_players(source_sounds, kinds=[kind] * len(asked))
        like = like_kind(kind)
        like_groups = player_groups[like] if like is not None else []
        for (each, sound), player in zip(asked, found, strict=True):
            index = indexes.get(player) if player is not None else None

            # The sheet also offers a new player, so calculate its loading
            # requirements even when an existing player is suggested.
            unloaded = _unloaded(target, None, kind, sound, each.new_name)
            new_groups = grouped.fitting(like_groups, kind, unloaded)
            if index is None:
                new_player = sound.new_player_name(target, kind=kind)
                each.suggestions[name] = Suggestion(None, new_player, new_groups, new_groups, unloaded)
                continue

            unloaded = _unloaded(target, players[index], kind, sound, each.new_name)
            chosen_groups = grouped.fitting(player_groups[index], kind, unloaded)
            each.suggestions[name] = Suggestion(index, None, chosen_groups, new_groups, unloaded)


class _Grouped:
    """Choose groups for files that cannot be loaded by a player's heap.

    Use with the session lock held. A player may have no default group or a
    group that stores none of the required file kinds. In that case, prefer
    the group storing the most files of those kinds. Count files only when
    needed because archives can have many groups.
    """

    def __init__(self, archive: Any, groups: list[Any]) -> None:
        self._model = archive.model
        self._groups = groups
        self._counts: list[Counter[FileKind | None]] | None = None
        self._most: dict[type, int | None] = {}

    def fitting(self, groups: list[int], kind: type, unloaded: str | None) -> list[int]:
        """Return the group indexes for a sound pasted as kind.

        Keep the player's groups unless unloaded reports a heap shortfall
        and none of those groups stores the required file kinds. Then choose
        the group with the most files of those kinds. Keep the original groups
        if no better match exists.
        """
        kinds = GROUPED.get(kind)
        if unloaded is None or kinds is None or self._loads(groups, kinds):
            return list(groups)

        if kind not in self._most:
            counts = []
            for counted in self._counted():
                counts.append(sum(counted[each] for each in kinds))

            # Ties go to the first group.
            most = max(range(len(counts)), key=counts.__getitem__, default=None)
            if most is not None and not counts[most]:
                most = None
            self._most[kind] = most
        most = self._most[kind]
        if most is None:
            return list(groups)

        return [most]

    def _loads(self, groups: list[int], kinds: frozenset[FileKind]) -> bool:
        """Return whether any of the groups loads files of the given kinds."""
        counts = self._counted()
        for index in groups:
            for kind in kinds:
                if counts[index][kind]:
                    return True

        return False

    def _counted(self) -> list[Counter[FileKind | None]]:
        if self._counts is None:
            counts = []
            for group in self._groups:
                files = group_files(self._model, group.item)
                counts.append(Counter(file.kind for file in files))
            self._counts = counts

        return self._counts


def _unloaded(target: Any, player: Any | None, kind: type, sound: Sound[Any], name: str) -> str | None:
    """Predict why the pasted sound wouldn't load in-game without a group.

    Call with both sessions' locks held. The message matches what pysar_core's
    shortfalls() reports after the paste. New or editor-added players get a
    fitting heap. The game's own players keep their heap. On the Wii a heap
    holds only a sequence, and banks and wave data always come from groups.

    Args:
        player: A target player, None for a new one.

    Returns:
        A warning sentence, or None when all files fit or no files need loading.
    """
    family = target.family

    # Stand-in for the pasted sound. pysar_core's messages name it.
    pasted = kind(name=name, file=None, player=None)
    if player is not None and not target.model.provenance.added(player.item):
        heap_size = _heap_need(sound, kind, family)
        needed = PlayerNeeds(heap_size=heap_size)
        notes = shortfalls(player.item, pasted, needed)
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
    """Estimate the heap bytes the pasted sound needs when no group loads it.

    Call with the session's lock held. Approximates pysar_core's needs() after
    the paste from the sound's current files (a port re-encodes to about the
    same size). Each file counts as a DS-style heap block. On the Wii only
    sequence data counts. Kind conversions have no known size yet, so return
    1 when the new kind uses a heap and 0 otherwise.
    """
    item = sound.item
    if kind is not type(item):
        if family is Family.NW4R:
            heaped = kind is model_items.SequenceSound
        else:
            heaped = kind is not model_items.StreamSound
        return 1 if heaped else 0

    files = needed_files(sound.archive.model, item)
    if family is Family.NW4R:
        if not isinstance(item, model_items.SequenceSound):
            return 0

        files = [file for file in files if file is item.file]

    # Porting separates a Wii bank's embedded waves into another file.
    parts = []
    for file in files:
        if file is not None:
            parts.append(file)
        waves = getattr(file, "wave_archive", None)
        if waves is not None:
            parts.append(waves)

    return sum(HEAP_BLOCK_HEADER + align_up(part.size, HEAP_ALIGNMENT) for part in parts)


def _like_kind(archive: Any, players: list[Any]) -> Callable[[type], int | None]:
    """Build a lookup for the player with the most sounds of each kind.

    The lookup returns a player index. If no player has sounds of the kind,
    choose the first player that supports it. Return None if no player does.
    The caller must hold the session lock while using the lookup.
    """
    indexes = {player.item: index for index, player in enumerate(players)}
    found: dict[type, int | None] = {}

    def like(kind: type) -> int | None:
        if kind in found:
            return found[kind]

        counts = Counter()
        for item in archive.model.sounds:
            if type(item) is kind and item.player is not None:
                counts[item.player] += 1
        chosen = None
        for index, player in enumerate(players):
            if player.plays(kind):
                chosen = index
                break

        for player, _ in counts.most_common():
            if player in indexes:
                chosen = indexes[player]
                break

        found[kind] = chosen

        return chosen

    return like
