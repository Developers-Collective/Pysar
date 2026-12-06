from collections.abc import Sequence
from dataclasses import dataclass, replace
from typing import Any

from pysar_core import Family, FileArchive, Platform, PysarCoreError
from pysar_core.exporting.files import AAC_EXTENSION, OPUS_EXTENSION
from pysar_core.formats import FileKind
from pysar_core.formats.detection import detect
from pysar_core.handles import SequenceSound, Sound, StreamSound, WaveSound
from pysar_core.model.items import StreamFileType

from pysar.ui.playback.preview_selection import multi_layers, sequence_tracks
from pysar.ui.sessions.wav_files import WavFile
from pysar.ui.sounds import sound_facts


@dataclass(frozen=True)
class ExportFormat:
    """An available export format and the options supported by that format."""

    value: str
    label: str
    extension: str

    # Rendering options apply only when audio is generated.
    renders: bool = False

    # Each track can be exported to a separate file.
    splits: bool = False

    # Disambiguate consoles that share an extension. Otherwise None.
    platform: Platform | None = None

    def page(self) -> dict[str, Any]:
        return {
            "value": self.value,
            "label": self.label,
            "extension": self.extension,
            "renders": self.renders,
            "splits": self.splits,
        }


WAV = ExportFormat("wav", "WAV", ".wav", renders=True, splits=True)
MIDI = ExportFormat("midi", "MIDI", ".mid")
MML = ExportFormat("mml", "MML", ".mml")
OPUS = ExportFormat("opus", "Opus BWAV", ".bwav", renders=True)

# Native compressed audio is copied in the game's original format.
AAC = ExportFormat("native", "AAC", AAC_EXTENSION)
NX_OPUS = ExportFormat("native", "Opus", OPUS_EXTENSION)

# Prefix for conversion choices offered for single sound files.
CONVERT = "convert"

# Wii U and Switch files share extensions but use different byte orders.
SHARED_EXTENSIONS = {
    (".bfstm", "Wii U"): Platform.WII_U,
    (".bfstm", "Switch"): Platform.SWITCH,
    (".bfwav", "Wii U"): Platform.WII_U,
    (".bfwav", "Switch"): Platform.SWITCH,
}
CONVERSIONS = {
    FileKind.STREAM: (
        (".strm", "DS"),
        (".brstm", "Wii"),
        (".bcstm", "3DS"),
        (".bfstm", "Wii U"),
        (".bfstm", "Switch"),
        (".bwav", "Switch and Switch 2"),
    ),
    FileKind.WAVE: (
        (".swav", "DS"),
        (".brwav", "Wii"),
        (".bcwav", "3DS"),
        (".bfwav", "Wii U"),
        (".bfwav", "Switch"),
        (".bwav", "Switch and Switch 2"),
    ),
}


@dataclass(frozen=True)
class Entry:
    """A sound selected for export and its chosen destination format.

    The format is None until a format is selected or when the requested
    format is unavailable for this sound.
    """

    sound_id: int
    name: str
    sound: Any
    format: ExportFormat | None


# A track number for pysar_core's tracks= argument and its display label.
Track = tuple[int, str]


def formats_of(sound: Sound[Any]) -> list[ExportFormat]:
    """List the formats a sound exports to, the default first.

    Call with the session's lock held.

    Single stream and wave files also offer console format conversions.
    """
    family = sound.archive.family
    if isinstance(sound, StreamSound):
        if sound.item.file_type is StreamFileType.AAC:
            return [WAV, AAC, *_conversions(sound)]

        if sound.item.file_type is StreamFileType.OPUS:
            return [WAV, NX_OPUS, *_conversions(sound)]

        if isinstance(sound.archive, WavFile):
            # WAV is its own format. Every console's stream format is a
            # conversion.
            return [WAV, *_conversions(sound)]

        found = [WAV, *_native(FileKind.STREAM, family)]
        if family is Family.ALTO:
            found.append(OPUS)
        else:
            found.extend(_conversions(sound))

        return found

    if isinstance(sound, WaveSound):
        return [WAV, *_native(FileKind.WAVE, family), *_conversions(sound)]

    if isinstance(sound, SequenceSound):
        # Only sequence files that stand on their own export as they are.
        # JAudio's raw sequence code doesn't.
        found = [WAV, MIDI, MML]
        if _is_sequence_file(sound):
            found.extend(_native(FileKind.SEQUENCE, family))

        return found

    return []


def _conversions(sound: Sound[Any]) -> list[ExportFormat]:
    """List alternative console formats for a standalone sound file.

    Only standalone stream and wave files offer conversions. Sounds within
    an archive return an empty list.
    """
    archive = sound.archive
    if not isinstance(archive, FileArchive) or archive.kind not in CONVERSIONS:
        return []

    own = archive.extension
    found = []
    for extension, console in CONVERSIONS[archive.kind]:
        platform = SHARED_EXTENSIONS.get((extension, console))
        if extension == own and (platform is None or platform is archive.platform):
            continue

        value = f"{CONVERT}{extension}"
        if platform is not None:
            value += f"-{platform.name.lower()}"

        label = f"{extension[1:].upper()} for {console}"
        found.append(ExportFormat(value, label, extension, platform=platform))

    return found


def _native(kind: FileKind, family: Family) -> list[ExportFormat]:
    try:
        extension = kind.extension(family)
    except ValueError:
        return []

    return [ExportFormat("native", extension[1:].upper(), extension)]


def _is_sequence_file(sound: SequenceSound) -> bool:
    file = sound.item.file
    if file is None or file.is_external:
        return False

    try:
        return detect(file.data).kind is FileKind.SEQUENCE
    except PysarCoreError:
        return False


def examine_tracks(entry: Entry) -> list[Track] | sound_facts.HeaderJob:
    """Return exportable tracks or a deferred request to read their header.

    Call with the session's lock held.

    An unloaded external stream may return a request to read its header.
    Resolve it after releasing the lock. Wave sounds and a multi BGM's stream
    layers aren't offered as separate tracks.
    """
    sound = entry.sound
    if isinstance(sound, SequenceSound):
        numbers = sequence_tracks(sound, None)
        if len(numbers) > 1 and multi_layers(sound) is not None:
            return []

        return [(number, f"Track {number}") for number in numbers]

    if not isinstance(sound, StreamSound):
        return []

    facts = sound_facts.examine(entry.sound_id, sound)
    if isinstance(facts, sound_facts.HeaderJob):
        return facts

    return _stream_tracks(facts.tracks)


def tracks_of(examined: list[Track] | sound_facts.HeaderJob) -> list[Track]:
    """Resolve deferred stream tracks without holding the session's lock."""
    if isinstance(examined, sound_facts.HeaderJob):
        facts = sound_facts.run(examined)
        return _stream_tracks(facts.tracks)

    return examined


def _stream_tracks(count: int) -> list[Track]:
    return [(number, f"Track {number + 1}") for number in range(count)]


def shared_formats(entries: Sequence[Entry]) -> list[ExportFormat]:
    """Return export formats supported by every selected sound.

    Pass at least one entry and hold the session's lock. Formats keep the
    first sound's order.

    A shared format can use different extensions per sound. For example,
    original AAC files stay .aac while original Wii streams stay .brstm.
    Formats with differing labels are offered as "Original files".
    """
    first, *rest = [formats_of(entry.sound) for entry in entries]
    others = []
    for formats in rest:
        by_value = {}
        for format in formats:
            by_value.setdefault(format.value, format)
        others.append(by_value)

    shared = []
    for each in first:
        found = [formats.get(each.value) for formats in others]
        if any(other is None for other in found):
            continue

        if any(other.label != each.label for other in found):
            each = replace(each, label="Original files")
        shared.append(each)

    return shared
