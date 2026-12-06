from typing import Any

from gui_lib import Window

from pysar.discord_presence import DiscordPresence
from pysar.ui.app.settings import Settings

SETTING = "discordPresence"

# Discord asset keys indexed by the page's view names.
VIEW_IMAGES = {"banks": "bank", "waves": "wave_archive", "groups": "group", "players": "player"}
SOUND_IMAGES = {"SEQ": "sequence", "WAVE": "wave_sound", "STRM": "stream"}


def activity_of(view: Any, sound_type: Any, platform: Any, read_only: Any) -> tuple[str, str]:
    """Return the Discord image key and state text for the current view.

    Args:
        view: The active view, such as "sounds" or "banks". Pass None when no
            archive is open.
        sound_type: The type of sound shown in Details or the editor. Accepted
            values are "SEQ", "WAVE" and "STRM".
        platform: The archive's console label, like "Wii U".
        read_only: Whether Pysar opens the archive read-only.
    """
    if not isinstance(view, str):
        return "project", "No archive open"

    image = VIEW_IMAGES.get(view)
    if view == "sounds":
        image = SOUND_IMAGES.get(sound_type)
    image = image or "project"
    verb = "Browsing" if read_only is True else "Editing"
    if isinstance(platform, str) and platform:
        return image, f"{verb} a {platform} sound archive"

    return image, f"{verb} a sound archive"


class Activity:
    """Share one Discord activity connection across all archive windows.

    Each window reports its active view through desktop.setActivity. The
    connection follows the user's activity sharing setting.
    """

    def __init__(self, settings: Settings, presence: DiscordPresence | None = None) -> None:
        enabled = settings.get(SETTING)
        self._presence = presence or DiscordPresence(enabled=enabled)

        # Connects in the background when enabled.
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
