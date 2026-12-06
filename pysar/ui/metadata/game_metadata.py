from pathlib import Path

from pysar_core import Platform

from pysar.ui.metadata.common import GameMetadata, folders_up
from pysar.ui.metadata.console_metadata import read_console_metadata
from pysar.ui.metadata.handheld_metadata import read_handheld_metadata

# A dump's filesystem root identifies its owning directory. Searching
# above that could pick up a different game's metadata.
DUMP_ROOTS = ("romfs", "RomFS", "content", "files", "exefs", "ExeFS")


def metadata_near(path: Path, platform: Platform) -> GameMetadata | None:
    """Find a game's title and icon in the archive or nearby dump directories.

    DS ROMs are checked directly. Other archives are identified through known
    metadata files in their enclosing directories. Return None if no readable
    metadata is found.
    """
    if platform is Platform.DS and path.suffix.lower() in (".nds", ".srl"):
        result = read_handheld_metadata(path)
        if result is not None:
            return result

    if platform in (Platform.DS, Platform.THREE_DS):
        reader = read_handheld_metadata
    else:
        reader = read_console_metadata

    for directory in folders_up(path, DUMP_ROOTS):
        for candidate in candidates(directory, platform):
            result = reader(candidate)
            if result is not None:
                return result

    return None


def candidates(directory: Path, platform: Platform) -> tuple[Path, ...]:
    """Return conventional metadata file paths under directory for platform."""
    if platform in (Platform.GAMECUBE, Platform.WII):
        relative = ("opening.bnr", "files/opening.bnr", "DATA/files/opening.bnr")
    elif platform is Platform.WII_U:
        relative = ("meta.xml", "meta/meta.xml")
    elif platform is Platform.THREE_DS:
        relative = (
            "icon",
            "icon.bin",
            "icon.smdh",
            "smdh.bin",
            "exefs/icon",
            "exefs/icon.bin",
            "exefs/icon.smdh",
            "ExeFS/icon",
            "ExeFS/icon.bin",
            "ExeFS/icon.smdh",
        )
    elif platform is Platform.DS:
        relative = ("banner.bin", "banner.bnr", "data/banner.bin")
    elif platform in (Platform.SWITCH, Platform.SWITCH_2):
        relative = (
            "control.nacp",
            "control/control.nacp",
            "Control/control.nacp",
            "base/control.nacp",
            "base/control/control.nacp",
        )
    else:
        relative = ()

    return tuple(directory / name for name in relative)
