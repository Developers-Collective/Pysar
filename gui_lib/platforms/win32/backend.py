# pywebview owns the WinForms window. Native startup behavior requires
# intercepting its Show() call and coordinating WebView2's first frames.

import json
import logging
import os
import threading
from pathlib import Path
from typing import Any

from ...windowing.options import ChromeMode, Theme, WindowPlatform
from ...windowing.regions import TitleBarRegions
from .. import pywebview_backend
from . import drag_out, message_box, native, owner_activation
from .caption import CaptionButtons
from .chrome import CustomChrome, frame_background
from .frame import Frame
from .title_bar import TitleBarLayout, TitleBarWindow

logger = logging.getLogger(__name__)

# How long a loaded page may take to draw (and say so) before its window
# shows anyway, in seconds.
READY_TIMEOUT = 0.5

# How long capturing the page for the splash may take before the window
# shows without the splash, in seconds.
CAPTURE_TIMEOUT = 0.25

# How long the splash stays up after the page has reported its first frames
# on screen, in seconds. It's a margin to be safe that WebView2's frames
# have really arrived.
SPLASH_MARGIN = 0.15

# How long the splash stays up at most if the page never reports its
# frames, in seconds.
SPLASH_TIMEOUT = 1.0

# Chromium converts the colors to the display color profile. GDI, of
# course, does not. The problem is that the frame draws the caption buttons
# with GDI. So we force the color profile here.
BROWSER_ARGUMENTS = "--disable-features=ElasticOverscroll --force-color-profile=srgb"


class Win32WindowBackend(CustomChrome, owner_activation.OwnerActivation, pywebview_backend.PywebviewWindowBackend):
    """A pywebview window (WinForms with WebView2) with the page's title bar."""

    GUI = "edgechromium"
    platform = WindowPlatform.WIN32
    supports_custom_chrome = True

    def __init__(self, owner: Any, options: Any) -> None:
        super().__init__(owner, options)
        self._hwnd = 0  # window handle
        self._frame: Frame | None = None  # window procedure (wndProc)
        self._caption: CaptionButtons | None = None  # the caption buttons
        self._title_bar: TitleBarWindow | None = None  # the invisible window over the page's title bar
        self._regions: TitleBarRegions | None = None  # where the page last said its title bar is
        self._page_cut: tuple | None = None  # how WebView2's window is cut right now (_cut_page)
        self._preferences_handler: Any = None  # the theme change handler, removed on close
        self._ready_timer: threading.Timer | None = None  # READY_TIMEOUT
        self._revealed = False  # whether the window has been shown yet

        # Page offset in client pixels. A restored window on Windows 10 needs
        # one pixel above the page for its top border.
        self.page_top = 0

        # The title bar's layout in window pixels, None while there is none.
        self.title_bar_layout: TitleBarLayout | None = None

        # Capture the page before showing the window to cover roughly 50 ms
        # while DWM and WebView2 get their shit together. Until then WebView2
        # draws no content beside the window frame.
        self.splash: tuple[int, int, int] | None = None

    def show(self) -> None:
        if self._shown:
            super().show()
        else:
            self._show_once()

    def set_title_bar_regions(self, regions: TitleBarRegions | None) -> None:
        self._regions = regions

        # The layout has to happen on the GUI thread.
        if self._title_bar is not None:
            self._title_bar.request_layout()

    def page_ready(self) -> None:
        """Show the window. The page has drawn its content and title bar."""
        self._show_once()

    def toggle_fullscreen(self) -> None:
        super().toggle_fullscreen()
        fullscreen = bool(self.native_window.is_fullscreen)

        # pywebview resets corners on leaving fullscreen. Windows 11 defaults
        # to square corners without a caption, so restore rounded corners.
        if not fullscreen and native.WINDOWS_11:
            native.set_window_attribute(self._hwnd, native.DWMWA_WINDOW_CORNER_PREFERENCE, native.DWMWCP_ROUND)

        self._owner._handle_state(fullscreen=fullscreen)

        # A fullscreen window has no title bar.
        if self._title_bar is not None:
            self._title_bar.request_layout()

    def message_box(self, box: Any) -> int:
        """Ask the user in a message box over this window, and wait.

        Any thread may call this. The box shows on the GUI thread.

        Returns:
            The index of the button the user picked, or box.dismissed when
            the window is gone.
        """
        from System import Action

        form = self.native_window
        title = self._owner.application.name
        dark = self._dark()
        if form is None or self._closed or not form.InvokeRequired:
            # Already on the GUI thread, or there is no window to own the box.
            return message_box.show(self._hwnd if form is not None else 0, title, box, dark=dark)

        done = threading.Event()
        answer = [box.dismissed]

        def show() -> None:
            try:
                answer[0] = message_box.show(self._hwnd, title, box, dark=dark)
            except Exception:
                logger.exception("couldn't ask the user")
            finally:
                done.set()

        try:
            form.BeginInvoke(Action(show))
        except Exception:
            # The form is gone.
            return box.dismissed

        self._wait_for_answer(done)
        return answer[0]

    def begin_drag_out(self, drag: Any) -> bool:
        """Drag to Explorer's folders like a file promise, see drag_out.py."""
        if self._closed or self.native_window is None:
            return False

        return drag_out.WinDragOut(self, drag).start()

    def _come_forward(self) -> None:
        """Take over from the Explorer window that got the drop.

        This runs on the GUI thread.
        """
        if self._closed or not self._hwnd:
            return

        if native.IsIconic(self._hwnd):
            native.ShowWindow(self._hwnd, native.SW_RESTORE)

        # Not Form.Activate(). Explorer has the foreground now, and
        # Windows wouldn't give it up.
        native.come_to_front(self._hwnd)

    def show_devtools(self) -> None:
        def show() -> None:
            core = self.native_window.webview.CoreWebView2
            if core is not None:
                core.OpenDevToolsWindow()

        self._on_gui_thread(show)

    def _send_script(self, script: str) -> None:
        """Run a script in the page without waiting for it."""
        # pywebview's run_js waits for the script's result and can wait forever
        # if the script fails. So ExecuteScriptAsync is called directly instead.
        #
        # WebView2 requires the GUI thread. BeginInvoke queues the call there.

        form = self.native_window
        if form is None:
            return

        # pythonnet is loaded once the form exists. Importing System
        # earlier fails at startup.
        from System import Action

        def run() -> None:
            try:
                core = form.webview.CoreWebView2
                if core is not None:
                    core.ExecuteScriptAsync(script)
            except Exception:
                logger.debug("couldn't deliver a script to the page", exc_info=True)

        try:
            form.BeginInvoke(Action(run))
        except Exception:
            # The form is gone.
            pass

    # pywebview's hidden startup briefly shows a transparent window. That
    # flickers on Windows 11 and consumes the opening animation out of sight.
    # Hold back Show() and let WebView2 draw while the window stays hidden.
    #
    # WebView2 delivers frames to Windows only after the window becomes
    # visible. Capture the rendered page first and paint that image during
    # the opening animation. Once live frames arrive, remove the image and
    # restore WebView2 over the identical content.

    def _starts_hidden(self) -> bool:
        # The window doesn't start hidden. _before_show() holds back the
        # first Show() instead.
        return False

    def _before_show(self) -> None:
        """Get the window ready before pywebview shows it for the first time.

        pywebview calls this on the GUI thread, between creating the window
        and its first Show(). It has started WebView2 already. WebView2
        finishes starting on the message loop.
        """
        form = self.native_window
        self._hwnd = int(form.Handle.ToInt64())
        drag_out.watch(self)
        if self._options.dialog_for is not None:
            self._make_dialog()

        if self._owner.chrome is ChromeMode.CUSTOM:
            self._install_chrome()

        # Install the theme after the title bar, so the caption buttons get
        # the theme too.
        self._install_theme()

        if self._options.show_when_loaded:
            # Hold back pywebview's Show().
            form.Show = lambda: None
            form.webview.CoreWebView2InitializationCompleted += self._webview_initialized

            # The page calls this once its frames are on screen (see _reveal()).
            self._owner.content.expose("window.presented", self._page_presented)

    def _make_dialog(self) -> None:
        hwnd = self._hwnd
        owner = int(self._options.dialog_for.native_window.Handle.ToInt64())
        native.SetWindowLongPtrW(hwnd, native.GWLP_HWNDPARENT, owner)
        style = native.GetWindowLongPtrW(hwnd, native.GWL_STYLE)
        native.SetWindowLongPtrW(hwnd, native.GWL_STYLE, style & ~(native.WS_MINIMIZEBOX | native.WS_MAXIMIZEBOX))
        extended = native.GetWindowLongPtrW(hwnd, native.GWL_EXSTYLE)
        native.SetWindowLongPtrW(hwnd, native.GWL_EXSTYLE, extended & ~native.WS_EX_APPWINDOW)

    def _webview_initialized(self, sender: Any, args: Any) -> None:
        """Let WebView2 draw while the window is still hidden."""
        # WebView2 draws only while its controller is visible. WinForms waits
        # until the window shows to set that flag, so set it earlier here.
        #
        # The controller is private, so it takes reflection to get to it.

        if not args.IsSuccess or self._shown:
            return

        try:
            from System.Reflection import BindingFlags

            field = sender.GetType().GetField("_coreWebView2Controller", BindingFlags.Instance | BindingFlags.NonPublic)
            controller = field.GetValue(sender) if field is not None else None
            if controller is not None:
                controller.IsVisible = True
        except Exception:
            logger.debug("couldn't let WebView2 draw before the window shows", exc_info=True)

    def _page_loaded(self) -> None:
        if not self._options.show_when_loaded or self._shown:
            return

        # A timeout for whenever the page decides to never tell us that it
        # has drawn (stinky little bastard).
        self._ready_timer = threading.Timer(READY_TIMEOUT, self._show_once)
        self._ready_timer.daemon = True
        self._ready_timer.start()

    def _present(self) -> None:
        """Show the window for the first time."""
        from System import Action

        if self._ready_timer is not None:
            self._ready_timer.cancel()

        self.native_window.BeginInvoke(Action(self._capture_page))

    def _capture_page(self) -> None:
        """Capture the page for the splash, then show the window."""
        from Microsoft.Web.WebView2.Core import CoreWebView2CapturePreviewImageFormat
        from System import Action
        from System.IO import MemoryStream
        from System.Threading.Tasks import Task, TaskScheduler

        form = self.native_window
        core = form.webview.CoreWebView2 if self._title_bar is not None else None
        if core is None:
            self._reveal()
            return

        # Capture a PNG into a stream, then return to the GUI thread to show it.
        stream = MemoryStream()
        try:
            task = core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream)
            task.ContinueWith(
                Action[Task](lambda done: self._captured(done, stream)),
                TaskScheduler.FromCurrentSynchronizationContext(),
            )
        except Exception:
            logger.debug("couldn't capture the page for the splash", exc_info=True)
            self._reveal()
            return

        # If capturing takes too long, the window shows without the splash.
        threading.Timer(CAPTURE_TIMEOUT, lambda: self._on_gui_thread(self._reveal)).start()

    def _captured(self, task: Any, stream: Any) -> None:
        """Turn the capture into the splash and show the window."""
        try:
            if not self._revealed and not task.IsFaulted and stream.Length:
                from System.Drawing import Bitmap

                stream.Position = 0
                bitmap = Bitmap(stream)
                self.splash = (int(bitmap.GetHbitmap().ToInt64()), bitmap.Width, bitmap.Height)
                bitmap.Dispose()
        except Exception:
            logger.debug("couldn't use the page's capture", exc_info=True)
        finally:
            stream.Dispose()

        self._reveal()

    def _reveal(self) -> None:
        """Show the window together with a splash."""
        if self._revealed:
            return

        self._revealed = True
        form = self.native_window

        # With a splash WebView2 is cut away completely (see _cut_page()), so
        # the frame's splash is all that shows.
        if self.splash is not None:
            self._page_cut = None
            self.layout()

        # Take away the stand-in from _before_show(), so Show() works again.
        try:
            del form.Show
        except AttributeError:
            pass

        form.Show()

        # Paint the window right now, so the splash is in it before Windows
        # puts the window's first frame on screen.
        native.UpdateWindow(self._hwnd)
        form.Activate()

        if self.splash is not None:
            # The page counts four frames on-screen before calling
            # window.presented (_page_presented). SPLASH_TIMEOUT drops the
            # splash in case the page never calls it.
            self._send_script(
                "(() => { let n = 4; const f = () => --n ? requestAnimationFrame(f)"
                " : window.pywebview.api.call('window.presented'); requestAnimationFrame(f); })()"
            )
            threading.Timer(SPLASH_TIMEOUT, lambda: self._on_gui_thread(self._drop_splash)).start()

    def _page_presented(self) -> None:
        # Leave a margin for the compositor to present the page's frames.
        threading.Timer(SPLASH_MARGIN, lambda: self._on_gui_thread(self._drop_splash)).start()

    def _drop_splash(self) -> None:
        """Bring WebView2 back and remove the splash."""
        if self.splash is None:
            return

        hbitmap = self.splash[0]
        self.splash = None

        self._page_cut = None
        self.layout()
        native.DeleteObject(hbitmap)
        native.InvalidateRect(self._hwnd, None, False)

    def _on_gui_thread(self, function: Any) -> None:
        """Run a function on the GUI thread, without waiting for it."""
        from System import Action

        try:
            self.native_window.BeginInvoke(Action(function))
        except Exception:
            # The form is gone.
            pass

    def _closed_event(self) -> None:
        if self._ready_timer is not None:
            self._ready_timer.cancel()

        if self.splash is not None:
            native.DeleteObject(self.splash[0])
            self.splash = None

        # SystemEvents lives as long as the process, so the handler has to be
        # removed. Otherwise, it would keep calling into the closed window.
        if self._preferences_handler is not None:
            from Microsoft.Win32 import SystemEvents

            SystemEvents.UserPreferenceChanged -= self._preferences_handler
            self._preferences_handler = None

        super()._closed_event()

    def set_background_color(self, color: int) -> None:
        self._on_gui_thread(self._apply_background)

    def _apply_background(self) -> None:
        from System.Drawing import Color

        form = self.native_window
        if form is None or self._closed:
            return

        color = self._owner.background_color
        argb = Color.FromArgb(255, color >> 16 & 0xFF, color >> 8 & 0xFF, color & 0xFF)
        form.BackColor = argb
        form.webview.BackColor = argb
        try:
            # WebView2 paints this color where the page has drawn nothing yet,
            # like while a resize catches up.
            form.webview.DefaultBackgroundColor = argb
        except Exception:
            logger.debug("couldn't set WebView2's background color", exc_info=True)

        if self._frame is not None:
            self._frame.set_background(frame_background(color))

    def set_theme(self, theme: Theme) -> None:
        self._on_gui_thread(self._apply_theme)

    def _install_theme(self) -> None:
        """Install the window's theme (also on settings change)."""
        from Microsoft.Win32 import SystemEvents, UserPreferenceChangedEventHandler

        self._preferences_handler = UserPreferenceChangedEventHandler(
            lambda sender, args: self._on_gui_thread(self._apply_theme)
        )

        SystemEvents.UserPreferenceChanged += self._preferences_handler

        # The page's color scheme can only be set once WebView2 is ready.
        self.native_window.webview.CoreWebView2InitializationCompleted += lambda sender, args: self._apply_page_theme()

        self._apply_theme()

    def _dark(self) -> bool:
        theme = self._owner.theme
        return theme is Theme.DARK or (theme is Theme.SYSTEM and native.system_uses_dark_mode())

    def _apply_theme(self) -> None:
        """Apply the selected theme to the frame, menus and page."""
        theme = self._owner.theme
        dark = self._dark()

        native.use_dark_mode(self._hwnd, dark)

        # Menus share one theme across the process. ALLOW_DARK follows the
        # system appearance without further updates.
        menu_modes = {Theme.SYSTEM: native.ALLOW_DARK, Theme.DARK: native.FORCE_DARK, Theme.LIGHT: native.FORCE_LIGHT}
        native.set_menu_mode(menu_modes[theme])

        if self._caption is not None:
            self._caption.set_dark(dark)

        self._apply_page_theme()

        self._owner._handle_state(dark=dark)

    def _apply_page_theme(self) -> None:
        """Apply the theme to the page."""
        # WebView2 has a setting for this
        # (CoreWebView2Profile.PreferredColorScheme) which, of course,
        # does not work for me (tested on version Edge 155). So we again
        # have to do it ourselves...

        theme = self._owner.theme
        try:
            from Microsoft.Web.WebView2.Core import CoreWebView2PreferredColorScheme

            core = self.native_window.webview.CoreWebView2
            if core is None:
                return

            # An empty value, like "Auto", makes the page follow the system.
            value = {Theme.SYSTEM: "", Theme.LIGHT: "light", Theme.DARK: "dark"}[theme]
            features = json.dumps({"features": [{"name": "prefers-color-scheme", "value": value}]})
            core.CallDevToolsProtocolMethodAsync("Emulation.setEmulatedMedia", features)

            schemes = {
                Theme.SYSTEM: CoreWebView2PreferredColorScheme.Auto,
                Theme.LIGHT: CoreWebView2PreferredColorScheme.Light,
                Theme.DARK: CoreWebView2PreferredColorScheme.Dark,
            }
            core.Profile.PreferredColorScheme = schemes[theme]
        except Exception:
            logger.debug("couldn't set the page's color scheme", exc_info=True)


def run(*, debug: bool, icon: Path | None) -> None:
    """Start the app's message loop with WebView2's extra Chromium arguments."""
    # Apply the theme FIRST, because for the popup menus, it is applied PROCESS
    # wide. So we need to do that before the window is made.
    native.set_menu_mode()

    # WebView2 reads this environment variable at startup. Preserve arguments
    # supplied by the caller when adding our rendering options.
    existing = os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "").strip()
    os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"{existing} {BROWSER_ARGUMENTS}".strip()

    pywebview_backend.run(Win32WindowBackend.GUI, debug=debug, icon=icon)
