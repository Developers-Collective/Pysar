import logging
from collections.abc import Callable
from typing import Any

logger = logging.getLogger(__name__)

_watchers: list[Callable[[], None]] = []
_portal_proxy: Any = None


def system_prefers_dark() -> bool:
    """Return whether the Linux desktop prefers dark appearance.

    Reads the XDG settings portal first and falls back to the GTK theme name.
    """
    try:
        import gi

        gi.require_version("Gtk", "3.0")
        from gi.repository import Gio, GLib, Gtk
    except (ImportError, ValueError):
        # PyGObject or GTK 3 isn't installed (such as in headless test runs).
        # Linux desktops default to light.
        return False

    try:
        portal = Gio.DBusProxy.new_for_bus_sync(
            Gio.BusType.SESSION,
            Gio.DBusProxyFlags.NONE,
            None,
            "org.freedesktop.portal.Desktop",
            "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.Settings",
            None,
        )

        value = portal.call_sync(
            "Read",
            GLib.Variant("(ss)", ("org.freedesktop.appearance", "color-scheme")),
            Gio.DBusCallFlags.NONE,
            500,
            None,
        )

        # 1 is "prefer dark", 2 is "prefer light", 0 is "no preference".
        scheme = value.unpack()[0]
        while isinstance(scheme, GLib.Variant):
            scheme = scheme.unpack()

        return scheme == 1
    except GLib.Error:
        logger.debug("no settings portal, going by the GTK theme's name", exc_info=True)
        settings = Gtk.Settings.get_default()
        name = settings.props.gtk_theme_name if settings is not None else ""
        return bool(name) and name.lower().endswith("-dark")


def watch_appearance(changed: Callable[[], None]) -> Callable[[], None]:
    """Call changed on the GTK thread whenever desktop light or dark switches.

    Subscribes to the XDG settings portal (GNOME 42+, KDE) and to GTK's
    gtk-theme-name property for desktops without a portal. Returns a function
    that unsubscribes changed.
    """
    global _portal_proxy
    _watchers.append(changed)

    def unwatch() -> None:
        if changed in _watchers:
            _watchers.remove(changed)

    if _portal_proxy is not None:
        return unwatch

    import gi

    gi.require_version("Gtk", "3.0")
    from gi.repository import Gio, GLib, Gtk

    def notify_all() -> None:
        for watcher in list(_watchers):
            watcher()

    def portal_signal(proxy: Any, sender: Any, signal: str, parameters: Any) -> None:
        if signal != "SettingChanged":
            return

        namespace, key = parameters.unpack()[:2]
        if namespace == "org.freedesktop.appearance" and key == "color-scheme":
            notify_all()

    try:
        _portal_proxy = Gio.DBusProxy.new_for_bus_sync(
            Gio.BusType.SESSION,
            Gio.DBusProxyFlags.NONE,
            None,
            "org.freedesktop.portal.Desktop",
            "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.Settings",
            None,
        )
        _portal_proxy.connect("g-signal", portal_signal)
    except GLib.Error:
        # Store False so later windows don't retry connecting to a missing
        # portal.
        _portal_proxy = False
        logger.debug("no settings portal, following the GTK theme's name only", exc_info=True)

    settings = Gtk.Settings.get_default()
    if settings is not None:
        settings.connect("notify::gtk-theme-name", lambda settings, spec: notify_all())

    return unwatch
