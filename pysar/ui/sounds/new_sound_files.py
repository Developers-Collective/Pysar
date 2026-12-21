from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from gui_lib import FileType
from pysar_core import PysarCoreError
from pysar_core.codec.audio import Audio
from pysar_core.errors import MmlError
from pysar_core.exporting.files import AAC_EXTENSION
from pysar_core.formats import FileKind
from pysar_core.formats.detection import detect
from pysar_core.formats.smf import read_midi
from pysar_core.handles import Archive, file_archive
from pysar_core.importing import WAVE_EXTENSIONS, read_audio_file
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.sequence_files import mml_sequence
from pysar_core.sounds import sound_formats

from pysar.ui.common import UNREADABLE
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.edits import Refused
from pysar.ui.sounds.loop_edits import loop_edit
from pysar.ui.sounds.new_sound_checks import (
    MML_EXTENSION,
    SEQUENCE_EXTENSIONS,
    STREAM_EXTENSIONS,
    WAVE_SOUND_CHANNELS,
    fits,
    sound_extensions,
)
from pysar.ui.sounds.source_files import source_extension
from pysar.ui.wording.errors import clause, details, mml_mistake

# The kind of a MIDI note-on event.
NOTE_ON = 0x90


@dataclass(frozen=True)
class Source:
    """The contents and metadata of a file selected for sound creation.

    The form determines how value is interpreted. Audio holds decoded samples
    that are encoded when added. MIDI contains bytes and MML contains source
    text. Native stream and sequence forms retain their original file bytes.

    facts contains the metadata displayed by the New sound sheet.
    """

    file: Path
    form: str
    value: Any
    facts: dict[str, Any] = field(default_factory=dict)


def _channel_problem(archive: Archive, kind: str, channels: Any, file_name: str) -> str | None:
    """Return an error when this sound kind cannot play the channel count."""
    if kind == "sequence" or not isinstance(channels, int):
        return None

    if kind == "wave":
        if channels <= WAVE_SOUND_CHANNELS:
            return None

        most = WAVE_SOUND_CHANNELS
        return f"{file_name} has {channels} channels, but a wave sound plays at most {most}. Add it as a stream."

    most = capabilities_of(archive.model).stream_channels
    if channels <= most:
        return None

    platform = platform_name(archive)
    if platform:
        takes = f"{platform} streams take"
    else:
        takes = "A WAV file opened here takes"

    return f"{file_name} has {channels} channels. {takes} at most {most}."


def picker_type(archive: Archive, kind: str) -> FileType:
    """Return the file picker's filter for creating this kind of sound.

    Call with the session lock held.
    """
    extensions = tuple(extension[1:] for extension in sound_extensions(archive) if fits(extension, kind))
    label = "Sequence files" if kind == "sequence" else "Audio files"
    return FileType(label, extensions)


def read_source(kind: str, file: Path) -> Source:
    """Read a sound source and select its decoder by the file contents.

    Headers take precedence over extensions. Unrecognized files are tried
    as audio, or as MIDI for a sequence. MML and headerless sequences still
    use their extensions. Native format compatibility is checked separately.

    Raises:
        Refused: If the file cannot be read or decoded for this sound kind.
    """
    extension = source_extension(file)
    if kind == "sequence":
        if extension == MML_EXTENSION:
            return Source(file, "mml", _text(file))

        if extension in SEQUENCE_EXTENSIONS:
            return Source(file, "sequence", _data(file))

        data, played = _midi(file)
        return Source(file, "midi", data, {"tracks": played})

    if extension in STREAM_EXTENSIONS or extension == AAC_EXTENSION:
        if kind != "stream":
            raise Refused(f"{file.name} is a stream file. Add it as a music track.")

        return Source(file, "stream", _data(file))

    audio = _audio(file)
    return _audio_source(file, audio)


def _audio_source(file: Path, audio: Audio) -> Source:
    rate, count = audio.sample_rate, audio.sample_count

    # Keep the whole range in the form when the source has no loop.
    start, end = audio.loop or (0, count)
    duration = count / rate if rate else 0
    looping = audio.loop is not None
    facts = {
        "channels": audio.channel_count,
        "sampleRate": rate,
        "duration": duration,
        "loop": looping,
        "loopEdit": loop_edit(audio, looping, start, end),
    }
    return Source(file, "audio", audio, facts)


def fitting(archive: Archive, source: Source) -> Source:
    """Decode a source stream when its format requires conversion.

    The decoded audio is encoded for the archive when the sound is added.
    Call with the session lock held.

    Convert streams from other consoles and AAC sources. Leave unreadable
    sources unchanged for validation to report the failure.
    """
    if source.form != "stream":
        return source

    try:
        opened = file_archive(source.file, data=source.value)
        foreign = opened.extension == AAC_EXTENSION or (opened.family, opened.platform) != (
            archive.family,
            archive.platform,
        )
        if foreign:
            audio = opened.audio()
            return _audio_source(source.file, audio)

        return source
    except UNREADABLE:
        return source


def source_problem(archive: Archive, kind: str, source: Source) -> str | None:
    """Validate a source for the requested sound kind and archive platform.

    Return an error message if the source cannot be added, otherwise None.
    Populate native stream metadata after validating the format. Call with
    the session lock held.
    """
    name = source.file.name
    if source.form == "mml":
        try:
            mml_sequence(archive.model, source.value)
        except MmlError as error:
            return f"{name} has mistakes. {mml_mistake(error.mistakes)}"
        except (PysarCoreError, ValueError) as error:
            return f"{name} can't be added: {clause(error)}."

        return None

    if source.form in ("stream", "sequence"):
        wanted = FileKind.STREAM if source.form == "stream" else FileKind.SEQUENCE
        try:
            detected = detect(source.value)
        except UNREADABLE:
            detected = None
        if detected is None or detected.kind is not wanted:
            return f"{name} isn't a {source.form} file Pysar can read."

        if (detected.family, detected.platform) != (archive.family, archive.platform):
            made = detected.platform.value
            return f"{name} is a {made} {source.form} file. {platform_name(archive)} games can't play it."

    if source.form == "stream":
        try:
            formats = sound_formats(archive.family, archive.platform)
            channels = formats.stream_layout(source.value).channel_count
            timing = formats.stream_summary(source.value).timing
        except UNREADABLE:
            return f"{name} isn't a stream file Pysar can read."

        rate = timing.sample_rate
        duration = timing.sample_count / rate if rate else 0
        source.facts.update(
            channels=channels,
            sampleRate=rate,
            duration=duration,
            loop=timing.loop is not None,
        )
    return _channel_problem(archive, kind, source.facts.get("channels"), name)


def _data(file: Path) -> bytes:
    if file.is_dir():
        raise Refused(f"{file.name} is a folder.")

    try:
        return file.read_bytes()
    except OSError as error:
        raise Refused(f"{file.name} can't be read: {clause(error)}.", details(error)) from error


def _text(file: Path) -> str:
    try:
        return _data(file).decode("utf-8")
    except UnicodeDecodeError as error:
        raise Refused(f"{file.name} isn't UTF-8 text.") from error


def _audio(file: Path) -> Audio:
    """Read an audio file, like a WAV file or a wave file of any platform.

    The file's content tells which one it is.
    """
    data = _data(file)
    try:
        return read_audio_file(data).audio
    except (PysarCoreError, ValueError, IndexError) as error:
        what = "a wave" if file.suffix.lower() in WAVE_EXTENSIONS else "an audio"
        raise Refused(f"{file.name} isn't {what} file Pysar can read.") from error


def _midi(file: Path) -> tuple[bytes, int]:
    """Read a MIDI file and count its tracks with notes.

    Raises:
        Refused: If it can't be read or has no notes.
    """
    data = _data(file)
    try:
        midi = read_midi(data)
    except (PysarCoreError, ValueError, IndexError) as error:
        raise Refused(f"{file.name} isn't a MIDI file Pysar can read.") from error

    played = 0
    for track in midi.tracks:
        for event in track:
            if event.is_channel_message and event.kind == NOTE_ON and len(event.data) > 2 and event.data[2]:
                played += 1
                break

    if not played:
        raise Refused(f"{file.name} has no tracks with notes.")

    return data, played
