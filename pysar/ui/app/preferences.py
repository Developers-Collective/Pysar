"""Store the UI's preferences in a JSON file beside Pysar's other settings.

Preferences is a small key/value store shared by the settings, the recent archives, tab
names and sidebar layouts. It lives on the host because pywebview starts every window
with empty web storage. Writes are atomic and serialized by a lock.
"""

import json
import os
import sys
import threading
from pathlib import Path
from typing import Any

from pysar.ui.common import write_atomically


def config_dir() -> Path:
    """Get the folder Pysar keeps its settings in, shared with the classic app.

    PYSAR_CONFIG_DIR overrides it.
    """
    override = os.environ.get("PYSAR_CONFIG_DIR")
    if override:
        return Path(override).expanduser()
    if sys.platform == "win32":
        base = os.environ.get("APPDATA")
        return Path(base) / "PYSAR" if base else Path.home() / "AppData" / "Roaming" / "PYSAR"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "PYSAR"
    base = os.environ.get("XDG_CONFIG_HOME")
    return (Path(base) if base else Path.home() / ".config") / "pysar"


class Preferences:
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
