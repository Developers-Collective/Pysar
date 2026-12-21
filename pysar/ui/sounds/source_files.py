from pathlib import Path

from pysar_core import PysarCoreError
from pysar_core.codec import aac, audio_files
from pysar_core.formats import riff
from pysar_core.formats.detection import detect

HEADER_BYTES = 0x1000


def source_extension(path: Path, data: bytes | None = None) -> str:
    if data is None:
        try:
            with path.open("rb") as file:
                data = file.read(HEADER_BYTES)
        except OSError:
            return path.suffix.lower()

    if riff.form_type(data) == b"WAVE":
        return ".wav"
    if data[:4] == b"MThd":
        return ".mid"

    try:
        if aac.is_adts(data):
            return ".aac"
    except PysarCoreError:
        pass

    audio_format = audio_files.format_of(data)
    if audio_format is not None:
        return next(extension for extension, format in audio_files.EXTENSIONS.items() if format is audio_format)
    try:
        found = detect(data, header_only=True)
        return found.kind.extension(found.family)
    except (PysarCoreError, ValueError):
        return path.suffix.lower()
