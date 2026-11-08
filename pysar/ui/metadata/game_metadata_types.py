"""Small, portable game metadata shared by the console readers."""

import base64
import struct
import zlib
from dataclasses import dataclass


@dataclass(frozen=True)
class GameMetadata:
    title: str | None
    source: str
    icon: str | None = None


def png_data_uri(width: int, height: int, rgba: bytes) -> str:
    """Encode a bounded RGBA icon without adding an image-library dependency."""
    if not 0 < width <= 1024 or not 0 < height <= 1024 or len(rgba) != width * height * 4:
        raise ValueError(f"icon must be 1-1024 px per side with 4 bytes per pixel, got {width}x{height} "
                         f"and {len(rgba)} bytes")

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    stride = width * 4
    rows = b"".join(b"\0" + rgba[start:start + stride] for start in range(0, len(rgba), stride))
    png = (b"\x89PNG\r\n\x1a\n"
           + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))
    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")
