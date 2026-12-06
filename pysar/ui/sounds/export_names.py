import re
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from pysar_core import Platform
from pysar_core.exporting.dump import ExportTarget
from pysar_core.handles import SequenceSound

from pysar.ui.common import index_of
from pysar.ui.sounds.export_formats import CONVERT, MIDI, OPUS, Entry, ExportFormat, Track, tracks_of

# Leave room for the destination folder within Windows' 260-character limit.
LONGEST_STEM = 120
UNSAFE = re.compile(r'[\x00-\x1f<>:"/\\|?*]')

# Windows reserves these names regardless of extension.
RESERVED = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{number}" for number in range(1, 10)),
    *(f"LPT{number}" for number in range(1, 10)),
}

BANK_FILE = ".dls"

MidiBank = tuple[Entry, Any, str]


def track_stem(name: str, label: str) -> str:
    """Name a track's file like "MUS_BOSS - Track 3".

    Truncate the sound name to leave room for the track label.
    """
    suffix = f" - {label}"
    stem = name[: LONGEST_STEM - len(suffix)]

    return safe_stem(f"{stem}{suffix}")


def safe_stem(name: str) -> str:
    """Sanitize and shorten a sound name for use as a file name stem."""
    cleaned = UNSAFE.sub("_", name).strip().lstrip(".").rstrip(". ")
    cleaned = cleaned[:LONGEST_STEM].rstrip(". ")
    if not cleaned:
        return "sound"

    if cleaned.split(".", 1)[0].upper() in RESERVED:
        return f"_{cleaned}"

    return cleaned


def file_names(files: Sequence[tuple[str, str]], folder: Path, *, keep_existing: bool) -> list[str]:
    """Name files from (stem, extension) pairs, each name unique ignoring case.

    Repeats get a number, like "SE_JUMP (2).wav". Pass keep_existing=True to
    also avoid names already present in folder.
    """
    taken = set()
    if keep_existing:
        taken = names_in(folder)

    names = []
    for stem, extension in files:
        name = _free_name(stem, extension, taken)
        taken.add(name.lower())
        names.append(name)

    return names


def _free_name(stem: str, extension: str, taken: set[str]) -> str:
    """Return the first free name of "stem.ext", "stem (2).ext" and so on."""
    name, number = f"{stem}{extension}", 1
    while name.lower() in taken:
        number += 1
        name = f"{stem} ({number}){extension}"

    return name


def names_in(folder: Path) -> set[str]:
    try:
        return {path.name.lower() for path in folder.iterdir()}
    except OSError:
        return set()


def exporting_of(entries: list[Entry], examined: list[Any]) -> list[tuple[Entry, ExportFormat, list[Track]]]:
    """Return each sound that has a format, with its format and its tracks.

    examined must contain one track list or deferred header read per entry,
    in the same order. Resolve deferred reads here without the session's
    lock. Sounds with fewer than two tracks get an empty track list.
    """
    exporting = []
    for entry, found in zip(entries, examined, strict=True):
        if entry.format is None:
            continue

        tracks = tracks_of(found)
        if len(tracks) <= 1:
            tracks = []
        exporting.append((entry, entry.format, tracks))

    return exporting


def midi_banks(entries: list[Entry], model: Any) -> list[MidiBank]:
    """Return each bank used by the selected MIDI exports once.

    MIDI files contain notes and program numbers but no instruments, so their
    banks need separate exports.

    Call with the session's lock held.

    Returns:
        Each (entry, bank, name) uses the first selected sequence that plays
        the bank. Names look like "BANK_BGM". An unnamed bank uses its ID in
        model.banks, like "BANK_3".
    """
    found: dict[int, MidiBank] = {}
    for entry in entries:
        if entry.format != MIDI or not isinstance(entry.sound, SequenceSound):
            continue

        for bank in entry.sound.item.banks:
            if bank is None or id(bank) in found:
                continue

            name = bank.name or f"BANK_{index_of(model.banks, bank)}"
            found[id(bank)] = (entry, bank, name)

    return list(found.values())


def bank_targets(banks: list[MidiBank], names: list[str]) -> tuple[list[ExportTarget], dict[str, tuple[Entry, str]]]:
    """Create export targets for banks and map each path to its source sound.

    names contains one relative output path per bank, in the same order.

    Returns:
        The targets and a map from output paths to (entry, bank name). Each
        bank belongs to its first selected sequence so a failed bank export
        counts as a failure of that sound.
    """
    targets = []
    by_path = {}
    for (entry, bank, label), name in zip(banks, names, strict=True):
        path = Path(name)
        targets.append(ExportTarget(bank, path))
        by_path[name] = (entry, label)

    return targets, by_path


def export_targets(
    exporting: list[tuple[Entry, ExportFormat, list[Track]]], names: list[str]
) -> tuple[list[ExportTarget], dict[str, tuple[Entry, str]], dict[str, tuple[Entry, Platform | None]]]:
    """Create file targets and conversion requests for the selected sounds.

    names contains one relative output path per entry, in the same order.
    For a sound with split tracks, its path names the folder for those files.

    Returns:
        The targets to export without conversion, a map from all output paths
        to (entry, display name), and a map from conversion paths to (entry,
        platform). A platform of None selects the console from the extension.
    """
    targets: list[ExportTarget] = []
    by_path: dict[str, tuple[Entry, str]] = {}
    converting: dict[str, tuple[Entry, Platform | None]] = {}
    for (entry, format, tracks), name in zip(exporting, names, strict=True):
        if format.value.startswith(CONVERT):
            converting[name] = (entry, format.platform)
            by_path[name] = (entry, entry.name)
            continue

        if not tracks:
            path = Path(name)
            targets.append(ExportTarget(entry.sound.item, path, opus=format is OPUS))
            by_path[name] = (entry, entry.name)
        for number, label in tracks:
            stem = track_stem(entry.name, label)
            path = Path(name, f"{stem}{format.extension}")
            targets.append(ExportTarget(entry.sound.item, path, tracks=(number,)))
            by_path[path.as_posix()] = (entry, stem)

    return targets, by_path, converting
