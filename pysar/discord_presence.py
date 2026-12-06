from __future__ import annotations

import threading
import time
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pypresence import Presence

DISCORD_APPLICATION_ID = "1536026395833270282"
DEFAULT_IMAGE = "project"
IMAGES = frozenset({"project", "stream", "wave_sound", "sequence", "bank", "group", "player", "wave_archive", "file"})
RECONNECT_SECONDS = 10.0


class DiscordPresence:
    """Manage Pysar's activity in the local Discord client.

    Connection attempts run on a background thread because Discord's socket
    may block. Once connected, activity updates run on the calling thread.
    Calls are protected by a lock and may come from different threads.

    A missing or disconnected client does not prevent Pysar from running.
    The latest activity is retained for the next connection attempt.
    """

    def __init__(self, *, enabled: bool = True) -> None:
        self._lock = threading.Lock()
        self._rpc: Presence | None = None
        self._activity = (DEFAULT_IMAGE, "")
        self._published: tuple[str, str] | None = None
        self._enabled = enabled
        self._closed = False
        self._connecting = False
        self._last_attempt = float("-inf")

    def start(self) -> None:
        """Start connecting in the background if activity sharing is enabled."""
        with self._lock:
            self._connect_later()

    def set_activity(self, image: str | None, state: str) -> None:
        """Update the activity's image and state text.

        An unknown image uses DEFAULT_IMAGE. If Discord is disconnected, keep
        the activity and request a new connection attempt.
        """
        activity = (image if image in IMAGES else DEFAULT_IMAGE, state)
        with self._lock:
            self._activity = activity
            if self._rpc is None:
                self._connect_later()
            else:
                self._publish()

    def set_enabled(self, enabled: bool) -> None:
        """Enable or disable activity sharing with Discord.

        Disabling sharing clears the displayed activity and disconnects the
        client. The last activity is retained and published when sharing is
        enabled again.
        """
        with self._lock:
            self._enabled = enabled
            if enabled:
                # Enabling sharing explicitly starts a new attempt without
                # waiting for the delay from a previous failed connection.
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
        """Start a connection attempt once the retry delay has passed.

        Do nothing if a connection exists or an attempt is already active. The
        caller must hold the presence lock.
        """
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

            # Sharing may have been disabled while the connection was opening.
            if self._closed or not self._enabled:
                try:
                    rpc.close()
                except Exception:
                    pass
                return

            self._rpc = rpc
            self._publish(force=True)

    def _publish(self, *, force: bool = False) -> None:
        """Publish the current activity if it changed or force is True.

        The caller must hold the presence lock. A failed update closes the
        connection so a later activity change can request a new one.
        """
        if self._rpc is None or (not force and self._published == self._activity):
            return

        image, state = self._activity
        try:
            self._rpc.update(
                details="Pysar",
                state=state or None,
                large_image="pysar",
                large_text="Pysar",
                small_image=image,
            )
        except Exception:
            try:
                self._rpc.close()
            except Exception:
                pass
            self._rpc, self._published = None, None
            return

        self._published = self._activity


def _disconnect(rpc: Presence | None) -> None:
    """Clear the activity and close the connection, if there is one."""
    if rpc is None:
        return

    # Discord may have already closed. Both cleanup steps must be attempted
    # even if the connection no longer responds.
    for step in (rpc.clear, rpc.close):
        try:
            step()
        except Exception:
            pass
