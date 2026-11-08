"""Titles and static menu icons from DS banners and 3DS SMDH files.

The DS banner layout follows GBATEK's cartridge icon/title description;
SMDH's RGB565 pixels use 8x8 Morton tiles, as documented by devkitPro's
3dstools. Only the small metadata blocks are read, even for a complete ROM.
"""

import struct
from pathlib import Path

from pysar_core.formats import nds

from pysar.ui.metadata.banner_titles import title_case
from pysar.ui.metadata.game_metadata_types import GameMetadata, png_data_uri

DS_HEADER_SIZE = 0x180
DS_BANNER_SIZES = {1: 0x840, 2: 0x940, 3: 0xA40, 0x103: 0xA40}
SMDH_SIZE = 0x36C0
SMDH_LARGE_ICON = 0x24C0


def read_handheld_metadata(path: Path) -> GameMetadata | None:
    """Read one ROM or extracted metadata file, returning None if unrecognized."""
    try:
        if path.suffix.lower() in (".nds", ".srl"):
            return _ds_rom(path)
        with path.open("rb") as file:
            data = file.read(SMDH_SIZE)
    except OSError:
        return None
    if data.startswith(b"SMDH"):
        return _smdh(data)
    if path.name.lower() in ("banner.bin", "banner.bnr"):
        return _ds_banner(data, "metadata")
    return None


def _ds_rom(path: Path) -> GameMetadata | None:
    with path.open("rb") as file:
        header = file.read(DS_HEADER_SIZE)
        if not nds.is_nds(header):
            return None
        offset = struct.unpack_from("<I", header, 0x68)[0]
        file.seek(0, 2)
        size = file.tell()
        if DS_HEADER_SIZE <= offset < size:
            file.seek(offset)
            metadata = _ds_banner(file.read(max(DS_BANNER_SIZES.values())), "rom")
            if metadata is not None:
                return metadata
    # This is the cartridge's short internal title, not a guessed public name.
    try:
        title = header[:12].split(b"\0", 1)[0].decode("ascii").strip()
    except UnicodeDecodeError:
        return None
    if not title or not all(char.isprintable() for char in title):
        return None
    return GameMetadata(title, "rom")


def _text(data: bytes) -> str | None:
    try:
        text = data.decode("utf-16-le").split("\0", 1)[0]
    except UnicodeDecodeError:
        return None
    return text.strip() or None


def _ds_banner(data: bytes, source: str) -> GameMetadata | None:
    if len(data) < 2:
        return None
    version = struct.unpack_from("<H", data)[0]
    size = DS_BANNER_SIZES.get(version)
    if size is None or len(data) < size:
        return None
    languages = (size - 0x240) // 0x100
    title = None
    for language in (1, 0, *range(2, languages)):
        start = 0x240 + language * 0x100
        text = _text(data[start : start + 0x100])
        if text is not None:
            # Banner text puts the manufacturer after the title and optional subtitle.
            lines = [line.strip() for line in text.splitlines() if line.strip()]
            title = " ".join(lines[:-1] if len(lines) > 1 else lines)
            break
    if title:
        title = title_case(title)
    return GameMetadata(title, source, _ds_icon(data))


def _ds_icon(data: bytes) -> str:
    palette = struct.unpack_from("<16H", data, 0x220)
    rgba = bytearray(32 * 32 * 4)
    for y in range(32):
        for x in range(32):
            tile = (y // 8) * 4 + x // 8
            packed = data[0x20 + tile * 32 + (y % 8) * 4 + (x % 8) // 2]
            index = (packed >> (4 * (x % 2))) & 15
            color = palette[index]
            red, green, blue = color & 31, (color >> 5) & 31, (color >> 10) & 31
            start = (y * 32 + x) * 4
            rgba[start : start + 4] = bytes(
                (
                    (red << 3) | (red >> 2),
                    (green << 3) | (green >> 2),
                    (blue << 3) | (blue >> 2),
                    255 if index else 0,
                )
            )
    return png_data_uri(32, 32, bytes(rgba))


def _smdh(data: bytes) -> GameMetadata | None:
    if len(data) < SMDH_SIZE or struct.unpack_from("<H", data, 4)[0] != 0:
        return None
    title = None
    for language in (1, 0, *range(2, 16)):
        start = 8 + language * 0x200
        text = _text(data[start + 0x80 : start + 0x180]) or _text(
            data[start : start + 0x80]
        )
        if text is not None:
            title = " ".join(text.split())
            break
    rgba = bytearray(48 * 48 * 4)
    for y in range(48):
        for x in range(48):
            tile = (y // 8) * 6 + x // 8
            within = sum(
                ((x >> bit) & 1) << (2 * bit) | ((y >> bit) & 1) << (2 * bit + 1)
                for bit in range(3)
            )
            color = struct.unpack_from(
                "<H", data, SMDH_LARGE_ICON + (tile * 64 + within) * 2
            )[0]
            red, green, blue = color >> 11, (color >> 5) & 63, color & 31
            start = (y * 48 + x) * 4
            rgba[start : start + 4] = bytes(
                (
                    (red << 3) | (red >> 2),
                    (green << 2) | (green >> 4),
                    (blue << 3) | (blue >> 2),
                    255,
                )
            )
    return GameMetadata(title, "metadata", png_data_uri(48, 48, bytes(rgba)))
