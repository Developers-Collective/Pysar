import hashlib
import logging
import threading
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from pathlib import Path
from typing import Any

from gui_lib import FileType, Window
from pysar_core import Family, PysarCoreError, StreamSound, WaveSound
from pysar_core.codec import aac
from pysar_core.errors import UnsupportedError
from pysar_core.exporting.files import AAC_EXTENSION, OPUS_EXTENSION
from pysar_core.formats import FileKind, nxopus
from pysar_core.formats.detection import detect
from pysar_core.formats.support import format_of
from pysar_core.handles import Sound
from pysar_core.model import items as model_items
from pysar_core.model import sources
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.items import StreamFileType
from pysar_core.sounds import sound_formats

from pysar.ui.common import (
    UNREADABLE,
    SessionCache,
    expose_rpcs,
    index_of,
    rpc,
    sound_name,
    write_atomically,
)
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.playback.empty_sounds import stream_reason, why_empty
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.sessions.wav_files import WavFile
from pysar.ui.sounds.audio_info import aac_audio, opus_audio, stream_audio, wave_audio
from pysar.ui.views import alto_recordings
from pysar.ui.views.audio_encoding import AudioEncoding
from pysar.ui.views.details_audio import found_on_disk, stream_file, wave_entry, wave_info
from pysar.ui.views.details_edits import (
    SOUND,
    STREAM,
    WAVE,
    SettingsRefused,
    change_stream,
    change_wave,
    sound_errors,
    sound_players,
    sound_settings,
)
from pysar.ui.views.stream_regions import region_facts
from pysar.ui.wording.edits import NO_PICKER, NOTHING
from pysar.ui.wording.errors import failed

logger = logging.getLogger(__name__)

# Peaks per sound and how many sounds' peaks stay cached.
PEAK_COUNT = 256
KEPT_PEAKS = 64

# Time to wait for worker peaks before returning peaksPending to the page.
PEAK_WAIT_SECONDS = 0.1

# Magnitude used to normalize signed 16-bit PCM samples.
FULL_SCALE = 32768

# Listed first in the export dialog.
WAV_FILES = FileType("WAV audio", ("wav",))
OPUS_BWAV_FILES = FileType("Opus BWAV audio (lossy)", ("bwav",))

# Wave sounds whose entry and wave bytes stay cached across reads.
KEPT_WAVES = 64


class Details:
    """Provide stream and wave sound details, exports and setting edits.

    Wave data is cached per archive revision. Waveform peaks are decoded by
    one background worker and shared between sounds with identical audio.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit

        # Keyed by audio digest, most recent last. One worker decodes serially.
        self._peaks: OrderedDict[bytes, Future[list[float] | None]] = OrderedDict()
        self._peaks_lock = threading.Lock()
        self._worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="pysar-peaks")

        # A wave sound's entry, wave info, bytes, error and AudioInfo. They are
        # reused while the history state and file search folders are unchanged.
        self._waves: SessionCache[tuple[str, int], tuple[Any, ...]] = SessionCache(KEPT_WAVES)

    def expose(self, window: Window) -> None:
        """Register the stream and wave Details calls on the given window."""
        expose_rpcs(self, window)
        AudioEncoding(self._sessions, self._on_edit).expose(window)

    def close_session(self, session_id: str) -> None:
        """Drop cached wave data for a closed archive."""
        self._waves.drop_session(session_id)

    @rpc("desktop.getStreamDetails")
    def stream_details(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Return a stream's settings, file information and waveform peaks.

        Missing or unreadable audio is reported in audioError. Waveform peaks
        may still be loading when the result has peaksPending=True.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sound_of(session, sound_id, StreamSound)
            details = _common(sound_id, sound)
            details["settings"] = sound_settings(sound, (*SOUND, *STREAM))
            details["played"] = _played(sound)
            file, data, error = stream_file(sound)
            details["regions"] = region_facts(sound, data)

            # Tracks stored in newer archives override the stream file's tracks.
            tracks = None
            if sound.item.tracks is not None:
                tracks = sound.stream_tracks()
            family, platform = sound.archive.family, sound.archive.platform
            if family is Family.ALTO:
                details["recording"] = alto_recordings.recording_info(sound)

        audio = None

        # AAC stream files are plain ADTS and start after the encoder delay.
        aac_delay = None
        if sound.item.file_type is StreamFileType.AAC:
            aac_delay = sources.aac_encoder_delay(platform)
        opus = sound.item.file_type is StreamFileType.OPUS
        if data is not None and aac_delay is not None:
            audio, error = aac_audio(sound, data, tracks)
        elif data is not None and opus:
            audio, error = opus_audio(sound, data, tracks)
        elif data is not None:
            audio, error = stream_audio(family, platform, data, tracks)

        if audio is not None:
            # Reading the file is the only way to tell a zero-sample stream.
            details["empty"] = stream_reason(audio["samples"])
            if isinstance(sound.archive, WavFile):
                # The version is the inner stream's. A WAV file has none.
                audio["version"] = None

        peak_data = data if audio is not None else None
        samples = 0
        if audio:
            samples = audio["samples"]
        on_disk = found_on_disk(file)
        peaks = self._peaks_of(peak_data, FileKind.STREAM, samples, on_disk, aac_delay)
        details.update(file=file, audio=audio, audioError=error)
        details.update(peaks)
        return details

    @rpc("desktop.exportStream", pass_window=True)
    def export_stream(self, session_id: str, sound_id: int, window: Window | None = None) -> dict[str, Any]:
        """Export a stream sound to a file the user picks.

        The file is a WAV file or the stream's native format.
        """
        session = self._sessions.get(session_id)
        if window is None:
            return {"saved": False, "error": NO_PICKER}

        with session.lock:
            sound = _sound_of(session, sound_id, StreamSound)
            name = sound_name(sound_id, sound)
            if sound.item.file_type is StreamFileType.AAC:
                extension = AAC_EXTENSION
                own = FileType("AAC audio", (extension[1:],))
            elif sound.item.file_type is StreamFileType.OPUS:
                extension = OPUS_EXTENSION
                own = FileType("Nintendo Opus", (extension[1:],))
            else:
                extension = FileKind.STREAM.extension(sound.archive.family)
                own = FileType(f"{sound.archive.platform.value} stream", (extension[1:],))

        chosen = window.save_dialog([WAV_FILES, own], name=f"{name}.wav", directory=session.path.parent)
        if chosen is None:
            return {"saved": False, "error": None}

        # Default to WAV when the user omits an offered extension.
        path = chosen
        if chosen.suffix.lower() not in (".wav", extension):
            path = chosen.with_name(f"{chosen.name}.wav")
        try:
            with session.lock:
                _sound_of(session, sound_id, StreamSound).export(path)
        except UNREADABLE as error:
            result = {"saved": False}
            result.update(failed(error, f"Couldn't export {path.name}"))
            return result

        return {"saved": True, "error": None, "path": str(path)}

    @rpc("desktop.exportOpusStream", pass_window=True)
    def export_opus_stream(self, session_id: str, sound_id: int, window: Window | None = None) -> dict[str, Any]:
        """Export an Alto recording as a lossy Opus BWAV file with its loop."""
        session = self._sessions.get(session_id)
        if window is None:
            return {"saved": False, "error": NO_PICKER}

        with session.lock:
            sound = _sound_of(session, sound_id, StreamSound)
            if sound.archive.family is not Family.ALTO:
                return {"saved": False, "error": "Opus BWAV export is available for Alto recordings."}

            name = sound_name(sound_id, sound)

        directory = session.path
        if not directory.is_dir():
            directory = directory.parent
        chosen = window.save_dialog([OPUS_BWAV_FILES], name=f"{name}.bwav", directory=directory)
        if chosen is None:
            return {"saved": False, "error": None}

        path = chosen
        if chosen.suffix.lower() != ".bwav":
            path = chosen.with_name(f"{chosen.name}.bwav")
        try:
            with session.lock:
                file, data, reason = stream_file(_sound_of(session, sound_id, StreamSound))
            if data is None:
                return {"saved": False, "error": reason or "The recording has no audio."}

            origin_paths = [session.path]
            if file["path"]:
                origin_paths.append(Path(file["path"]))
            if any(_same_file(path, source) for source in origin_paths):
                return {"saved": False, "error": "Choose a different file to keep the source recording unchanged."}

            from pysar_core.formats import bwav
            from pysar_core.sounds import alto

            recording = bwav.read(data)
            audio = alto.stream_of(recording).audio
            encoded = alto.encode_opus(audio)
            write_atomically(path, encoded)
        except UNREADABLE as error:
            result = {"saved": False}
            result.update(failed(error, f"Couldn't export {path.name}"))
            return result

        return {"saved": True, "error": None, "path": str(path)}

    @rpc("desktop.replaceStreamAudio", pass_window=True)
    def replace_stream(
        self,
        session_id: str,
        sound_id: int,
        revision: Any = None,
        codec: Any = None,
        window: Window | None = None,
    ) -> dict[str, Any]:
        """Replace a Switch recording's audio with a file picked in window."""
        if window is None:
            return {"error": NO_PICKER}

        result = alto_recordings.replace(self._sessions.get(session_id), sound_id, revision, codec, window)
        if result.get("replaced") and self._on_edit is not None:
            self._on_edit()

        return result

    @rpc("desktop.getWaveDetails")
    def wave_details(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Return a wave sound's settings, source wave and waveform peaks.

        Missing or unreadable audio is reported in audioError. Waveform peaks
        may still be loading when the result has peaksPending=True.
        """
        session = self._sessions.get(session_id)
        key = (session.id, sound_id)
        with session.lock:
            sound = _sound_of(session, sound_id, WaveSound)
            details = _common(sound_id, sound)
            details["settings"] = sound_settings(sound, (*SOUND, *WAVE))
            details["played"] = _played(sound)

            # Locating a missing wave archive changes its data without an edit.
            revision = (sound.archive.history.state, _lookup(sound.archive))
            kept = self._waves.get(key, revision)
            if kept is None:
                entry = wave_entry(sound)
                wave, data, error = wave_info(sound)
                audio = None
                if data is not None:
                    audio, error = wave_audio(sound.archive.platform, data)

                kept = (entry, wave, data, error, audio)
                self._waves.put(key, kept, revision)

        entry, wave, data, error, audio = kept
        peak_data = data if audio is not None else None
        samples = 0
        if audio:
            samples = audio["samples"]
        peaks = self._peaks_of(peak_data, FileKind.WAVE, samples)
        details.update(entry=entry, wave=wave, audio=audio, audioError=error)
        details.update(peaks)
        return details

    @rpc("desktop.editStreamEntry")
    def edit_stream(self, session_id: str, sound_id: int, patch: Any) -> dict[str, Any]:
        """Apply a StreamEntryPatch as one undoable archive edit."""
        return self._edit(session_id, sound_id, patch, StreamSound, change_stream, self.stream_details)

    @rpc("desktop.editWaveEntry")
    def edit_wave(self, session_id: str, sound_id: int, patch: Any) -> dict[str, Any]:
        """Apply a WaveEntryPatch as one undoable archive edit."""
        return self._edit(session_id, sound_id, patch, WaveSound, change_wave, self.wave_details)

    def _edit(
        self,
        session_id: str,
        sound_id: int,
        patch: Any,
        kind: type[Sound[Any]],
        change: Callable[[Sound[Any], dict[str, Any]], None],
        details: Callable[[str, int], dict[str, Any]],
    ) -> dict[str, Any]:
        """Apply patch all-or-nothing and return refreshed details."""
        if not isinstance(patch, dict) or not patch:
            return {"error": NOTHING}

        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sound_of(session, sound_id, kind)
            archive = sound.archive
            revision = archive.history.revision

            # Ignore problems the sound already had before this edit.
            known = sound_errors(sound)
            try:
                with archive.edit(f"Change {sound_name(sound_id, sound)}"):
                    change(sound, dict(patch))
                    found = [message for message in sound_errors(sound) if message not in known]
                    if found:
                        raise SettingsRefused(" ".join(found))
            except (ValueError, PysarCoreError, SettingsRefused) as error:
                return failed(error)

            history = archive.history
            changed, dirty, edit_revision = history.revision != revision, history.is_modified, history.revision

        if changed and self._on_edit is not None:
            self._on_edit()

        return {
            "changed": changed,
            "dirty": dirty,
            "editRevision": edit_revision,
            "details": details(session_id, sound_id),
        }

    def _peaks_of(
        self,
        data: bytes | None,
        kind: FileKind,
        samples: int,
        on_disk: tuple[str, int, int] | None = None,
        aac_delay: int | None = None,
    ) -> dict[str, Any]:
        """Return peaks and peaksPending, waiting up to PEAK_WAIT_SECONDS.

        The peaks are decoded on the worker thread and cached by a digest of
        the audio. When they aren't ready in time, peaks is None and
        peaksPending is True. When data is None, return no peaks and nothing
        pending.

        Pass on_disk as (path, size, mtime_ns) when data came straight from an
        unchanged external file to avoid hashing a large stream on the caller's
        thread. Pass aac_delay, the encoder delay in samples, for ADTS AAC
        stream files.
        """
        if data is None:
            return {"peaks": None, "peaksPending": False}

        hashed = hashlib.blake2b(digest_size=16, person=kind.value.encode())
        if on_disk is None:
            hashed.update(data)
        else:
            hashed.update(repr(on_disk).encode())
        hashed.update(samples.to_bytes(8, "little"))
        hashed.update(repr(aac_delay).encode())
        key = hashed.digest()

        with self._peaks_lock:
            future = self._peaks.get(key)
            if future is None:
                future = self._worker.submit(_peaks_or_none, data, kind, samples, aac_delay)
                self._peaks[key] = future
                while len(self._peaks) > KEPT_PEAKS:
                    self._peaks.popitem(last=False)[1].cancel()
            self._peaks.move_to_end(key)

        try:
            return {"peaks": future.result(PEAK_WAIT_SECONDS), "peaksPending": False}
        except FutureTimeout:
            return {"peaks": None, "peaksPending": True}


def _same_file(path: Path, source: Path) -> bool:
    return path.resolve() == source.resolve() or (path.exists() and source.exists() and path.samefile(source))


def _sound_of(session: Session, sound_id: int, kind: type[Sound[Any]]) -> Any:
    """Return the sound handle, raising SessionError for a wrong ID or kind."""
    sound = session.sound(sound_id)
    if not isinstance(sound, kind):
        raise SessionError(f"{sound_name(sound_id, sound)} isn't a {model_items.kind_name(kind.kind)}.")

    return sound


def _common(sound_id: int, sound: Sound[Any]) -> dict[str, Any]:
    """Build the detail fields shared by stream and wave sounds."""
    archive = sound.archive
    model = archive.model
    capabilities = capabilities_of(model)
    file = sound.item.file
    file_id = None
    if file is not None:
        file_id = index_of(model.files, file)
    row = {
        "soundId": sound_id,
        "name": sound_name(sound_id, sound),
        "platform": platform_name(archive),
        "players": [{"id": index, "name": player.name or f"PLAYER_{index}"} for index, player in sound_players(sound)],
        "groups": [group.name or "Unnamed group" for group in sound.groups],
        "soundSets": [sound_set.name or "Unnamed set" for sound_set in sound.sound_sets],
        "fileId": file_id,
        "empty": why_empty(sound_id, sound),
        "limits": {
            "userParams": capabilities.user_params,
            "auxBuses": capabilities.aux_buses,
            "streamChannels": capabilities.stream_channels,
            "streamTracks": capabilities.stream_tracks,
            "decayRatioSteps": capabilities.decay_ratio_steps,
            # JAudio2 stores 16 bits and JAudio1 stores 32.
            "gameSwitches": capabilities.max_game_switches,
            # 127 on Nintendo SDK platforms, or 255 on JAudio.
            "maxPriority": capabilities.max_priority,
        },
    }
    if archive.family is Family.ALTO:
        row["sourceName"] = sound.name

    return row


def _played(sound: Sound[Any]) -> float | None:
    """Return how long a wave or stream sound plays, in seconds.

    Duration includes the sound's pitch and ends at the loop end. A higher
    pitch shortens playback compared with the original audio file. Return
    None if timing fails, for example when the audio file is missing.

    The caller must hold the session lock.
    """
    try:
        return sound.duration().seconds
    except PysarCoreError:
        return None


def _peaks_or_none(data: bytes, kind: FileKind, samples: int, aac_delay: int | None = None) -> list[float] | None:
    """Decode waveform peaks on the worker thread, returning None on failure."""
    try:
        return _peaks(data, kind, samples, aac_delay)
    except UNREADABLE:
        return None
    except Exception:
        logger.exception("couldn't work out the peaks of a %s file", kind.name.lower())
        return None


def _peaks(data: bytes, kind: FileKind, samples: int, aac_delay: int | None = None) -> list[float] | None:
    """Decode audio and return normalized peaks for the requested samples."""
    # Import numpy lazily because only waveform peak decoding needs it.
    import numpy

    if aac_delay is not None:
        return _levels(numpy, aac.decode(data, aac_delay), samples)

    if nxopus.is_nx_opus(data):
        opus = nxopus.read(data)
        audio = nxopus.decode(opus)
        return _levels(numpy, audio, samples)

    detected = detect(data)
    formats = sound_formats(detected.family, detected.platform)
    contents = format_of(detected.family, detected.platform, kind).read(data)
    if kind is FileKind.STREAM:
        # Decoding the first stereo pair is enough for an overview waveform.
        if formats.stream_layout(data).channel_count > 2:
            try:
                contents = formats.keep_channels(contents, [0, 1])
            except UnsupportedError:
                pass
        audio = formats.stream_of(contents).audio
    else:
        audio = formats.wave_audio(contents)

    return _levels(numpy, audio, samples)


def _levels(numpy: Any, audio: Any, samples: int) -> list[float] | None:
    """Return normalized peak buckets across the requested number of samples.

    Use at most PEAK_COUNT buckets. Requests below that count get one bucket
    per sample. Samples beyond audio.sample_count are treated as silence.
    Return None if the requested sample count is zero.
    """
    count = min(PEAK_COUNT, samples)
    if not count:
        return None

    levels = numpy.zeros(samples, dtype=numpy.int32)
    kept = min(samples, audio.sample_count)
    for channel in audio.channels:
        decoded = numpy.frombuffer(channel, dtype=numpy.int16, count=kept).astype(numpy.int32)
        numpy.maximum(levels[:kept], numpy.abs(decoded), out=levels[:kept])

    starts = numpy.arange(count) * samples // count
    return [round(float(peak) / FULL_SCALE, 3) for peak in numpy.maximum.reduceat(levels, starts)]


def _lookup(archive: Any) -> object:
    """Return a cache key for external search folders and picked files."""
    where = archive.external_files
    return tuple(where.folders), tuple(sorted(where.picked.items()))
