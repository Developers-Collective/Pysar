"""Show what Pysar is doing in the user's Discord profile (Rich Presence).

DiscordPresence connects to the local Discord client in the background and publishes an
activity: a small image for what's on screen and a one-line state. Nothing here may slow
down or break the editor. Without Discord or pypresence it does nothing, and it retries
the connection at most every RECONNECT_SECONDS.

The image keys are the assets uploaded to the Discord application DISCORD_APPLICATION_ID.
pysar/ui/app/discord_activity.py decides which one fits the page, and turns presence on and
off with the user's discordPresence setting.
"""

from __future__ import annotations

import threading
import time

DISCORD_APPLICATION_ID = "1536026395833270282"
DEFAULT_IMAGE = "project"
IMAGES = frozenset({"project", "stream", "wave_sound", "sequence", "bank", "group", "player", "wave_archive", "file"})
RECONNECT_SECONDS = 10.0


class DiscordPresence:
    """Publish an activity to the local Discord client, best effort.

    Thread-safe. pypresence's calls block on Discord's socket, so connecting runs on its
    own thread. Updates run on the caller's thread once connected.
    """

    def __init__(self, *, enabled: bool = True) -> None:
        self._lock = threading.Lock()
        self._rpc = None
        self._activity = (DEFAULT_IMAGE, "")
        self._published: tuple[str, str] | None = None
        self._enabled = enabled
        self._closed = False
        self._connecting = False
        self._last_attempt = float("-inf")

    def start(self) -> None:
        """Connect in the background. A missing Discord client is harmless."""
        with self._lock:
            self._connect_later()

    def set_activity(self, image: str | None, state: str) -> None:
        """Show an image and a state line. An unknown image falls back to DEFAULT_IMAGE."""
        activity = (image if image in IMAGES else DEFAULT_IMAGE, state)
        with self._lock:
            self._activity = activity
            if self._rpc is None:
                self._connect_later()
            else:
                self._publish()

    def set_enabled(self, enabled: bool) -> None:
        """Turn presence on or off. Off clears the activity from the profile at once.

        The last activity is kept, so turning it back on shows it again without waiting
        for the page.
        """
        with self._lock:
            self._enabled = enabled
            if enabled:
                # The user asked for it. Don't wait out the delay after a failed attempt.
                self._last_attempt = float("-inf")
                self._connect_later()
                return
            rpc, self._rpc, self._published = self._rpc, None, None
        _disconnect(rpc)

    def close(self) -> None:
        with self._lock:
            self._closed = True
            rpc, self._rpc, self._published = self._rpc, None, None
        _disconnect(rpc)

    def _connect_later(self) -> None:
        """Start a connection attempt unless one runs or the last was too recent (hold the lock)."""
        if self._closed or not self._enabled or self._rpc is not None or self._connecting:
            return
        now = time.monotonic()
        if now - self._last_attempt < RECONNECT_SECONDS:
            return
        self._connecting = True
        self._last_attempt = now
        threading.Thread(target=self._connect, daemon=True, name="pysar-discord-rpc").start()

    def _connect(self) -> None:
        try:
            from pypresence import Presence

            rpc = Presence(DISCORD_APPLICATION_ID)
            rpc.connect()
        except Exception:
            with self._lock:
                self._connecting = False
            return
        with self._lock:
            self._connecting = False
            # Closed or turned off while connecting
            if self._closed or not self._enabled:
                try:
                    rpc.close()
                except Exception:
                    pass
                return
            self._rpc = rpc
            self._publish(force=True)

    def _publish(self, *, force: bool = False) -> None:
        """Send the activity if it changed (hold the lock). A failed send drops the connection."""
        if self._rpc is None or (not force and self._published == self._activity):
            return
        image, state = self._activity
        try:
            self._rpc.update(details="Pysar", state=state or None, large_image="pysar", large_text="Pysar",
                             small_image=image)
        except Exception:
            try:
                self._rpc.close()
            except Exception:
                pass
            self._rpc, self._published = None, None
            return
        self._published = self._activity


def _disconnect(rpc) -> None:
    """Clear the activity and close the connection, if there is one."""
    if rpc is None:
        return
    # Discord may be gone already. Disconnecting must never raise, also at exit.
    for step in (rpc.clear, rpc.close):
        try:
            step()
        except Exception:
            pass
