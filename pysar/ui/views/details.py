"""Host side of the stream and wave inspectors.

The page side is web/src/sounds/StreamInspector.tsx and WaveInspector.tsx with the types in
web/shared/details.ts. Details exposes the inspectors' calls: details, edits and stream
export. Details include only the settings the platform stores and its games play
(pysar_core's capabilities), plus the player, groups and sets. A stream's audio is its stream
file. A wave sound's is its wave sound data entry and that entry's wave.

Each edit is one undoable archive edit. pysar_core's sound checks refuse what the archive
can't store. The ranges here cover what those checks don't, like an entry's envelope. A
refused edit is rolled back and the page gets the reason.

Peaks are decoded on a worker thread outside the archive's lock. They're cached by the
audio's bytes and survive settings edits. If they aren't ready within PEAK_WAIT_SECONDS the
details say peaksPending and the page asks again.

Also used by sequences (protected_settings()) and waves_view (CODECS, UNREADABLE).
"""

import hashlib
import logging
import math
import threading
from collections import OrderedDict
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from pysar_core import Family, Platform, PysarCoreError, StreamSound, WaveSound
from pysar_core.errors import FormatError, UnsupportedError
from pysar_core.formats import FileKind
from pysar_core.formats.detection import detect
from pysar_core.formats.nw import wsd
from pysar_core.formats.nw.notes import AdshrCurve
from pysar_core.formats.nw4r import rwsd
from pysar_core.formats.support import format_of
from pysar_core.handles import Sound, Waves
from pysar_core.model import families
from pysar_core.model import items as model_items
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.external_files import path_parts, writable_parts
from pysar_core.model.items import StreamFileType, StreamSoundTrack
from pysar_core.model.safe_mode import protected
from pysar_core.model.safe_mode.rules import Rule, rule_of
from pysar_core.model.validation.checker import Severity
from pysar_core.model.validation.files import DRIVE, FileChecks
from pysar_core.model.validation.items import ItemChecks
from pysar_core.model.wave_sound_entries import ENVELOPE, WII_INFO
from pysar_core.platform import is_stream_compatible
from pysar_core.sounds import sound_formats

from gui_lib import FileType, Window, calling_window
from pysar.ui.archives.categories import edit_sound
from pysar.ui.common import UserError, index_of, is_int, sound_name, write_atomically
from pysar.ui.playback.empty_sounds import stream_reason, why_empty
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.views import alto_recordings

logger = logging.getLogger(__name__)

U32_MAX = 0xFFFFFFFF
# Pitch is a speed multiplier. Values outside this range are useless.
MIN_PITCH = 0.001
MAX_PITCH = 16.0
# Peaks per sound, and how many sounds' peaks are cached
PEAK_COUNT = 256
KEPT_PEAKS = 64
# How long details wait for pending peaks before the page has to ask again. A wave's peaks
# take a few ms. A long stream's take tens of ms, more than a page call may keep it waiting.
PEAK_WAIT_SECONDS = 0.01
FULL_SCALE = 32768
# Sample format codes are the same on every platform except the DS. There 2 is IMA-ADPCM.
CODECS = {0: "PCM8", 1: "PCM16", 2: "DSP-ADPCM", 3: "IMA-ADPCM"}
DS_CODECS = {**CODECS, 2: "IMA-ADPCM"}
# JAudio2 stream headers (pysar_core formats/jaudio/strm.py) and JAudio1 AFC headers
# (formats/jaudio/afc.py) number formats their own way
JAUDIO_CODECS = {0: "AFC ADPCM4", 1: "PCM16"}
JAUDIO1_CODECS = {2: "PCM16", 3: "PCM8", 4: "AFC ADPCM4", 5: "AFC ADPCM4X"}
# Listed first in the export dialog
WAV_FILES = FileType("WAV audio", ("wav",))
OPUS_BWAV_FILES = FileType("Opus BWAV audio (lossy)", ("bwav",))
# Errors from unreadable files, as opposed to bugs
UNREADABLE = (PysarCoreError, OSError, ValueError, IndexError)


class _Refused(UserError):
    """An edit that isn't made. The message is shown to the user."""


@dataclass(frozen=True, slots=True)
class _Setting:
    """A setting with its page key, pysar_core attribute, type and range."""
    page: str
    name: str
    label: str
    kind: type = int
    low: float = 0
    high: float = 127


# Settings of every kind of sound. Volume 255 is about twice as loud as 127.
SOUND = (
    _Setting("volume", "volume", "Volume", int, 0, 255),
    _Setting("playerPriority", "player_priority", "Priority"),
    _Setting("remoteFilter", "remote_filter", "Remote filter"),
    _Setting("panMode", "pan_mode", "Pan mode", int, 0, 1),
    _Setting("panCurve", "pan_curve", "Pan curve", int, 0, 8),
    _Setting("actorPlayerId", "actor_player_id", "Actor player", int, 0, 3),
    _Setting("frontBypass", "front_bypass", "Front bypass", bool),
    # Only JAudio sound tables store these
    _Setting("gameSwitches", "game_switches", "Game switches", int, 0, U32_MAX),
)
# Stream sound settings. pysar_core checks channels and tracks against the platform.
STREAM = (
    _Setting("channelCount", "channel_count", "Stream channels", int, 0, U32_MAX),
    _Setting("trackFlags", "track_flags", "Tracks", int, 0, U32_MAX),
    _Setting("startPosition", "start_position", "Start position", int, 0, U32_MAX),
    _Setting("pitch", "pitch", "Pitch", float, MIN_PITCH, MAX_PITCH),
    _Setting("mainSend", "main_send", "Main send", int, 0, 255),
)
# Stream track settings, stored by newer archives
TRACK = (
    _Setting("volume", "volume", "Track volume", int, 0, 255),
    _Setting("pan", "pan", "Track pan"),
    _Setting("surroundPan", "surround_pan", "Track surround pan"),
    _Setting("mainSend", "main_send", "Track main send", int, 0, 255),
    _Setting("lpfFreq", "lpf_freq", "Track low pass filter", int, 0, 64),
)
WAVE = (
    _Setting("channelPriority", "channel_priority", "Channel priority"),
    _Setting("releasePriorityFix", "release_priority_fix", "Keep priority during release", bool),
)
# 3D settings. flags keeps the bits pysar_core doesn't name.
SOUND_3D = (
    _Setting("flags", "flags", "3D flags", int, 0, U32_MAX),
    _Setting("decayCurve", "decay_curve", "3D decay curve", int, 1, 2),
    _Setting("decayRatio", "decay_ratio", "3D decay ratio", float, 0, 1),
    _Setting("dopplerFactor", "doppler_factor", "Doppler factor", int, 0, 255),
)
# Wave sound data entry settings. pysar_core doesn't check these.
ENTRY = (
    _Setting("pitch", "pitch", "Note pitch", float, MIN_PITCH, MAX_PITCH),
    _Setting("volume", "volume", "Note volume", int, 0, 255),
    _Setting("pan", "pan", "Note pan"),
    _Setting("surroundPan", "surround_pan", "Note surround pan"),
    _Setting("originalKey", "original_key", "Original key"),
    _Setting("attack", "attack", "Attack"),
    _Setting("hold", "hold", "Hold"),
    _Setting("decay", "decay", "Decay"),
    _Setting("sustain", "sustain", "Sustain"),
    _Setting("release", "release", "Release"),
)
# Page keys of list and reference settings, mapped to pysar_core attributes
LISTS = {"userParams": "user_params", "fxSends": "fx_sends"}
# Wave sounds whose entry and wave are cached (Details.wave_details())
KEPT_WAVES = 64
REFERENCES = {"playerId": "player"}


class Details:
    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        # Called after an edit changes an archive. The page then shows it's unsaved.
        self._on_edit = on_edit
        # By audio digest, most recent last. One worker computes them a sound at a time.
        self._peaks: OrderedDict[bytes, Future[list[float] | None]] = OrderedDict()
        self._peaks_lock = threading.Lock()
        self._worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="pysar-peaks")
        # Wave sound entry and wave per History.state. pysar_core re-reads the wave sound data
        # and wave archive on every call. That adds up over a page of sounds.
        self._waves: OrderedDict[tuple[str, int], tuple[object, Any]] = OrderedDict()
        self._waves_lock = threading.Lock()

    def expose(self, window: Window) -> None:
        """Register the inspectors' calls on a window's page."""
        expose = window.content.expose
        expose("desktop.getStreamDetails", lambda args: self.stream_details(*args))
        expose("desktop.editStreamEntry", lambda args: self.edit_stream(*args))
        expose("desktop.getWaveDetails", lambda args: self.wave_details(*args))
        expose("desktop.editWaveEntry", lambda args: self.edit_wave(*args))
        expose("desktop.exportStream", lambda args: self.export_stream(*args, window=calling_window() or window))
        expose("desktop.exportOpusStream", lambda args: self.export_opus_stream(*args, window=calling_window() or window))
        expose("desktop.replaceStreamAudio", lambda args: self.replace_stream(*args, window=calling_window() or window))

    def close_session(self, session_id: str) -> None:
        """Drop the cached wave data of a closed archive."""
        with self._waves_lock:
            for key in [key for key in self._waves if key[0] == session_id]:
                del self._waves[key]

    def stream_details(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Return a stream sound's StreamDetails."""
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sound_of(session, sound_id, StreamSound)
            details = _common(sound_id, sound)
            details["settings"] = _settings(sound, (*SOUND, *STREAM))
            file, data, error = _stream_file(sound)
            # Tracks stored in newer archives play instead of the stream file's
            tracks = sound.stream_tracks() if sound.item.tracks is not None else None
            family, platform = sound.archive.family, sound.archive.platform
            if family is Family.ALTO:
                details["recording"] = alto_recordings.recording_info(sound)
        audio = None
        if data is not None:
            audio, error = _stream_audio(family, platform, data, tracks)
        if audio is not None:
            # Only the file says whether a stream has samples. The list doesn't read it.
            details["empty"] = stream_reason(audio["samples"])
        return {**details, "file": file, "audio": audio, "audioError": error,
                **self._peaks_of(data if audio is not None else None, FileKind.STREAM, _found_on_disk(file))}

    def export_stream(self, session_id: str, sound_id: int, window: Window | None = None) -> dict[str, Any]:
        """Export a stream sound where the user picks.

        Writes a WAV at the stream's own rate with its loop, or the platform's stream file.

        Returns:
            StreamExport.
        """
        session = self._sessions.get(session_id)
        if window is None:
            return {"saved": False, "error": "Couldn't open the file picker."}
        with session.lock:
            sound = _sound_of(session, sound_id, StreamSound)
            name = sound_name(sound_id, sound)
            extension = FileKind.STREAM.extension(sound.archive.family)
            own = FileType(f"{sound.archive.platform.value} stream", (extension[1:],))
        chosen = window.save_dialog([WAV_FILES, own], name=f"{name}.wav", directory=session.path.parent)
        if chosen is None:
            return {"saved": False, "error": None}
        # Without an offered extension it's WAV, the dialog's first type
        path = chosen if chosen.suffix.lower() in (".wav", extension) else chosen.with_name(f"{chosen.name}.wav")
        try:
            with session.lock:
                _sound_of(session, sound_id, StreamSound).export(path)
        except UNREADABLE as error:
            return {"saved": False, "error": f"Couldn't export {path.name}: {_message(error)}"}
        return {"saved": True, "error": None, "path": str(path)}

    def export_opus_stream(self, session_id: str, sound_id: int, window: Window | None = None) -> dict[str, Any]:
        """Export an Alto recording as a separate lossy Opus BWAV with its loop."""
        session = self._sessions.get(session_id)
        if window is None:
            return {"saved": False, "error": "Couldn't open the file picker."}
        with session.lock:
            sound = _sound_of(session, sound_id, StreamSound)
            if sound.archive.family is not Family.ALTO:
                return {"saved": False, "error": "Opus BWAV export is available for Alto recordings."}
            name = sound_name(sound_id, sound)
        directory = session.path if session.path.is_dir() else session.path.parent
        chosen = window.save_dialog([OPUS_BWAV_FILES], name=f"{name}.bwav", directory=directory)
        if chosen is None:
            return {"saved": False, "error": None}
        path = chosen if chosen.suffix.lower() == ".bwav" else chosen.with_name(f"{chosen.name}.bwav")
        try:
            with session.lock:
                file, data, reason = _stream_file(_sound_of(session, sound_id, StreamSound))
            if data is None:
                return {"saved": False, "error": reason or "The recording has no audio."}
            sources = [session.path, *([Path(file["path"])] if file["path"] else [])]
            if any(path.resolve() == source.resolve() or
                   (path.exists() and source.exists() and path.samefile(source)) for source in sources):
                return {"saved": False, "error": "Choose a different file to keep the source recording unchanged."}
            from pysar_core.formats import bwav
            from pysar_core.sounds import alto
            audio = alto.stream_of(bwav.read(data)).audio
            write_atomically(path, alto.encode_opus(audio))
        except UNREADABLE as error:
            return {"saved": False, "error": f"Couldn't export {path.name}: {_message(error)}"}
        return {"saved": True, "error": None, "path": str(path)}

    def replace_stream(self, session_id: str, sound_id: int, revision: Any = None, codec: Any = None,
                       window: Window | None = None) -> dict[str, Any]:
        """Replace a Switch recording's audio with a file the user picks (alto_recordings.replace()).

        Returns:
            StreamReplaceResult.
        """
        if window is None:
            return {"error": "Couldn't open the file picker."}
        result = alto_recordings.replace(self._sessions.get(session_id), sound_id, revision, codec, window)
        if result.get("replaced") and self._on_edit is not None:
            self._on_edit()
        return result

    def wave_details(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Return a wave sound's WaveDetails."""
        session = self._sessions.get(session_id)
        key = (session.id, sound_id)
        with session.lock:
            sound = _sound_of(session, sound_id, WaveSound)
            details = _common(sound_id, sound)
            details["settings"] = _settings(sound, (*SOUND, *WAVE))
            state = sound.archive.history.state
            with self._waves_lock:
                kept = self._waves.get(key)
            if kept is not None and kept[0] is state:
                entry, wave, data, error, audio = kept[1]
            else:
                entry = _entry(sound)
                wave, data, error = _wave(sound)
                audio = None
                if data is not None:
                    audio, error = _wave_audio(sound.archive.platform, data)
                with self._waves_lock:
                    self._waves[key] = (state, (entry, wave, data, error, audio))
                    while len(self._waves) > KEPT_WAVES:
                        self._waves.popitem(last=False)
        with self._waves_lock:
            if key in self._waves:
                self._waves.move_to_end(key)
        return {**details, "entry": entry, "wave": wave, "audio": audio, "audioError": error,
                **self._peaks_of(data if audio is not None else None, FileKind.WAVE)}

    def edit_stream(self, session_id: str, sound_id: int, patch: Any) -> dict[str, Any]:
        """Apply a StreamEntryPatch as one edit."""
        return self._edit(session_id, sound_id, patch, StreamSound, _change_stream, self.stream_details)

    def edit_wave(self, session_id: str, sound_id: int, patch: Any) -> dict[str, Any]:
        """Apply a WaveEntryPatch (sound and entry settings) as one edit."""
        return self._edit(session_id, sound_id, patch, WaveSound, _change_wave, self.wave_details)

    def _edit(self, session_id: str, sound_id: int, patch: Any, kind: type[Sound[Any]],
              change: Callable[[Sound[Any], dict[str, Any]], None],
              details: Callable[[str, int], dict[str, Any]]) -> dict[str, Any]:
        """Apply a patch all or nothing.

        Returns:
            changed, dirty, editRevision and the new details, or {"error": ...}.
        """
        if not isinstance(patch, dict) or not patch:
            return {"error": "No changes to apply."}
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sound_of(session, sound_id, kind)
            archive = sound.archive
            revision = archive.history.revision
            # Only new problems count. The sound may have some already.
            known = _errors(sound)
            try:
                with archive.edit(f"Change {sound_name(sound_id, sound)}"):
                    change(sound, dict(patch))
                    found = [message for message in _errors(sound) if message not in known]
                    if found:
                        raise _Refused(" ".join(found))
            except (ValueError, PysarCoreError) as error:
                # Includes safe mode's ProtectedError. Its message says what it keeps.
                return {"error": _message(error)}
            history = archive.history
            changed, dirty, edit_revision = history.revision != revision, history.is_modified, history.revision
        if changed and self._on_edit is not None:
            self._on_edit()
        return {"changed": changed, "dirty": dirty, "editRevision": edit_revision, "details": details(session_id, sound_id)}

    def _peaks_of(self, data: bytes | None, kind: FileKind, on_disk: tuple[str, int, int] | None = None
                  ) -> dict[str, Any]:
        """Return peaks and peaksPending, waiting up to PEAK_WAIT_SECONDS for the worker.

        Args:
            on_disk: The path, size and mtime of the file data was read from, if it's unchanged
                there. They stand in for hashing data, which takes ms for a long stream.
        """
        if data is None:
            return {"peaks": None, "peaksPending": False}
        hashed = repr(on_disk).encode() if on_disk is not None else data
        key = hashlib.blake2b(hashed, digest_size=16, person=kind.value.encode()).digest()
        with self._peaks_lock:
            future = self._peaks.get(key)
            if future is None:
                future = self._worker.submit(_peaks_or_none, data, kind)
                self._peaks[key] = future
                while len(self._peaks) > KEPT_PEAKS:
                    # Cancel evicted work nobody waits for
                    self._peaks.popitem(last=False)[1].cancel()
            self._peaks.move_to_end(key)
        try:
            return {"peaks": future.result(PEAK_WAIT_SECONDS), "peaksPending": False}
        except FutureTimeout:
            return {"peaks": None, "peaksPending": True}


def _sound_of(session: Session, sound_id: int, kind: type[Sound[Any]]) -> Any:
    """Return the sound's handle if it's of kind. Call with the lock held."""
    sound = session.sound(sound_id)
    if not isinstance(sound, kind):
        raise SessionError(f"{sound_name(sound_id, sound)} isn't a {model_items.kind_name(kind.kind)}.")
    return sound


def _common(sound_id: int, sound: Sound[Any]) -> dict[str, Any]:
    """Build the detail fields every kind of sound has. Call with the lock held."""
    archive = sound.archive
    model = archive.model
    capabilities = capabilities_of(model)
    file = sound.item.file
    return {
        "soundId": sound_id,
        "name": sound_name(sound_id, sound),
        **({"sourceName": sound.name} if archive.family is Family.ALTO else {}),
        "platform": platform_name(archive),
        "players": [{"id": index, "name": player.name or f"PLAYER_{index}"} for index, player in _players(sound)],
        "groups": [group.name or "Unnamed group" for group in sound.groups],
        "soundSets": [sound_set.name or "Unnamed set" for sound_set in sound.sound_sets],
        "fileId": None if file is None else index_of(model.files, file),
        "protected": _protected(sound),
        # Reason for the Empty badge, None if it plays
        "empty": why_empty(sound_id, sound),
        "limits": {
            "userParams": capabilities.user_params,
            "auxBuses": capabilities.aux_buses,
            "streamChannels": capabilities.stream_channels,
            "streamTracks": capabilities.stream_tracks,
            "decayRatioSteps": capabilities.decay_ratio_steps,
            # JAudio2 stores 16 bits, JAudio1 32
            "gameSwitches": capabilities.max_game_switches,
            # 127, or 255 on JAudio
            "maxPriority": capabilities.max_priority,
        },
    }


def _settings(sound: Sound[Any], table: Sequence[_Setting]) -> dict[str, Any]:
    """Return the settings the archive stores and its games play, by page key.

    Lists are padded to the platform's length. Call with the lock held.
    """
    item = sound.item
    kind = type(item)
    model = sound.archive.model
    capabilities = capabilities_of(model)
    settings = {setting.page: getattr(item, setting.name) for setting in table if _shown(model, kind, setting.name)}
    # DS streams have no player in pysar_core's model
    if item.player is not None and _shown(model, kind, "player"):
        settings["playerId"] = index_of(model.players, item.player)
    if capabilities.user_params and _shown(model, kind, "user_params"):
        settings["userParams"] = _padded(item.user_params, capabilities.user_params)
    if item.sound_3d is not None and _shown(model, kind, "sound_3d"):
        settings["sound3d"] = {setting.page: getattr(item.sound_3d, setting.name) for setting in SOUND_3D}
    if isinstance(item, model_items.StreamSound):
        if capabilities.aux_buses and _shown(model, kind, "fx_sends"):
            settings["fxSends"] = _padded(item.fx_sends, capabilities.aux_buses)
        if item.tracks is not None and _shown(model, kind, "tracks"):
            settings["tracks"] = [{"channels": list(track.channels),
                                   **{setting.page: getattr(track, setting.name) for setting in TRACK
                                      if _shown(model, StreamSoundTrack, setting.name)}}
                                  for track in item.tracks]
    return settings


def _shown(model: Any, kind: type, name: str) -> bool:
    """Whether the archive stores a setting of a kind of item and its games play it."""
    try:
        return families.plays(model, kind, name)
    except PysarCoreError:
        # pysar_core doesn't fully know this version (a beta, say)
        return capabilities_of(model).stores(kind, name)


def _players(sound: Sound[Any]) -> list[tuple[int, Any]]:
    """Return (index, player) for the players a sound can use.

    On the DS stream sounds use stream players and other sounds the rest.
    """
    players = list(enumerate(sound.archive.model.players))
    if sound.archive.platform is not Platform.DS:
        return players
    streaming = isinstance(sound, StreamSound)
    return [(index, player) for index, player in players if (player.stream_channels is not None) == streaming]


def _protected(sound: Sound[Any]) -> list[str]:
    """Return the page keys of the sound settings safe mode keeps."""
    return protected_settings(sound, {setting.page: setting.name for setting in SOUND} | LISTS | REFERENCES)


def protected_settings(sound: Any, names: Mapping[str, str]) -> list[str]:
    """Return the page keys of a game sound's settings that safe mode keeps.

    Works for every kind of sound. Call with the session's lock held.

    Args:
        names: Page key -> pysar_core attribute.

    Returns:
        The stored settings whose safe mode rule is Rule.GAME. Empty for a sound safe mode
        doesn't protect.
    """
    model = sound.archive.model
    if not protected(model, sound.item):
        return []
    kind = type(sound.item)
    # Only stored settings. SDK archives don't store JAudio's game switches.
    stored = capabilities_of(model).stores
    return [page for page, name in names.items() if rule_of(kind, name) is Rule.GAME and stored(kind, name)]


def _stream_file(sound: StreamSound) -> tuple[dict[str, Any], bytes | None, str | None]:
    """Return the page's file info, the stream data and an error. Call with the lock held.

    Returns:
        (file info, data or None, UI message or None).
    """
    archive = sound.archive
    model = archive.model
    item = sound.item
    file = item.file
    info: dict[str, Any] = {
        "extension": FileKind.STREAM.extension(archive.family),
        "external": False,
        "storedPath": None,
        "path": None,
        # One of stored (in the archive), found, missing or replaced (new audio that saving writes)
        "status": "stored",
        "size": None,
    }
    if _shown(model, type(item), "prefetch"):
        info["prefetch"] = item.prefetch is not None
    if _shown(model, type(item), "file_type"):
        info["fileType"] = item.file_type.name
    if file is None:
        return {**info, "status": "none"}, None, "The sound has no stream file."

    stored = file.external_path
    if stored is not None:
        found = archive.external_files.find(stored)
        expected = None if model.directory is None else model.directory.joinpath(*path_parts(stored))
        status = "replaced" if not file.is_empty else "found" if found is not None else "missing"
        where = found if found is not None else expected
        info.update(external=True, storedPath=stored, path=None if where is None else str(where), status=status,
                    # Whether the path is editable, and how many other sounds share the file
                    pathProtected=_path_protected(model, file),
                    sharedWith=sum(each.file is file and each is not item for each in model.sounds))
        if status == "missing":
            return info, None, f"{stored} isn't there."
    if item.file_type is not StreamFileType.STREAM:
        return info, None, f"It plays an {item.file_type.name} file, which Pysar can't read."
    try:
        data = sound.file.data
    except UNREADABLE as error:
        return info, None, _message(error)
    info["size"] = len(data)
    return info, data, None


def _found_on_disk(info: dict[str, Any]) -> tuple[str, int, int] | None:
    """Return the path, size and mtime of an external stream file read as it is on disk."""
    if info["status"] != "found" or not info["path"]:
        return None
    try:
        found = Path(info["path"]).stat()
    except OSError:
        return None
    return info["path"], found.st_size, found.st_mtime_ns


def _path_protected(model: Any, file: Any) -> bool:
    """Whether safe mode keeps a game file's external path. The game finds the file by it."""
    return protected(model, file) and rule_of(type(file), "external_path") is Rule.GAME


def _stream_audio(family: Family, platform: Platform, data: bytes,
                  tracks: list[Any] | None) -> tuple[dict[str, Any] | None, str | None]:
    """Read AudioInfo from a stream header without decoding.

    Args:
        tracks: The archive's stored tracks, or None to use the stream's own.

    Returns:
        (AudioInfo or None, UI message or None).
    """
    try:
        detected = detect(data)
    except FormatError:
        detected = None
    if detected is None or detected.kind is not FileKind.STREAM:
        return None, "The file isn't a stream."
    # JAudio streams don't record their platform, and JAudio1 games also play JAudio2
    # streams (.ast). Read them however pysar_core plays them.
    found = (detected.family, detected.platform)
    if not is_stream_compatible(*found, target_family=family, target_platform=platform):
        if detected.family is not family:
            return None, f"It's a {detected.family.display_name} stream, not a {family.display_name} one."
        return None, f"It's a {detected.platform.value} stream, not a {platform.value} one."
    try:
        formats = sound_formats(*found)
        contents = format_of(*found, FileKind.STREAM).read(data)
        layout = formats.stream_layout(data)
        # JAudio streams keep it in the header
        info = (contents.channels[0] if detected.family is Family.ALTO
                else getattr(contents, "info", None) or contents.header)
        audio = _audio(platform, info, formats.stream_timing(contents), layout.channel_count, detected.family)
        own = formats.stream_tracks(contents) if tracks is None else tracks
    except UNREADABLE as error:
        return None, f"The stream can't be read: {_message(error)}"
    audio["version"] = str(detected.version)
    audio["tracks"] = [{"channels": list(track.channels), "volume": track.volume, "pan": track.pan} for track in own]
    audio["tracksFrom"] = "stream" if tracks is None else "archive"
    return audio, None


def _entry(sound: WaveSound) -> dict[str, Any]:
    """Build the page's view of a wave sound's data entry. Call with the lock held."""
    index = sound.item.index
    defaults = _entry_defaults(sound.archive.family)
    try:
        entry = sound.entry
        values = entry.settings()
        stored = set(entry.stored())
    except (PysarCoreError, IndexError) as error:
        return {"index": index, "settings": None, "defaults": defaults, "stored": [], "unstored": None,
                "error": _message(error)}
    return {"index": index, "settings": {setting.page: values[setting.name] for setting in ENTRY}, "defaults": defaults,
            "stored": [setting.page for setting in ENTRY if setting.name in stored],
            "unstored": _unstored(sound, stored), "error": None}


def _unstored(sound: WaveSound, stored: set[str]) -> str | None:
    """Return the UI message if the entry's file doesn't store some settings, else None.

    The game plays unstored settings at their defaults and the page locks them. Only older
    Wii files store less (pysar_core.model.wave_sound_entries).
    """
    if len(stored) == len(ENTRY):
        return None
    file = sound.item.file
    version = getattr(file.peek_contents() if file is not None else None, "version", None)
    of = f"Wave sound data of version {version}" if version is not None else "This wave sound data"
    if not stored:
        return f"{of} stores only the wave each entry plays, so the game plays the rest at their defaults."
    return f"{of} has pitches and pans that the game ignores: it plays them at their defaults."


def _entry_defaults(family: Family) -> dict[str, Any]:
    """Return the entry defaults the game plays when the file doesn't set them, by page key.

    Where they live differs by family (pysar_core.model.wave_sound_entries). Wii infos hold
    pitch and pans and its notes the rest. Newer infos hold pitch, pans and envelope and
    their notes volume and key.
    """
    if family is Family.NW4R:
        info, note = rwsd.WsdInfo(), rwsd.NoteInfo()
        return {setting.page: getattr(info if setting.name in WII_INFO else note, setting.name) for setting in ENTRY}
    info, note, envelope = wsd.WaveSoundInfo(), wsd.NoteInfo(), AdshrCurve()
    holders = {"volume": note, "original_key": note, **dict.fromkeys(ENVELOPE, envelope)}
    return {setting.page: getattr(holders.get(setting.name, info), setting.name) for setting in ENTRY}


def _wave(sound: WaveSound) -> tuple[dict[str, Any] | None, bytes | None, str | None]:
    """Return the page's wave info, the wave file and an error. Call with the lock held."""
    archive = sound.archive
    try:
        wave = sound.wave
        data = wave.data
        count = len(Waves(archive, wave.wave_archive))
    except UNREADABLE as error:
        return None, None, _message(error)
    wave_archive = wave.wave_archive
    info = {
        # None on the Wii. There the wave archive is an unnamed part of the wave sound data.
        "archive": wave_archive.name,
        "archiveId": index_of(archive.model.wave_archives, wave_archive),
        "index": wave.index,
        "count": count,
        "extension": FileKind.WAVE.extension(archive.family),
    }
    return info, data, None


def _wave_audio(platform: Platform, data: bytes) -> tuple[dict[str, Any] | None, str | None]:
    """Read AudioInfo from a wave header without decoding."""
    try:
        detected = detect(data)
        contents = format_of(detected.family, detected.platform, FileKind.WAVE).read(data)
        timing = sound_formats(detected.family, detected.platform).wave_timing(contents)
    except UNREADABLE as error:
        return None, f"The wave can't be read: {_message(error)}"
    channels = getattr(contents.info, "channels", None)
    audio = _audio(platform, contents.info, timing, len(channels) if isinstance(channels, list) else 1)
    audio["version"] = str(detected.version)
    return audio, None


def _audio(platform: Platform, info: Any, timing: Any, channels: int, family: Family | None = None) -> dict[str, Any]:
    """Build AudioInfo from a file's info and timing."""
    # Every format names the sample format field differently
    code = next((getattr(info, name) for name in ("format", "encode_method", "encoding", "audio_format", "codec")
                 if hasattr(info, name)), None)
    codecs = ({0: "PCM16", 1: "DSP-ADPCM", 2: "Opus"} if family is Family.ALTO
              else JAUDIO_CODECS if family is Family.JAUDIO2 else JAUDIO1_CODECS if family is Family.JAUDIO1
              else DS_CODECS if platform is Platform.DS else CODECS)
    codec = codecs.get(code, f"Format {code}")
    rate, count = timing.sample_rate, timing.sample_count
    loop = None if timing.loop is None else {"start": timing.loop[0], "end": timing.loop[1]}
    return {"codec": codec, "sampleRate": rate, "channels": channels, "samples": count,
            "duration": count / rate if rate > 0 else 0, "loop": loop}


def _peaks_or_none(data: bytes, kind: FileKind) -> list[float] | None:
    """Return _peaks(), or None if it can't be decoded. The details report that already."""
    try:
        return _peaks(data, kind)
    except UNREADABLE:
        return None
    except Exception:
        logger.exception("couldn't work out the peaks of a %s file", kind.name.lower())
        return None


def _peaks(data: bytes, kind: FileKind) -> list[float] | None:
    """Return the loudest sample per PEAK_COUNT bucket across channels, as a fraction of full scale."""
    # Lazy: numpy is slow to import and only needed here
    import numpy

    detected = detect(data)
    formats = sound_formats(detected.family, detected.platform)
    contents = format_of(detected.family, detected.platform, kind).read(data)
    if kind is FileKind.STREAM:
        # The first track is enough for a picture and uses less memory
        if formats.stream_layout(data).channel_count > 2:
            try:
                contents = formats.keep_channels(contents, [0, 1])
            except UnsupportedError:
                pass
        audio = formats.stream_of(contents).audio
    else:
        audio = formats.wave_audio(contents)
    count = min(PEAK_COUNT, audio.sample_count)
    if not count:
        return None
    levels = numpy.abs(numpy.stack([numpy.frombuffer(channel, dtype=numpy.int16) for channel in audio.channels])
                       .astype(numpy.int32)).max(axis=0)
    starts = numpy.arange(count) * audio.sample_count // count
    return [round(float(peak) / FULL_SCALE, 3) for peak in numpy.maximum.reduceat(levels, starts)]


def _change_stream(sound: StreamSound, patch: dict[str, Any]) -> None:
    """Apply a StreamEntryPatch. Call inside an edit."""
    if sound.archive.family is Family.ALTO:
        alto_recordings.change_recording(sound, patch)
        return
    tracks = patch.pop("tracks", None)
    # An explicit null path is refused, not read as no change
    repath = "storedPath" in patch
    stored_path = patch.pop("storedPath", None)
    _change_sound(sound, patch, (*SOUND, *STREAM))
    if repath:
        _change_stored_path(sound, stored_path)
    if tracks is None:
        return
    model = sound.archive.model
    if sound.item.tracks is None or not _shown(model, type(sound.item), "tracks"):
        raise _Refused("The archive doesn't store the tracks of this sound.")
    if not isinstance(tracks, list):
        raise _Refused("That isn't a change of the tracks.")
    handles = sound.tracks
    for changes in tracks:
        index = changes.get("index") if isinstance(changes, dict) else None
        if not is_int(index) or not 0 <= index < len(handles):
            raise _Refused(f"The sound has no track {index!r}.")
        shown = [setting for setting in TRACK if _shown(model, StreamSoundTrack, setting.name)]
        values = _values(handles[index].target, {key: value for key, value in changes.items() if key != "index"}, shown)
        if values:
            handles[index].edit(**values)


def _change_stored_path(sound: StreamSound, value: Any) -> None:
    """Change an external stream file's stored path. Call inside an edit.

    The path is relative to the archive with forward slashes, as the game reads it. The file
    isn't moved. The sound plays whatever is at the new path, or new audio saves there.
    Safe mode protects game file paths and refuses the edit when it ends.
    """
    file = sound.item.file
    if file is None or file.external_path is None:
        raise _Refused("The stream is in the archive, which stores no path for it.")
    if not isinstance(value, str):
        raise _Refused("That isn't a path.")
    path = value.strip().replace("\\", "/")
    if not path:
        raise _Refused("The stream file needs a path.")
    if DRIVE.match(path):
        # Our own message: pysar_core's would show the already normalized separators
        raise _Refused("Leave out the drive: the path is relative to the archive.")
    old = file.external_path
    if path == old:
        return
    if not file.is_empty:
        # Saving writes new audio there, and that must stay inside the archive's folder
        writable_parts(path)
    model = sound.archive.model
    # Only new problems count. The old path's problems already existed, reworded here for the
    # new path.
    known = [message.replace(repr(old), repr(path)) for message in _file_errors(model, file)]
    sound.file.edit(external_path=path)
    found = [message for message in _file_errors(model, file) if message not in known]
    if found:
        raise _Refused(" ".join(message + ("" if message.endswith(".") else ".") for message in found))


def _file_errors(model: Any, file: Any) -> list[str]:
    """Return the save-blocking errors pysar_core finds for an external file's path and size."""
    checks = FileChecks(model)
    checks.check_external_file(file)
    return [problem.message for problem in checks.problems if problem.severity is Severity.ERROR]


def _change_wave(sound: WaveSound, patch: dict[str, Any]) -> None:
    """Apply a WaveEntryPatch. Call inside an edit."""
    entry = patch.pop("entry", None)
    _change_sound(sound, patch, (*SOUND, *WAVE))
    if entry is None:
        return
    if not isinstance(entry, dict):
        raise _Refused("That isn't a change of the entry.")
    handle = sound.entry
    current = handle.settings()
    values = {setting.name: _value(setting, entry.pop(setting.page)) for setting in ENTRY if setting.page in entry}
    if entry:
        raise _Refused(f"The entry has no setting {', '.join(map(str, entry))}.")
    # Only real changes. Setting even an equal value makes newer entries start storing it.
    values = {name: value for name, value in values.items() if value != current[name]}
    if values:
        handle.edit(**values)


def _change_sound(sound: Sound[Any], patch: dict[str, Any], table: Sequence[_Setting]) -> None:
    """Apply a patch's sound-level settings. Call inside an edit.

    Covers the table's settings, player, lists and 3D settings. Pops what it applies from
    patch.
    """
    item = sound.item
    model = sound.archive.model
    shown = [setting for setting in table if _shown(model, type(item), setting.name)]
    unknown = [setting.label for setting in table if setting.page in patch and setting not in shown]
    if unknown:
        raise _Refused(f"The {model.platform.value} doesn't store {', '.join(unknown).lower()} for this sound.")

    sound_3d = patch.pop("sound3d", None)
    values = _sound_values(sound, patch, shown)
    if values:
        # A JAudio2 sound's player is its group's category (archives/categories.py)
        edit_sound(sound, values)

    if sound_3d is not None:
        _change_3d(sound, item, sound_3d)


def _sound_values(sound: Sound[Any], patch: dict[str, Any], shown: list[_Setting]) -> dict[str, Any]:
    """Turn a patch's own settings, player and lists into pysar_core values.

    Pops what it reads from patch.

    Raises:
        _Refused: If a key is unknown or a value is invalid.
    """
    item = sound.item
    kind = type(item)
    model = sound.archive.model
    capabilities = capabilities_of(model)
    # JAudio sound tables store priority in a byte and switches in whatever width they have
    highest = {"player_priority": capabilities.max_priority, "game_switches": capabilities.max_game_switches}
    shown = [replace(setting, high=highest[setting.name]) if setting.name in highest else setting for setting in shown]
    own = [setting for setting in shown if setting.page in patch]
    values = _values(item, {setting.page: patch.pop(setting.page) for setting in own}, own)
    if "playerId" in patch:
        number = patch.pop("playerId")
        players = dict(_players(sound))
        if item.player is None or not _shown(model, kind, "player"):
            raise _Refused("The sound has no player to change.")
        if not is_int(number) or number not in players:
            raise _Refused("Pick one of the players.")
        if players[number] is not item.player:
            values["player"] = players[number]
    for page, name in LISTS.items():
        if page in patch:
            changed = _list(sound, page, name, patch.pop(page), capabilities)
            if changed != getattr(item, name):
                values[name] = changed
    if patch:
        raise _Refused(f"The sound has no setting {', '.join(map(str, patch))}.")
    return values


def _change_3d(sound: Sound[Any], item: Any, sound_3d: Any) -> None:
    """Apply 3D setting changes, compared with item as it was before the patch. Call inside an edit."""
    model = sound.archive.model
    if item.sound_3d is None or not _shown(model, type(item), "sound_3d"):
        raise _Refused("The sound has no 3D settings.")
    if not isinstance(sound_3d, dict):
        raise _Refused("That isn't a change of the 3D settings.")
    changes = _values(item.sound_3d, sound_3d, SOUND_3D)
    steps = capabilities_of(model).decay_ratio_steps
    if "decay_ratio" in changes and steps is not None:
        # The Wii stores it in steps of 1/256 and can't reach 1
        changes["decay_ratio"] = min(round(changes["decay_ratio"] * steps), steps - 1) / steps
        if changes["decay_ratio"] == item.sound_3d.decay_ratio:
            del changes["decay_ratio"]
    if changes:
        sound.sound_3d.edit(**changes)


def _values(target: Any, changes: dict[str, Any], table: Sequence[_Setting]) -> dict[str, Any]:
    """Validate page changes against table and return those that differ from target."""
    known = {setting.page: setting for setting in table}
    unknown = [key for key in changes if key not in known]
    if unknown:
        raise _Refused(f"There's no setting {', '.join(map(str, unknown))} to change.")
    values = {known[key].name: _value(known[key], value) for key, value in changes.items()}
    return {name: value for name, value in values.items() if value != getattr(target, name)}


def _value(setting: _Setting, value: Any) -> Any:
    """Validate a page value for a setting and convert it for pysar_core."""
    if setting.kind is bool:
        if not isinstance(value, bool):
            raise _Refused(f"{setting.label} is either on or off.")
        return value
    if setting.kind is int:
        if not is_int(value) or not setting.low <= value <= setting.high:
            raise _Refused(f"Enter a whole number from {setting.low:g} to {setting.high:g} for {setting.label}.")
        return value
    if not _is_number(value) or not math.isfinite(value) or not setting.low <= value <= setting.high:
        raise _Refused(f"Enter a number from {setting.low:g} to {setting.high:g} for {setting.label}.")
    return float(value)


def _list(sound: Sound[Any], page: str, name: str, value: Any, capabilities: Any) -> list[int]:
    """Validate a list setting (32-bit user params or byte effect sends).

    Trailing zeros beyond the stored length are dropped again so an unchanged list compares
    equal.
    """
    item = sound.item
    if not hasattr(item, name) or not _shown(sound.archive.model, type(item), name):
        raise _Refused(f"The sound has no setting {page}.")
    room, high, label = ((capabilities.user_params, U32_MAX, "User params") if page == "userParams"
                         else (capabilities.aux_buses, 255, "Effect sends"))
    if not isinstance(value, list) or len(value) > room or not all(is_int(each) and 0 <= each <= high for each in value):
        raise _Refused(f"{label} are up to {room} whole numbers from 0 to {high}.")
    values = list(value)
    while len(values) > len(getattr(item, name)) and values[-1] == 0:
        values.pop()
    return values


def _errors(sound: Sound[Any]) -> list[str]:
    """Return the save-blocking errors pysar_core finds for a sound, as page sentences."""
    checks = ItemChecks(sound.archive.model)
    checks.check_sound(sound.item)
    # Strip the kind and name prefix. The page shows them already.
    prefix = model_items.describe(sound.item)
    messages = []
    for problem in checks.problems:
        if problem.severity is not Severity.ERROR:
            continue
        message = problem.message
        if message.startswith(f"{prefix}: "):
            message = message.removeprefix(f"{prefix}: ")
        elif message.startswith(f"{prefix} "):
            message = "The sound " + message.removeprefix(f"{prefix} ")
        messages.append(message[:1].upper() + message[1:] + ("" if message.endswith(".") else "."))
    return messages


def _padded(values: Sequence[int], length: int) -> list[int]:
    """Pad a list setting with zeros to length."""
    return [*values, *[0] * max(0, length - len(values))]


def _message(error: BaseException) -> str:
    return str(error) or type(error).__name__


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)
