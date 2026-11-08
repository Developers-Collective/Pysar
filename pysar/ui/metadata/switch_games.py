"""Identify the Switch game an Alto collection belongs to.

Alto is shared by several games, so the format alone can't name the game. game_near()
matches nearby AltoConfig files by hash and exefs/main.npdm by program ID.
open_collection() opens a collection with the found platform and caches its identity.
identify() returns the cached identity. The cache is thread safe and dies with the archive.
"""

import hashlib
import struct
import threading
from dataclasses import dataclass
from pathlib import Path
from weakref import WeakKeyDictionary

import pysar_core
from pysar_core import Archive, Family, Platform, SoundArchive

from pysar.ui.metadata.nearby import folders_up, read_bounded


@dataclass(frozen=True)
class Game:
    name: str
    platform: Platform


@dataclass(frozen=True)
class Identification:
    game: Game
    source: str


WONDER = Game("Super Mario Bros. Wonder", Platform.SWITCH)
BANANZA = Game("Donkey Kong Bananza", Platform.SWITCH_2)
MARIO_KART_WORLD = Game("Mario Kart World", Platform.SWITCH_2)

# Only fingerprints are kept, not the games' configuration data. Bananza's
# Product.100 and Product.200 configurations have identical contents.
CONFIGS = {
    "124b7156437a6212a9697ae8b1adc0b0bb94afe0f500f7d421af15037e5d4725": WONDER,
    "361e533aae76a01b1321737533035e83296b946eb21eea128558d7b08327988f": BANANZA,
}
PROGRAMS = {
    0x010015100B514000: WONDER,
    0x040074A01BF12000: BANANZA,
    0x0400C3F00006E000: MARIO_KART_WORLD,
}
METADATA_LIMIT = 65536
# The folder that has one of these owns the opened filesystem. A parent's base dump
# may belong to a different game, so its identity must not leak in.
DUMP_ROOTS = ("romfs", "RomFS", "exefs", "ExeFS")

# Identity belongs to an open collection. Closing it releases this cache entry.
# Reopening rechecks the metadata, even for a previously unknown project.
_identified: WeakKeyDictionary[SoundArchive, Identification | None] = WeakKeyDictionary()
# Views ask from their own threads. Not held while metadata is read.
_identified_lock = threading.Lock()


def open_collection(path: Path, mod: Path | None = None) -> Archive:
    """Open a collection, with a mod folder's files over the game's if given."""
    identity = game_near(path)
    platform = identity.game.platform if identity is not None else None
    archive = pysar_core.open_audio_collection(path, platform=platform, mod=mod)
    with _identified_lock:
        _identified[archive.model] = identity
    return archive


def identify(archive: Archive | SoundArchive) -> Identification | None:
    model = archive.model if isinstance(archive, Archive) else archive
    if model.family is not Family.ALTO:
        return None
    with _identified_lock:
        if model in _identified:
            return _identified[model]
    found = game_near(model.path) if model.path is not None else None
    with _identified_lock:
        # Another thread may have read it meanwhile
        return _identified.setdefault(model, found)


def game_near(path: Path) -> Identification | None:
    """Identify nearby game metadata without using the dump directory's name."""
    for directory in folders_up(path, DUMP_ROOTS):
        found: set[Game] = set()
        for folder in (directory, directory / "Sound", directory / "romfs" / "Sound",
                       directory / "base" / "romfs" / "Sound"):
            try:
                configs = sorted(folder.glob("Product.*.alto__AltoConfig.bgyml"))
            except OSError:
                continue
            for config in configs:
                data = read_bounded(config, METADATA_LIMIT)
                game = CONFIGS.get(hashlib.sha256(data).hexdigest()) if data is not None else None
                if game is not None:
                    found.add(game)
        if found:
            return Identification(found.pop(), "config") if len(found) == 1 else None
        for executable in (directory / "exefs", directory / "base" / "exefs"):
            data = read_bounded(executable / "main.npdm", METADATA_LIMIT)
            program = program_id(data) if data is not None else None
            game = PROGRAMS.get(program) if program is not None else None
            if game is not None:
                return Identification(game, "program")
    return None


def program_id(data: bytes) -> int | None:
    """Read the program ID of a bounded NPDM ACI0 section, if present."""
    if len(data) < 0x78 or data[:4] != b"META":
        return None
    offset, size = struct.unpack_from("<II", data, 0x70)
    if offset < 0x80 or size < 0x18 or offset + size > len(data):
        return None
    if data[offset:offset + 4] != b"ACI0":
        return None
    return struct.unpack_from("<Q", data, offset + 0x10)[0]
