import re
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from gui_lib import Backdrop, Event, Theme, Window, WindowState

from pysar.ui.app.preferences import Preferences
from pysar.ui.app.theme_colors import custom_background
from pysar.ui.common import is_int

# Background colors for each theme in dark and light mode. Native windows
# use these colors before the page draws and may also use them in the frame.
# Keep in sync with web/src/styles/themes. The make_light_themes.mjs script
# generates these values from the page's --shell-background colors.
COLOR_THEMES = {
    "purple-coin": (0x1E1F22, 0xF7F9FD),
    "kamek": (0x16151D, 0xF8F9FD),
    "sunset": (0x121214, 0xFCF8FA),
    "rainbow-road": (0x13151E, 0xF7F9FD),
    "bowsers-castle": (0x191314, 0xFDF8F7),
    "dk-jungle": (0x151714, 0xF7FAF6),
}

# The theme that the page builds from the customGradient setting.
CUSTOM = "custom"
HEX_COLOR = re.compile(r"#[0-9a-fA-F]{6}")


@dataclass(frozen=True)
class Setting:
    """The default value and validation function for an app setting."""

    default: Any
    accepts: Callable[[Any], bool]


# Appearance modes corresponding to gui_lib's Theme values.
COLOR_MODES = ("system", "light", "dark")

# Settings that also change native window colors.
LOOKS = ("colorMode", "colorTheme", "customGradient")

SETTINGS = {
    "colorMode": Setting("system", lambda value: value in COLOR_MODES),
    "colorTheme": Setting(
        "purple-coin", lambda value: isinstance(value, str) and (value in COLOR_THEMES or value == CUSTOM)
    ),
    # The custom theme's chrome gradient: start, middle and end.
    "customGradient": Setting(
        ["#3b2c6e", "#2e3170", "#18505e"],
        lambda value: (
            isinstance(value, list)
            and len(value) == 3
            and all(isinstance(color, str) and HEX_COLOR.fullmatch(color) for color in value)
        ),
    ),
    # The content area's background opacity in percent. Below 100 the desktop
    # shows through where the system supports it.
    "contentOpacity": Setting(100, lambda value: is_int(value) and 0 <= value <= 100),
    "discordPresence": Setting(True, lambda value: isinstance(value, bool)),
    "checkForUpdates": Setting(True, lambda value: isinstance(value, bool)),
    "tracksColumn": Setting(True, lambda value: isinstance(value, bool)),
    "statusBar": Setting(True, lambda value: isinstance(value, bool)),
    # MIDI input selection: "all", "off" or {"device": name}.
    "midiInput": Setting(
        "all",
        lambda value: (
            value in ("all", "off")
            or (
                isinstance(value, dict)
                and list(value) == ["device"]
                and isinstance(value["device"], str)
                and bool(value["device"])
            )
        ),
    ),
}


class Settings:
    """The user's settings, stored in Preferences and shared by all windows."""

    def __init__(self, preferences: Preferences | None = None) -> None:
        self._preferences = preferences or Preferences()

        self._windows: list[Window] = []

        # The GUI thread changes the window list while page threads share
        # settings. Guard the list so broadcasts see a consistent snapshot.
        self._lock = threading.Lock()

        # Emit (key, value) on the saving page's thread after persistence.
        self.changed = Event("changed")

        # Whether the system is in dark mode, for colorMode "system". Startup
        # assigns the Application.system_prefers_dark callback here.
        self.system_prefers_dark: Callable[[], bool] = lambda: True

    def get(self, key: str) -> Any:
        """Return the saved value of a setting or its default value.

        Missing values and values that no longer pass validation use the
        default. A removed color theme is one example of an invalid value.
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
        if key in LOOKS:
            self._restyle(key)

    def theme(self) -> Theme:
        """Return the windows' theme for the colorMode setting.

        Theme.SYSTEM has the windows follow the system.
        """
        return Theme(self.get("colorMode"))

    def dark(self) -> bool:
        """Return whether the windows are dark now."""
        mode = self.get("colorMode")
        return mode == "dark" or (mode == "system" and self.system_prefers_dark())

    def window_background(self, dark: bool | None = None) -> int:
        """Return the color theme's --shell-background as 0xRRGGBB.

        Pass dark to get the background of that mode. Without it the
        background follows the current mode.
        """
        if dark is None:
            dark = self.dark()
        theme = self.get("colorTheme")
        if theme != CUSTOM:
            return COLOR_THEMES[theme][0 if dark else 1]

        middle = self.get("customGradient")[1]
        color = int(middle[1:], 16)
        return custom_background(color, dark)

    def backdrop(self) -> Backdrop:
        """Return the backdrop that new windows start with.

        The backdrop is clear when the contentOpacity setting is below 100,
        so the desktop shows through. The page requests the same one once it
        runs.
        """
        return Backdrop.NONE if self.get("contentOpacity") >= 100 else Backdrop.CLEAR

    def expose(self, window: Window) -> None:
        """Let the window's page read and change the settings."""
        with self._lock:
            self._windows.append(window)
        window.closed.connect(self._forget)

        # Update the native background when the system's appearance changes.
        window.state_changed.connect(self._state_changed)
        window.content.expose("desktop.getSettings", lambda args: self.all())
        window.content.expose("desktop.setSetting", lambda args: self.set(*args))
        window.content.expose("desktop.shareSetting", lambda args: self.share(window, *args))

    def share(self, source: Window, key: str, value: Any) -> None:
        """Publish a setting's current value to every other registered window.

        This method does not save the value. It provides live updates while a
        control is being adjusted, such as an opacity slider. The page saves
        the final value separately.
        """
        setting = SETTINGS.get(key)
        if setting is None or not setting.accepts(value):
            raise ValueError(f"invalid value for setting {key!r}: {value!r}")

        with self._lock:
            windows = list(self._windows)
        for window in windows:
            if window is not source:
                window.content.emit("desktop.settingChanged", {"key": key, "value": value})

    def _restyle(self, key: str) -> None:
        """Make every window follow a change of mode or color theme.

        Update native title bars and dialogs as well as the background behind
        each page. Pages receive setting changes through their own events.
        """
        with self._lock:
            windows = list(self._windows)
        for window in windows:
            if key == "colorMode":
                window.set_theme(self.theme())
            window.set_background_color(self.window_background())

    def _state_changed(self, window: Window, state: WindowState) -> None:
        window.set_background_color(self.window_background(state.dark))

    def _forget(self, window: Window) -> None:
        with self._lock:
            if window in self._windows:
                self._windows.remove(window)
