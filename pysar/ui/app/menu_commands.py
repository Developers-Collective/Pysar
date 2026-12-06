import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from gui_lib import WindowPlatform

TABLE = Path(__file__).resolve().parents[1] / "web" / "shared" / "commands.json"
_table = json.loads(TABLE.read_text(encoding="utf-8"))
COMMANDS: dict[str, dict[str, Any]] = {command["id"]: command for command in _table["commands"]}
SCOPES = ("mac", "windows", "linux", "other")


def platform_name(platform: WindowPlatform) -> str:
    """Return the command table's name for a platform: mac, windows or linux."""
    return {WindowPlatform.MACOS: "mac", WindowPlatform.WIN32: "windows"}.get(platform, "linux")


def _combos(entries: list[str] | None, platform: str) -> list[str]:
    """Return the key combos of entries that apply on platform.

    entries are a command's keys from the table, like "Mod+Shift+N" or
    "mac:Mod+Backspace". A scope before the colon limits a combo to one of
    mac, windows, linux and other. The scope other means every platform but
    macOS.

    The result is in gui_lib's notation. In a mac:-scoped combo, Mod becomes
    Cmd. In all other combos it becomes CmdOrCtrl.
    """
    found = []
    for entry in entries or ():
        scope, colon, combo = entry.partition(":")
        if not colon or scope not in SCOPES:
            scope, combo = "", entry
        if scope and scope != platform and not (scope == "other" and platform != "mac"):
            continue

        mod = "Cmd" if scope == "mac" else "CmdOrCtrl"
        keys = [mod if key == "Mod" else key for key in combo.split("+")]
        found.append("+".join(keys))

    return found


def menu_shortcut(command: dict[str, Any], platform: str) -> str | None:
    """Return the shortcut displayed for a command on the given platform.

    Prefer the command's own shortcut. Windows and Linux can also display a
    shortcut handled by the window or page without handling the key themselves.
    A macOS menu item cannot do this, so those shortcuts are omitted on macOS.
    """
    own = _combos(command.get("keys"), platform)
    if own or platform == "mac":
        return own[0] if own else None

    shown = _combos(command.get("windowKeys"), platform) + _combos(command.get("localKeys"), platform)
    return shown[0] if shown else None


def menu_title(command: dict[str, Any], platform: str) -> str:
    """Return a command's default title on platform.

    Some items change their title with the app's state, like Undo naming the
    edit. Use this title when no state-specific title applies.
    """
    if platform == "mac":
        return command.get("macTitle", command["title"])

    return command["title"]


def allows_title(command: dict[str, Any], title: str) -> bool:
    """Return whether the table allows title for a command's menu item.

    Allowed are the command's titles and variants, like Hide sidebar. A named
    command also allows its title followed by a name, like Undo Rename SE_JUMP.
    """
    if command.get("named") and title.startswith(f"{command['title']} "):
        return True

    return title in (command["title"], command.get("macTitle"), *command.get("variants", ()))


@dataclass(frozen=True)
class PageContext:
    """Selection and playback state used to determine available menu commands.

    The page reports this state through desktop.setCommandContext. The view
    is "editor" when the sequence editor is open. Selection flags describe
    the visible sound list: selected means at least one selected sound and
    single means exactly one. The sequence flag identifies a single selected
    sequence sound.

    The sound flag means the player has a sound loaded. The playing flag
    means playback is active or starting.
    """

    family: str | None = None
    view: str | None = "sounds"
    selected: bool = False
    single: bool = False
    sequence: bool = False
    details: bool = False
    playing: bool = False
    sound: bool = False
    looping: bool = False
    autoplay: bool = False
    previous: bool = False
    next: bool = False
    back: bool = False
    forward: bool = False

    # The statusBar setting is shared across all open windows.
    status_bar: bool = True


FLAGS = (
    "selected",
    "single",
    "sequence",
    "details",
    "playing",
    "sound",
    "looping",
    "autoplay",
    "previous",
    "next",
    "back",
    "forward",
)


def page_context(payload: Any) -> PageContext:
    """Validate and return the page's selection and playback context.

    Raises:
        ValueError: If payload is not a dictionary or its family or view is
            neither a string nor None.
    """
    if not isinstance(payload, dict):
        raise ValueError(f"expected the page's state as an object, got {payload!r}")

    family, view = payload.get("family"), payload.get("view")
    if not isinstance(family, str | None) or not isinstance(view, str | None):
        raise ValueError(f"expected family and view as text, got {family!r} and {view!r}")

    return PageContext(
        family,
        view,
        **{flag: bool(payload.get(flag)) for flag in FLAGS},
        status_bar=bool(payload.get("statusBar", True)),
    )
