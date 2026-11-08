"""Warnings for DS and JAudio2 archives whose files grew past the game's memory budget.

DS games load sound archive files into memory sized for the shipped files. A file that
grew past its original size may not load in the game, and neither may the groups that
load it. pysar_core finds these (Archive.memory_growth()). memory_warning() builds the
quiet warning shown after a save (web/src/shell/ArchiveErrors.tsx). memory_problems()
lists the same growth item by item for the Problems view (problems.py) before any save.

JAudio2 archives work the same way: the BAA, the .aw files and the music sequences load
into memory sized for the shipped files (pysar_core's model/jaudio2/memory.py).

Nothing here can know how much room a game has left. The wording says "may" for that reason.
"""

from typing import Any, NamedTuple

from pysar_core import Archive, Family, Platform
from pysar_core.model.files import WaveArchive
from pysar_core.model.items import describe

# The most names a warning lists. The rest are counted.
NAMES_SHOWN = 6


class Grown(NamedTuple):
    """One thing that takes more of the game's memory than when the archive opened.

    Attributes:
        message: The problem as the Problems view shows it.
        sound: The pysar_core model item of the sound that plays it, None if there's none.
    """
    message: str
    sound: Any = None


def memory_problems(model: Any) -> list[Grown]:
    """List each file, group and table of an archive that grew since it opened.

    Covers DS archives (files, groups, INFO and FAT) and JAudio2 archives. Other platforms
    get an empty list. Only reads the model.

    Raises:
        PysarCoreError: Like pysar_core's memory_growth(), for an archive that can't be saved.
    """
    if getattr(model, "family", None) is Family.JAUDIO2:
        return _jaudio_problems(model)
    if model.platform is not Platform.DS:
        return []
    from pysar_core.model.nitro.memory import memory_growth
    growth = memory_growth(model)
    found = []
    for grown in growth.files:
        subject = describe(grown.items[0]) if grown.items else "a file"
        found.append(Grown(f"The file of {subject} grew by {_bytes(grown.size - grown.loaded_size)} to "
                           f"{_bytes(grown.size)}: the game may not have room for it",
                           grown.sounds[0] if grown.sounds else None))
    for group in growth.groups:
        found.append(Grown(f"{describe(group.group)} loads {_bytes(group.size - group.loaded_size)} more than it did, "
                           f"{_bytes(group.size)} in all: the game may not have room for it"))
    if growth.tables is not None:
        loaded, size = growth.tables
        found.append(Grown(f"The list of sounds and files (INFO and FAT) grew by {_bytes(size - loaded)} to "
                           f"{_bytes(size)}: the game keeps it in memory too"))
    return found


def _jaudio_problems(model: Any) -> list[Grown]:
    """memory_problems() for a JAudio2 archive, including scene-bound banks."""
    return [*_jaudio_grown(model), *_scene_bound(model)]


def _jaudio_grown(model: Any) -> list[Grown]:
    """List the .aw files, sequences and BAA of a JAudio2 archive that grew."""
    from pysar_core.model.jaudio2.memory import memory_growth
    growth = memory_growth(model)
    found = []
    for grown in growth.files:
        grew = f"grew by {_bytes(grown.size - grown.loaded_size)} to {_bytes(grown.size)}"
        if isinstance(grown.file, WaveArchive):
            played = f", the waves of {describe(grown.items[0])}," if grown.items and grown.items[0] is not grown.file else ""
            found.append(Grown(f"{grown.file.name}.aw{played} {grew}: the game's audio memory may not have room for it"))
        else:
            subject = describe(grown.sounds[0]) if grown.sounds else "a sound"
            found.append(Grown(f"The sequence of {subject} {grew}: the game may not have room for it",
                               grown.sounds[0] if grown.sounds else None))
    if growth.tables is not None:
        loaded, size = growth.tables
        found.append(Grown(f"The sound archive (its BAA) grew by {_bytes(size - loaded)} to {_bytes(size)}: "
                           "the game keeps it in memory too"))
    return found


def _scene_bound(model: Any) -> list[Grown]:
    """List banks whose waves all sit in an .aw file the game loads only in some scenes.

    Importing a SoundFont into a bank can cause this (pysar_core's scene_bound_banks()).
    """
    from pysar_core.model.jaudio2.memory import scene_bound_banks
    found = []
    for bank, wave_archive in scene_bound_banks(model):
        name = f"{wave_archive.name}.aw"
        found.append(Grown(f"{describe(bank)} has its waves in {name} alone, which the game loads only for the "
                           f"scenes that need it: its notes play only where {name} is loaded"))
    return found


def _bytes(count: int) -> str:
    """Format a size in bytes below 10 KB and in KB from there."""
    return f"{count:,} bytes" if count < 10 * 1024 else f"{count / 1024:,.1f} KB"


def memory_warning(archive: Archive, name: str) -> dict[str, str] | None:
    """Build the warning for an archive that was just saved. Call with the session's lock held.

    Args:
        name: The archive's file name, like en.sdat.

    Returns:
        An ArchiveError (web/shared/archives.ts), or None if nothing takes more memory than
        when the archive opened.
    """
    if getattr(archive, "family", None) is Family.JAUDIO2:
        return _jaudio_warning(archive, name)
    if archive.platform is not Platform.DS:
        return None
    growth = archive.memory_growth()
    files, groups, tables = tuple(growth.files), tuple(growth.groups), growth.tables
    if not files and not groups and tables is None:
        return None
    group_names = _listed([group.group.name for group in groups])
    lines = []
    if files:
        count = len(files)
        title = f"{_count(count, 'file')} in {name} grew past {'its' if count == 1 else 'their'} original size"
        # A file shared by several items (a sequence two sounds play) is named after the first
        listed = _listed([grown.items[0].name if grown.items else None for grown in files])
        lines.append("DS games load files into memory sized for the original, so "
                     f"{'it' if count == 1 else 'these'} may not play in the game: {listed}.")
        if len(groups) == 1:
            lines.append(f"The group {group_names} loads more than before, too.")
        elif groups:
            lines.append(f"The groups {group_names} load more than before, too.")
    elif groups:
        count = len(groups)
        title = f"{_count(count, 'group')} in {name} load{'s' if count == 1 else ''} more than before"
        lines.append("DS games load groups into memory sized for the original, so "
                     f"{'it' if count == 1 else 'these'} may not load in the game: {group_names}.")
    else:
        title = f"The list of sounds and files in {name} grew past its original size"
        lines.append("DS games keep it in memory sized for the original, so the game may not have room for it.")
    if tables is not None and (files or groups):
        lines.append("The archive's list of sounds and files grew as well, which the game keeps in memory too.")
    return {"title": title, "message": "\n".join(lines), "kind": "warning"}


def _jaudio_warning(archive: Archive, name: str) -> dict[str, str] | None:
    """memory_warning() for a JAudio2 archive."""
    grown, bound = _jaudio_grown(archive.model), _scene_bound(archive.model)
    if not grown and not bound:
        return None
    lines = []
    if grown:
        count = len(grown)
        title = f"{_count(count, 'file')} of {name} grew past {'its' if count == 1 else 'their'} original size"
        lines += ["The game loads its sound archive, its waves and its music into memory sized for the "
                  f"original, so {'it' if count == 1 else 'these'} may not play in the game:",
                  *(each.message for each in grown[:NAMES_SHOWN])]
        if count > NAMES_SHOWN:
            lines.append(f"And {count - NAMES_SHOWN} more.")
    else:
        count = len(bound)
        title = f"{_count(count, 'bank')} of {name} play{'s' if count == 1 else ''} only in some scenes"
    lines += [each.message for each in bound[:NAMES_SHOWN]]
    return {"title": title, "message": "\n".join(lines), "kind": "warning"}


def _count(count: int, noun: str) -> str:
    return f"{count} {noun}{'' if count == 1 else 's'}"


def _listed(names: list[str | None]) -> str:
    """Join names as "A, B and C", up to NAMES_SHOWN of them with the rest counted."""
    shown = [each or "unnamed" for each in names[:NAMES_SHOWN]]
    rest = len(names) - len(shown)
    if rest:
        return f"{', '.join(shown)} and {rest} more"
    if len(shown) < 2:
        return "".join(shown)
    return f"{', '.join(shown[:-1])} and {shown[-1]}"
