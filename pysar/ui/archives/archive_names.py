"""Tab names for open archives.

naming_of() decides an archive's title and muted subtitle (ArchiveDocument's title, subtitle
and qualifier in web/shared/archives.ts). The window title, the sound list header and
Archive Info use the same name.

The title comes from the first of these that applies:

1. Console metadata or a ROM banner near the file. These can also supply artwork.
2. A known Switch game, found by program ID or audio configuration (metadata/switch_games.py).
3. The game the sounds belong to (GAMES), matched by a digest of the sound names or by
   the stream file prefix.
4. For a folder archive, the nearest parent folder whose name isn't in GENERIC, like
   "MyMod / AudioRes". Otherwise the file name, like smg.brsar.

qualifiers() tells apart archives open at once that would get the same label. Like VS Code
does for files of the same name, each gets the shortest piece of its path that differs.

Users can also rename a tab. TabNames keeps those names per path in Preferences. Renaming
never touches the archive's files.
"""

import hashlib
import logging
import threading
from collections import defaultdict
from collections.abc import Hashable, Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypeVar

from pysar_core import FileKind, Platform
from pysar_core.model.families import root_in

from pysar.ui.app.preferences import Preferences
from pysar.ui.metadata.banner_titles import BANNER_READ, banner_title
from pysar.ui.metadata.game_metadata import metadata_near
from pysar.ui.metadata.switch_games import game_near, identify

logger = logging.getLogger(__name__)

Key = TypeVar("Key", bound=Hashable)

# The disc's banner. It has the game's title in each language.
BANNER = "opening.bnr"
# Where a disc dump keeps the banner, relative to a folder above the archive's. Dolphin and
# WIT put it next to the game's folders, or under files/ for a whole-partition extract.
BANNER_PLACES = (Path(BANNER), Path("files", BANNER), Path("DATA", "files", BANNER))
# How many folders above the archive's own folder to search for the banner
BANNER_LEVELS = 3
# Folder names that don't tell one dump or mod from another: dump tools' folders
# (Dolphin, WIT) and common system folders. Compared casefolded.
GENERIC = frozenset(name.casefold() for name in (
    "extracted", "extract", "files", "DATA", "data", "content", "contents", "root", "sys", "disc", "disk",
    "game", "games", "dump", "partition", "AudioRes",
    "Desktop", "Downloads", "Documents", "Users", "home", "Volumes", "mnt", "media", "private", "tmp", "var"))

# The consoles an archive file can be from, by its extension. Other files and folders try all.
SUFFIX_PLATFORMS = {
    ".nds": (Platform.DS,), ".srl": (Platform.DS,), ".sdat": (Platform.DS,), ".bcsar": (Platform.THREE_DS,),
    ".brsar": (Platform.WII,), ".bfsar": (Platform.WII_U, Platform.SWITCH, Platform.SWITCH_2),
}
# The most tab names kept in Preferences. The oldest are dropped first.
NAMES_LIMIT = 500
# The longest name a tab can have
NAME_LENGTH = 120


@dataclass(frozen=True)
class Game:
    """A game Pysar recognizes by its sounds (game_of())."""
    name: str
    # names_digest() of each known version. An unmodified game matches one of these.
    digests: frozenset[str] = frozenset()
    # Case-insensitive stream file prefix. Matches mods with new sounds too, if most
    # streams still have it.
    stream_prefix: str | None = None


# JAudio games recognized by their sounds. Only digests are stored, no game data.
# Some SMG2 streams also start with smg_, but its own smg2_ ones are the majority.
# Luigi's Mansion's digest is of the names pysar_core makes up, since the disc names none.
GAMES = (
    Game("Super Mario Galaxy", digests=frozenset({"7bbc1f980c5a288f"}), stream_prefix="smg_"),
    Game("Super Mario Galaxy 2", digests=frozenset({"f2ace19c4e3ea279"}), stream_prefix="smg2_"),
    Game("Luigi's Mansion", digests=frozenset({"ddbea5756aa1bfbe"})),
    Game("Mario Kart: Double Dash!!", digests=frozenset({"8803f7344d15f9d1"})),
)


@dataclass(frozen=True)
class Naming:
    """An archive's tab name before any user rename."""
    title: str
    # The muted part after the title: the opened folder (like AudioRes) or its root file.
    # None for a standalone file or an archive in a ROM. The page shows the inner path then.
    subtitle: str | None = None
    # The folder archive, also when opened through its root file. Tab renames are stored
    # under this path. None for an archive that's a single file.
    folder: Path | None = None
    # The game and where that came from, like "sounds" or a metadata source.
    # icon is a local raster data URI.
    game: str | None = None
    game_from: str | None = None
    icon: str | None = None


def naming_of(path: Path, archive: Any) -> Naming:
    """Work out an archive's Naming. Call with the session's lock held.

    StatePublisher caches the result while the archive is open.
    """
    folder = archive_folder(path)
    metadata = metadata_near(path, archive.platform)
    # A ROM already has an inner archive path as its subtitle in the UI.
    inside = archive.opened_from
    subtitle = None if inside is not None and archive.path is None else path.name
    if metadata is not None and metadata.title:
        return Naming(metadata.title, subtitle, folder, metadata.title, metadata.source, metadata.icon)
    icon = metadata.icon if metadata is not None else None
    identity = identify(archive)
    if identity is not None:
        return Naming(identity.game.name, subtitle, folder, identity.game.name, identity.source, icon)
    game = game_of(archive)
    if game is not None:
        return Naming(game, subtitle, folder, game, "sounds", icon)
    if folder is None:
        return Naming(path.name)
    above = folder_title(folder)
    return Naming(above, path.name, folder) if above is not None else Naming(path.name, None, folder)


def game_title_near(path: Path) -> str | None:
    """Find an archive's game from metadata near it, without opening the archive.

    Covers the first two sources of naming_of(). A game told only by its sounds needs the
    archive open. Returns None when nothing names one.
    """
    try:
        if not path.exists():
            return None
        for platform in SUFFIX_PLATFORMS.get(path.suffix.lower(), tuple(Platform)):
            metadata = metadata_near(path, platform)
            if metadata is not None and metadata.title:
                return metadata.title
        identity = game_near(path)
    except (OSError, ValueError):
        logger.warning("couldn't look for the game of %s", path, exc_info=True)
        return None
    return identity.game.name if identity is not None else None


def archive_folder(path: Path) -> Path | None:
    """Get the folder archive that path is or is the root file of.

    Returns None for an archive that's a single file.
    """
    try:
        if path.is_dir():
            return path
        root = root_in(path.parent)
        return path.parent if root is not None and root.resolve() == path.resolve() else None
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
    """Find the nearest disc banner in folder or up to BANNER_LEVELS folders above it.

    Each level is checked at every place in BANNER_PLACES.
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


def game_of(archive: Any, games: Iterable[Game] | None = None) -> str | None:
    """Recognize an archive's game by its sounds. Call with the session's lock held.

    Matches names_digest() against each game's digests first. Failing that, picks a game
    whose stream_prefix more than half the archive's stream files start with.

    Args:
        games: The games to check. Defaults to GAMES.

    Returns:
        The game's name, or None if no game matches.
    """
    games = GAMES if games is None else tuple(games)
    try:
        digest = names_digest(archive)
        found = next((game.name for game in games if digest in game.digests), None)
        if found is not None:
            return found
        streams = stream_names(archive)
    except Exception:
        # A tab name isn't worth failing the open over
        logger.exception("couldn't recognize the game of an archive")
        return None
    if not streams:
        return None
    for game in games:
        prefix = game.stream_prefix
        if prefix and sum(name.startswith(prefix.casefold()) for name in streams) * 2 > len(streams):
            return game.name
    return None


def names_digest(archive: Any) -> str:
    """Hash the archive's sound names in order. Call with the session's lock held.

    Returns the first 16 hex digits of the SHA-256 of the names joined by newlines.
    """
    names = "\n".join(sound.name or "" for sound in archive.sounds)
    return hashlib.sha256(names.encode("utf-8")).hexdigest()[:16]


def stream_names(archive: Any) -> list[str]:
    """List the casefolded names of an archive's external stream files.

    Call with the session's lock held.
    """
    return [Path(file.external_path).name.casefold() for file in archive.model.files
            if file.is_external and file.kind in (None, FileKind.STREAM) and file.external_path]


def folder_title(folder: Path) -> str | None:
    """Get the name of the nearest parent folder that identifies a folder archive.

    Skips GENERIC names and the folder's own name, and stops at the user's home folder.
    Returns None if no folder qualifies.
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
    """Find path pieces that tell apart archives with the same label.

    Labels are compared case-insensitively. For each clash, the shortest run of parent
    folder names unique to that archive wins, nearest first, like galaxy_usa or Mods/Kaizo.
    GENERIC folder names count only if the others don't settle it. As a last resort the
    whole parent folder path is used.

    Args:
        labels: Each archive's label (title plus subtitle) and opened path, by key.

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
        paths = {key: labels[key][1] for key in keys}
        every = {key: _folders(path) for key, path in paths.items()}
        telling = {key: [name for name in names if name.casefold() not in GENERIC] for key, names in every.items()}
        for key in keys:
            piece = (_shortest_unique(telling[key], [telling[other] for other in keys if other != key])
                     or _shortest_unique(every[key], [every[other] for other in keys if other != key]))
            found[key] = "/".join(reversed(piece)) if piece else str(paths[key].parent)
    return found


def _folders(path: Path) -> list[str]:
    """List the names of a path's parent folders, nearest first, including a Windows drive."""
    parts = list(path.parent.parts)
    if parts and parts[0] == path.parent.anchor:
        drive = parts.pop(0).rstrip("\\/")
        if drive:
            parts.insert(0, drive)
    return parts[::-1]


def _shortest_unique(names: list[str], others: list[list[str]]) -> list[str] | None:
    """Find the shortest run of names that none of others contains, nearest first."""
    folded = [name.casefold() for name in names]
    others_folded = [[name.casefold() for name in other] for other in others]
    for length in range(1, len(names) + 1):
        for start in range(len(names) - length + 1):
            run = folded[start:start + length]
            if not any(_has_run(other, run) for other in others_folded):
                return names[start:start + length]
    return None


def _has_run(names: list[str], run: list[str]) -> bool:
    return any(names[start:start + len(run)] == run for start in range(len(names) - len(run) + 1))


def clean_name(name: Any) -> str | None:
    """Normalize a tab name the user typed.

    Collapses whitespace, drops unprintable characters and cuts it to NAME_LENGTH.

    Returns:
        The cleaned name, or None for None or a blank name (the tab gets its own name back).

    Raises:
        TypeError: If name isn't a str or None.
    """
    if name is None:
        return None
    if not isinstance(name, str):
        raise TypeError(f"tab name must be a str or None, got {type(name).__name__}")
    cleaned = " ".join("".join(char for char in name if char.isprintable() or char.isspace()).split())
    return cleaned[:NAME_LENGTH].rstrip() or None


class TabNames:
    """The names users gave tabs, stored in Preferences.

    Keyed by the opened path (the folder for a folder archive) and, for an archive in a ROM,
    its inner path. Without Preferences the names last only while Pysar runs.
    """

    KEY = "tabNames"

    def __init__(self, preferences: Preferences | None = None) -> None:
        self._preferences = preferences
        self._lock = threading.Lock()
        # [{"path", "inner", "name"}], newest first. Loaded on first use.
        self._entries: list[dict[str, Any]] | None = None

    def get(self, path: Path, inner: str | None = None) -> str | None:
        key = (str(path), inner)
        with self._lock:
            return next((entry["name"] for entry in self._read() if (entry["path"], entry["inner"]) == key), None)

    def set(self, path: Path, inner: str | None, name: str | None) -> None:
        """Store a tab's name, or with None forget it."""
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
        """Call with the lock held."""
        if self._entries is None:
            stored = self._preferences.get(self.KEY) if self._preferences is not None else None
            self._entries = [
                {"path": entry["path"], "inner": entry.get("inner"), "name": entry["name"]}
                for entry in (stored if isinstance(stored, list) else [])
                if isinstance(entry, dict) and isinstance(entry.get("path"), str) and isinstance(entry.get("name"), str)
                and entry["name"] and isinstance(entry.get("inner"), str | None)][:NAMES_LIMIT]
        return self._entries
