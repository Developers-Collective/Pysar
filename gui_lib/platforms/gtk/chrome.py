import logging
from typing import TYPE_CHECKING, Any

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, Gtk

from ...windowing.options import ChromeMode
from .styles import SOLID_FRAME_CSS, TITLE_BAR_CLASS, css_color, install_css

if TYPE_CHECKING:
    from ...windowing.regions import TitleBarRegions

logger = logging.getLogger(__name__)


class CustomChrome:
    """The title bar steps of GtkWindowBackend.

    The backend sets up the state these steps share: _gtk_window, _webview,
    _regions, _press, _caption_layout and _frame_css.
    """

    def chrome_details(self) -> dict[str, Any]:
        if self._owner.chrome is not ChromeMode.CUSTOM:
            return {}

        # The page draws the caption buttons, but the desktop environment says
        # which ones and on which side. GNOME has only close by default.
        return {"captionButtons": self._caption_layout}

    def _install_chrome(self) -> None:
        try:
            install_css()

            # An empty title bar widget preserves GTK's shadow and rounded
            # corners. The window's resize edges also remain active.
            title_bar = Gtk.Box()
            title_bar.get_style_context().add_class(TITLE_BAR_CLASS)
            self._gtk_window.set_titlebar(title_bar)

            self._frame_css = frame = Gtk.CssProvider()
            frame.load_from_data(SOLID_FRAME_CSS.format(color=css_color(self._owner.background_color)).encode())
            self._gtk_window.get_style_context().add_provider(frame, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

            self._connect(self._webview, "button-press-event", self._pressed)
            self._connect(self._webview, "motion-notify-event", self._moved)
            self._connect(self._webview, "button-release-event", self._released)
        except Exception:
            logger.exception("couldn't give the window the page's title bar")
            self.supports_custom_chrome = False

    def set_title_bar_regions(self, regions: "TitleBarRegions | None") -> None:
        self._regions = regions

    def _pressed(self, webview: Any, event: Any) -> bool:
        regions = self._regions

        # The webview's coordinates are the page's CSS pixels.
        if regions is None or self._owner.state.fullscreen or not regions.is_drag(event.x, event.y):
            return False

        if event.type == Gdk.EventType._2BUTTON_PRESS:
            self._press = None
            if event.button == 1:
                self._double_click(event)

            return True

        if event.type != Gdk.EventType.BUTTON_PRESS:
            return True

        if event.button == 1:
            # Like GTK's own title bar, the move starts once the pointer
            # has moved a little. Then a click stays a click, and double
            # clicks still work.
            self._press = (event.x_root, event.y_root)
        elif event.button == 3:
            self._show_window_menu(event)

        return True

    def _moved(self, webview: Any, event: Any) -> bool:
        if self._press is None:
            return False

        if not event.state & Gdk.ModifierType.BUTTON1_MASK:
            self._press = None
            return False

        x, y = self._press
        threshold = Gtk.Settings.get_default().props.gtk_dnd_drag_threshold
        if (event.x_root - x) ** 2 + (event.y_root - y) ** 2 < threshold**2:
            return True

        self._press = None

        # The compositor moves the window from here and snaps it to screen
        # edges like any other window.
        self._gtk_window.begin_move_drag(1, int(x), int(y), event.time)
        return True

    def _released(self, webview: Any, event: Any) -> bool:
        if self._press is None or event.button != 1:
            return False

        self._press = None
        return True

    def _double_click(self, event: Any) -> None:
        # Do what the desktop is set to do on a title bar double-click, as
        # GNOME Tweaks or KDE's window behavior settings configure it.
        action = Gtk.Settings.get_default().props.gtk_titlebar_double_click
        if action == "toggle-maximize":
            self._toggle_maximize()
        elif action == "minimize":
            self._gtk_window.iconify()
        elif action == "lower":
            self._gtk_window.get_window().lower()
        elif action == "menu":
            self._show_window_menu(event)

    def _show_window_menu(self, event: Any) -> None:
        window = self._gtk_window.get_window()
        if window is not None:
            window.show_window_menu(event)
