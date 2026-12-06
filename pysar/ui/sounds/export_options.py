from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pysar_core.quality import Quality

from pysar.ui.app.preferences import Preferences
from pysar.ui.common import is_int
from pysar.ui.sounds.export_formats import ExportFormat

PREFERENCES_KEY = "soundExport"

# Rendered loops are followed by a fade measured in seconds.
DEFAULT_LOOPS = 2
MOST_LOOPS = 16
DEFAULT_FADE = 0.0
MOST_FADE = 60.0
EXISTING = ("number", "replace", "ask")
QUALITIES = {"console": Quality.CONSOLE, "best": Quality.BEST}


@dataclass(frozen=True)
class SheetOptions:
    """Validated export choices received from the page."""

    formats: dict[str, str]
    loops: int
    fade: float
    quality: str
    existing: str
    split: bool
    token: str


def default_choices(remembered: dict[str, Any], formats: dict[str, list[ExportFormat]]) -> dict[str, Any]:
    """Use remembered export choices when valid and defaults otherwise.

    Unavailable formats fall back to the first offered format for that sound
    kind. Missing or invalid rendering settings use the built-in defaults.
    """
    stored = remembered.get("formats")
    if not isinstance(stored, dict):
        stored = {}

    chosen = {}
    for kind, offered in formats.items():
        values = [each.value for each in offered]
        choice = stored.get(kind)
        if choice not in values:
            choice = values[0]
        chosen[kind] = choice

    loops = remembered.get("loops")
    if not is_int(loops) or not 1 <= loops <= MOST_LOOPS:
        loops = DEFAULT_LOOPS

    fade = remembered.get("fade")
    if not isinstance(fade, int | float) or not 0 <= fade <= MOST_FADE:
        fade = DEFAULT_FADE

    quality = remembered.get("quality")
    if quality not in QUALITIES:
        quality = "console"

    return {
        "formats": chosen,
        "loops": loops,
        "fade": fade,
        "quality": quality,
        "split": remembered.get("split") is True,
    }


def read_options(options: Any) -> SheetOptions:
    """Validate and return the page's SoundExportOptions.

    Raises:
        TypeError: If options isn't an object.
        ValueError: If a value is missing or out of range.
    """
    if not isinstance(options, dict):
        raise TypeError(f"expected export options, got {options!r}")

    formats, loops, fade = options.get("formats"), options.get("loops"), options.get("fade")
    quality, existing, token = options.get("quality"), options.get("existing"), options.get("token")
    split = options.get("split")
    if not isinstance(formats, dict) or not all(isinstance(each, str) for each in formats.values()):
        raise ValueError(f"expected a format per kind of sound, got {formats!r}")

    if not is_int(loops) or not 1 <= loops <= MOST_LOOPS:
        raise ValueError(f"loops must be 1-{MOST_LOOPS}, got {loops!r}")

    if isinstance(fade, bool) or not isinstance(fade, int | float) or not 0 <= fade <= MOST_FADE:
        raise ValueError(f"fade must be 0-{MOST_FADE:g} seconds, got {fade!r}")

    if quality not in QUALITIES or existing not in EXISTING:
        raise ValueError(f"unknown quality or existing-file choice: {quality!r}, {existing!r}")

    if not isinstance(split, bool):
        raise ValueError(f"expected split to be true or false, got {split!r}")

    if not isinstance(token, str) or not token:
        raise ValueError(f"expected a token, got {token!r}")

    return SheetOptions(dict(formats), loops, float(fade), quality, existing, split, token)


class ExportMemory:
    """Store export settings per platform and the last destination folder.

    Without preferences, nothing is remembered.
    """

    def __init__(self, preferences: Preferences | None) -> None:
        self._preferences = preferences

    def remembered(self, platform: str) -> dict[str, Any]:
        """Return the last choices made for a platform, or {} for none."""
        if self._preferences is None:
            return {}

        stored = self._preferences.get(PREFERENCES_KEY)
        if not isinstance(stored, dict):
            return {}

        platforms = stored.get("platforms")
        if not isinstance(platforms, dict):
            return {}

        found = platforms.get(platform)
        return found if isinstance(found, dict) else {}

    def last_folder(self) -> str | None:
        """Return the last export folder if it still exists, otherwise None."""
        if self._preferences is None:
            return None

        stored = self._preferences.get(PREFERENCES_KEY)
        if not isinstance(stored, dict):
            return None

        folder = stored.get("folder")
        if isinstance(folder, str) and Path(folder).is_dir():
            return folder

        return None

    def remember(self, platform: str, chosen: SheetOptions, folder: Path) -> None:
        """Remember an export's choices for its platform, and its folder."""
        if self._preferences is None:
            return

        stored = self._preferences.get(PREFERENCES_KEY)
        if not isinstance(stored, dict):
            stored = {}

        platforms = stored.get("platforms")
        if not isinstance(platforms, dict):
            platforms = {}

        platforms[platform] = {
            "formats": chosen.formats,
            "loops": chosen.loops,
            "fade": chosen.fade,
            "quality": chosen.quality,
            "split": chosen.split,
        }
        stored["folder"] = str(folder)
        stored["platforms"] = platforms
        self._preferences.set(PREFERENCES_KEY, stored)
