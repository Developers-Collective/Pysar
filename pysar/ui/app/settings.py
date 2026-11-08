"""Define the user's settings with their defaults and valid values.

Settings stores them in Preferences. The page reads and changes them through
desktop.getSettings and desktop.setSetting. Its own list is in web/shared/settings.ts and
must match SETTINGS.
"""

import re
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from gui_lib import Backdrop, Event, Window

from pysar.ui.common import is_int
from pysar.ui.app.preferences import Preferences

# The color themes (web/src/styles/themes) and their --shell-background. The window shows
# it before the page draws. On Linux some desktops also show it in the window frame.
# "custom" builds a theme from customGradient (web/src/styles/customTheme.ts).
COLOR_THEMES = {"kamek": 0x16151D, "king-boo": 0x1A1E35, "shroob": 0x1E1721, "sunset": 0x121214}
CUSTOM = "custom"
HEX_COLOR = re.compile(r"#[0-9a-fA-F]{6}")


@dataclass(frozen=True)
class Setting:
    default: Any
    accepts: Callable[[Any], bool]


SETTINGS = {
    "colorTheme": Setting("kamek", lambda value: isinstance(value, str) and (value in COLOR_THEMES or value == CUSTOM)),
    # The custom theme's title bar gradient: start, middle and end
    "customGradient": Setting(["#3b2c6e", "#2e3170", "#18505e"], lambda value: (
        isinstance(value, list) and len(value) == 3
        and all(isinstance(color, str) and HEX_COLOR.fullmatch(color) for color in value))),
    # The content area's background opacity in percent. Below 100 the desktop shows
    # through where the system supports it (Window.backdrops).
    "contentOpacity": Setting(100, lambda value: is_int(value) and 0 <= value <= 100),
    # Show the kind of thing being edited in the user's Discord profile (app/discord_activity.py)
    "discordPresence": Setting(True, lambda value: isinstance(value, bool)),
    # Ask GitHub for newer releases now and then (app/updates.py)
    "checkForUpdates": Setting(True, lambda value: isinstance(value, bool)),
    # The sound list's Tracks column (web/src/sounds/SoundList.tsx)
    "tracksColumn": Setting(True, lambda value: isinstance(value, bool)),
    # The MIDI inputs that play the keyboards (playback/midi_input.py): "all", "off" or
    # {"device": name}
    "midiInput": Setting("all", lambda value: value in ("all", "off") or (
        isinstance(value, dict) and list(value) == ["device"] and isinstance(value["device"], str)
        and bool(value["device"]))),
}


class Settings:
    def __init__(self, preferences: Preferences | None = None) -> None:
        self._preferences = preferences or Preferences()
        # Windows that hear about each other's setting changes
        self._windows: list[Window] = []
        # Windows come and go on the GUI thread while pages share settings on theirs
        self._lock = threading.Lock()
        # (key, value) after a setting is saved. Handlers run on the saving page's thread.
        self.changed = Event("changed")

    def get(self, key: str) -> Any:
        """Get the saved value, or the default if it's missing or no longer valid.

        A saved value goes invalid when a color theme is renamed, for example.
        """
        setting = SETTINGS[key]
        value = self._preferences.get(key)
        return value if setting.accepts(value) else setting.default

    def all(self) -> dict[str, Any]:
        return {key: self.get(key) for key in SETTINGS}

    def set(self, key: str, value: Any) -> None:
        setting = SETTINGS.get(key)
        if setting is None:
            raise ValueError(f"no setting named {key!r}")
        if not setting.accepts(value):
            raise ValueError(f"invalid value for setting {key!r}: {value!r}")
        self._preferences.set(key, value)
        self.changed.emit(key, value)

    def window_background(self) -> int:
        """Get the color theme's --shell-background as 0xRRGGBB."""
        theme = self.get("colorTheme")
        if theme != CUSTOM:
            return COLOR_THEMES[theme]
        # Matches customTheme.ts: a touch of the gradient's middle color in near black
        middle = int(self.get("customGradient")[1][1:], 16)
        return _mix(middle, 0x121214, 0.09)

    def backdrop(self) -> Backdrop:
        """Get the backdrop behind the content area.

        The page requests the same one once it runs (web/src/settings/settings.ts).
        """
        return Backdrop.NONE if self.get("contentOpacity") >= 100 else Backdrop.CLEAR

    def expose(self, window: Window) -> None:
        """Let the window's page read and change the settings.

        The page calls these as desktop.<name> with its arguments in order as `args`.
        """
        with self._lock:
            self._windows.append(window)
        window.closed.connect(self._forget)
        window.content.expose("desktop.getSettings", lambda args: self.all())
        window.content.expose("desktop.setSetting", lambda args: self.set(*args))
        window.content.expose("desktop.shareSetting", lambda args: self.share(window, *args))

    def share(self, source: Window, key: str, value: Any) -> None:
        """Tell the other windows about a setting while it changes.

        The page saves the value only once it settles. Sharing it earlier lets an archives
        window follow a slider in the settings window live.
        """
        setting = SETTINGS.get(key)
        if setting is None or not setting.accepts(value):
            raise ValueError(f"invalid value for setting {key!r}: {value!r}")
        with self._lock:
            windows = list(self._windows)
        for window in windows:
            if window is not source:
                window.content.emit("desktop.settingChanged", {"key": key, "value": value})

    def _forget(self, window: Window) -> None:
        with self._lock:
            if window in self._windows:
                self._windows.remove(window)


def _mix(color: int, other: int, amount: float) -> int:
    """Blend `amount` (0-1) of color into other per channel, both 0xRRGGBB."""
    channels = (round((color >> shift & 0xFF) * amount + (other >> shift & 0xFF) * (1 - amount)) for shift in (16, 8, 0))
    red, green, blue = channels
    return red << 16 | green << 8 | blue
