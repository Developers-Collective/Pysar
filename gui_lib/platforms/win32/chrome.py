import ctypes
import logging
from ctypes import wintypes
from typing import Any

from . import native
from .caption import CaptionButtons
from .frame import Frame, show_system_menu
from .title_bar import TitleBarLayout, TitleBarWindow, lay_out

logger = logging.getLogger(__name__)


class CustomChrome:
    """The title bar steps of Win32WindowBackend.

    The backend sets up the state these steps share: _hwnd, _frame,
    _caption, _title_bar, _regions, _page_cut, page_top, title_bar_layout
    and splash.
    """

    def _install_chrome(self) -> None:
        """Make the page's title bar the window's title bar.

        If that fails, the window keeps the title bar Windows draws.
        """
        try:
            self._install()
        except Exception:
            logger.exception("couldn't give the window the page's title bar")

            # Restore the native frame if custom chrome cannot be installed.
            # Windows wins this round and keeps its own title bar.
            if self._frame is not None:
                self._frame.remove()

            self._frame = self._caption = self._title_bar = None
            self.supports_custom_chrome = False

    def _install(self) -> None:
        from System.Drawing import Color

        form = self.native_window
        self._hwnd = hwnd = int(form.Handle.ToInt64())
        self._focus_page_plainly(form.webview)

        # WebView2 shows its own background until Chromium has drawn the page.
        color = self._owner.background_color
        red, green, blue = color >> 16 & 0xFF, color >> 8 & 0xFF, color & 0xFF
        form.webview.BackColor = Color.FromArgb(255, red, green, blue)

        self._caption = CaptionButtons(hwnd, self)
        self._frame = Frame(hwnd, self, self._caption, frame_background(color))
        self._title_bar = TitleBarWindow(hwnd, self)

        # Windows 11 defaults to square corners on windows without a caption.
        if native.WINDOWS_11:
            native.set_window_attribute(hwnd, native.DWMWA_WINDOW_CORNER_PREFERENCE, native.DWMWCP_ROUND)

        self.layout()

    @staticmethod
    def _focus_page_plainly(webview: Any) -> None:
        """Stop WebView2 from focusing the page's first button on activation."""
        # WebView2 remembers keyboard navigation as its focus reason and
        # selects the first button on activation. Reset that reason to stop
        # Windows from fucking focusing the menu button on startup. chrome.js
        # handles the page's side of the same workaround.

        webview.TabStop = False
        try:
            from Microsoft.Web.WebView2.Core import CoreWebView2MoveFocusReason
            from System.Reflection import BindingFlags

            field = webview.GetType().GetField("_lastMoveFocusReason", BindingFlags.Instance | BindingFlags.NonPublic)
            if field is not None:
                field.SetValue(webview, CoreWebView2MoveFocusReason.Programmatic)
        except Exception:
            logger.debug("couldn't reset WebView2's focus reason", exc_info=True)

    def layout(self) -> None:
        """Fit the page and caption controls to the current window geometry."""
        if self._title_bar is None:
            return

        form = self.native_window
        maximized = bool(native.IsZoomed(self._hwnd))
        fullscreen = bool(getattr(form, "is_fullscreen", False))

        # Windows 10's top border needs the client area's top row (see
        # frame_background()), but only while the window is restored.
        # Padding pushes WebView2 down by that row.
        if not native.WINDOWS_11:
            page_top = 0 if maximized or fullscreen else 1
            if page_top != self.page_top:
                from System.Windows.Forms import Padding

                self.page_top = page_top
                form.Padding = Padding(0, page_top, 0, 0)

        client = wintypes.RECT()
        native.GetClientRect(self._hwnd, ctypes.byref(client))

        # A fullscreen window has no title bar.
        regions = None if fullscreen else self._regions
        layout = lay_out(regions, self.page_top, client.right, native.resize_border(self._hwnd), maximized)

        self.title_bar_layout = layout
        self._title_bar.place(layout)
        self._cut_page(form, layout, client)
        self._caption.place(layout)

    def _cut_page(self, form: Any, layout: TitleBarLayout | None, client: wintypes.RECT) -> None:
        """Cut the caption buttons out of WebView2's window.

        While the splash is up, all of WebView2's window is cut away.
        """
        caption = layout.caption if layout is not None else None

        # Setting a region makes WebView2 redraw, and layout() runs on every
        # size change. So nothing is done when the cut hasn't changed.
        if self.splash is not None:
            cut = ("splash",)
        elif caption is not None:
            cut = (caption, client.right, client.bottom, self.page_top)
        else:
            cut = None

        if cut == self._page_cut:
            return

        self._page_cut = cut

        page = int(form.webview.Handle.ToInt64())

        # The webview is cut away entirely while the splash is up.
        if self.splash is not None:
            nothing = native.CreateRectRgn(0, 0, 0, 0)
            if not native.SetWindowRgn(page, nothing, True):
                native.DeleteObject(nothing)

            return

        # WebView2 gets its whole window back if there are no caption buttons.
        if caption is None:
            native.SetWindowRgn(page, None, True)
            return

        # Cut the caption buttons out. The caption's box is measured in the
        # client area, and WebView2 starts page_top pixels lower than that.
        left, top, right, bottom = caption
        region = native.CreateRectRgn(0, 0, client.right, client.bottom - self.page_top)
        hole = native.CreateRectRgn(left, top - self.page_top, right, bottom - self.page_top)
        native.CombineRgn(region, region, hole, native.RGN_DIFF)
        native.DeleteObject(hole)

        # Once set, the region belongs to the system. Delete it only if
        # setting it failed.
        if not native.SetWindowRgn(page, region, True):
            native.DeleteObject(region)

    def activated(self, active: bool) -> None:
        self._owner._handle_state(focused=active)

    def caption_changed(self, hover: str | None, pressed: str | None) -> None:
        self._owner._handle_caption(hover, pressed)

    def caption_clicked(self, button: str) -> None:
        if button == "minimize":
            native.ShowWindow(self._hwnd, native.SW_MINIMIZE)
        elif button == "maximize":
            native.ShowWindow(self._hwnd, native.SW_RESTORE if native.IsZoomed(self._hwnd) else native.SW_MAXIMIZE)
        else:
            # Closing goes through WM_CLOSE like any other close request.
            native.PostMessageW(self._hwnd, native.WM_CLOSE, 0, 0)

    def show_system_menu(self, x: int, y: int) -> None:
        """Open the window menu (Restore, Move, Size, ...) at a screen point."""
        if self._frame is not None:
            show_system_menu(self._hwnd, self._frame.menu, x, y)


def frame_background(color: int) -> int:
    """Return what the frame paints behind the page, as a COLORREF.

    On Windows 10, Windows only draws the window's top border over black
    pixels. So the frame paints black there, and the page starts a pixel
    lower to leave that row free (see CustomChrome.layout()).
    """
    if not native.WINDOWS_11:
        return 0

    return native.colorref(color >> 16 & 0xFF, color >> 8 & 0xFF, color & 0xFF)
