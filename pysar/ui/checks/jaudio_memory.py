from typing import Any, NamedTuple

from pysar_core import Archive, Family
from pysar_core.model.files import WaveArchive
from pysar_core.model.items import describe

from pysar.ui.wording.words import plural

# Maximum names listed in a warning before summarizing the rest.
NAMES_SHOWN = 6


class Grown(NamedTuple):
    """A warning about increased audio memory use or scene-dependent waves.

    Attributes:
        message: Sentence displayed in the Problems view.
        sound: Model sound associated with the warning, or None.
    """

    message: str
    sound: Any = None


def memory_problems(model: Any) -> list[Grown]:
    """Return JAudio2 warnings for file growth and scene-dependent bank waves.

    File sizes are compared with their sizes when loaded. Other archive
    families return an empty list.
    """
    if getattr(model, "family", None) is not Family.JAUDIO2:
        return []

    return [*_jaudio_grown(model), *_scene_bound(model)]


def _jaudio_grown(model: Any) -> list[Grown]:
    """Return warnings for JAudio2 .aw files, sequences and BAA that grew."""
    from pysar_core.model.jaudio2.memory import memory_growth

    growth = memory_growth(model)
    found = []
    for grown in growth.files:
        extra = _bytes(grown.size - grown.loaded_size)
        total = _bytes(grown.size)
        grew = f"grew by {extra} to {total}"
        sound = None
        if isinstance(grown.file, WaveArchive):
            played = ""
            if grown.items and grown.items[0] is not grown.file:
                played = f", the waves of {describe(grown.items[0])},"
            message = f"{grown.file.name}.aw{played} {grew}: the game's audio memory may not have room for it"
        else:
            subject = "a sound"
            if grown.sounds:
                sound = grown.sounds[0]
                subject = describe(sound)
            message = f"The sequence of {subject} {grew}: the game may not have room for it"
        found.append(Grown(message, sound))

    if growth.tables is not None:
        loaded, size = growth.tables
        extra = _bytes(size - loaded)
        total = _bytes(size)
        message = f"The sound archive (its BAA) grew by {extra} to {total}: the game keeps it in memory too"
        found.append(Grown(message))

    return found


def _scene_bound(model: Any) -> list[Grown]:
    """Warn about banks whose waves live only in a scene-specific .aw archive.

    Importing a SoundFont into a bank can trigger this condition.
    """
    from pysar_core.model.jaudio2.memory import scene_bound_banks

    found = []
    for bank, wave_archive in scene_bound_banks(model):
        name = f"{wave_archive.name}.aw"
        message = (
            f"{describe(bank)} has its waves in {name} alone, which the game loads only for the "
            f"scenes that need it: its notes play only where {name} is loaded"
        )
        found.append(Grown(message))

    return found


def _bytes(count: int) -> str:
    """Format bytes as "1,024 bytes" below 10 KiB or "10.0 KB" from there."""
    if count < 10 * 1024:
        return f"{count:,} bytes"

    return f"{count / 1024:,.1f} KB"


def memory_warning(archive: Archive, name: str) -> dict[str, str] | None:
    """Return a post-save warning for JAudio2 audio growth or scene-only banks.

    Hold the session lock. name identifies the archive in the warning title.
    The result has title, message and kind="warning" fields. Return None for
    other archive families or when there is nothing to report.
    """
    if getattr(archive, "family", None) is not Family.JAUDIO2:
        return None

    grown = _jaudio_grown(archive.model)
    bound = _scene_bound(archive.model)
    if not grown and not bound:
        return None

    lines = []
    if grown:
        count = len(grown)
        if count == 1:
            owner, subject = "its", "It"
        else:
            owner, subject = "their", "These"
        title = f"{plural(count, 'file')} of {name} grew past {owner} original size"
        lines.append(
            "The game loads its sound archive and its waves and music into memory sized for the original. "
            f"{subject} may not play in the game:"
        )
        lines.extend(each.message for each in grown[:NAMES_SHOWN])
        if count > NAMES_SHOWN:
            lines.append(f"And {count - NAMES_SHOWN} more.")
    else:
        count = len(bound)
        verb = "plays" if count == 1 else "play"
        title = f"{plural(count, 'bank')} of {name} {verb} only in some scenes"
    lines.extend(each.message for each in bound[:NAMES_SHOWN])

    return {"title": title, "message": "\n".join(lines), "kind": "warning"}
