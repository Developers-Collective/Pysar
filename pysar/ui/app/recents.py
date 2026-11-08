"""Keep the recently opened archives for Open Recent.

Recents stores resolved paths in Preferences, newest first and without duplicates. A DS
game's archive is remembered as its ROM. Each path keeps the game its archive belongs to,
when Pysar found one, so the menu can show the game's name.
"""

import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from gui_lib import Event

from pysar.ui.app.preferences import Preferences

KEY = "recentArchives"
LIMIT = 20


@dataclass(frozen=True)
class Recent:
    path: Path
    # The game's title from the archive's tab name, None when Pysar didn't find one
    game: str | None = None


class Recents:
    def __init__(self, preferences: Preferences | None = None) -> None:
        self._preferences = preferences or Preferences()
        self._lock = threading.Lock()
        # Emitted with the Recents after every change, for the menus
        self.changed = Event("recents changed")

    def entries(self) -> list[Recent]:
        stored = self._preferences.get(KEY)
        if not isinstance(stored, list):
            return []
        return [recent for recent in map(_recent, stored) if recent is not None][:LIMIT]

    def paths(self) -> list[Path]:
        return [recent.path for recent in self.entries()]

    def remember(self, path: str | Path, game: str | None = None) -> None:
        opened = Recent(Path(path).resolve(), game or None)
        self._change(lambda entries: [opened, *(other for other in entries if other.path != opened.path)])

    def forget(self, path: str | Path) -> None:
        gone = Path(path).resolve()
        self._change(lambda entries: [other for other in entries if other.path != gone])

    def clear(self) -> None:
        self._change(lambda entries: [])

    def fill_in_games(self, find: Callable[[Path], str | None]) -> None:
        """Look up the games of entries remembered without one, like those from before games.

        Blocks on find's file reads. Entries that change meanwhile keep their new game.
        """
        found = {recent.path: find(recent.path) for recent in self.entries() if recent.game is None}
        self._change(lambda entries: [Recent(recent.path, found.get(recent.path)) if recent.game is None else recent
                                      for recent in entries])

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
        return Recent(Path(stored)) if stored else None
    if not isinstance(stored, dict):
        return None
    path, game = stored.get("path"), stored.get("game")
    if not isinstance(path, str) or not path:
        return None
    return Recent(Path(path), game if isinstance(game, str) and game else None)


def _stored(recent: Recent) -> dict[str, str]:
    return {"path": str(recent.path), "game": recent.game} if recent.game else {"path": str(recent.path)}
