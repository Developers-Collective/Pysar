import os
from pathlib import Path

from gui_lib import FileType
from pysar_core import FileKind, PysarCoreError
from pysar_core.containers import is_container, kind_of
from pysar_core.exporting.files import AAC_EXTENSION, OPUS_EXTENSION
from pysar_core.filesystem import is_system_file
from pysar_core.handles import Container
from pysar_core.handles.file_archives import KINDS as FILE_KINDS
from pysar_core.model.jaudio_game.discovery import ROOT_SUFFIXES as JAUDIO_ROOT_SUFFIXES
from pysar_core.platform import Family

from pysar.ui.sessions.wav_files import WAV_EXTENSION

# Includes JAudio folder roots such as SMR.szs and JaiInit.aaf. Open Folder
# opens their parent folder instead.
_ARCHIVE_EXTENSIONS = ["brsar", "bcsar", "bfsar", "sdat", "nds", "bwav", "bars", "bars.zs"]
_ARCHIVE_EXTENSIONS.extend(suffix.lstrip(".") for suffix in JAUDIO_ROOT_SUFFIXES)
ARCHIVES = FileType(
    "Sound archives",
    tuple(_ARCHIVE_EXTENSIONS),
)


def _sound_file_extensions() -> tuple[str, ...]:
    """List standalone sound file extensions without leading dots.

    pysar_core opens such a file as a FileArchive.

    JAudio's sequences, banks and wave files open only with their archive.
    Its streams open alone, and so do the Switch's Opus files. A WAV file
    opens as a WavFile.
    """
    found = {FileKind.STREAM.extension(family) for family in (Family.JAUDIO1, Family.JAUDIO2)}
    for kind in FILE_KINDS:
        for family in Family:
            if family.letter is None:
                continue

            try:
                found.add(kind.extension(family))
            except ValueError:
                # i.e. DS's "wave sounds" which don't exist
                continue

    extensions = sorted(extension[1:] for extension in found)
    extensions.extend((AAC_EXTENSION[1:], OPUS_EXTENSION[1:], WAV_EXTENSION[1:]))

    return tuple(extensions)


SOUND_FILES = FileType("Sound files", _sound_file_extensions())
OPENABLE = FileType("Sound archives and sound files", (*ARCHIVES.extensions, *SOUND_FILES.extensions))

# Read at most 4 KiB to identify ROM and container headers.
CONTAINER_HEADER_BYTES = 0x1000

# Compression signatures for Yaz0, Yaz1 and Zstandard, followed by DS LZ types.
COMPRESSED = (b"Yaz0", b"Yaz1", bytes.fromhex("28b52ffd"))
LZ_TYPES = tuple(bytes([kind]) for kind in (0x10, 0x11, 0x24, 0x28, 0x30, 0x40))

ARCHIVE_SUFFIXES = tuple(FileKind.SOUND_ARCHIVE.extension(family) for family in Family if family.letter is not None)
COLLECTION_SUFFIXES = (".bwav", ".bars", ".bars.zs")

# Bound collection detection to four levels and 20,000 directory entries.
COLLECTION_DEPTH = 4
COLLECTION_ENTRIES = 20000

# Limit folder searches so choosing a drive cannot scan indefinitely.
ARCHIVE_SEARCH_DEPTH = 6
ARCHIVE_SEARCH_ENTRIES = 100_000
ARCHIVE_SEARCH_LIMIT = 64


def recognized(path: Path) -> bool | None:
    """Return whether the file header identifies a supported sound format.

    Sound files, ROMs and other supported containers are recognized. Return
    None if the format cannot be determined without further processing, such
    as when the file is compressed.
    """
    try:
        if not path.is_file():
            return None

        with path.open("rb") as file:
            header = file.read(CONTAINER_HEADER_BYTES)
    except OSError:
        return None

    if header[:4] in COMPRESSED or header[:1] in LZ_TYPES:
        # Compressed. What's inside is unknown until it's decompressed.
        return None

    try:
        return kind_of(header) is not None
    except PysarCoreError:
        return None


def only_archive_in(path: Path) -> str | None:
    """Get the name of the only sound archive in a ROM or another container.

    Return None if the file is not a readable container with exactly one
    sound archive.
    """
    try:
        if not path.is_file():
            return None

        with path.open("rb") as file:
            header = file.read(CONTAINER_HEADER_BYTES)
            if not is_container(header):
                return None

        data = path.read_bytes()
        container = Container.read_if_container(data)
        if container is None:
            return None

        names = container.sound_archives
    except (OSError, PysarCoreError):
        return None

    return names[0] if len(names) == 1 else None


def archive_files_in(folder: Path) -> list[Path]:
    """List the sound archive files in a folder and its subfolders.

    Search level by level up to ARCHIVE_SEARCH_DEPTH folders deep, stopping
    at ARCHIVE_SEARCH_ENTRIES entries or ARCHIVE_SEARCH_LIMIT archives. Skip
    system files and hidden entries. Return the biggest archives first.
    """
    found: list[tuple[int, Path]] = []
    level, seen = [folder], 0
    for _ in range(ARCHIVE_SEARCH_DEPTH + 1):
        below: list[Path] = []
        for current in level:
            try:
                with os.scandir(current) as entries:
                    for entry in entries:
                        seen += 1
                        if seen > ARCHIVE_SEARCH_ENTRIES:
                            return _biggest_first(found)

                        name = entry.name
                        if is_system_file(name) or name.startswith("."):
                            continue

                        if entry.is_dir(follow_symlinks=False):
                            below.append(Path(entry.path))
                        elif name.lower().endswith(ARCHIVE_SUFFIXES) and entry.is_file():
                            found.append((entry.stat().st_size, Path(entry.path)))
                            if len(found) >= ARCHIVE_SEARCH_LIMIT:
                                return _biggest_first(found)
            except OSError:
                continue

        if not below:
            break

        level = sorted(below)

    return _biggest_first(found)


def _biggest_first(found: list[tuple[int, Path]]) -> list[Path]:
    ordered = sorted(found, key=lambda each: (-each[0], str(each[1]).casefold()))
    return [path for _, path in ordered]


def is_collection(folder: Path) -> bool:
    """Return whether a folder has an entry with an Alto recording suffix.

    Search through COLLECTION_DEPTH subfolder levels and stop after
    COLLECTION_ENTRIES entries. Return False if no matching entry is found
    before either limit is reached.
    """
    pending, seen = [(folder, 0)], 0
    while pending:
        current, depth = pending.pop()
        try:
            with os.scandir(current) as entries:
                for entry in entries:
                    seen += 1
                    if seen > COLLECTION_ENTRIES:
                        return False

                    name = entry.name.lower()
                    if name.startswith("._"):
                        continue

                    if entry.is_dir() and depth < COLLECTION_DEPTH:
                        pending.append((Path(entry.path), depth + 1))
                    elif name.endswith(COLLECTION_SUFFIXES):
                        return True
        except OSError:
            continue

    return False
