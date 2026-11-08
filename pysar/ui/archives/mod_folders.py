"""Remember the mod folder each Switch game's sound folder saves into.

Switch games open from read-only dumps, so their edits save as a mod (pysar_core's game_audio/alto/mods.py). The user
picks the folder on the first save. ModFolders keeps it in Preferences by the opened folder. Opening that folder
again layers the mod over the game. Without Preferences the folders last only while Pysar runs.
"""

import threading
from pathlib import Path
from typing import Any

from pysar.ui.app.preferences import Preferences

# The most folders kept. Older ones are forgotten first.
FOLDERS_LIMIT = 200


class ModFolders:
    KEY = "modFolders"

    def __init__(self, preferences: Preferences | None = None) -> None:
        self._preferences = preferences
        self._lock = threading.Lock()
        # [{"game", "mod"}], newest first. Loaded on first use.
        self._entries: list[dict[str, str]] | None = None

    def get(self, game: Path) -> Path | None:
        """The mod folder a game folder saves into, None if none was picked or it's gone."""
        with self._lock:
            found = next((entry["mod"] for entry in self._read() if entry["game"] == str(game)), None)
        return Path(found) if found is not None and Path(found).is_dir() else None

    def set(self, game: Path, mod: Path) -> None:
        with self._lock:
            before = self._read()
            after = [{"game": str(game), "mod": str(mod)},
                     *(entry for entry in before if entry["game"] != str(game))][:FOLDERS_LIMIT]
            if after == before:
                return
            self._entries = after
            if self._preferences is not None:
                self._preferences.set(self.KEY, after)

    def _read(self) -> list[dict[str, str]]:
        """Call with the lock held."""
        if self._entries is None:
            stored: Any = self._preferences.get(self.KEY) if self._preferences is not None else None
            self._entries = [{"game": entry["game"], "mod": entry["mod"]}
                             for entry in (stored if isinstance(stored, list) else [])
                             if isinstance(entry, dict) and isinstance(entry.get("game"), str)
                             and isinstance(entry.get("mod"), str)][:FOLDERS_LIMIT]
        return self._entries
