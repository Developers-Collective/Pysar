import logging
import time
from typing import TYPE_CHECKING, Any

from gi.repository import Gio, GLib

from ...windowing.media import MediaAction, NowPlaying, Pressed, saved_artwork
from .app_config import program_name

if TYPE_CHECKING:
    from ...windowing.window import Window

logger = logging.getLogger(__name__)

PATH = "/org/mpris/MediaPlayer2"
ROOT = "org.mpris.MediaPlayer2"
PLAYER = "org.mpris.MediaPlayer2.Player"
PROPERTIES = "org.freedesktop.DBus.Properties"
TRACK = "/org/mpris/MediaPlayer2/Track/1"
MICROSECONDS = 1_000_000

INTERFACES = f"""
<node>
  <interface name="{ROOT}">
    <method name="Raise"/>
    <method name="Quit"/>
    <property name="CanQuit" type="b" access="read"/>
    <property name="CanRaise" type="b" access="read"/>
    <property name="HasTrackList" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/>
    <property name="SupportedUriSchemes" type="as" access="read"/>
    <property name="SupportedMimeTypes" type="as" access="read"/>
  </interface>
  <interface name="{PLAYER}">
    <method name="Next"/>
    <method name="Previous"/>
    <method name="Pause"/>
    <method name="PlayPause"/>
    <method name="Stop"/>
    <method name="Play"/>
    <method name="Seek"><arg direction="in" name="Offset" type="x"/></method>
    <method name="SetPosition">
      <arg direction="in" name="TrackId" type="o"/>
      <arg direction="in" name="Position" type="x"/>
    </method>
    <method name="OpenUri"><arg direction="in" name="Uri" type="s"/></method>
    <signal name="Seeked"><arg name="Position" type="x"/></signal>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="Rate" type="d" access="read"/>
    <property name="Metadata" type="a{{sv}}" access="read"/>
    <property name="Volume" type="d" access="read"/>
    <property name="Position" type="x" access="read"/>
    <property name="MinimumRate" type="d" access="read"/>
    <property name="MaximumRate" type="d" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="CanControl" type="b" access="read"/>
  </interface>
</node>
"""

# MPRIS Player methods that take no arguments, and the action each presses.
ACTIONS = {
    "Next": MediaAction.NEXT,
    "Previous": MediaAction.PREVIOUS,
    "Pause": MediaAction.PAUSE,
    "PlayPause": MediaAction.TOGGLE,
    "Stop": MediaAction.STOP,
    "Play": MediaAction.PLAY,
}


class MediaControls:
    """An MPRIS player on the session bus."""

    def __init__(self, pressed: Pressed) -> None:
        self._pressed = pressed
        self._now: NowPlaying | None = None

        # The time.monotonic() at which now.position was accurate.
        self._since = 0.0
        self._owner_id = 0
        self._registrations: list[int] = []
        self._connection: Gio.DBusConnection | None = None
        self._identity = GLib.get_application_name() or "App"
        self._name = f"{ROOT}.{program_name(GLib.get_prgname() or self._identity)}"
        self._nodes = Gio.DBusNodeInfo.new_for_xml(INTERFACES)

    def show(self, now: NowPlaying, window: "Window") -> None:
        GLib.idle_add(self._show, now)

    def clear(self) -> None:
        GLib.idle_add(self._show, None)

    def close(self) -> None:
        GLib.idle_add(self._unown)

    def _show(self, now: NowPlaying | None) -> bool:
        before, before_since = self._now, self._since
        self._now, self._since = now, time.monotonic()
        if now is not None and not self._owner_id:
            self._owner_id = Gio.bus_own_name(
                Gio.BusType.SESSION, self._name, Gio.BusNameOwnerFlags.NONE, self._acquired_bus, None, None
            )
        if self._connection is None:
            return False

        self._changed()

        # A jump the clock doesn't explain is a seek. Clients only hear of
        # those, and count on by themselves otherwise.
        jumped = before is not None and now is not None
        if jumped and abs(now.position - _expected(before, before_since, self._since)) > 1:
            self._connection.emit_signal(None, PATH, PLAYER, "Seeked", GLib.Variant("(x)", (self._position(),)))
        return False

    def _unown(self) -> bool:
        if self._connection is not None:
            for registration in self._registrations:
                self._connection.unregister_object(registration)
        self._registrations.clear()
        if self._owner_id:
            Gio.bus_unown_name(self._owner_id)
        self._owner_id = 0
        self._connection = None
        return False

    def _acquired_bus(self, connection: Gio.DBusConnection, name: str) -> None:
        self._connection = connection
        for interface in self._nodes.interfaces:
            self._registrations.append(connection.register_object(PATH, interface, self._called, self._read, None))

    def _called(
        self,
        connection: Any,
        sender: str,
        path: str,
        interface: str,
        method: str,
        parameters: GLib.Variant,
        invocation: Gio.DBusMethodInvocation,
    ) -> None:
        action = ACTIONS.get(method) if interface == PLAYER else None
        if action is not None:
            self._pressed(action, None)
        elif method == "Seek" and self._now is not None:
            (offset,) = parameters.unpack()
            self._pressed(MediaAction.SEEK, max(0.0, self._position() / MICROSECONDS + offset / MICROSECONDS))
        elif method == "SetPosition":
            _, position = parameters.unpack()
            self._pressed(MediaAction.SEEK, position / MICROSECONDS)
        invocation.return_value(None)

    def _read(self, connection: Any, sender: str, path: str, interface: str, name: str) -> GLib.Variant | None:
        values = self._root_values() if interface == ROOT else self._player_values()
        return values.get(name)

    def _root_values(self) -> dict[str, GLib.Variant]:
        return {
            "CanQuit": GLib.Variant("b", False),
            "CanRaise": GLib.Variant("b", False),
            "HasTrackList": GLib.Variant("b", False),
            "Identity": GLib.Variant("s", self._identity),
            "SupportedUriSchemes": GLib.Variant("as", []),
            "SupportedMimeTypes": GLib.Variant("as", []),
        }

    def _player_values(self) -> dict[str, GLib.Variant]:
        now = self._now
        status = "Stopped" if now is None else "Playing" if now.playing else "Paused"
        return {
            "PlaybackStatus": GLib.Variant("s", status),
            "Rate": GLib.Variant("d", 1.0),
            "MinimumRate": GLib.Variant("d", 1.0),
            "MaximumRate": GLib.Variant("d", 1.0),
            "Volume": GLib.Variant("d", 1.0),
            "Metadata": GLib.Variant("a{sv}", _metadata(now)),
            "Position": GLib.Variant("x", self._position()),
            "CanGoNext": GLib.Variant("b", now is not None and now.can_next),
            "CanGoPrevious": GLib.Variant("b", now is not None and now.can_previous),
            "CanPlay": GLib.Variant("b", now is not None),
            "CanPause": GLib.Variant("b", now is not None),
            "CanSeek": GLib.Variant("b", now is not None and now.duration is not None),
            "CanControl": GLib.Variant("b", True),
        }

    def _position(self) -> int:
        """Return where the sound is in microseconds.

        The position counts on by itself while the sound plays.
        """
        if self._now is None:
            return 0

        return round(_expected(self._now, self._since, time.monotonic()) * MICROSECONDS)

    def _changed(self) -> None:
        # Position isn't announced. Clients read it when they need it.
        values = {key: value for key, value in self._player_values().items() if key != "Position"}
        self._connection.emit_signal(
            None, PATH, PROPERTIES, "PropertiesChanged", GLib.Variant("(sa{sv}as)", (PLAYER, values, []))
        )


def _expected(now: NowPlaying, since: float, at: float | None = None) -> float:
    """Return where now's sound is expected at a time, by time.monotonic()."""
    played = (at - since) if at is not None and now.playing else 0.0
    end = now.duration if now.duration is not None else float("inf")
    return min(now.position + played, end)


def _metadata(now: NowPlaying | None) -> dict[str, GLib.Variant]:
    if now is None:
        return {"mpris:trackid": GLib.Variant("o", "/org/mpris/MediaPlayer2/TrackList/NoTrack")}

    metadata = {
        "mpris:trackid": GLib.Variant("o", TRACK),
        "xesam:title": GLib.Variant("s", now.title),
        "xesam:artist": GLib.Variant("as", [now.artist]),
        "xesam:album": GLib.Variant("s", now.album),
    }
    if now.duration is not None:
        metadata["mpris:length"] = GLib.Variant("x", round(now.duration * MICROSECONDS))
    if now.artwork is not None:
        metadata["mpris:artUrl"] = GLib.Variant("s", saved_artwork(now.artwork).as_uri())
    return metadata
