import threading
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path

from gui_lib import Event

from pysar.ui.app.preferences import Preferences

KEY = "recentArchives"
LIMIT = 20


@dataclass(frozen=True)
class Recent:
    """An archive listed in Open Recent and on the start page.

    The game title and platform label are optional. A value of None means the
    information was not available when the archive was recorded.
    """

    path: Path
    game: str | None = None
    platform: str | None = None


class Recents:
    """The recently opened archives, newest first, stored in Preferences."""

    def __init__(self, preferences: Preferences | None = None) -> None:
        self._preferences = preferences or Preferences()
        self._lock = threading.Lock()

        # Notify menus after the updated list has been stored. The event
        # carries this Recents instance so listeners can read the new entries.
        self.changed = Event("recents changed")

    def entries(self) -> list[Recent]:
        stored = self._preferences.get(KEY)
        if not isinstance(stored, list):
            return []

        entries = []
        for value in stored:
            recent = _recent(value)
            if recent is not None:
                entries.append(recent)

        return entries[:LIMIT]

    def paths(self) -> list[Path]:
        return [recent.path for recent in self.entries()]

    def remember(self, path: str | Path, game: str | None = None, platform: str | None = None) -> None:
        """Record an archive as the most recently opened entry.

        The path is resolved before comparing it with existing entries. If no
        platform is provided, an existing entry retains its platform label.
        """
        resolved = Path(path).resolve()

        def change(entries: list[Recent]) -> list[Recent]:
            known = None
            for other in entries:
                if other.path == resolved:
                    known = other.platform
                    break

            opened = Recent(resolved, game or None, platform or known)
            return [opened, *(other for other in entries if other.path != resolved)]

        self._change(change)

    def forget(self, path: str | Path) -> None:
        gone = Path(path).resolve()
        self._change(lambda entries: [other for other in entries if other.path != gone])

    def clear(self) -> None:
        self._change(lambda entries: [])

    def fill_in_games(self, find: Callable[[Path], str | None]) -> None:
        """Look up game titles for recent archives that have no recorded title.

        The find function receives an archive path and returns its game title
        or None. Lookups run on the calling thread and may read files.

        A title recorded by another thread during the lookup is preserved.
        """
        found = {recent.path: find(recent.path) for recent in self.entries() if recent.game is None}

        def change(entries: list[Recent]) -> list[Recent]:
            updated = []
            for recent in entries:
                if recent.game is None:
                    recent = replace(recent, game=found.get(recent.path))
                updated.append(recent)

            return updated

        self._change(change)

    def _change(self, change: Callable[[list[Recent]], list[Recent]]) -> None:
        with self._lock:
            before = self.entries()
            after = change(before)[:LIMIT]
            if after == before:
                return

            self._preferences.set(KEY, [_stored(recent) for recent in after])
        self.changed.emit(self)


def _recent(stored: object) -> Recent | None:
    """Read a stored entry. Pysar used to store bare path strings."""
    if isinstance(stored, str):
        if stored:
            return Recent(Path(stored))

        return None

    if not isinstance(stored, dict):
        return None

    path, game, platform = stored.get("path"), stored.get("game"), stored.get("platform")
    if not isinstance(path, str) or not path:
        return None

    return Recent(
        Path(path),
        game if isinstance(game, str) and game else None,
        platform if isinstance(platform, str) and platform else None,
    )


def _stored(recent: Recent) -> dict[str, str]:
    stored = {"path": str(recent.path)}
    if recent.game:
        stored["game"] = recent.game
    if recent.platform:
        stored["platform"] = recent.platform

    return stored
