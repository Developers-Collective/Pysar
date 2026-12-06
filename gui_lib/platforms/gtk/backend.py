# Man, this was almost as bad as Windows. Tested on Ubuntu 22.04 and 24.04
# (mostly 24.04), Debian 13, Fedora and Arch.

import logging
import threading
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, GLib, Gtk

from ...windowing.options import Backdrop, ChromeMode, Theme, WindowPlatform
from .. import pywebview_backend
from ..drag_out import PendingDrops, call_on
from ..file_drags import uri_paths
from .appearance import system_prefers_dark as _system_prefers_dark
from .appearance import watch_appearance
from .chrome import CustomChrome
from .styles import SEE_THROUGH_CLASS, SOLID_FRAME_CSS, WINDOW_CSS, css_color, install_css

if TYPE_CHECKING:
    from ...windowing.dialogs import MessageBox
    from ...windowing.drag_out import DragOut
    from ...windowing.regions import TitleBarRegions

logger = logging.getLogger(__name__)

# How long a loaded page may take to draw before its window shows anyway,
# in seconds. Pysar's UI takes about 0.6s without a GPU, so this leaves it
# some room.
READY_TIMEOUT = 1.0


class GtkWindowBackend(CustomChrome, pywebview_backend.PywebviewWindowBackend):
    """A pywebview window (GTK 3 with WebKitGTK) on Linux."""

    GUI = "gtk"
    platform = WindowPlatform.GTK
    supports_custom_chrome = True

    def __init__(self, owner: Any, options: Any) -> None:
        super().__init__(owner, options)
        self._gtk_window: Any = None
        self._webview: Any = None
        self._regions: TitleBarRegions | None = None
        self._handlers: list[tuple[Any, int]] = []
        self._unwatch_appearance: Callable[[], None] | None = None

        # Where the last press on the title bar was, in the page's CSS pixels.
        self._press: tuple[float, float] | None = None

        self._caption_layout: dict[str, list[str]] = {"left": [], "right": ["minimize", "maximize", "close"]}

        # Whether a compositor can show what's behind the window.
        self._composited = False
        self._ready_timer: threading.Timer | None = None
        self._mapped = False

        # GTK needs the last primary-button press to start a drag out.
        self._press_event: Any = None
        self._drops = PendingDrops()

        # CSS providers for the background color of the window and of its
        # solid frame (see SOLID_FRAME_CSS).
        self._window_css: Any = None
        self._frame_css: Any = None

    def _frameless(self) -> bool:
        # Keep the window frame. Custom chrome replaces only the title bar.
        return False

    # Like on macOS, WebKit doesn't draw a page whose window isn't on screen.
    # So the window goes on screen once the page has loaded, with the page
    # itself still invisible (pywebview starts it that way). The page appears
    # once chrome.js says it has drawn (window.ready). Until then the window
    # shows its background color.

    def _before_show(self) -> None:
        from webview.platforms.gtk import BrowserView

        self._gtk_window = self.native_window
        self._webview = BrowserView.instances[self._window.uid].webview
        self._caption_layout = _caption_layout()
        self._connect(self._gtk_window, "window-state-event", self._state_changed)

        # pywebview's handler runs first and adds the paths to its list.
        self._connect(self._webview, "drag-data-received", self._drag_data)
        self._connect(self._webview, "drag-leave", self._drag_left)
        self._connect(self._webview, "drag-motion", self._drag_motion)
        self._connect(self._webview, "drag-drop", self._drag_dropped)
        self._connect(self._webview, "button-press-event", self._remember_press)
        if self._options.dialog_for is not None:
            self._make_dialog()

        self._window_css = Gtk.CssProvider()
        self._window_css.load_from_data(WINDOW_CSS.format(color=css_color(self._owner.background_color)).encode())
        self._gtk_window.get_style_context().add_provider(self._window_css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 1)
        self._unwatch_appearance = watch_appearance(self._appearance_changed)
        self._apply_theme()
        self._prepare_backdrop()
        if self._owner.chrome is ChromeMode.CUSTOM:
            self._install_chrome()

    def _make_dialog(self) -> None:
        """Tell the window manager the window is a dialog of its main window.

        GNOME and KDE then keep it above that window and center it there.
        """
        window = self._gtk_window
        window.set_transient_for(self._options.dialog_for.native_window)
        window.set_type_hint(Gdk.WindowTypeHint.DIALOG)
        window.set_skip_taskbar_hint(True)

    def _page_loaded(self) -> None:
        if not self._options.show_when_loaded or self._shown:
            return

        GLib.idle_add(self._map_without_page)
        self._ready_timer = threading.Timer(READY_TIMEOUT, self._show_once)
        self._ready_timer.daemon = True
        self._ready_timer.start()

    def _map_without_page(self) -> bool:
        if self._mapped or self._closed:
            return False

        self._mapped = True

        # Keep the page hidden until it has drawn.
        self._webview.set_opacity(0.0)
        self._gtk_window.show_all()
        return False

    def page_ready(self) -> None:
        self._show_once()

    def _present(self) -> None:
        if self._ready_timer is not None:
            self._ready_timer.cancel()

        GLib.idle_add(self._reveal)

    def _reveal(self) -> bool:
        if self._closed:
            return False

        if not self._mapped:
            # The page never loaded.
            self._mapped = True
            self._gtk_window.show_all()

        self._webview.set_opacity(1.0)
        self._gtk_window.present()
        return False

    def show(self) -> None:
        if self._shown:
            GLib.idle_add(self._gtk_window.present)
        else:
            self._show_once()

    def _patterns(self, extension: str) -> list[str]:
        # GTK 3 matches a file dialog's patterns case-sensitively, so *.nds
        # alone would hide a GAME.NDS. macOS and Windows ignore the case.
        return list(dict.fromkeys((f"*.{extension}", f"*.{extension.lower()}", f"*.{extension.upper()}")))

    def message_box(self, box: "MessageBox") -> int:
        """Ask the user with a GTK message dialog over this window and wait.

        Any thread may call this. The dialog shows on the GTK thread.

        Returns:
            The index of the picked button in box.buttons, or box.dismissed
            when the dialog was closed some other way.
        """
        if threading.current_thread() is threading.main_thread():
            dialog = self._dialog(box)
            response = dialog.run()
            dialog.destroy()
            return self._answer(box, response)

        done = threading.Event()
        answer = [box.dismissed]

        def responded(dialog: Any, response: int) -> None:
            dialog.destroy()
            answer[0] = self._answer(box, response)
            done.set()

        def show() -> bool:
            try:
                dialog = self._dialog(box)
                dialog.connect("response", responded)
                dialog.show()
            except Exception:
                logger.exception("couldn't ask the user")
                done.set()

            return False

        GLib.idle_add(show)
        self._wait_for_answer(done)
        return answer[0]

    def _dialog(self, box: "MessageBox") -> Any:
        dialog = Gtk.MessageDialog(
            transient_for=self._gtk_window if not self._closed else None,
            modal=True,
            destroy_with_parent=True,
            message_type=Gtk.MessageType.WARNING if box.warning else Gtk.MessageType.QUESTION,
            buttons=Gtk.ButtonsType.NONE,
            text=box.message,
        )
        if box.detail:
            dialog.format_secondary_text(box.detail)

        for index in box.order(default_first=False):
            # Labels take mnemonics. A single "_" would underline the letter
            # after it, so each one is doubled.
            button = dialog.add_button(box.buttons[index].replace("_", "__"), index)
            if index == box.destructive:
                # Adwaita draws this class as a red button.
                button.get_style_context().add_class("destructive-action")

        dialog.set_default_response(box.default)
        return dialog

    @staticmethod
    def _answer(box: "MessageBox", response: int) -> int:
        return response if 0 <= response < len(box.buttons) else box.dismissed

    def _drag_data(self, webview: Any, context: Any, x: int, y: int, data: Any, info: int, time: int) -> None:
        try:
            self._dragged.heard(context, uri_paths(data.get_uris() or (data.get_text() or "").splitlines()))
        except Exception:
            logger.exception("couldn't read the dragged files")

    #
    # Dragging out
    #

    def begin_drag_out(self, drag: "DragOut") -> bool:
        if self._closed or self._gtk_window is None:
            return False

        from . import drag_out

        return bool(call_on(drag_out.on_gui, lambda: drag_out.begin(self, drag), False))

    def _come_forward(self) -> None:
        if self._gtk_window is not None and not self._closed:
            self._gtk_window.present_with_time(Gtk.get_current_event_time())

    def _remember_press(self, webview: Any, event: Any) -> bool:
        if event.type == Gdk.EventType.BUTTON_PRESS and event.button == 1:
            self._press_event = event.copy()

        return False

    def _drag_motion(self, webview: Any, context: Any, x: int, y: int, time: int) -> bool:
        from . import drag_out

        return drag_out.motion(self, context, x, y, time)

    def _drag_dropped(self, webview: Any, context: Any, x: int, y: int, time: int) -> bool:
        from . import drag_out

        return drag_out.drop(self, context, x, y, time)

    def _drag_left(self, webview: Any, context: Any, time: int) -> None:
        from . import drag_out

        self._dragged.left()
        drag_out.leave(context)

    def show_devtools(self) -> None:
        def show() -> bool:
            self._webview.get_inspector().show()
            return False

        GLib.idle_add(show)

    #
    # Window commands
    #

    def minimize(self) -> None:
        GLib.idle_add(self._gtk_window.iconify)

    def toggle_maximize(self) -> None:
        GLib.idle_add(self._toggle_maximize)

    def _toggle_maximize(self) -> bool:
        if self._gtk_window.is_maximized():
            self._gtk_window.unmaximize()
        else:
            self._gtk_window.maximize()

        return False

    def toggle_fullscreen(self) -> None:
        def toggle() -> bool:
            if self._owner.state.fullscreen:
                self._gtk_window.unfullscreen()
            else:
                self._gtk_window.fullscreen()

            return False

        GLib.idle_add(toggle)

    #
    # Window state
    #

    def _track_window_state(self, events: Any) -> None:
        pass

    def _state_changed(self, window: Any, event: Any) -> bool:
        state = event.new_window_state
        self._owner._handle_state(
            maximized=bool(state & Gdk.WindowState.MAXIMIZED),
            fullscreen=bool(state & Gdk.WindowState.FULLSCREEN),
            minimized=bool(state & Gdk.WindowState.ICONIFIED),
            focused=bool(state & Gdk.WindowState.FOCUSED),
        )
        return False

    def _prepare_backdrop(self) -> None:
        screen = self._gtk_window.get_screen()
        visual = screen.get_rgba_visual()
        self._composited = screen.is_composited() and visual is not None
        if self._composited:
            # An RGBA visual can only be set before the window is realized, so
            # set it always. The window stays opaque until the page wants
            # otherwise.
            self._gtk_window.set_visual(visual)

        install_css()
        self._apply_backdrop()

    def backdrops(self) -> tuple[Backdrop, ...]:
        return (Backdrop.NONE, Backdrop.CLEAR) if self._composited else (Backdrop.NONE,)

    def set_backdrop(self, backdrop: Backdrop) -> None:
        GLib.idle_add(self._apply_backdrop)

    def set_background_color(self, color: int) -> None:
        GLib.idle_add(self._apply_background)

    def _apply_background(self) -> bool:
        if self._gtk_window is None or self._closed:
            return False

        color = css_color(self._owner.background_color)
        if self._window_css is not None:
            self._window_css.load_from_data(WINDOW_CSS.format(color=color).encode())

        if self._frame_css is not None:
            self._frame_css.load_from_data(SOLID_FRAME_CSS.format(color=color).encode())

        return self._apply_backdrop()

    def _apply_backdrop(self) -> bool:
        if self._gtk_window is None or self._closed:
            return False

        see_through = self._composited and self._owner.backdrop is not Backdrop.NONE
        widget = self._webview.get_parent()
        while widget is not None:
            style = widget.get_style_context()
            (style.add_class if see_through else style.remove_class)(SEE_THROUGH_CLASS)
            widget = widget.get_parent()

        if see_through:
            self._webview.set_background_color(Gdk.RGBA(0, 0, 0, 0))
        else:
            color = self._owner.background_color
            self._webview.set_background_color(
                Gdk.RGBA((color >> 16 & 0xFF) / 255, (color >> 8 & 0xFF) / 255, (color & 0xFF) / 255, 1)
            )

        return False

    # Light or dark. GTK's dark preference decides both how GTK draws the
    # decorations and which prefers-color-scheme WebKitGTK gives the page.

    def set_theme(self, theme: Theme) -> None:
        GLib.idle_add(self._apply_theme)

    def _apply_theme(self) -> bool:
        theme = self._owner.theme
        dark = theme is Theme.DARK or (theme is Theme.SYSTEM and _system_prefers_dark())
        Gtk.Settings.get_default().props.gtk_application_prefer_dark_theme = dark
        self._owner._handle_state(dark=dark)
        return False

    def _appearance_changed(self) -> None:
        # The desktop switched between light and dark.
        if self._owner.theme is Theme.SYSTEM:
            self._apply_theme()

    #
    # Closing
    #

    def _connect(self, widget: Any, signal: str, handler: Callable[..., bool]) -> None:
        self._handlers.append((widget, widget.connect(signal, handler)))

    def _closed_event(self) -> None:
        if self._ready_timer is not None:
            self._ready_timer.cancel()

        if self._unwatch_appearance is not None:
            self._unwatch_appearance()
            self._unwatch_appearance = None

        from gi.repository import GObject

        for widget, handler in self._handlers:
            if GObject.signal_handler_is_connected(widget, handler):
                widget.disconnect(handler)

        self._handlers.clear()
        self._drops.cancel_all()

        super()._closed_event()


def _caption_layout() -> dict[str, list[str]]:
    settings = Gtk.Settings.get_default()
    layout = settings.props.gtk_decoration_layout if settings is not None else None

    left, _, right = (layout or "menu:minimize,maximize,close").partition(":")
    known = ("minimize", "maximize", "close")

    return {
        "left": [name for name in left.split(",") if name in known],
        "right": [name for name in right.split(",") if name in known],
    }


def run(*, debug: bool, icon: Path | None) -> None:
    pywebview_backend.run(GtkWindowBackend.GUI, debug=debug, icon=icon)
