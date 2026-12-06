from collections.abc import Callable
from pathlib import Path
from typing import Any

from gui_lib import FileType
from pysar_core import Family, SequenceSound, StreamSound, WaveSound
from pysar_core.codec.audio import Audio
from pysar_core.errors import FormatError
from pysar_core.formats import FileKind, bwav, riff
from pysar_core.formats.detection import detect
from pysar_core.game_audio.alto import editing as alto_editing
from pysar_core.importing import AUDIO_EXTENSIONS, read_audio_file
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.items import StreamFileType
from pysar_core.model.sequence_files import mml_mistakes
from pysar_core.platform import is_file_compatible, is_stream_compatible
from pysar_core.sounds import alto, sound_formats

from pysar.ui.common import DECODED_EXTENSIONS, UNREADABLE
from pysar.ui.sessions.sessions import Session
from pysar.ui.sounds.audio_info import opus_audio, stream_audio, wave_audio
from pysar.ui.sounds.new_sound_checks import WAVE_SOUND_CHANNELS
from pysar.ui.wording.errors import mml_mistake, unreadable

MIDI_EXTENSIONS = (".mid", ".midi")
MML_EXTENSION = ".mml"


class Replacement:
    """The contents and validation result of a replacement file.

    A blocked replacement contains the reason it cannot be applied. Otherwise
    native files retain their encoded bytes and other audio is decoded for
    conversion. facts contains the metadata displayed by the replace sheet.
    """

    def __init__(
        self,
        path: Path,
        format: str,
        blocked: str | None = None,
        *,
        data: bytes | None = None,
        audio: Audio | None = None,
        facts: dict[str, Any] | None = None,
        native: bool = False,
    ) -> None:
        self.path = path
        self.format = format
        self.blocked = blocked
        self.data = data
        self.audio = audio
        self.facts = facts
        self.native = native


def file_types(sound: Any) -> list[FileType]:
    """Return the file types the picker offers for a sound.

    Offer audio and native formats for streams and waves. Sequence sounds
    accept MIDI, MML and the archive's native sequence format.
    """
    family = sound.archive.family
    if isinstance(sound, SequenceSound):
        sequences = tuple(each.lstrip(".") for each in _sequence_extensions(family))
        return [FileType("MIDI, MML or sequence files", sequences)]

    if isinstance(sound, WaveSound):
        native = _native(family, FileKind.WAVE)
    else:
        native = _stream_extensions(family)

    taken = tuple(dict.fromkeys(each.lstrip(".") for each in (*AUDIO_EXTENSIONS, *native)))
    return [FileType("Audio files", taken)]


def _native(family: Family, kind: FileKind) -> tuple[str, ...]:
    try:
        return (kind.extension(family),)
    except ValueError:
        return ()


def _stream_extensions(family: Family) -> tuple[str, ...]:
    native = _native(family, FileKind.STREAM)

    # JAudio1 games also play JAudio2 streams.
    if family is Family.JAUDIO1:
        return (*native, ".ast")

    return native


def _sequence_extensions(family: Family) -> tuple[str, ...]:
    return (*MIDI_EXTENSIONS, MML_EXTENSION, *_native(family, FileKind.SEQUENCE))


def _takes(sound: Any) -> str:
    """Name what a sound takes, like "audio or BRSTM files"."""
    family = sound.archive.family
    if isinstance(sound, SequenceSound):
        native = _native(family, FileKind.SEQUENCE)
        if native:
            return f"MIDI, MML or {native[0][1:].upper()} files"

        return "MIDI or MML files"

    kind = FileKind.WAVE if isinstance(sound, WaveSound) else FileKind.STREAM
    native = _native(family, kind)
    if native:
        return f"audio or {native[0][1:].upper()} files"

    return "audio files"


def read_ahead(path: Path) -> Replacement | None:
    """Read and decode an audio file before the session lock is taken.

    Return None for other formats and missing files. Native wave files are
    read under the lock because a wave sound may use their bytes unchanged.
    """
    if path.suffix.lower() not in DECODED_EXTENSIONS or not path.is_file():
        return None

    return _audio_file(path)


def read_replacement(session: Session, sound: Any, path: Path, wav: Replacement | None = None) -> Replacement:
    """Read and validate a replacement file for the given sound.

    Call with the session lock held.

    Args:
        wav: Audio already decoded by read_ahead() outside the lock. If omitted,
            decode the file during this call.
    """
    extension = path.suffix.lower()
    label = extension[1:].upper() or "file"
    if not path.is_file():
        return Replacement(path, label, f"{path.name} isn't there anymore.")

    if isinstance(sound, SequenceSound):
        return _sequence_replacement(session, sound, path, extension)

    family = sound.archive.family
    if isinstance(sound, WaveSound):
        if extension in _native(family, FileKind.WAVE):
            replacement = _native_wave(sound, path)
            return _limited(sound, replacement)
    elif extension in _stream_extensions(family):
        replacement = _native_stream(sound, path)
        return _limited(sound, replacement)

    if extension in AUDIO_EXTENSIONS:
        replacement = wav or _audio_file(path)
        return _limited(sound, replacement)

    kind = "Switch recordings" if family is Family.ALTO else "Stream sounds"
    if isinstance(sound, WaveSound):
        kind = "Wave sounds"
    return Replacement(path, label, f"{path.name} is a {_format_name(extension)}. {kind} take {_takes(sound)}.")


def _limited(sound: Any, replacement: Replacement) -> Replacement:
    """Set blocked on a replacement whose channel count the sound cannot play.

    Return the same replacement with the validation result attached.
    """
    channels = (replacement.facts or {}).get("channels")
    if replacement.blocked is not None or channels is None:
        return replacement

    name = replacement.path.name
    if isinstance(sound, WaveSound):
        most = WAVE_SOUND_CHANNELS
        if channels > most:
            replacement.blocked = (
                f"{name} has {channels} channels, but a wave sound plays at most {most}. Make the sound a stream first."
            )

        return replacement

    most = capabilities_of(sound.archive.model).stream_channels
    if channels > most:
        replacement.blocked = (
            f"{name} has {channels} channels. {sound.archive.platform.value} streams play at most {most}."
        )

    return replacement


def _format_name(extension: str) -> str:
    """Name a file by its extension in a sentence, like "MIDI file"."""
    if extension in MIDI_EXTENSIONS:
        return "MIDI file"

    if extension:
        return f"{extension[1:].upper()} file"

    return "file without an extension"


def _audio_file(path: Path) -> Replacement:
    """Read and decode audio, or return a blocked replacement if reading fails.

    The file's contents determine its format. A .wav file must have a WAVE
    header.
    """
    label = path.suffix[1:].upper() or "file"
    try:
        data = path.read_bytes()
    except OSError as error:
        return Replacement(path, label, unreadable(error, path.name))

    if path.suffix.lower() == ".wav" and riff.form_type(data) != b"WAVE":
        return Replacement(path, label, f"{path.name} has no WAVE header.")

    try:
        audio = read_audio_file(data).audio
        audio.check()
    except UNREADABLE as error:
        return Replacement(path, label, unreadable(error, path.name, f"a {label} file"))

    facts = _facts(path.name, label, None, audio.channel_count, audio.sample_rate, audio.sample_count, audio.loop)
    return Replacement(path, label, data=data, audio=audio, facts=facts)


def _native_stream(sound: StreamSound, path: Path) -> Replacement:
    archive = sound.archive
    label = path.suffix[1:].upper()
    data = path.read_bytes()
    if archive.family is Family.ALTO:
        try:
            audio = alto.stream_of(bwav.read(data)).audio
        except UNREADABLE as error:
            return Replacement(path, label, unreadable(error, path.name, "a BWAV file"))

        facts = _facts(path.name, label, None, audio.channel_count, audio.sample_rate, audio.sample_count, audio.loop)
        return Replacement(path, label, data=data, audio=audio, facts=facts)

    blocked = _foreign(data, path, FileKind.STREAM, archive.family, archive.platform, is_stream_compatible)
    if blocked:
        return Replacement(path, label, blocked)

    info, error = stream_audio(archive.family, archive.platform, data, None)
    if info is None:
        return Replacement(path, label, f"{path.name} can't be read. {error}")

    facts = _page_facts(path.name, label, info)
    facts["regions"] = _regions(archive, data)
    return Replacement(path, label, data=data, facts=facts, native=True)


def _native_wave(sound: WaveSound, path: Path) -> Replacement:
    archive = sound.archive
    label = path.suffix[1:].upper()
    data = path.read_bytes()
    blocked = _foreign(data, path, FileKind.WAVE, archive.family, archive.platform, is_file_compatible)
    if blocked:
        return Replacement(path, label, blocked)

    info, error = wave_audio(archive.platform, data)
    if info is None:
        return Replacement(path, label, f"{path.name} can't be read. {error}")

    facts = _page_facts(path.name, label, info)
    return Replacement(path, label, data=data, facts=facts, native=True)


def _foreign(
    data: bytes, path: Path, kind: FileKind, family: Family, platform: Any, compatible: Callable[..., bool]
) -> str | None:
    """Say why a native file doesn't fit the archive, or None if it does."""
    try:
        detected = detect(data)
    except FormatError:
        detected = None
    expected = kind.extension(family)[1:].upper()
    if detected is None or detected.kind is not kind:
        return f"{path.name} isn't a {expected} file."

    if not compatible(detected.family, detected.platform, target_family=family, target_platform=platform):
        return f"{path.name} is a {detected.platform.value} file. This archive takes {expected} files."

    return None


def _sequence_replacement(session: Session, sound: SequenceSound, path: Path, extension: str) -> Replacement:
    model = session.archive.model
    family = model.family
    if extension in MIDI_EXTENSIONS:
        data = path.read_bytes()
        if data[:4] != b"MThd":
            return Replacement(path, "MIDI", f"{path.name} has no MIDI header.")

        tracks = None
        if len(data) >= 12:
            tracks = int.from_bytes(data[10:12], "big")

        facts = _sequence_facts(path.name, "MIDI", len(data), tracks)
        return Replacement(path, "MIDI", data=data, facts=facts)

    if extension == MML_EXTENSION:
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as error:
            return Replacement(path, "MML", unreadable(error, path.name, "a text file"))

        mistakes = mml_mistakes(model, text)
        if mistakes:
            return Replacement(path, "MML", f"{path.name} has mistakes. {mml_mistake(mistakes)}")

        data = text.encode()
        facts = _sequence_facts(path.name, "MML", len(data), None)
        return Replacement(path, "MML", data=data, facts=facts)

    native = _native(family, FileKind.SEQUENCE)
    if extension in native:
        label = extension[1:].upper()
        data = path.read_bytes()

        # JAudio sequences are raw code without a header to check.
        if family.letter is not None:
            blocked = _foreign(data, path, FileKind.SEQUENCE, family, model.platform, is_file_compatible)
            if blocked:
                return Replacement(path, label, blocked)

        facts = _sequence_facts(path.name, label, len(data), None)
        return Replacement(path, label, data=data, facts=facts, native=True)

    return Replacement(
        path,
        extension[1:].upper() or "file",
        f"{path.name} is a {_format_name(extension)}. Sequence sounds take {_takes(sound)}.",
    )


def current_facts(sound: Any) -> dict[str, Any] | None:
    """Return metadata for the sound's current audio or sequence file.

    Return None if the sound has no file. An unreadable file still returns
    its name and format with unknown audio fields. Call with the session
    lock held.
    """
    archive = sound.archive
    item = sound.item
    file = item.file
    if file is None:
        return None

    if isinstance(sound, SequenceSound):
        label = FileKind.SEQUENCE.extension(archive.family)[1:].upper()
        return _sequence_facts("In the archive", label, file.size, None)

    kind = FileKind.WAVE if isinstance(sound, WaveSound) else FileKind.STREAM
    extensions = _native(archive.family, kind)
    label = None
    if extensions:
        label = extensions[0][1:].upper()

    stored = file.external_path
    regions = 0
    shown = "In the archive"
    if stored:
        shown = stored.replace("\\", "/").rsplit("/", 1)[-1]

    try:
        if isinstance(sound, WaveSound):
            info, _ = wave_audio(archive.platform, sound.wave.data)
        elif archive.family is Family.ALTO:
            recording = alto_editing.recording_data(archive.model, item)
            info, _ = stream_audio(Family.ALTO, archive.platform, recording, None)
        elif file.is_external and file.is_empty and archive.external_files.find(stored) is None:
            info = None
        elif item.file_type is StreamFileType.OPUS:
            info, _ = opus_audio(sound, sound.file.data, None)
        elif item.file_type is not StreamFileType.STREAM:
            info = None
        else:
            data = sound.file.data
            info, _ = stream_audio(archive.family, archive.platform, data, None)
            regions = _regions(archive, data)
    except UNREADABLE:
        info = None
    if info is None:
        facts = _facts(shown, label, None, None, None, None, None)
        facts["missing"] = stored is not None
        return facts

    facts = _page_facts(shown, label, info)
    facts.update(missing=False, regions=regions)
    return facts


def _facts(
    file: str,
    format: str | None,
    codec: str | None,
    channels: int | None,
    rate: int | None,
    samples: int | None,
    loop: tuple[int, int] | None,
) -> dict[str, Any]:
    seconds = None
    if samples is not None and rate:
        seconds = samples / rate

    loop_info = None
    if loop is not None and rate:
        loop_info = {"start": loop[0] / rate, "end": loop[1] / rate, "startSample": loop[0]}

    return {
        "file": file,
        "format": format,
        "codec": codec,
        "channels": channels,
        "sampleRate": rate,
        "seconds": seconds,
        "loop": loop_info,
        "size": None,
        "tracks": None,
    }


def _page_facts(file: str, format: str | None, info: dict[str, Any]) -> dict[str, Any]:
    """Convert audio metadata to the replacement sheet's file facts."""
    loop_info = info["loop"]
    loop = None
    if loop_info is not None:
        loop = loop_info["start"], loop_info["end"]

    return _facts(
        file,
        format,
        info["codec"],
        info["channels"],
        info["sampleRate"],
        info["samples"],
        loop,
    )


def _sequence_facts(file: str, format: str, size: int, tracks: int | None) -> dict[str, Any]:
    facts = _facts(file, format, None, None, None, None, None)
    facts.update(size=size, tracks=tracks)
    return facts


def _regions(archive: Any, data: bytes) -> int:
    """Count the regions of a stream file.

    Formats without regions and files that can't be read count 0.
    """
    try:
        return sound_formats(archive.family, archive.platform).stream_summary(data).region_count
    except UNREADABLE:
        return 0
