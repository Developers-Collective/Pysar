"""Tell Discord what the window in front shows.

Each window's page calls desktop.setActivity when its tab, view or inspected sound
changes and when the window comes to the front. Activity picks the matching image and
state line and passes them to pysar.discord_presence. Only the kind of thing on screen
goes out. File names and game titles stay private. The discordPresence setting turns it
off and on while Pysar runs.
"""

from typing import Any

from gui_lib import Window

from pysar.discord_presence import DiscordPresence
from pysar.ui.app.settings import Settings

SETTING = "discordPresence"
# Image keys of the Discord application's assets, by the page's view names
VIEW_IMAGES = {"banks": "bank", "waves": "wave_archive", "groups": "group", "players": "player"}
SOUND_IMAGES = {"SEQ": "sequence", "WAVE": "wave_sound", "STRM": "stream"}


def activity_of(view: Any, sound_type: Any, platform: Any, read_only: Any) -> tuple[str, str]:
    """Pick the image key and state line for what a page shows.

    Args:
        view: The tab's view ("sounds", "banks", …), None without an open tab.
        sound_type: "SEQ", "WAVE" or "STRM" for the sound in the inspector or editor.
        platform: The archive's console label, like "Wii U".
        read_only: Whether Pysar opens the archive read-only.
    """
    if not isinstance(view, str):
        return "project", "No archive open"
    image = VIEW_IMAGES.get(view) or (SOUND_IMAGES.get(sound_type) if view == "sounds" else None) or "project"
    verb = "Browsing" if read_only is True else "Editing"
    if isinstance(platform, str) and platform:
        return image, f"{verb} a {platform} sound archive"
    return image, f"{verb} a sound archive"


class Activity:
    """The desktop.setActivity call of every window, shared by one DiscordPresence."""

    def __init__(self, settings: Settings, presence: DiscordPresence | None = None) -> None:
        enabled = settings.get(SETTING)
        self._presence = presence or DiscordPresence(enabled=enabled)
        # Connects in the background when enabled
        self._presence.set_enabled(enabled)
        settings.changed.connect(self._setting_changed)

    def expose(self, window: Window) -> None:
        window.content.expose("desktop.setActivity", lambda args: self.set(*args))

    def set(self, view: Any = None, sound_type: Any = None, platform: Any = None, read_only: Any = None) -> None:
        self._presence.set_activity(*activity_of(view, sound_type, platform, read_only))

    def close(self) -> None:
        self._presence.close()

    def _setting_changed(self, key: str, value: Any) -> None:
        if key == SETTING:
            self._presence.set_enabled(value is True)
