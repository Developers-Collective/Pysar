"""Find a game's own title and artwork beside an opened sound archive.

metadata_near() is the entry point. It checks only the conventional metadata locations
per platform, never sibling game dumps or arbitrary images. Readers bound how much they
read. Archives caches the result for the life of an open session, so publishing playback
state does no I/O.
"""

from pathlib import Path

from pysar_core import Platform

from pysar.ui.metadata.console_metadata import read_console_metadata
from pysar.ui.metadata.game_metadata_types import GameMetadata
from pysar.ui.metadata.handheld_metadata import read_handheld_metadata
from pysar.ui.metadata.nearby import folders_up

# A dump's filesystem root identifies its owning directory. Searching
# above that could pick up a different game's metadata.
DUMP_ROOTS = ("romfs", "RomFS", "content", "files", "exefs", "ExeFS")


def metadata_near(path: Path, platform: Platform) -> GameMetadata | None:
    if platform is Platform.DS and path.suffix.lower() in (".nds", ".srl"):
        result = read_handheld_metadata(path)
        if result is not None:
            return result
    for directory in folders_up(path, DUMP_ROOTS):
        for candidate in candidates(directory, platform):
            reader = read_handheld_metadata if platform in (Platform.DS, Platform.THREE_DS) else read_console_metadata
            result = reader(candidate)
            if result is not None:
                return result
    return None


def candidates(directory: Path, platform: Platform) -> tuple[Path, ...]:
    if platform in (Platform.GAMECUBE, Platform.WII):
        relative = ("opening.bnr", "files/opening.bnr", "DATA/files/opening.bnr")
    elif platform is Platform.WII_U:
        relative = ("meta.xml", "meta/meta.xml")
    elif platform is Platform.THREE_DS:
        relative = ("icon", "icon.bin", "icon.smdh", "smdh.bin", "exefs/icon", "exefs/icon.bin",
                    "exefs/icon.smdh", "ExeFS/icon", "ExeFS/icon.bin", "ExeFS/icon.smdh")
    elif platform is Platform.DS:
        relative = ("banner.bin", "banner.bnr", "data/banner.bin")
    elif platform in (Platform.SWITCH, Platform.SWITCH_2):
        relative = ("control.nacp", "control/control.nacp", "Control/control.nacp",
                    "base/control.nacp", "base/control/control.nacp")
    else:
        relative = ()
    return tuple(directory / name for name in relative)
