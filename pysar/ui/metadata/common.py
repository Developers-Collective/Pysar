import base64
import struct
import zlib
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

# Maximum ancestor folders checked, starting with the archive's own folder.
ANCESTOR_LIMIT = 12


@dataclass(frozen=True)
class GameMetadata:
    """A game's display metadata and the source from which it was read.

    The title and icon may be absent independently. Icons are encoded as data
    URIs so the page can display them without reading the original files.
    """

    title: str | None
    source: str
    icon: str | None = None


def png_data_uri(width: int, height: int, rgba: bytes) -> str:
    """Encode raw RGBA pixels as a PNG data URI.

    Pixels must be stored in row order with four bytes per pixel. Each
    dimension must be between 1 and 1024 pixels. Invalid dimensions or an
    incorrect number of bytes raise ValueError.
    """
    if not 0 < width <= 1024 or not 0 < height <= 1024 or len(rgba) != width * height * 4:
        raise ValueError(
            f"icon must be 1-1024 px per side with 4 bytes per pixel, got {width}x{height} and {len(rgba)} bytes"
        )

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    stride = width * 4
    rows = b"".join(b"\0" + rgba[start : start + stride] for start in range(0, len(rgba), stride))
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", header)
    png += chunk(b"IDAT", zlib.compress(rows))
    png += chunk(b"IEND", b"")

    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")


def folders_up(path: Path, roots: tuple[str, ...]) -> Iterator[Path]:
    """Yield folders from path upward where a game's metadata may live.

    Args:
        path: Opened archive file or folder.
        roots: Subdirectory names that mark the root of a game dump. Walking
            stops after yielding a folder that contains one of them.

    Yields:
        Up to ANCESTOR_LIMIT folders from nearest to outermost, stopping before
        the user's home directory or the filesystem root.
    """
    start = path if path.is_dir() else path.parent
    home = Path.home()
    for directory in (start, *start.parents)[:ANCESTOR_LIMIT]:
        if directory == home or directory.parent == directory:
            return

        yield directory
        if any((directory / name).is_dir() for name in roots):
            return


def read_bounded(path: Path, limit: int) -> bytes | None:
    """Return path's bytes, or None if unreadable or larger than limit."""
    try:
        with path.open("rb") as source:
            data = source.read(limit + 1)
    except OSError:
        return None

    return data if len(data) <= limit else None
