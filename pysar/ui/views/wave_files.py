import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, FileType, Window
from pysar_core import Family, Platform, PysarCoreError
from pysar_core.codec.audio import Audio
from pysar_core.convert.encoding import Loop, SampleFormat, sample_formats
from pysar_core.errors import FormatError
from pysar_core.formats import FileKind
from pysar_core.formats.detection import detect
from pysar_core.importing import read_audio_file
from pysar_core.model import wave_contents
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.stored_waves import WaveHeader, wave_audio, wave_header

from pysar.ui.common import AUDIO_FILES, UNREADABLE
from pysar.ui.sessions.sessions import Session
from pysar.ui.sounds.audio_info import CODECS, DS_CODECS
from pysar.ui.wording.errors import failed, user_message

# Listed first in the export and replace dialogs.
WAV_FILES = FileType("WAV audio", ("wav",))

# Exclude characters forbidden in filenames on supported systems.
UNSAFE_NAME = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')

# Sample format codes in JAudio wave systems, the same in JAudio1 and JAudio2.
JAUDIO_WAVE_CODECS = {0: "AFC ADPCM4", 1: "AFC ADPCM2", 2: "PCM8", 3: "PCM16"}
JAUDIO_FAMILIES = (Family.JAUDIO1, Family.JAUDIO2)


def ask_export_path(
    window: Window,
    folder: Path,
    page: dict[str, Any],
    archive_index: int,
    wave_index: int,
) -> Path | None:
    """Ask where to export a wave, as WAV or as the platform's wave file.

    The dialog opens in folder and suggests a name like BANK_SE_3.wav. A name
    the user types without .wav or the platform's extension gets .wav. The
    result is None if the user cancels.

    Args:
        page: The archive's WaveList.
    """
    extension = page["extension"]
    label = page["archives"][archive_index]["label"]
    name = f"{_file_name(label)}_{wave_index}.wav"

    # JAudio waves have no wave file type of their own.
    own = []
    if extension:
        own.append(FileType(f"{page['platform']} wave", (extension[1:],)))
    chosen = window.save_dialog([WAV_FILES, *own], name=name, directory=folder)
    if chosen is None:
        return None

    # A name without an offered extension gets WAV, the dialog's first type.
    offered = [".wav"]
    if extension:
        offered.append(extension)
    if chosen.suffix.lower() not in offered:
        chosen = chosen.with_name(f"{chosen.name}.wav")

    return chosen


def _file_name(label: str) -> str:
    """Make a label safe for use in a file name."""
    return UNSAFE_NAME.sub("_", label.replace(" +", "_and_")).strip(" .") or "wave"


def ask_replacement(
    window: Window, session: Session, page: dict[str, Any], row: dict[str, Any], records: bool
) -> tuple[Audio | bytes, Loop] | dict[str, Any]:
    """Ask the user for a replacement file and how it loops.

    Args:
        page: The archive's WaveList.
        records: Whether the destination is a JAudio .aw record. These records
            require decoded audio rather than native wave file bytes.

    Returns:
        Audio or native wave bytes paired with a loop. A WaveReplaceResult
        dict reports cancellation or a file error instead.
    """
    extension = page["extension"]
    own = []
    if not records:
        own.append(FileType(f"{page['platform']} wave", (extension[1:],)))
    chosen = window.open_dialog([AUDIO_FILES, *own, ALL_FILES], directory=session.path.parent)
    if not chosen:
        return {"replaced": False}

    path = Path(chosen[0])
    try:
        data = path.read_bytes()
    except OSError as error:
        return failed(error, f"{path.name} can't be read")

    # Keep native wave file bytes for the platform encoder to validate. Other
    # formats are decoded, including any loop stored in a WAV smpl chunk.
    audio = None
    if records or not _is_wave_file(data):
        try:
            audio = read_audio_file(data).audio
        except (PysarCoreError, ValueError, IndexError):
            if records:
                return {"error": f"{path.name} isn't an audio file Pysar can read."}

            return {"error": f"{path.name} isn't an audio file or a {page['platform']} wave file. Choose another file."}

    loop: Loop = True
    if audio is not None and audio.loop is None and row["loop"] is not None:
        asked = _ask_loop(window, path.name, row, audio)
        if asked is None:
            return {"replaced": False}

        loop = asked
    if audio is not None:
        return audio, loop

    return data, loop


def _ask_loop(window: Window, name: str, row: dict[str, Any], audio: Any) -> Loop | None:
    """Ask how loopless new audio should loop when the old wave looped.

    Offer the old loop when the new audio has the same sample rate and reaches
    the old loop end. Otherwise offer to loop the whole wave. The user can also
    disable looping. Return None if the user cancels.
    """
    start, end = row["loop"]
    rate = row["sampleRate"]
    fits = audio.sample_rate == rate and end <= audio.sample_count
    keep = "Loop entire wave"
    if fits:
        keep = "Keep loop"
    detail = (
        f"The existing loop runs from {_seconds(start, rate)} to {_seconds(end, rate)} and sustains instrument notes. "
    )
    answer = window.message_box(f"Loop {name}?", detail, (keep, "Don't loop", "Cancel"), default=0, cancel=2)
    if answer == 2:
        return None

    if answer == 1:
        return False

    if fits:
        return start, end

    return 0, audio.sample_count


def _is_wave_file(data: bytes) -> bool:
    """Return whether data is a wave file of any platform.

    Compatibility with the destination platform is checked when replacing
    the wave.
    """
    try:
        found = detect(data)
    except FormatError:
        return False

    return found is not None and found.kind is FileKind.WAVE


def sample_format_of(family: Family, code: Any) -> SampleFormat | None:
    """Return the encodable SampleFormat for a header code.

    Return None if the code has no matching supported format. The caller can
    then use the encoder's default format.
    """
    for each in sample_formats(family, FileKind.WAVE):
        if each.code == code:
            return each

    return None


def _seconds(samples: int, rate: int) -> str:
    """Format a sample position like the page does: 0:01.25."""
    hundredths = 0
    if rate > 0:
        hundredths = round(samples / rate * 100)

    return f"{hundredths // 6000}:{hundredths // 100 % 60:02d}.{hundredths % 100:02d}"


def wave_row(
    family: Family, platform: Platform, wave: Any, whole: bool, header: WaveHeader | None = None
) -> dict[str, Any]:
    """Return a wave's audio properties with loop positions in samples.

    Pass whole=False for a DS wave archive entry without a SWAV file header.
    Pass header when the metadata is stored separately, as in JAudio. Without
    header, read the metadata from wave and report unreadable data as an error
    in the row.
    """
    size = len(wave)
    try:
        if header is None:
            header = wave_header(family, platform, wave, whole=whole)
    except UNREADABLE as error:
        return {
            "codec": "",
            "code": None,
            "channels": 0,
            "sampleRate": 0,
            "samples": 0,
            "loop": None,
            "size": size,
            "error": f"The wave can't be read: {user_message(error, log=False)}.",
        }
    code = header.sample_format
    if family in JAUDIO_FAMILIES:
        codecs = JAUDIO_WAVE_CODECS
    elif platform is Platform.DS:
        codecs = DS_CODECS
    else:
        codecs = CODECS
    codec = codecs.get(code, f"Format {code}")
    loop = None
    if header.loop is not None:
        loop = [header.loop[0], header.loop[1]]

    return {
        "codec": codec,
        "code": code,
        "channels": header.channel_count,
        "sampleRate": header.sample_rate,
        "samples": header.sample_count,
        "loop": loop,
        "size": size,
    }


@dataclass
class StoredWaves:
    """A wave archive's stored waves, read under the session lock."""

    waves: list[Any]

    # True for whole wave files. False for the DS's SNDWaveData and JAudio's
    # raw sample data.
    files: bool

    # Headers kept outside the wave data, as JAudio wave systems do.
    headers: list[WaveHeader] | None = None


def wave_data(model: Any, wave_archive: Any, wave_index: int) -> bytes | Audio:
    """Return a wave's file bytes, or its decoded Audio for JAudio.

    JAudio has no wave files. Call with the session lock held.
    """
    if capabilities_of(model).wave_systems:
        return wave_audio(model, wave_archive, wave_index)

    return wave_contents.wave(model, wave_archive, wave_index)
