from collections.abc import Sequence
from dataclasses import dataclass, replace
from typing import Any

from pysar_core import Family, Platform, PysarCoreError, StreamSound, WaveSound
from pysar_core.handles import Sound
from pysar_core.model import families
from pysar_core.model import items as model_items
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.external_files import writable_parts
from pysar_core.model.items import StreamSoundTrack
from pysar_core.model.validation.checker import Severity
from pysar_core.model.validation.files import DRIVE, FileChecks
from pysar_core.model.validation.items import ItemChecks

from pysar.ui.common import UserError, edit_sound, index_of, is_int, is_number
from pysar.ui.views import alto_recordings
from pysar.ui.wording.problems import problem_text

U32_MAX = 0xFFFFFFFF

# Pitch is a speed multiplier. Values outside this range are not useful.
MIN_PITCH = 0.001
MAX_PITCH = 16.0


class SettingsRefused(UserError):
    """A rejected Details edit with a message for the user."""


@dataclass(frozen=True, slots=True)
class Setting:
    """A sound setting shared between Details and the archive model.

    page is the key used in page requests. name is the corresponding model
    attribute. kind and the inclusive low/high bounds define accepted values.
    """

    page: str
    name: str
    label: str
    kind: type = int
    low: float = 0
    high: float = 127


# Settings on every kind of sound. Volume 255 is about twice as loud as 127.
SOUND = (
    Setting("volume", "volume", "Volume", int, 0, 255),
    Setting("playerPriority", "player_priority", "Priority"),
    Setting("remoteFilter", "remote_filter", "Remote filter"),
    Setting("panMode", "pan_mode", "Pan mode", int, 0, 1),
    Setting("panCurve", "pan_curve", "Pan curve", int, 0, 8),
    Setting("actorPlayerId", "actor_player_id", "Actor player", int, 0, 3),
    Setting("frontBypass", "front_bypass", "Front bypass", bool),
    Setting("gameSwitches", "game_switches", "Game switches", int, 0, U32_MAX),  # JAudio only
)

# pysar_core checks stream channels and tracks against platform limits.
STREAM = (
    Setting("channelCount", "channel_count", "Stream channels", int, 0, U32_MAX),
    Setting("trackFlags", "track_flags", "Tracks", int, 0, U32_MAX),
    Setting("startPosition", "start_position", "Start position", int, 0, U32_MAX),
    Setting("pitch", "pitch", "Pitch", float, MIN_PITCH, MAX_PITCH),
    Setting("mainSend", "main_send", "Main send", int, 0, 255),
)

# Stream track settings stored by newer archives.
TRACK = (
    Setting("volume", "volume", "Track volume", int, 0, 255),
    Setting("pan", "pan", "Track pan"),
    Setting("surroundPan", "surround_pan", "Track surround pan"),
    Setting("mainSend", "main_send", "Track main send", int, 0, 255),
    Setting("lpfFreq", "lpf_freq", "Track low pass filter", int, 0, 64),
)
WAVE = (
    Setting("channelPriority", "channel_priority", "Channel priority"),
    Setting("releasePriorityFix", "release_priority_fix", "Keep priority during release", bool),
)

# flags preserves 3D settings that pysar_core does not name separately.
SOUND_3D = (
    Setting("flags", "flags", "3D flags", int, 0, U32_MAX),
    Setting("decayCurve", "decay_curve", "3D decay curve", int, 1, 2),
    Setting("decayRatio", "decay_ratio", "3D decay ratio", float, 0, 1),
    Setting("dopplerFactor", "doppler_factor", "Doppler factor", int, 0, 255),
)

# Wave sound data entry settings. pysar_core does not range-check these.
ENTRY = (
    Setting("pitch", "pitch", "Note pitch", float, MIN_PITCH, MAX_PITCH),
    Setting("volume", "volume", "Note volume", int, 0, 255),
    Setting("pan", "pan", "Note pan"),
    Setting("surroundPan", "surround_pan", "Note surround pan"),
    Setting("originalKey", "original_key", "Original key"),
    Setting("attack", "attack", "Attack"),
    Setting("hold", "hold", "Hold"),
    Setting("decay", "decay", "Decay"),
    Setting("sustain", "sustain", "Sustain"),
    Setting("release", "release", "Release"),
)

# Page keys of list and reference settings mapped to pysar_core attributes.
LISTS = {"userParams": "user_params", "fxSends": "fx_sends"}
REFERENCES = {"playerId": "player"}

# The page's playerId of a sound that has no player.
NO_PLAYER = -1


def sound_settings(sound: Sound[Any], table: Sequence[Setting]) -> dict[str, Any]:
    """Return supported sound settings using the page's field names.

    Include settings that the archive stores and the game uses. List settings
    are padded with zeros to the platform's supported length. The caller must
    hold the session lock.
    """
    item = sound.item
    kind = type(item)
    model = sound.archive.model
    capabilities = capabilities_of(model)
    settings = {
        setting.page: getattr(item, setting.name) for setting in table if shown_setting(model, kind, setting.name)
    }

    if _picks_player(sound):
        player_id = NO_PLAYER
        if item.player is not None:
            player_id = index_of(model.players, item.player)
        settings["playerId"] = player_id
    if capabilities.user_params and shown_setting(model, kind, "user_params"):
        settings["userParams"] = _padded(item.user_params, capabilities.user_params)
    if item.sound_3d is not None and shown_setting(model, kind, "sound_3d"):
        settings["sound3d"] = {setting.page: getattr(item.sound_3d, setting.name) for setting in SOUND_3D}

    if isinstance(item, model_items.StreamSound):
        if capabilities.aux_buses and shown_setting(model, kind, "fx_sends"):
            settings["fxSends"] = _padded(item.fx_sends, capabilities.aux_buses)
        if item.tracks is not None and shown_setting(model, kind, "tracks"):
            tracks = []
            for track in item.tracks:
                row = {"channels": list(track.channels)}
                for setting in TRACK:
                    if shown_setting(model, StreamSoundTrack, setting.name):
                        row[setting.page] = getattr(track, setting.name)
                tracks.append(row)
            settings["tracks"] = tracks

    return settings


def shown_setting(model: Any, kind: type, name: str) -> bool:
    """Return whether the model stores and plays the named setting on kind."""
    try:
        return families.plays(model, kind, name)
    except PysarCoreError:
        # Fall back to storage support when pysar_core lacks playback rules
        # for an uncommon archive version.
        return capabilities_of(model).stores(kind, name)


def _picks_player(sound: Sound[Any]) -> bool:
    """Return whether Details should offer player selection for this sound.

    A sound without a player gets the field too. It can't be saved until a
    player is picked for it. A DS stream that has none plays without one.
    """
    item = sound.item
    if not shown_setting(sound.archive.model, type(item), "player"):
        return False

    ds_stream = sound.archive.platform is Platform.DS and isinstance(sound, StreamSound)

    return item.player is not None or not ds_stream


def sound_players(sound: Sound[Any]) -> list[tuple[int, Any]]:
    """Return (index, player) pairs for the players a sound can use.

    On the DS, stream sounds use stream players and other sounds use the rest.
    """
    players = list(enumerate(sound.archive.model.players))
    if sound.archive.platform is not Platform.DS:
        return players

    streaming = isinstance(sound, StreamSound)
    return [(index, player) for index, player in players if (player.stream_channels is not None) == streaming]


def change_stream(sound: StreamSound, patch: dict[str, Any]) -> None:
    """Apply stream settings inside an active archive edit.

    The caller must hold the session lock. Alto recordings accept loop and
    marker changes and reject invalid settings with UserError. Other streams
    consume fields from patch and reject invalid settings with SettingsRefused.
    """
    if sound.archive.family is Family.ALTO:
        alto_recordings.change_recording(sound, patch)
        return

    tracks = patch.pop("tracks", None)

    # Distinguish an explicit null path from leaving storedPath out.
    repath = "storedPath" in patch
    stored_path = patch.pop("storedPath", None)
    _change_sound(sound, patch, (*SOUND, *STREAM))
    if repath:
        _change_stored_path(sound, stored_path)
    if tracks is None:
        return

    model = sound.archive.model
    if sound.item.tracks is None or not shown_setting(model, type(sound.item), "tracks"):
        raise SettingsRefused("The archive doesn't store the tracks of this sound.")

    if not isinstance(tracks, list):
        raise SettingsRefused("That isn't a change of the tracks.")

    handles = sound.tracks
    for changes in tracks:
        index = None
        if isinstance(changes, dict):
            index = changes.get("index")
        if not is_int(index) or not 0 <= index < len(handles):
            raise SettingsRefused(f"The sound has no track {index!r}.")

        shown = [setting for setting in TRACK if shown_setting(model, StreamSoundTrack, setting.name)]
        rest = {key: value for key, value in changes.items() if key != "index"}
        values = _values(handles[index].target, rest, shown)
        if values:
            handles[index].edit(**values)


def _change_stored_path(sound: StreamSound, value: Any) -> None:
    """Change an external stream file's stored path inside an archive edit.

    The path is relative to the archive with forward slashes, as the game
    reads it. No file is moved on disk: the sound plays whatever is at the new
    path, or writes replaced audio there on save.
    """
    file = sound.item.file
    if file is None or file.external_path is None:
        raise SettingsRefused("The stream is in the archive, which stores no path for it.")

    if not isinstance(value, str):
        raise SettingsRefused("That isn't a path.")

    path = value.strip().replace("\\", "/")
    if not path:
        raise SettingsRefused("The stream file needs a path.")

    if DRIVE.match(path):
        # Catch drive letters before normalization changes the separators.
        raise SettingsRefused("Leave out the drive: the path is relative to the archive.")

    old = file.external_path
    if path == old:
        return

    if not file.is_empty:
        # Replaced audio saves to disk and must stay under the archive folder.
        writable_parts(path)

    model = sound.archive.model

    # Ignore pre-existing errors on this file after updating the quoted path.
    known = [message.replace(f"“{old}”", f"“{path}”") for message in _file_errors(model, file)]
    sound.file.edit(external_path=path)
    found = [message for message in _file_errors(model, file) if message not in known]
    if found:
        raise SettingsRefused(" ".join(found))


def _file_errors(model: Any, file: Any) -> list[str]:
    """Return save-blocking errors for an external file's path and size."""
    checks = FileChecks(model)
    checks.check_external_file(file)
    return [
        problem_text(problem.message, problem.item) for problem in checks.problems if problem.severity is Severity.ERROR
    ]


def change_wave(sound: WaveSound, patch: dict[str, Any]) -> None:
    """Apply sound and wave sound data settings inside an active archive edit.

    The caller must hold the session lock. Fields are removed from patch and
    its nested entry dictionary as they are processed. Invalid or unsupported
    settings raise SettingsRefused.
    """
    entry = patch.pop("entry", None)
    _change_sound(sound, patch, (*SOUND, *WAVE))
    if entry is None:
        return

    if not isinstance(entry, dict):
        raise SettingsRefused("That isn't a change of the entry.")

    handle = sound.entry
    current = handle.settings()
    values = {setting.name: _value(setting, entry.pop(setting.page)) for setting in ENTRY if setting.page in entry}
    if entry:
        raise SettingsRefused(f"The entry has no setting {', '.join(map(str, entry))}.")

    # Newer entries may omit settings that use their defaults. Avoid writing
    # unchanged values so these fields remain omitted.
    values = {name: value for name, value in values.items() if value != current[name]}
    if values:
        handle.edit(**values)


def _change_sound(sound: Sound[Any], patch: dict[str, Any], table: Sequence[Setting]) -> None:
    """Apply a patch's sound-level settings inside an open archive edit."""
    item = sound.item
    model = sound.archive.model
    shown = [setting for setting in table if shown_setting(model, type(item), setting.name)]
    unknown = [setting.label for setting in table if setting.page in patch and setting not in shown]
    if unknown:
        raise SettingsRefused(f"The {model.platform.value} doesn't store {', '.join(unknown).lower()} for this sound.")

    sound_3d = patch.pop("sound3d", None)
    values = _sound_values(sound, patch, shown)
    if values:
        # JAudio2 sound players map to group categories.
        edit_sound(sound, values)

    if sound_3d is not None:
        _change_3d(sound, item, sound_3d)


def _sound_values(sound: Sound[Any], patch: dict[str, Any], shown: list[Setting]) -> dict[str, Any]:
    """Convert a patch's sound settings, player and lists to model values."""
    item = sound.item
    model = sound.archive.model
    capabilities = capabilities_of(model)

    # JAudio tables store priority in a byte and switches in table-set widths.
    highest = {"player_priority": capabilities.max_priority, "game_switches": capabilities.max_game_switches}
    own = []
    for setting in shown:
        if setting.name in highest:
            setting = replace(setting, high=highest[setting.name])
        if setting.page in patch:
            own.append(setting)
    changes = {setting.page: patch.pop(setting.page) for setting in own}
    values = _values(item, changes, own)

    if "playerId" in patch:
        number = patch.pop("playerId")
        players = dict(sound_players(sound))
        if not _picks_player(sound):
            raise SettingsRefused("The sound has no player to change.")

        if not is_int(number) or number not in players:
            raise SettingsRefused("Pick one of the players.")

        if players[number] is not item.player:
            values["player"] = players[number]

    for page, name in LISTS.items():
        if page in patch:
            changed = _list(sound, page, name, patch.pop(page), capabilities)
            if changed != getattr(item, name):
                values[name] = changed

    if patch:
        raise SettingsRefused(f"The sound has no setting {', '.join(map(str, patch))}.")

    return values


def _change_3d(sound: Sound[Any], item: Any, sound_3d: Any) -> None:
    """Apply 3D setting changes against item inside an open archive edit."""
    model = sound.archive.model
    if item.sound_3d is None or not shown_setting(model, type(item), "sound_3d"):
        raise SettingsRefused("The sound has no 3D settings.")

    if not isinstance(sound_3d, dict):
        raise SettingsRefused("That isn't a change of the 3D settings.")

    changes = _values(item.sound_3d, sound_3d, SOUND_3D)
    steps = capabilities_of(model).decay_ratio_steps
    if "decay_ratio" in changes and steps is not None:
        # The Wii stores decay ratio in steps of 1/256 and cannot reach 1.
        changes["decay_ratio"] = min(round(changes["decay_ratio"] * steps), steps - 1) / steps
        if changes["decay_ratio"] == item.sound_3d.decay_ratio:
            del changes["decay_ratio"]

    if changes:
        sound.sound_3d.edit(**changes)


def _values(target: Any, changes: dict[str, Any], table: Sequence[Setting]) -> dict[str, Any]:
    """Validate page changes and return changed values keyed by model attribute.

    table maps page keys to model attributes and their accepted value ranges.
    Values equal to the corresponding attribute of target are omitted.
    """
    known = {setting.page: setting for setting in table}
    unknown = [key for key in changes if key not in known]
    if unknown:
        raise SettingsRefused(f"There's no setting {', '.join(map(str, unknown))} to change.")

    values = {known[key].name: _value(known[key], value) for key, value in changes.items()}
    return {name: value for name, value in values.items() if value != getattr(target, name)}


def _value(setting: Setting, value: Any) -> Any:
    """Validate one page value for setting and convert it for pysar_core."""
    if setting.kind is bool:
        if not isinstance(value, bool):
            raise SettingsRefused(f"{setting.label} is either on or off.")

        return value

    if setting.kind is int:
        if not is_int(value) or not setting.low <= value <= setting.high:
            raise SettingsRefused(f"Enter a whole number from {setting.low:g} to {setting.high:g} for {setting.label}.")

        return value

    if not is_number(value) or not setting.low <= value <= setting.high:
        raise SettingsRefused(f"Enter a number from {setting.low:g} to {setting.high:g} for {setting.label}.")

    return float(value)


def _list(sound: Sound[Any], page: str, name: str, value: Any, capabilities: Any) -> list[int]:
    """Validate and return a list of user params or effect sends.

    Trailing zeros beyond the stored length are stripped so an unedited padded
    list still compares equal to what the archive stores.
    """
    item = sound.item
    if not hasattr(item, name) or not shown_setting(sound.archive.model, type(item), name):
        raise SettingsRefused(f"The sound has no setting {page}.")

    if page == "userParams":
        room, high, label = capabilities.user_params, U32_MAX, "User params"
    else:
        room, high, label = capabilities.aux_buses, 255, "Effect sends"
    if (
        not isinstance(value, list)
        or len(value) > room
        or not all(is_int(each) and 0 <= each <= high for each in value)
    ):
        raise SettingsRefused(f"{label} are up to {room} whole numbers from 0 to {high}.")

    values = list(value)
    while len(values) > len(getattr(item, name)) and values[-1] == 0:
        values.pop()
    return values


def sound_errors(sound: Sound[Any]) -> list[str]:
    """Return save-blocking errors for sound, phrased as page sentences."""
    checks = ItemChecks(sound.archive.model)
    checks.check_sound(sound.item)

    # Details already identifies the selected sound, so avoid repeating its
    # name in each error.
    errors = []
    for problem in checks.problems:
        if problem.severity is not Severity.ERROR:
            continue

        label = None
        if problem.item is sound.item:
            label = "The sound"
        errors.append(problem_text(problem.message, problem.item, label))

    return errors


def _padded(values: Sequence[int], length: int) -> list[int]:
    return [*values, *[0] * max(0, length - len(values))]
