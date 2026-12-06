from collections.abc import Callable
from copy import deepcopy
from dataclasses import dataclass
from typing import Any

from gui_lib import Window
from pysar_core import Family, StreamSound, WaveSound
from pysar_core.codec import aac
from pysar_core.convert.encoding import SampleFormat, encode_file, sample_format_name
from pysar_core.formats import FileKind, bwav, nxopus
from pysar_core.formats.nw import stm
from pysar_core.formats.nw4r import rstm
from pysar_core.formats.support import Target
from pysar_core.game_audio.alto import editing as alto_editing
from pysar_core.game_audio.alto.resources import layout_of
from pysar_core.handles.waves import Wave
from pysar_core.model import items, stream_regions
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.stream_edits import replace_stream_data
from pysar_core.opening import opened
from pysar_core.playback.sources import stream_of
from pysar_core.versions import Version

from pysar.ui.common import UNREADABLE, UserError, expose_rpcs, is_int, rpc
from pysar.ui.history.edit_history import undo_point
from pysar.ui.sessions.edits import editing
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.sessions.wav_files import WavFile
from pysar.ui.sounds.audio_info import stream_audio
from pysar.ui.views.wave_files import wave_row
from pysar.ui.wording import edits as words
from pysar.ui.wording.edits import CHANGED, CHANGED_WHILE_ENCODING, CLOSED, READ_ONLY
from pysar.ui.wording.errors import failed

NATIVE_FAMILIES = (Family.NITRO, Family.NW4R, Family.CTR, Family.CAFE)


@dataclass(frozen=True)
class EncodingSource:
    """A snapshot of the audio to encode and the handle that receives it.

    Capture data while holding the session lock. Encoding can then run
    without the lock. Exactly one of sound or wave identifies the destination
    for the encoded result.
    """

    data: bytes
    kind: FileKind
    sound: StreamSound | None = None
    wave: Wave | None = None


def source_of(session: Session, source: Any) -> EncodingSource:
    """Resolve a sound or wave selection while the session lock is held.

    Pass a selection such as {"soundId": 12} or {"waveArchive": 0,
    "waveIndex": 3}. A wave sound resolves to its shared wave.
    """
    if not isinstance(source, dict):
        raise UserError(words.SOURCE_GONE)

    archive = session.archive
    if set(source) == {"soundId"} and is_int(source["soundId"]):
        sound = session.sound(source["soundId"])
        if isinstance(sound, StreamSound):
            data = bytes(sound.file.data)
            return EncodingSource(data, FileKind.STREAM, sound=sound)

        if isinstance(sound, WaveSound):
            wave = sound.wave
            data = bytes(wave.data)
            return EncodingSource(data, FileKind.WAVE, wave=wave)

    if set(source) == {"waveArchive", "waveIndex"}:
        index, wave_index = source["waveArchive"], source["waveIndex"]
        if is_int(index) and is_int(wave_index) and 0 <= index < len(archive.wave_archives):
            waves = archive.wave_archives[index].waves
            if 0 <= wave_index < len(waves):
                wave = waves[wave_index]
                data = bytes(wave.data)
                return EncodingSource(data, FileKind.WAVE, wave=wave)

    raise UserError(words.SOURCE_GONE)


def encoding_choices(session: Session, source: EncodingSource) -> list[dict[str, str]]:
    """List encodings supported by the selected container and game.

    Each choice has a value for encoding and a label for display. The current
    encoding is included when supported. Unsupported formats return no choices.
    """
    archive = session.archive
    found = opened(source.data)
    if isinstance(archive, WavFile) or found.kind is not source.kind:
        return []

    if isinstance(found.contents, (aac.AdtsFile, nxopus.OpusFile)):
        return []

    if archive.family is Family.ALTO and isinstance(found.contents, bwav.Bwav):
        model = archive.model
        codes = [bwav.FORMAT_ADPCM, bwav.FORMAT_PCM16]
        if layout_of(model) is not None:
            item = None
            if source.sound:
                item = source.sound.item
            codes = alto_editing.codecs_of(model, item)

        return [{"value": str(code), "label": alto_editing.CODEC_NAMES[code]} for code in codes]

    if archive.family not in NATIVE_FAMILIES:
        return []

    sound_type = WaveSound
    if source.sound:
        sound_type = StreamSound
    formats = archive.sample_formats(sound_type)
    if isinstance(found.contents, rstm.Rstm) and found.contents.version < Version(1, 0):
        formats = (SampleFormat.DSP_ADPCM,)

    return [{"value": each.value, "label": sample_format_name(each)} for each in formats]


def audio_facts(session: Session, source: EncodingSource, data: bytes) -> dict[str, Any]:
    """Read encoding and timing from audio bytes without playing the sound.

    codec is a display label such as "PCM16". loop is None or sample positions:
    [start, end] for waves and {"start": start, "end": end} for streams.
    """
    archive = session.archive
    if source.kind is FileKind.WAVE:
        facts = wave_row(archive.family, archive.platform, data, True)
        if facts.get("error"):
            raise UserError(words.SOURCE_GONE, facts["error"])

        return facts

    facts, error = stream_audio(archive.family, archive.platform, data, None)
    if facts is None:
        raise UserError(words.SOURCE_GONE, error)

    return facts


def encoded(source: EncodingSource, target: Target, value: str) -> bytes | alto_editing.Recording:
    """Encode the source audio using the selected format.

    Run without the session lock. Stream tracks and region timings are kept
    from the original file. BWAV sources return an Alto recording. Other
    sources return encoded file bytes.

    value is an encoding identifier returned by encoding_choices().
    """
    old = opened(source.data)
    audio = stream_of(old).audio
    if isinstance(old.contents, bwav.Bwav):
        return alto_editing.encode_recording(source.data, audio, codec=int(value))

    data = encode_file(audio, source.kind, target, sample_format=SampleFormat(value), version=old.contents.version)
    if isinstance(old.contents, rstm.Rstm):
        stream = rstm.read(data)
        stream.tracks = deepcopy(old.contents.tracks)
        return rstm.write(stream)

    if isinstance(old.contents, stm.Stream):
        stream = stm.read(data)
        stream.tracks = deepcopy(old.contents.tracks)
        data = stm.write(stream)
        data, _ = stream_regions.kept_regions(source.data, data, stream_regions.KeptRegions.SAME_TIMES)

    return data


class AudioEncoding:
    """Provide encoding choices and undoable encoding changes for audio files.

    Audio is encoded outside the session lock. A change is applied only if
    the archive revision still matches the revision selected by the page.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit

    def expose(self, window: Window) -> None:
        """Register the encoding picker's host calls."""
        expose_rpcs(self, window)

    @rpc("desktop.getAudioEncodings")
    def choices(self, session_id: str, source: Any) -> dict[str, Any]:
        """Return the file's current encoding and supported alternatives."""
        try:
            session = self._sessions.get(session_id)
            with session.lock:
                _check_editable(session)
                if session.archive.family not in NATIVE_FAMILIES and session.archive.family is not Family.ALTO:
                    return {"current": "", "choices": [], "editRevision": session.archive.history.revision}

                snapshot = source_of(session, source)
                choices = encoding_choices(session, snapshot)
                current = ""
                if choices:
                    current = audio_facts(session, snapshot, snapshot.data)["codec"]

                return {"current": current, "choices": choices, "editRevision": session.archive.history.revision}
        except (UserError, SessionError, *UNREADABLE) as error:
            return failed(error, words.FAILED)

    @rpc("desktop.changeAudioEncoding")
    def change(self, session_id: str, source: Any, value: Any, revision: Any) -> dict[str, Any]:
        """Re-encode the selected audio as one edit, refusing stale requests.

        Decode and encode without the session lock. Recheck the revision
        before applying bytes so edits made during encoding cannot be lost.
        """
        try:
            session = self._sessions.get(session_id)
            with session.lock:
                _check_editable(session)
                if not is_int(revision) or revision != session.archive.history.revision:
                    raise UserError(CHANGED)

                snapshot = source_of(session, source)
                choice = None
                for each in encoding_choices(session, snapshot):
                    if each["value"] == value:
                        choice = each
                        break

                if choice is None:
                    raise UserError(words.INVALID)

                before = audio_facts(session, snapshot, snapshot.data)
                if choice["label"] == before["codec"]:
                    return {"changed": False}

                target = session.archive.target

            result = encoded(snapshot, target, value)
            data = result
            if isinstance(result, alto_editing.Recording):
                data = result.data

            with session.lock:
                _check_editable(session)
                if revision != session.archive.history.revision:
                    raise UserError(CHANGED_WHILE_ENCODING)

                after = audio_facts(session, snapshot, data)
                with editing(session, words.HISTORY) as edit:
                    _apply(session, snapshot, result)
                answer = edit.page()
                answer["message"] = words.changed(choice["label"], before["loop"] != after["loop"])
                answer["undo"] = undo_point(session.archive.history)
        except (UserError, SessionError, *UNREADABLE) as error:
            return failed(error, words.FAILED)

        if edit.changed and self._on_edit is not None:
            self._on_edit()

        return answer


def _check_editable(session: Session) -> None:
    if session.closed:
        raise UserError(CLOSED)

    if capabilities_of(session.archive.model).read_only:
        raise UserError(READ_ONLY)


def _apply(session: Session, source: EncodingSource, result: bytes | alto_editing.Recording) -> None:
    """Store encoded audio while retaining sound settings and references.

    The caller must hold the session lock and have an active archive edit.
    """
    model = session.archive.model
    if source.wave is not None:
        assert isinstance(result, bytes)
        source.wave.replace(result)
        return

    assert source.sound is not None
    item = source.sound.item
    if isinstance(result, alto_editing.Recording):
        if layout_of(model) is not None:
            alto_editing.replace_recording(model, item, result)
        else:
            model.replace_file_data(item.file, result.data)
        return

    # Replacing stream bytes refreshes layout metadata and clears stale
    # prefetch data. Encoding alone must keep each sound's playback settings.
    users = [each for each in model.sounds if isinstance(each, items.StreamSound) and each.file is item.file]
    settings = [(each, each.tracks, each.track_flags, each.channel_count, each.player) for each in users]
    replace_stream_data(model, item, result)
    for each, tracks, flags, channels, player in settings:
        model.history.set(each, "tracks", tracks)
        model.history.set(each, "track_flags", flags)
        model.history.set(each, "channel_count", channels)
        model.history.set(each, "player", player)
