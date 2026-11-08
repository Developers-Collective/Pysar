"""Read titles and icons from Wii, GameCube, Wii U and Switch metadata files.

read_console_metadata() takes an opening.bnr, meta.xml or control.nacp and reads only that
file and its companion icon. Wii icons are animated layouts, so the title-logo texture
serves as static art. No title database or downloaded art is used.

Format references: wiibrew.org/wiki/Opening.bnr, wiibrew.org/wiki/U8_archive,
wiiubrew.org/wiki/Meta.xml, switchbrew.org/wiki/NCA_Content_FS and switchbrew/libnx's nacp.h.
"""

import base64
import struct
from pathlib import Path
from xml.etree import ElementTree

from pysar_core.errors import PysarCoreError
from pysar_core.formats import lz

from pysar.ui.metadata.banner_titles import banner_title
from pysar.ui.metadata.game_metadata_types import GameMetadata, png_data_uri
from pysar.ui.metadata.nearby import read_bounded

MAX_FILE = 8 * 1024 * 1024
MAX_ICON = 2 * 1024 * 1024
MAX_DIMENSION = 512
U8_MAGIC = b"\x55\xaa\x38\x2d"
LANGUAGES = (
    "AmericanEnglish", "BritishEnglish", "Japanese", "French", "German",
    "LatinAmericanSpanish", "Spanish", "Italian", "Dutch", "CanadianFrench",
    "Portuguese", "Russian", "Korean", "TraditionalChinese", "SimplifiedChinese",
    "BrazilianPortuguese",
)


def read_console_metadata(path: Path) -> GameMetadata | None:
    """Read an opening.bnr, meta.xml or control.nacp and its official icon.

    Returns:
        The metadata, or None for another file name or an unreadable or malformed file.
    """
    name = path.name.casefold()
    if name not in ("opening.bnr", "meta.xml", "control.nacp"):
        return None
    data = read_bounded(path, MAX_FILE if name == "opening.bnr" else 64 * 1024)
    if data is None:
        return None
    try:
        if name == "opening.bnr":
            return _banner(data)
        if name == "meta.xml":
            return _wii_u(path, data)
        return _switch(path, data)
    except (ValueError, struct.error, UnicodeError, ElementTree.ParseError, PysarCoreError):
        return None


def _text(value: str) -> str | None:
    cleaned = " ".join("".join(c for c in value if c.isprintable() or c.isspace()).split())
    return cleaned[:300] or None


def _banner(data: bytes) -> GameMetadata | None:
    title = banner_title(data)
    icon = None
    if data[:4] in (b"BNR1", b"BNR2"):
        if len(data) >= 0x1820:
            icon = png_data_uri(96, 32, _tiled_rgb(data[0x20:0x1820], 96, 32, 5))
    elif any(data[offset:offset + 4] == b"IMET" for offset in (0x40, 0x80)):
        # A malformed icon does not discard a valid IMET title.
        try:
            icon = _wii_icon(data)
        except (ValueError, struct.error, UnicodeError, PysarCoreError):
            pass
    return GameMetadata(title, "banner", icon) if title or icon else None


def _wii_icon(data: bytes) -> str | None:
    # IMET occupies 0x600 bytes on discs and 0x640 on NAND channels.
    start = next((at for at in (0x600, 0x640) if data[at:at + 4] == U8_MAGIC), None)
    if start is None:
        return None
    outer = _u8_files(data[start:])
    packed = next((value for name, value in outer if name == "icon.bin"), None)
    if packed is None:
        return None
    if packed[:4] == b"IMD5":
        if len(packed) < 32 or struct.unpack_from(">I", packed, 4)[0] != len(packed) - 32:
            return None
        packed = packed[32:]
    if packed[:4] == b"LZ77":
        compressed = packed[4:]
        if len(compressed) < 4 or compressed[0] != 0x10:
            return None
        size = int.from_bytes(compressed[1:4], "little")
        if not 0 < size <= MAX_FILE:
            return None
        packed = lz.decompress(compressed)
    textures = [(name, value) for name, value in _u8_files(packed) if name.lower().endswith(".tpl")]
    # A texture of smoke or a background tile is not the game's icon.
    logos = [(name, value) for name, value in textures
             if "logo" in name.casefold() or name.casefold() == "icon.tpl"]
    for _, texture in logos:
        try:
            icon = _tpl(texture)
        except (ValueError, struct.error):
            continue
        if icon is not None:
            return icon
    return None


def _u8_files(data: bytes) -> list[tuple[str, bytes]]:
    if len(data) < 32 or data[:4] != U8_MAGIC:
        raise ValueError(f"not a U8 archive: magic {data[:4].hex()}")
    root, header_size, data_start = struct.unpack_from(">III", data, 4)
    if root < 32 or root + 12 > len(data):
        raise ValueError(f"U8 root node offset {root:#x} is out of range")
    kind, _, count = struct.unpack_from(">III", data, root)
    strings = root + count * 12
    end = root + header_size
    if kind >> 24 != 1 or not 1 <= count <= 4096 or not strings <= end <= data_start <= len(data):
        raise ValueError(f"invalid U8 node table: {count} nodes at {root:#x}")
    files = []
    for index in range(1, count):
        tag, offset, size = struct.unpack_from(">III", data, root + index * 12)
        name_at = strings + (tag & 0xFFFFFF)
        terminator = data.find(b"\0", name_at, end)
        if not strings <= name_at < end or terminator < 0:
            raise ValueError(f"U8 node {index} has an invalid name offset {name_at:#x}")
        if tag >> 24 == 1:
            continue
        if tag >> 24 or offset < data_start or offset + size > len(data):
            raise ValueError(f"U8 node {index} has an invalid type or data range")
        name = data[name_at:terminator].decode("utf-8")
        files.append((name, data[offset:offset + size]))
    return files


def _tpl(data: bytes) -> str | None:
    if len(data) < 20 or struct.unpack_from(">I", data)[0] != 0x0020AF30:
        return None
    count, table = struct.unpack_from(">II", data, 4)
    if not 1 <= count <= 256 or table + count * 8 > len(data):
        return None
    image = struct.unpack_from(">I", data, table)[0]
    height, width, texture_format, offset = struct.unpack_from(">HHII", data, image)
    if not _dimensions(width, height) or texture_format not in (4, 5, 6):
        return None
    rgba = _tiled_rgb(data[offset:], width, height, texture_format)
    return png_data_uri(width, height, rgba)


def _dimensions(width: int, height: int) -> bool:
    return 0 < width <= MAX_DIMENSION and 0 < height <= MAX_DIMENSION


def _rgb(value: int, texture_format: int) -> tuple[int, int, int, int]:
    if texture_format == 4:
        red, green, blue = (value >> 11) & 31, (value >> 5) & 63, value & 31
        return (red << 3) | (red >> 2), (green << 2) | (green >> 4), (blue << 3) | (blue >> 2), 255
    if value & 0x8000:
        red, green, blue = (value >> 10) & 31, (value >> 5) & 31, value & 31
        return (red << 3) | (red >> 2), (green << 3) | (green >> 2), (blue << 3) | (blue >> 2), 255
    alpha = (value >> 12) & 7
    return ((value >> 8) & 15) * 17, ((value >> 4) & 15) * 17, (value & 15) * 17, (alpha << 5) | (alpha << 2) | (alpha >> 1)


def _tiled_rgb(data: bytes, width: int, height: int, texture_format: int) -> bytes:
    block_bytes = 64 if texture_format == 6 else 32
    needed = ((width + 3) // 4) * ((height + 3) // 4) * block_bytes
    if len(data) < needed:
        raise ValueError(f"tiled texture needs {needed} bytes, got {len(data)}")
    pixels = bytearray(width * height * 4)
    position = 0
    for top in range(0, height, 4):
        for left in range(0, width, 4):
            for row in range(4):
                for column in range(4):
                    index = row * 4 + column
                    if texture_format == 6:
                        alpha, red = data[position + index * 2:position + index * 2 + 2]
                        green, blue = data[position + 32 + index * 2:position + 34 + index * 2]
                        rgba = (red, green, blue, alpha)
                    else:
                        value = struct.unpack_from(">H", data, position + index * 2)[0]
                        rgba = _rgb(value, texture_format)
                    if left + column < width and top + row < height:
                        target = ((top + row) * width + left + column) * 4
                        pixels[target:target + 4] = bytes(rgba)
            position += block_bytes
    return bytes(pixels)


def _wii_u(path: Path, data: bytes) -> GameMetadata | None:
    if b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
        return None
    root = ElementTree.fromstring(data)
    if root.tag != "menu":
        return None
    elements = list(root)
    names = [root.find("longname_en"), root.find("shortname_en")]
    names.extend(item for item in elements if item.tag.startswith("longname_"))
    names.extend(item for item in elements if item.tag.startswith("shortname_"))
    title = next((clean for item in names if item is not None and item.text
                  if (clean := _text(item.text))), None)
    art = read_bounded(path.with_name("iconTex.tga"), MAX_ICON)
    icon = _tga(art) if art is not None else None
    return GameMetadata(title, "metadata", icon) if title or icon else None


def _tga(data: bytes) -> str | None:
    if len(data) < 18:
        return None
    id_length, color_map, image_type = data[:3]
    width, height, depth, flags = struct.unpack_from("<HHBB", data, 12)
    if color_map or image_type not in (2, 10) or depth not in (24, 32) or not _dimensions(width, height):
        return None
    stride = depth // 8
    position = 18 + id_length
    decoded = bytearray()
    count = width * height
    while len(decoded) < count * stride:
        if image_type == 2:
            length = count
            repeated = False
        else:
            if position >= len(data):
                return None
            packet = data[position]
            position += 1
            length = (packet & 127) + 1
            repeated = bool(packet & 128)
        stored = stride if repeated else length * stride
        if position + stored > len(data) or len(decoded) + length * stride > count * stride:
            return None
        decoded.extend(data[position:position + stored] * (length if repeated else 1))
        position += stored
    rgba = bytearray(count * 4)
    for index in range(count):
        row, column = divmod(index, width)
        if not flags & 0x20:
            row = height - row - 1
        if flags & 0x10:
            column = width - column - 1
        start = index * stride
        blue, green, red = decoded[start:start + 3]
        alpha = decoded[start + 3] if stride == 4 and flags & 15 else 255
        target = (row * width + column) * 4
        rgba[target:target + 4] = bytes((red, green, blue, alpha))
    return png_data_uri(width, height, bytes(rgba))


def _switch(path: Path, data: bytes) -> GameMetadata | None:
    if len(data) < 0x4000:
        return None
    selected = None
    title = None
    for language in range(len(LANGUAGES)):
        raw = data[language * 0x300:language * 0x300 + 0x200]
        if b"\0" not in raw:
            continue
        text = _text(raw.split(b"\0", 1)[0].decode("utf-8"))
        if text:
            selected, title = language, text
            break
    if selected is None:
        return None
    icon = None
    for language in dict.fromkeys((selected, *range(len(LANGUAGES)))):
        image = read_bounded(path.with_name(f"icon_{LANGUAGES[language]}.dat"), MAX_ICON)
        if image is not None and _jpeg(image):
            icon = "data:image/jpeg;base64," + base64.b64encode(image).decode("ascii")
            break
    return GameMetadata(title, "metadata", icon)


def _jpeg(data: bytes) -> bool:
    if not data.startswith(b"\xff\xd8") or not data.endswith(b"\xff\xd9"):
        return False
    position = 2
    dimensions = False
    while position + 4 <= len(data):
        if data[position] != 0xFF:
            return False
        while position < len(data) and data[position] == 0xFF:
            position += 1
        if position >= len(data):
            return False
        marker = data[position]
        position += 1
        if marker == 0xD9:
            return False
        length = int.from_bytes(data[position:position + 2], "big")
        if length < 2 or position + length > len(data):
            return False
        if marker in (0xC0, 0xC1, 0xC2):
            if length < 8:
                return False
            height, width = struct.unpack_from(">HH", data, position + 3)
            dimensions = _dimensions(width, height)
            if not dimensions:
                return False
        if marker == 0xDA:
            return dimensions and length >= 6 and position + length < len(data) - 2
        position += length
    return False
