import json
import os
import sys
import threading
from pathlib import Path
from typing import Any

from pysar.ui.common import write_atomically


def config_dir() -> Path:
    """Return Pysar's settings directory for the current platform.

    The directory is shared with the classic app. Set PYSAR_CONFIG_DIR to use
    a different location. This function does not create the directory.
    """
    override = os.environ.get("PYSAR_CONFIG_DIR")
    if override:
        return Path(override).expanduser()

    if sys.platform == "win32":
        base = os.environ.get("APPDATA")
        if base:
            return Path(base) / "PYSAR"

        return Path.home() / "AppData" / "Roaming" / "PYSAR"

    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "PYSAR"

    base = os.environ.get("XDG_CONFIG_HOME")
    if base:
        return Path(base) / "pysar"

    return Path.home() / ".config" / "pysar"


class Preferences:
    """Persistent preferences stored by key in a JSON file.

    Reads return the file's current contents. Each change writes the complete
    file atomically so readers cannot observe a partially written document.
    A missing or invalid file is treated as an empty set of preferences.
    """

    def __init__(self, path: Path | None = None) -> None:
        self.path = path or config_dir() / "ui.json"
        self._lock = threading.Lock()

    def get(self, key: str) -> Any:
        return self._read().get(key)

    def set(self, key: str, value: Any) -> None:
        with self._lock:
            values = self._read()
            values[key] = value
            self.path.parent.mkdir(parents=True, exist_ok=True)
            write_atomically(self.path, json.dumps(values, indent=2))

    def _read(self) -> dict[str, Any]:
        try:
            values = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

        return values if isinstance(values, dict) else {}
