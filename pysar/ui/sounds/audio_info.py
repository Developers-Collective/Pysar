from collections.abc import Callable
from typing import Any

from pysar_core import Family, Platform
from pysar_core.codec import aac
from pysar_core.errors import FormatError
from pysar_core.formats import FileKind, nxopus
from pysar_core.formats.detection import detect
from pysar_core.formats.support import format_of
from pysar_core.handles import Sound
from pysar_core.model import sources
from pysar_core.platform import is_stream_compatible
from pysar_core.sounds import sound_formats

from pysar.ui.common import UNREADABLE
from pysar.ui.wording.errors import user_message, user_sentence

# Sample format codes match across Nintendo SDK platforms except on the DS,
# where code 2 is IMA-ADPCM.
CODECS = {0: "PCM8", 1: "PCM16", 2: "DSP-ADPCM", 3: "IMA-ADPCM"}
DS_CODECS = CODECS.copy()
DS_CODECS[2] = "IMA-ADPCM"

# Alto and JAudio headers use their own codec numbers.
FAMILY_CODECS = {
    Family.ALTO: {0: "PCM16", 1: "DSP-ADPCM", 2: "Opus"},
    Family.JAUDIO2: {0: "AFC ADPCM4", 1: "PCM16"},
    Family.JAUDIO1: {2: "PCM16", 3: "PCM8", 4: "AFC ADPCM4", 5: "AFC ADPCM4X"},
}
CODEC_FIELDS = ("format", "encode_method", "encoding", "audio_format", "codec")

# Parsed audio metadata and an optional user-facing error. Failed reads return
# None in place of the metadata.
AudioResult = tuple[dict[str, Any] | None, str | None]


def aac_audio(sound: Sound[Any], data: bytes, tracks: list[Any] | None) -> AudioResult:
    """Read AudioInfo for an AAC stream sound from its ADTS file and archive."""
    return _timed_by_archive(sound, "AAC", lambda: aac.info(data).channel_count, tracks)


def opus_audio(sound: Sound[Any], data: bytes, tracks: list[Any] | None) -> AudioResult:
    """Read AudioInfo for a Switch Nintendo Opus stream sound."""
    return _timed_by_archive(sound, "Opus", lambda: nxopus.read_header(data).channels, tracks)


def _timed_by_archive(
    sound: Sound[Any],
    codec: str,
    channel_count: Callable[[], int],
    tracks: list[Any] | None,
) -> AudioResult:
    """Read stream metadata with the archive's playback timing settings."""
    model, where = sound.archive.model, sound.archive.external_files
    try:
        channels = channel_count()
        timing = sources.stream_timing(model, sound.item, where)
        own = tracks
        if own is None:
            own = sources.stream_tracks(model, sound.item, where)
    except UNREADABLE as error:
        return None, user_sentence(error)

    audio = _timing_facts(timing, channels)
    audio["codec"] = codec
    audio["tracks"] = _track_rows(own)
    audio["tracksFrom"] = "stream" if tracks is None else "archive"

    return audio, None


def stream_audio(family: Family, platform: Platform, data: bytes, tracks: list[Any] | None) -> AudioResult:
    """Read AudioInfo from a console stream header without decoding PCM.

    Reject data incompatible with family and platform. Pass tracks when the
    archive stores its own track table, or None to read the header's tracks.
    """
    try:
        detected = detect(data)
    except FormatError:
        detected = None

    if detected is None or detected.kind is not FileKind.STREAM:
        return None, "The file isn't a stream."

    # JAudio streams omit their platform, and JAudio1 games also play JAudio2
    # (.ast) streams. Read them with the format family pysar_core uses.
    found = (detected.family, detected.platform)
    if not is_stream_compatible(*found, target_family=family, target_platform=platform):
        if detected.family is not family:
            return None, f"It's a {detected.family.display_name} stream, not a {family.display_name} one."

        return None, f"It's a {detected.platform.value} stream, not a {platform.value} one."

    try:
        formats = sound_formats(*found)
        format = format_of(*found, FileKind.STREAM)
        contents = format.read(data)
        layout = formats.stream_layout(data)

        # JAudio streams store codec info directly on the header.
        if detected.family is Family.ALTO:
            info = contents.channels[0]
        else:
            info = getattr(contents, "info", None) or contents.header

        timing = formats.stream_timing(contents)
        audio = _audio(platform, info, timing, layout.channel_count, detected.family)
        own = tracks
        if own is None:
            own = formats.stream_tracks(contents)
    except UNREADABLE as error:
        return None, f"The stream can't be read: {user_message(error)}."

    audio["version"] = str(detected.version)
    audio["tracks"] = _track_rows(own)
    audio["tracksFrom"] = "stream" if tracks is None else "archive"

    return audio, None


def wave_audio(platform: Platform, data: bytes) -> AudioResult:
    """Read AudioInfo from a wave header without decoding PCM."""
    try:
        detected = detect(data)
        format = format_of(detected.family, detected.platform, FileKind.WAVE)
        contents = format.read(data)
        formats = sound_formats(detected.family, detected.platform)
        timing = formats.wave_timing(contents)
    except UNREADABLE as error:
        return None, f"The wave can't be read: {user_message(error)}."

    channels = getattr(contents.info, "channels", None)
    channel_count = 1
    if isinstance(channels, list):
        channel_count = len(channels)

    audio = _audio(platform, contents.info, timing, channel_count)
    audio["version"] = str(detected.version)

    return audio, None


def _audio(
    platform: Platform,
    info: Any,
    timing: Any,
    channels: int,
    family: Family | None = None,
) -> dict[str, Any]:
    """Build AudioInfo from a parsed header and timing."""
    # Each format family names the codec field differently.
    code = None
    for field in CODEC_FIELDS:
        if hasattr(info, field):
            code = getattr(info, field)
            break

    if family in FAMILY_CODECS:
        codecs = FAMILY_CODECS[family]
    elif platform is Platform.DS:
        codecs = DS_CODECS
    else:
        codecs = CODECS

    audio = _timing_facts(timing, channels)
    audio["codec"] = codecs.get(code, f"Format {code}")

    return audio


def _timing_facts(timing: Any, channels: int) -> dict[str, Any]:
    rate, count = timing.sample_rate, timing.sample_count
    loop = None
    if timing.loop is not None:
        loop = {"start": timing.loop[0], "end": timing.loop[1]}

    duration = count / rate if rate > 0 else 0

    return {
        "sampleRate": rate,
        "channels": channels,
        "samples": count,
        "duration": duration,
        "loop": loop,
    }


def _track_rows(tracks: list[Any]) -> list[dict[str, Any]]:
    rows = []
    for track in tracks:
        channels = list(track.channels)
        rows.append({"channels": channels, "volume": track.volume, "pan": track.pan})

    return rows
