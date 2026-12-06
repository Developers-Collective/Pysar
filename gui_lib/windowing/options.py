from dataclasses import dataclass
from enum import Enum
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .window import Window

# Painted until the page draws, so a window never flashes white.
DEFAULT_BACKGROUND_COLOR = 0x121214


class WindowPlatform(Enum):
    """Native window toolkit to run on, or AUTO to pick from sys.platform."""

    AUTO = "auto"
    WIN32 = "win32"
    MACOS = "macos"
    GTK = "gtk"


class ChromeMode(Enum):
    """Whether the page draws the title bar or the OS draws a native frame."""

    AUTO = "auto"
    CUSTOM = "custom"
    NATIVE = "native"


class Theme(Enum):
    """Light or dark window appearance, or SYSTEM to follow the OS."""

    SYSTEM = "system"
    LIGHT = "light"
    DARK = "dark"


class Backdrop(Enum):
    """Translucent window material behind the page, or NONE for opaque."""

    NONE = "none"
    CLEAR = "clear"


@dataclass(frozen=True)
class WindowOptions:
    """Initial geometry, content and appearance for a new Window."""

    title: str = ""
    width: int = 1100
    height: int = 720
    min_width: int = 640
    min_height: int = 400

    # None centers the window on its screen.
    x: int | None = None
    y: int | None = None
    resizable: bool = True

    # The page to show.
    url: str | None = None
    html: str | None = None

    # Can be changed later with Window.set_background_color().
    background_color: int = DEFAULT_BACKGROUND_COLOR
    chrome: ChromeMode = ChromeMode.AUTO

    # Can be changed later with Window.set_theme().
    theme: Theme = Theme.SYSTEM

    # Can be changed later with Window.set_backdrop(). Window.backdrops() lists
    # what the system supports. Any other value leaves the window opaque.
    backdrop: Backdrop = Backdrop.NONE

    # Stay hidden until the page has loaded instead of showing an empty frame.
    show_when_loaded: bool = True
    dialog_for: "Window | None" = None
