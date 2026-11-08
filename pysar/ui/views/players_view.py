"""Host side of the Players view (web/src/views/PlayersView.tsx, web/shared/players.ts).

Players exposes desktop.getPlayers, desktop.getPlayer and desktop.editPlayer. A player limits
how many of its sounds play at once (playable_sound_count) and gives each a heap for what no
group loaded. pysar_core's families.stores() says which settings a platform stores:

- Wii, 3DS and Wii U: max sounds and heap size. A Wii heap only takes sequence data.
- DS: those plus a 16-bit mask of the hardware channels its sequences may take (0 means any).
  DS stream players are a separate sort that only store the channels a stream plays on.
- JAudio: nothing. Its players are the sound table's categories, which the view lists with
  their sounds only.

Each edit is one undoable archive edit. Safe mode keeps the game's player names (the game
finds players by name) and whether a DS player plays streams. The settings themselves are
free to change. An edit that adds a problem pysar_core's save checks would refuse
(ItemChecks.check_players()) is rolled back with the reason.

The details also show what the player's sounds need of it, from pysar_core's needs() and
shortfalls() (model/players.py). Results are cached per archive revision. A heap the sounds
outgrow is no sure problem because the game may load groups of its own. Too few DS channels is.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from gui_lib import Window
from pysar_core import Family, PysarCoreError, Platform
from pysar_core.handles import Archive, Sounds
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.families import stores
from pysar_core.model.items import ALL_CHANNELS, Player
from pysar_core.model.players import NOISE_CHANNELS, PSG_CHANNELS, needs, shortfalls
from pysar_core.model.safe_mode import protected
from pysar_core.model.validation.checker import Severity
from pysar_core.model.validation.items import ItemChecks

from pysar.ui.common import is_int, sound_ref
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.archives.sessions import SessionError, Sessions
from pysar.ui.views.view_edits import CHANGED, NOTHING, Refused, Survey, Surveys, editing, error_sentence

U8_MAX = 0xFF
U32_MAX = 0xFFFFFFFF
# DS hardware channels
CHANNELS = 16
# How many of a player's sounds, and of the sounds of each shortfall, the details list
FIRST_SOUNDS = 8
SHORTFALLS = 50
# pysar_core messages name items with their kind ("Player 'PL_BGM'"). The view drops the kind.
DESCRIBED = re.compile(r"\b(?:SequenceSound|StreamSound|WaveSound|Sound|Player) '([^']*)'")


@dataclass(frozen=True, slots=True)
class _Setting:
    """A player setting with its page key, pysar_core attribute and range.

    streams marks a setting only DS stream players have. The other DS players lack it.
    """
    page: str
    name: str
    label: str
    high: int
    summary: str
    hint: str
    streams: bool = False


SETTINGS = (
    _Setting("playableSoundCount", "playable_sound_count", "Max sounds", U8_MAX, "Sounds that play at once",
             "How many of its sounds play at once. Another one stops the one of the lowest priority. "
             "0 keeps its sounds from playing."),
    _Setting("heapSize", "heap_size", "Heap size", U32_MAX, "Memory for files no group loads",
             "The memory each of its sounds gets, in bytes. A sound whose files no group loaded loads "
             "them into it. 0 for none, which leaves loading to groups."),
    _Setting("channelFlags", "channel_flags", "Channels", ALL_CHANNELS, "Hardware channels its sequences take",
             "The DS's hardware channels its sequences may take, one for each track that plays. "
             "None picked lets them take any."),
    _Setting("streamChannels", "stream_channels", "Stream channels", CHANNELS - 1, "Hardware channels its streams play on",
             "The DS's hardware channels it plays a stream on, one for each of the stream's channels.", streams=True),
)
# A Wii heap takes only a sequence's data. Its banks and waves come from groups (players.needs()).
WII_HEAP = ("Memory for sequence data no group loads",
            "The memory each of its sounds gets, in bytes. A sequence no group loaded loads into it. Its "
            "banks and waves can't, and come from groups only. 0 for none, which leaves loading to groups.")
# Whether a DS player plays streams is the game's choice. Its stream channels are read-only.
EDITABLE = {"name", "playableSoundCount", "heapSize", "channelFlags"}


@dataclass
class _Survey(Survey):
    """The view's cached data for one archive state."""
    rows: list[dict[str, Any]]
    # Sound ids per player index
    sounds: list[list[int]]
    details: dict[int, dict[str, Any]] = field(default_factory=dict)
    needs: dict[int, dict[str, Any]] = field(default_factory=dict)


class Players:
    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit
        self._surveys = Surveys(_survey_of)

    def expose(self, window: Window) -> None:
        """Register the Players view's calls on a window's page."""
        expose = window.content.expose
        expose("desktop.getPlayers", lambda args: self.players(*args[:1]))
        expose("desktop.getPlayer", lambda args: self.player(*args[:2]))
        expose("desktop.editPlayer", lambda args: self.edit(*args[:4]))

    def players(self, session_id: str) -> dict[str, Any]:
        """Return the archive's PlayerList."""
        session = self._sessions.get(session_id)
        with session.lock:
            survey = self._surveys.of(session)
            model = survey.model
            return {
                "platform": platform_name(model),
                "editRevision": survey.revision,
                "readOnly": capabilities_of(model).read_only,
                "settings": [setting.page for setting in SETTINGS if stores(model, Player, setting.name)],
                "players": survey.rows,
            }

    def player(self, session_id: str, index: int) -> dict[str, Any]:
        """Return a player's PlayerDetails, including what its sounds need of it."""
        session = self._sessions.get(session_id)
        with session.lock:
            survey = self._surveys.of(session)
            player = _player_of(survey.model, index)
            sounds = session.archive.sounds
            details = survey.details.get(index)
            if details is None:
                details = survey.details[index] = _details(survey, index, player, sounds)
            if not details["settings"]:
                # Nothing it stores to fall short of, like a JAudio category
                return {**details, "needs": None}
            found = survey.needs.get(index)
            if found is None:
                found = survey.needs[index] = _needs(survey.model, player, survey.sounds[index], sounds)
            return {**details, "needs": found}

    def close_session(self, session_id: str) -> None:
        """Drop the cached data of a closed archive."""
        self._surveys.close_session(session_id)

    def edit(self, session_id: str, index: int, patch: Any, revision: Any = None) -> dict[str, Any]:
        """Apply a PlayerPatch as one edit, all or nothing.

        Args:
            revision: The editRevision the page saw. None skips the check.

        Returns:
            Edited.page() with the new details, or {"error": ...} with the reason.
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
                return {"error": error_sentence(error)}
        if edited.changed and self._on_edit is not None:
            self._on_edit()
        return {**edited.page(), "details": self.player(session_id, index)}


def _survey_of(archive: Archive) -> _Survey:
    model = archive.model
    ids = {id(player): index for index, player in enumerate(model.players)}
    sounds: list[list[int]] = [[] for _ in model.players]
    for sound_id, sound in enumerate(model.sounds):
        index = ids.get(id(sound.player))
        if index is not None:
            sounds[index].append(sound_id)
    rows = [_row(model, index, player, len(sounds[index])) for index, player in enumerate(model.players)]
    return _Survey(model, model.history.revision, model.safe_mode, rows, sounds)


def _row(model: Any, index: int, player: Player, sound_count: int) -> dict[str, Any]:
    """Build a PlayerRow. Settings the player's sort doesn't store are None."""
    streams = _plays_streams(model, player)
    values = {setting.page: _value(player, setting) if _has(model, player, setting) else None for setting in SETTINGS}
    return {
        "index": index,
        "name": player.name,
        "label": _label(player, index),
        "plays": "all" if model.platform is not Platform.DS else "streams" if streams else "sequences",
        **values,
        "soundCount": sound_count,
        "protected": protected(model, player),
    }


def _details(survey: _Survey, index: int, player: Player, sounds: Sounds) -> dict[str, Any]:
    model = survey.model
    editable = not capabilities_of(model).read_only
    sound_ids = survey.sounds[index]
    rules = [{
        "key": setting.page,
        "label": setting.label,
        **_words_for(model, setting),
        "min": 0,
        "max": setting.high,
        "editable": editable and setting.page in EDITABLE,
    } for setting in SETTINGS if _has(model, player, setting)]
    warnings = [_words(problem.message) for problem in _problems(model, player) if problem.severity is Severity.WARNING]
    # DS channels that stream players use. A playing stream locks them and sequences only
    # get them otherwise.
    streamed = sorted({channel for each in model.players if each is not player for channel in each.stream_channels or ()})
    return {
        **survey.rows[index],
        "platform": platform_name(model),
        "editRevision": survey.revision,
        "settings": rules,
        "warnings": warnings,
        "streamedChannels": streamed if model.platform is Platform.DS else [],
        "readOnly": not editable,
        # Not for archives that leave names out or name players after other data, like groups
        "canRename": editable and _names_stored(model),
        "sounds": {"count": len(sound_ids), "first": [sound_ref(sound_id, sounds[sound_id])
                                                      for sound_id in sound_ids[:FIRST_SOUNDS]]},
    }


def _words_for(model: Any, setting: _Setting) -> dict[str, str]:
    """A setting's summary and hint for the archive's platform."""
    if setting.page == "heapSize" and model.family is Family.NW4R:
        summary, hint = WII_HEAP
        return {"summary": summary, "hint": hint}
    return {"summary": setting.summary, "hint": setting.hint}


def _names_stored(model: Any) -> bool:
    """Whether the archive saves player names."""
    return not model.names_left_out and capabilities_of(model).stores_names(Player)


def _needs(model: Any, player: Player, sound_ids: list[int], sounds: Sounds) -> dict[str, Any]:
    """Build PlayerNeeds from pysar_core's needs() and shortfalls(). Call with the lock held.

    Sounds whose files can't be read are skipped.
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


def _needs_summary(model: Any, player: Player, found: list[tuple[int, Any, list[str]]],
                   sounds: Sounds) -> dict[str, Any]:
    """Summarize needs as PlayerNeeds.

    Reports the largest heap need, the most channels on the DS, and the first SHORTFALLS
    sounds of each shortfall: those that outgrow its heap and those it lacks DS channels for.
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
        channels = {"count": count, "sound": sound_ref(most[0], sounds[most[0]]) if most is not None and count else None,
                    "psg": psg}
    lacking = [(sound_id, needed, messages, _lacks(player, needed)) for sound_id, needed, messages in found if messages]
    unloaded = [each for each in lacking if "heap" in each[3]]
    unplayable = [each for each in lacking if set(each[3]) - {"heap"}]
    return {
        "heap": {"size": heap_needed,
                 "sound": sound_ref(heap[0], sounds[heap[0]]) if heap is not None and heap_needed else None},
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
    """Name what a sequence player lacks for a sound, as shortfalls() words it."""
    allowed = player.channel_flags or ALL_CHANNELS
    kinds = {"psg": PSG_CHANNELS, "noise": NOISE_CHANNELS}
    lacks = ["heap"] if player.heap_size < needed.heap_size else []
    if allowed.bit_count() < needed.channel_count:
        lacks.append("channels")
    return lacks + [name for name, mask in kinds.items() if mask in needed.channel_masks and not allowed & mask]


def _values(model: Any, player: Player, patch: dict[str, Any]) -> tuple[dict[str, Any], str | None]:
    """Turn a PlayerPatch into pysar_core attribute values and a new name.

    Returns:
        The changed values only, and the new name or None if it's unchanged.

    Raises:
        Refused: If the patch has a setting the player doesn't store or an invalid value.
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
        if not is_int(value) or not 0 <= value <= setting.high:
            raise Refused(f"Enter a whole number from 0 to {setting.high:,} for {setting.label}.")
        if value != getattr(player, setting.name):
            values[setting.name] = value
    return values, name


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
    """Whether a player stores a setting.

    On the DS stream players store only their stream channels and other players everything
    else.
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
    return list(value) if isinstance(value, list | tuple) else value


def _label(player: Player, index: int) -> str:
    return player.name or f"PLAYER_{index}"


def _words(message: str) -> str:
    """Reword a pysar_core message for the page: drop item kinds and make it a sentence."""
    text = DESCRIBED.sub(lambda match: match.group(1), message).strip()
    text = text[:1].upper() + text[1:]
    return text if text.endswith((".", "!", "?")) else f"{text}."
