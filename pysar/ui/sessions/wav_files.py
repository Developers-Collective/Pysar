from pathlib import Path

from pysar_core import FileKind
from pysar_core.convert.encoding import SampleFormat
from pysar_core.formats import riff
from pysar_core.formats.wav import read_wav, write_wav
from pysar_core.handles import FileArchive
from pysar_core.handles.file_archives import new_stream_file
from pysar_core.model import SoundArchive

WAV_EXTENSION = ".wav"

# WAV audio is represented as a 16-bit PCM stream while open. The Wii U's
# stream format supports the channel counts needed by these previews.
_INNER_EXTENSION = ".bfstm"

# RIFF magic, size and form type occupy the first 12 bytes.
_HEADER_BYTES = 12


class WavFile(FileArchive):
    """A standalone WAV file represented as one editable stream sound.

    The archive model requires a console, so the audio uses a Wii U stream
    with 16-bit PCM internally. Saving an unedited file preserves its original
    bytes. After an edit, saving writes a WAV file with 16-bit PCM and the
    current loop settings.
    """

    def __init__(self, model: SoundArchive, opened: bytes) -> None:
        super().__init__(model, FileKind.STREAM)
        self._opened = opened
        self._opened_state = model.history.state

    @property
    def extension(self) -> str:
        return WAV_EXTENSION

    def to_bytes(self) -> bytes:
        """Serialize the file as a WAV file, with any edits."""
        if self.model.history.state is self._opened_state:
            return self._opened

        return write_wav(self.audio())


def is_wav(data: bytes) -> bool:
    """Return whether data starts like a WAV file. DLS and SF2 are RIFF too."""
    return riff.form_type(data[:_HEADER_BYTES]) == b"WAVE"


def is_wav_file(path: Path) -> bool:
    """Return whether the file has a WAV header, or False if unreadable."""
    try:
        with path.open("rb") as file:
            return is_wav(file.read(_HEADER_BYTES))
    except OSError:
        return False


def open_wav(path: Path, data: bytes | None = None) -> WavFile:
    """Open a WAV file as a single sound file.

    Args:
        path: Where the file is. Saving writes there.
        data: The file's bytes. None reads them from path.

    Raises:
        PysarCoreError: If the WAV file can't be read, or has more channels
            than the internal stream format supports.
        OSError: If the file can't be read from path.
    """
    opened = data
    if opened is None:
        opened = path.read_bytes()

    # Preserve the WAV file's name and loop in the internal stream. If the
    # loop ends before the audio, the internal stream stops at that loop end.
    audio = read_wav(opened)
    inner = new_stream_file(
        audio,
        _INNER_EXTENSION,
        name=f"{path.stem}{_INNER_EXTENSION}",
        sample_format=SampleFormat.PCM16,
    )
    model = inner.model
    model.path = path
    model.history.mark_saved()

    return WavFile(model, bytes(opened))
