import threading
from pathlib import Path

from pysar.ui.app.preferences import Preferences

# Maximum number of saved game-to-mod folder associations, newest first.
FOLDERS_LIMIT = 200


class ModFolders:
    """Store the mod destination selected for each Switch game folder."""

    KEY = "modFolders"

    def __init__(self, preferences: Preferences | None = None) -> None:
        self._preferences = preferences
        self._lock = threading.Lock()

        # Saved folder associations, newest first. Loaded on first use.
        self._entries: list[dict[str, str]] | None = None

    def get(self, game: Path) -> Path | None:
        """Get the mod folder that a game folder saves into.

        None if no folder was picked or the folder is gone.
        """
        found = None
        with self._lock:
            for entry in self._read():
                if entry["game"] == str(game):
                    found = Path(entry["mod"])
                    break

        if found is not None and found.is_dir():
            return found

        return None

    def set(self, game: Path, mod: Path) -> None:
        """Remember the mod folder for a game as the newest association."""
        name = str(game)
        with self._lock:
            before = self._read()
            after = [{"game": name, "mod": str(mod)}]
            after.extend(entry for entry in before if entry["game"] != name)
            after = after[:FOLDERS_LIMIT]
            if after == before:
                return

            self._entries = after
            if self._preferences is not None:
                self._preferences.set(self.KEY, after)

    def _read(self) -> list[dict[str, str]]:
        """Load valid folder associations once. Call with the lock held."""
        if self._entries is not None:
            return self._entries

        stored = None
        if self._preferences is not None:
            stored = self._preferences.get(self.KEY)

        entries = []
        if isinstance(stored, list):
            for entry in stored:
                if not isinstance(entry, dict):
                    continue

                game, mod = entry.get("game"), entry.get("mod")
                if isinstance(game, str) and isinstance(mod, str):
                    entries.append({"game": game, "mod": mod})

        self._entries = entries[:FOLDERS_LIMIT]
        return self._entries
