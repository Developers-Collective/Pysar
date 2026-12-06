import logging
import threading
from collections import defaultdict
from collections.abc import Hashable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypeVar

from pysar_core import Family, FileArchive, Platform
from pysar_core.model.families import root_in

from pysar.ui.app.preferences import Preferences
from pysar.ui.metadata.banner_titles import BANNER_READ, banner_title
from pysar.ui.metadata.game_metadata import metadata_near

logger = logging.getLogger(__name__)

Key = TypeVar("Key", bound=Hashable)

# The disc's banner. It has the game's title in each language.
BANNER = "opening.bnr"

# Where a disc dump keeps the banner, relative to a folder above the archive's.
# Dolphin and WIT put it next to game folders or under files/ when extracting
# a whole partition.
BANNER_PLACES = (Path(BANNER), Path("files", BANNER), Path("DATA", "files", BANNER))

# Search at most three parent folders for the banner.
BANNER_LEVELS = 3

# Folder names that don't tell one dump or mod from another: dump tools' folders
# (Dolphin, WIT) and common system folders. Compared casefolded.
GENERIC = frozenset(
    (
        "extracted",
        "extract",
        "files",
        "data",
        "content",
        "contents",
        "root",
        "sys",
        "disc",
        "disk",
        "game",
        "games",
        "dump",
        "partition",
        "audiores",
        "desktop",
        "downloads",
        "documents",
        "users",
        "home",
        "volumes",
        "mnt",
        "media",
        "private",
        "tmp",
        "var",
    )
)

# Narrow platform detection by extension. Unlisted paths try every platform.
SUFFIX_PLATFORMS = {
    ".nds": (Platform.DS,),
    ".srl": (Platform.DS,),
    ".sdat": (Platform.DS,),
    ".bcsar": (Platform.THREE_DS,),
    ".brsar": (Platform.WII,),
    ".bfsar": (Platform.WII_U, Platform.SWITCH, Platform.SWITCH_2),
}

# Keep at most 500 tab names in Preferences, dropping the oldest first.
NAMES_LIMIT = 500

# Limit user-supplied tab names to 120 characters.
NAME_LENGTH = 120


@dataclass(frozen=True)
class Naming:
    """An archive's tab name before any user rename."""

    title: str

    # The muted part after the title: the opened folder (like AudioRes) or its
    # root file. An Alto recording with game metadata shows its filename. The
    # page shows a ROM archive's inner path separately.
    subtitle: str | None = None

    # The archive's folder path, even when opened through its root file. Tab
    # renames use this path. None for an archive that's a single file.
    folder: Path | None = None

    # Game title, metadata source and optional artwork as a local data URI.
    game: str | None = None
    game_from: str | None = None
    icon: str | None = None


def naming_of(path: Path, archive: Any) -> Naming:
    """Determine an archive's tab title and associated game metadata.

    Call with the session lock held. Alto recordings with a metadata title
    show that title with their filename as the subtitle. Other standalone
    sound files keep their filenames and use nearby metadata for their game
    title and icon.
    """
    if isinstance(archive, FileArchive):
        found = None
        if path.exists():
            found = metadata_near(path, archive.platform)
        if found is None or not found.title:
            return Naming(path.name)

        if archive.family is Family.ALTO:
            return Naming(found.title, path.name, None, found.title, found.source, found.icon)

        return Naming(path.name, None, None, found.title, found.source, found.icon)

    folder = archive_folder(path)
    metadata = metadata_near(path, archive.platform)

    # A ROM already has an inner archive path as its subtitle in the UI.
    inside = archive.opened_from
    subtitle = None if inside is not None and archive.path is None else path.name
    if metadata is not None and metadata.title:
        return Naming(metadata.title, subtitle, folder, metadata.title, metadata.source, metadata.icon)

    if folder is None:
        return Naming(path.name)

    above = folder_title(folder)
    if above is not None:
        return Naming(above, path.name, folder)

    return Naming(path.name, None, folder)


def game_title_near(path: Path) -> str | None:
    """Find a game title from metadata near the given archive path.

    The archive is not opened. Return None if no title is available.
    """
    try:
        if not path.exists():
            return None

        for platform in SUFFIX_PLATFORMS.get(path.suffix.lower(), tuple(Platform)):
            metadata = metadata_near(path, platform)
            if metadata is not None and metadata.title:
                return metadata.title

    except (OSError, ValueError):
        logger.warning("couldn't look for the game of %s", path, exc_info=True)

    return None


def archive_folder(path: Path) -> Path | None:
    """Return the archive folder identified by a folder path or its root file.

    Returns None for an archive that's a single file.
    """
    try:
        if path.is_dir():
            return path

        root = root_in(path.parent)
        if root is not None and root.resolve() == path.resolve():
            return path.parent

        return None
    except (OSError, ValueError):
        return None


def banner_title_near(folder: Path) -> str | None:
    """Read the game title from a disc banner near an archive's folder.

    Returns None if there's no banner or it has no title.
    """
    banner = banner_near(folder)
    if banner is None:
        return None

    try:
        with banner.open("rb") as file:
            return banner_title(file.read(BANNER_READ))
    except OSError:
        logger.warning("couldn't read %s", banner, exc_info=True)
        return None


def banner_near(folder: Path) -> Path | None:
    """Find the nearest disc banner in folder or the folders above it.

    Check folder first, then up to BANNER_LEVELS parents. At each level,
    check every location in BANNER_PLACES.
    """
    above = folder
    for level in range(BANNER_LEVELS + 1):
        if level:
            if above.parent == above:
                break

            above = above.parent
        for place in BANNER_PLACES:
            candidate = above / place
            try:
                if candidate.is_file():
                    return candidate
            except OSError:
                continue

    return None


def folder_title(folder: Path) -> str | None:
    """Return the nearest parent folder name that identifies the archive.

    Skips GENERIC names and the folder's own name, and stops at the user's home
    folder. Returns None if no folder qualifies.
    """
    home = _home()
    own = folder.name.casefold()
    for above in folder.parents:
        if above == home or above.parent == above:
            break

        name = above.name
        if name and name.casefold() not in GENERIC and name.casefold() != own:
            return name

    return None


def _home() -> Path | None:
    try:
        return Path.home().resolve()
    except (OSError, RuntimeError):
        return None


def qualifiers(labels: Mapping[Key, tuple[str, Path]]) -> dict[Key, str]:
    """Return path qualifiers for archives that share the same tab label.

    Labels are compared case-insensitively. Duplicate labels receive the
    shortest unique sequence of parent folder names, such as galaxy_usa or
    Mods/Kaizo. Prefer nearby folders and omit generic names where possible.
    Use the complete parent path if no shorter qualifier is unique.

    Args:
        labels: Each archive's label (title plus subtitle)
            and opened path, by key.

    Returns:
        A qualifier for each key whose label clashes. Other keys are left out.
    """
    groups: dict[str, list[Key]] = defaultdict(list)
    for key, (label, _) in labels.items():
        groups[label.casefold()].append(key)
    found: dict[Key, str] = {}
    for keys in groups.values():
        if len(keys) < 2:
            continue

        every, telling = {}, {}
        for key in keys:
            names = _folders(labels[key][1])
            every[key] = names
            telling[key] = [name for name in names if name.casefold() not in GENERIC]
        for key in keys:
            others = [telling[other] for other in keys if other != key]
            piece = _shortest_unique(telling[key], others)
            if not piece:
                others = [every[other] for other in keys if other != key]
                piece = _shortest_unique(every[key], others)
            if piece:
                found[key] = "/".join(reversed(piece))
            else:
                found[key] = str(labels[key][1].parent)
    return found


def _folders(path: Path) -> list[str]:
    """List the names of a path's parent folders, nearest first.

    A Windows drive counts as a folder name.
    """
    parts = list(path.parent.parts)
    if parts and parts[0] == path.parent.anchor:
        drive = parts.pop(0).rstrip("\\/")
        if drive:
            parts.insert(0, drive)
    return parts[::-1]


def _shortest_unique(names: list[str], others: list[list[str]]) -> list[str] | None:
    """Find the shortest run of names that none of others contains.

    Runs nearer the start of names win a tie.
    """
    folded = [name.casefold() for name in names]
    others_folded = []
    for other in others:
        others_folded.append([name.casefold() for name in other])
    for length in range(1, len(names) + 1):
        for start in range(len(names) - length + 1):
            run = folded[start : start + length]
            if not any(_has_run(other, run) for other in others_folded):
                return names[start : start + length]

    return None


def _has_run(names: list[str], run: list[str]) -> bool:
    return any(names[start : start + len(run)] == run for start in range(len(names) - len(run) + 1))


def clean_name(name: Any) -> str | None:
    """Normalize a tab name the user typed.

    Collapse whitespace and remove unprintable characters, then truncate to
    NAME_LENGTH characters.

    Returns:
        The cleaned name, or None for an empty input. None restores the tab's
        automatically chosen name.

    Raises:
        TypeError: If name isn't a str or None.
    """
    if name is None:
        return None

    if not isinstance(name, str):
        raise TypeError(f"tab name must be a str or None, got {type(name).__name__}")

    printable = "".join(char for char in name if char.isprintable() or char.isspace())
    cleaned = " ".join(printable.split())
    return cleaned[:NAME_LENGTH].rstrip() or None


class TabNames:
    """Store custom tab names and restore them when an archive is reopened.

    Names are keyed by the opened path and the inner path for archives in a
    ROM. A folder archive uses its folder path. Without Preferences the names
    last only while Pysar runs.
    """

    KEY = "tabNames"

    def __init__(self, preferences: Preferences | None = None) -> None:
        self._preferences = preferences
        self._lock = threading.Lock()

        # Saved name records, newest first. Loaded on first use.
        self._entries: list[dict[str, Any]] | None = None

    def get(self, path: Path, inner: str | None = None) -> str | None:
        key = (str(path), inner)
        with self._lock:
            for entry in self._read():
                if (entry["path"], entry["inner"]) == key:
                    return entry["name"]

        return None

    def set(self, path: Path, inner: str | None, name: str | None) -> None:
        """Store a custom tab name, or remove it if name is None."""
        key = (str(path), inner)
        with self._lock:
            before = self._read()
            after = [entry for entry in before if (entry["path"], entry["inner"]) != key]
            if name is not None:
                after.insert(0, {"path": key[0], "inner": inner, "name": name})
            after = after[:NAMES_LIMIT]
            if after == before:
                return

            self._entries = after
            if self._preferences is not None:
                self._preferences.set(self.KEY, after)

    def _read(self) -> list[dict[str, Any]]:
        """Load valid saved names on first use. Call with the lock held."""
        if self._entries is not None:
            return self._entries

        stored = None
        if self._preferences is not None:
            stored = self._preferences.get(self.KEY)
        if not isinstance(stored, list):
            self._entries = []
            return self._entries

        entries = []
        for entry in stored:
            if not isinstance(entry, dict):
                continue

            path, inner, name = entry.get("path"), entry.get("inner"), entry.get("name")
            if not isinstance(path, str) or not isinstance(inner, str | None) or not isinstance(name, str) or not name:
                continue

            entries.append({"path": path, "inner": inner, "name": name})
            if len(entries) == NAMES_LIMIT:
                break

        self._entries = entries
        return self._entries
