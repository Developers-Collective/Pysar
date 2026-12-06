import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from gui_lib import Window
from pysar_core import Family, Platform, PysarCoreError
from pysar_core.handles import Archive, Sounds
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.families import stores
from pysar_core.model.items import ALL_CHANNELS, Player
from pysar_core.model.players import NOISE_CHANNELS, PSG_CHANNELS, needs, shortfalls
from pysar_core.model.validation.checker import Severity
from pysar_core.model.validation.items import ItemChecks

from pysar.ui.common import expose_rpcs, is_int, rpc, sound_ref
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.sessions import SessionError, Sessions
from pysar.ui.views.list_edits import ItemList, ListEdits
from pysar.ui.views.view_edits import Refused, Survey, Surveys, editing
from pysar.ui.wording.edits import CHANGED, NOTHING
from pysar.ui.wording.errors import failed
from pysar.ui.wording.views import WII_HEAP_LIMIT, wii_heap_total

U8_MAX = 0xFF
U32_MAX = 0xFFFFFFFF

# NW4R allocates all player heaps from one contiguous setup buffer. MEM2 is
# the Wii's largest RAM bank at 64 MiB. This is only an impossible-allocation
# check: the game's real audio budget is smaller and is not in the archive.
# See doldecomp/ogws, snd_SoundArchivePlayer.cpp, SetupSoundPlayer.
WII_MEMORY_BANK = 64 * 1024 * 1024

# The DS has sixteen hardware audio channels.
CHANNELS = 16

# NNS_SndPlayerSetPlayableSeqCount accepts 0 to 16 sequences per player.
DS_SEQUENCES = 16

# Maximum sound references in Details and examples for each resource shortfall.
FIRST_SOUNDS = 8
SHORTFALLS = 50

# Drop type prefixes such as "Player" from pysar_core's item descriptions.
DESCRIBED = re.compile(r"\b(?:SequenceSound|StreamSound|WaveSound|Sound|Player) '([^']*)'")


@dataclass(frozen=True, slots=True)
class _Setting:
    """A player setting with its page key, pysar_core attribute and range.

    Values run from 0 to high unless the platform imposes a lower limit.
    label, summary and hint are what the page shows. streams limits a setting
    to DS stream players.
    """

    page: str
    name: str
    label: str
    high: int
    summary: str
    hint: str
    streams: bool = False


SETTINGS = (
    _Setting(
        "playableSoundCount",
        "playable_sound_count",
        "Max sounds",
        U8_MAX,
        "Sounds that play at once",
        "How many of its sounds play at once. Another one stops the one of the lowest priority. "
        "0 keeps its sounds from playing.",
    ),
    _Setting(
        "heapSize",
        "heap_size",
        "Heap size",
        U32_MAX,
        "Memory for files no group loads",
        "The memory each of its sounds gets, in bytes. A sound whose files no group loaded loads "
        "them into it. 0 for none, which leaves loading to groups.",
    ),
    _Setting(
        "channelFlags",
        "channel_flags",
        "Channels",
        ALL_CHANNELS,
        "Hardware channels its sequences take",
        "The DS's hardware channels its sequences may take, one for each track that plays. "
        "None picked lets them take any.",
    ),
    _Setting(
        "streamChannels",
        "stream_channels",
        "Stream channels",
        CHANNELS - 1,
        "Hardware channels its streams play on",
        "The DS's hardware channels it plays a stream on, one for each of the stream's channels.",
        streams=True,
    ),
)

# Wii player heaps hold sequence data only. Groups load banks and waves.
WII_HEAP = (
    "Memory for sequence data no group loads",
    "The memory each of its sounds gets, in bytes. A sequence no group loaded loads into it. Its "
    "banks and waves can't, and come from groups only. 0 for none, which leaves loading to groups.",
)

# The game chooses which DS players stream audio, so stream channels stay fixed.
EDITABLE = {"name", "playableSoundCount", "heapSize", "channelFlags"}


@dataclass
class _Survey(Survey):
    """The view's cached data for one archive state."""

    rows: list[dict[str, Any]]

    # Sound IDs per player index.
    sounds: list[list[int]]
    details: dict[int, dict[str, Any]] = field(default_factory=dict)
    needs: dict[int, dict[str, Any]] = field(default_factory=dict)


class Players:
    """Provide player settings, sound references and resource requirements.

    Lists and resource requirements are cached per archive revision. Changes
    to player settings are recorded as undoable archive edits.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit
        self._surveys = Surveys(_survey_of)
        self._list = ListEdits(sessions, ItemList("players", Player, "player", "PLAYER_NEW", _label), on_edit)

    def expose(self, window: Window) -> None:
        """Register the Players view's calls on a window's page."""
        expose_rpcs(self, window)

    @rpc("desktop.getPlayers")
    def players(self, session_id: str) -> dict[str, Any]:
        """Return players with their supported settings and permissions."""
        session = self._sessions.get(session_id)
        with session.lock:
            survey = self._surveys.of(session)
            model = survey.model
            return {
                "platform": platform_name(model),
                "editRevision": survey.revision,
                "readOnly": capabilities_of(model).read_only,
                "can": self._list.permissions(model),
                "settings": [setting.page for setting in SETTINGS if stores(model, Player, setting.name)],
                "players": survey.rows,
            }

    @rpc("desktop.getPlayer")
    def player(self, session_id: str, index: int) -> dict[str, Any]:
        """Return player settings and the resources its sounds require."""
        session = self._sessions.get(session_id)
        with session.lock:
            survey = self._surveys.of(session)
            player = _player_of(survey.model, index)
            sounds = session.archive.sounds
            details = survey.details.get(index)
            if details is None:
                details = survey.details[index] = _details(survey, index, player, sounds)
            if not details["settings"]:
                # Derived players such as JAudio categories have no stored
                # resource limits to compare against sound requirements.
                result = dict(details)
                result["needs"] = None
                return result

            found = survey.needs.get(index)
            if found is None:
                found = survey.needs[index] = _needs(survey.model, player, survey.sounds[index], sounds)
            result = dict(details)
            result["needs"] = found
            return result

    def close_session(self, session_id: str) -> None:
        """Drop the cached data of a closed archive."""
        self._surveys.close_session(session_id)

    @rpc("desktop.addPlayer")
    def add(self, session_id: str) -> dict[str, Any]:
        """Add a player with default settings after the archive's last one."""
        return self._list.add(session_id, _new_player)

    @rpc("desktop.movePlayer")
    def move(self, session_id: str, index: Any, to: Any, revision: Any = None) -> dict[str, Any]:
        """Move the player to the destination index as one undoable edit."""
        return self._list.move(session_id, index, to, revision)

    @rpc("desktop.deletePlayer")
    def delete(self, session_id: str, index: Any, replace_with: Any = None, revision: Any = None) -> dict[str, Any]:
        """Delete the player at index as one undoable edit.

        Args:
            replace_with: The index of the player that takes over its sounds.
                None deletes only a player that no sound plays on.
        """
        return self._list.delete(session_id, index, replace_with, revision)

    @rpc("desktop.editPlayer")
    def edit(self, session_id: str, index: int, patch: Any, revision: Any = None) -> dict[str, Any]:
        """Apply a PlayerPatch as one edit, all or nothing.

        Args:
            revision: The editRevision the page saw. The edit is refused if
                the archive changed since. None skips the check.

        Returns:
            The archive's new edit state with the player's new details, or
            {"error": ...} with the reason.
        """
        if not isinstance(patch, dict) or not patch:
            return {"error": NOTHING}

        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            model = archive.model
            player = _player_of(model, index)
            if revision is not None and revision != archive.history.revision:
                return {"error": CHANGED}

            known = _errors(model, player)
            try:
                values, name = _values(model, player, patch)
                with editing(session, f"Change {_label(player, index)}") as edited:
                    if name is not None:
                        model.rename(player, name)
                    if values:
                        model.set(player, **values)
                    found = [message for message in _errors(model, player) if message not in known]
                    if found:
                        raise Refused(" ".join(found))
            except (ValueError, PysarCoreError) as error:
                return failed(error)

        if edited.changed and self._on_edit is not None:
            self._on_edit()
        result = edited.page()
        result["details"] = self.player(session_id, index)
        return result


def _new_player(archive: Archive, name: str | None) -> None:
    if name is None:
        archive.players.add(None)
    else:
        archive.add_player(name)


def _survey_of(archive: Archive) -> _Survey:
    model = archive.model
    ids = {id(player): index for index, player in enumerate(model.players)}
    sounds: list[list[int]] = [[] for _ in model.players]
    for sound_id, sound in enumerate(model.sounds):
        index = ids.get(id(sound.player))
        if index is not None:
            sounds[index].append(sound_id)
    rows = [_row(model, index, player, len(sounds[index])) for index, player in enumerate(model.players)]
    return _Survey(model, model.history.revision, rows, sounds)


def _row(model: Any, index: int, player: Player, sound_count: int) -> dict[str, Any]:
    """Return a player row with None for settings its format does not store."""
    plays = "all"
    if model.platform is Platform.DS:
        plays = "sequences"
        if _plays_streams(model, player):
            plays = "streams"
    row = {
        "index": index,
        "name": player.name,
        "label": _label(player, index),
        "plays": plays,
    }
    for setting in SETTINGS:
        row[setting.page] = None
        if _has(model, player, setting):
            row[setting.page] = _value(player, setting)
    row["soundCount"] = sound_count

    return row


def _details(survey: _Survey, index: int, player: Player, sounds: Sounds) -> dict[str, Any]:
    model = survey.model
    editable = not capabilities_of(model).read_only
    sound_ids = survey.sounds[index]
    rules = []
    for setting in SETTINGS:
        if not _has(model, player, setting):
            continue

        rule = {
            "key": setting.page,
            "label": setting.label,
            "min": 0,
            "max": _setting_high(model, setting),
            "editable": editable and setting.page in EDITABLE,
        }
        rule.update(_words_for(model, setting))
        rules.append(rule)
    warnings = [_words(problem.message) for problem in _problems(model, player) if problem.severity is Severity.WARNING]

    # DS channels that stream players use. A playing stream locks them and
    # sequences only get them otherwise.
    streamed = set()
    for each in model.players:
        if each is not player:
            streamed.update(each.stream_channels or ())
    streamed_channels = []
    if model.platform is Platform.DS:
        streamed_channels = sorted(streamed)

    result = dict(survey.rows[index])
    result.update(
        platform=platform_name(model),
        editRevision=survey.revision,
        settings=rules,
        warnings=warnings,
        streamedChannels=streamed_channels,
        readOnly=not editable,
        canRename=editable and _names_stored(model),
        sounds={
            "count": len(sound_ids),
            "first": [sound_ref(sound_id, sounds[sound_id]) for sound_id in sound_ids[:FIRST_SOUNDS]],
        },
    )
    return result


def _words_for(model: Any, setting: _Setting) -> dict[str, str]:
    """Return a setting's description and tooltip for the archive platform."""
    if setting.page == "heapSize" and model.family is Family.NW4R:
        summary, hint = WII_HEAP
        return {"summary": summary, "hint": f"{hint}\n\n{WII_HEAP_LIMIT}"}

    return {"summary": setting.summary, "hint": setting.hint}


def _names_stored(model: Any) -> bool:
    """Return whether the archive stores editable player names."""
    return not model.names_left_out and capabilities_of(model).stores_names(Player)


def _needs(model: Any, player: Player, sound_ids: list[int], sounds: Sounds) -> dict[str, Any]:
    """Return the memory and channel requirements of the player's sounds.

    Skip unreadable sounds. The caller must hold the session lock.
    """
    items = model.sounds
    found: list[tuple[int, Any, list[str]]] = []
    for sound_id in sound_ids:
        sound = items[sound_id]
        try:
            needed = needs(model, sound)
            lacking = shortfalls(player, sound, needed)
        except (PysarCoreError, ValueError):
            continue

        found.append((sound_id, needed, lacking))
    return _needs_summary(model, player, found, sounds)


def _needs_summary(
    model: Any, player: Player, found: list[tuple[int, Any, list[str]]], sounds: Sounds
) -> dict[str, Any]:
    """Summarize resource requirements and sounds exceeding player limits.

    found contains (sound ID, requirements, shortfall messages) per sound.
    Report the largest heap requirement and DS channel requirement. Include
    up to SHORTFALLS examples each for heap and channel shortfalls.
    """
    heap = max(found, key=lambda each: each[1].heap_size, default=None)
    heap_needed = heap[1].heap_size if heap is not None else 0
    channels = None
    if model.platform is Platform.DS:
        if _plays_streams(model, player):
            most = max(found, key=lambda each: each[1].stream_channels or 0, default=None)
            count = (most[1].stream_channels or 0) if most is not None else 0
        else:
            most = max(found, key=lambda each: each[1].channel_count, default=None)
            count = most[1].channel_count if most is not None else 0
        psg = any(PSG_CHANNELS in needed.channel_masks for _, needed, _ in found)
        channels = {
            "count": count,
            "sound": None,
            "psg": psg,
        }
        if most is not None and count:
            channels["sound"] = sound_ref(most[0], sounds[most[0]])
    lacking = [(sound_id, needed, messages, _lacks(player, needed)) for sound_id, needed, messages in found if messages]
    unloaded = [each for each in lacking if "heap" in each[3]]
    unplayable = [each for each in lacking if set(each[3]) - {"heap"}]
    heap_sound = None
    if heap is not None and heap_needed:
        heap_sound = sound_ref(heap[0], sounds[heap[0]])

    return {
        "heap": {"size": heap_needed, "sound": heap_sound},
        "channels": channels,
        "unloaded": [_shortfall(sounds, *each) for each in unloaded[:SHORTFALLS]],
        "unloadedCount": len(unloaded),
        "unplayable": [_shortfall(sounds, *each) for each in unplayable[:SHORTFALLS]],
        "unplayableCount": len(unplayable),
    }


def _shortfall(sounds: Sounds, sound_id: int, needed: Any, messages: list[str], lacks: list[str]) -> dict[str, Any]:
    return {
        "sound": sound_ref(sound_id, sounds[sound_id]),
        "heap": needed.heap_size,
        "channels": needed.channel_count,
        "lacks": lacks,
        "messages": [_words(message) for message in messages],
    }


def _lacks(player: Player, needed: Any) -> list[str]:
    """Return the heap and channel limits that prevent a sound from playing.

    The result holds the page's PlayerLack values: "heap", "channels",
    "psg" and "noise".
    """
    allowed = player.channel_flags or ALL_CHANNELS
    kinds = {"psg": PSG_CHANNELS, "noise": NOISE_CHANNELS}
    lacks = []
    if player.heap_size < needed.heap_size:
        lacks.append("heap")
    if allowed.bit_count() < needed.channel_count:
        lacks.append("channels")
    for name, mask in kinds.items():
        if mask in needed.channel_masks and not allowed & mask:
            lacks.append(name)

    return lacks


def _values(model: Any, player: Player, patch: dict[str, Any]) -> tuple[dict[str, Any], str | None]:
    """Turn a PlayerPatch into pysar_core attribute values and a new name.

    Returns:
        The changed values only, and the new name or None if it's unchanged.

    Raises:
        Refused: If the patch has a setting the player doesn't store or an
            invalid value.
    """
    unknown = set(patch) - EDITABLE
    if unknown:
        raise Refused(f"Players have no {', '.join(sorted(unknown))} to change.")

    name = None
    if "name" in patch:
        if model.names_left_out:
            raise Refused("This archive doesn't store names.")

        if not _names_stored(model):
            raise Refused("Player names come from their groups and can't be changed here.")

        name = patch["name"]
        if not isinstance(name, str) or not name.strip():
            raise Refused("Give the player a name.")

        name = name.strip()
        if name == player.name:
            name = None
    values: dict[str, Any] = {}
    for setting in SETTINGS:
        if setting.page not in patch:
            continue

        if not _has(model, player, setting):
            raise Refused(f"{model.platform.value} players of this sort don't store a {setting.label.lower()}.")

        value = patch[setting.page]
        high = _setting_high(model, setting)
        if not is_int(value) or not 0 <= value <= high:
            raise Refused(f"Enter a whole number from 0 to {high:,} for {setting.label}.")

        if value != getattr(player, setting.name):
            values[setting.name] = value
    _check_heap_allocation(model, player, values)
    return values, name


def _setting_high(model: Any, setting: _Setting) -> int:
    if model.family is Family.NW4R and setting.page == "heapSize":
        return WII_MEMORY_BANK - 1

    if model.platform is Platform.DS and setting.page == "playableSoundCount":
        return DS_SEQUENCES

    return setting.high


def _check_heap_allocation(model: Any, player: Player, values: dict[str, Any]) -> None:
    """Reject Wii player edits whose heaps alone cannot fit a RAM bank.

    NW4R reserves one heap per playable sound across all players. Headers and
    sound objects also need space. A total below the limit is not a guarantee
    that the game can allocate it. An already oversized total may be reduced.
    """
    if model.family is not Family.NW4R or not {"heap_size", "playable_sound_count"}.intersection(values):
        return

    before = sum(each.heap_size * each.playable_sound_count for each in model.players)
    heap = values.get("heap_size", player.heap_size)
    sounds = values.get("playable_sound_count", player.playable_sound_count)
    after = before - player.heap_size * player.playable_sound_count + heap * sounds
    if after >= WII_MEMORY_BANK and after >= before:
        raise Refused(wii_heap_total(after))


def _errors(model: Any, player: Player) -> list[str]:
    """Return the error messages pysar_core's save checks give for a player."""
    return [_words(problem.message) for problem in _problems(model, player) if problem.severity is Severity.ERROR]


def _problems(model: Any, player: Player) -> list[Any]:
    checks = ItemChecks(model)
    checks.check_players()
    return [problem for problem in checks.problems if problem.item is player]


def _player_of(model: Any, index: Any) -> Player:
    players = model.players
    if not is_int(index) or not 0 <= index < len(players):
        raise SessionError(f"The archive has no player {index!r}.")

    player: Player = players[index]
    return player


def _has(model: Any, player: Player, setting: _Setting) -> bool:
    """Return whether this player type stores the given setting.

    DS stream players store only stream channel assignments. DS sequence
    players use the remaining settings.
    """
    if not stores(model, Player, setting.name):
        return False

    if model.platform is Platform.DS:
        return setting.streams == _plays_streams(model, player)

    return not setting.streams


def _plays_streams(model: Any, player: Player) -> bool:
    return model.platform is Platform.DS and player.stream_channels is not None


def _value(player: Player, setting: _Setting) -> Any:
    value = getattr(player, setting.name)
    if isinstance(value, list | tuple):
        return list(value)

    return value


def _label(player: Player, index: int) -> str:
    return player.name or f"PLAYER_{index}"


def _words(message: str) -> str:
    """Remove item kinds from a core message and punctuate it as a sentence."""
    text = DESCRIBED.sub(lambda match: match.group(1), message).strip()
    text = text[:1].upper() + text[1:]
    if text.endswith((".", "!", "?")):
        return text

    return f"{text}."
