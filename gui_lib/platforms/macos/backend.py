# MacOS is SOOOOO much more chill than fucking windows man

import logging
import threading
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

import AppKit
import Foundation
from PyObjCTools import AppHelper

from ...windowing.options import Backdrop, ChromeMode, Theme, WindowPlatform
from .. import pywebview_backend
from ..drag_out import PendingDrops, call_on
from . import drag_out, drags
from .alerts import MacAlerts
from .app_config import dock_icon
from .chrome import CustomChrome
from .title_bar import TrafficLights

if TYPE_CHECKING:
    from ...windowing.drag_out import DragOut
    from ...windowing.regions import TitleBarRegions

logger = logging.getLogger(__name__)

# How long a loaded page may take to draw before its window shows anyway, in
# seconds.
READY_TIMEOUT = 0.5

# How long macOS's closing animation takes, in seconds. The animation plays
# before the window really closes.
CLOSE_ANIMATION = 0.3

# AppKit lays the title bar out again a moment after leaving fullscreen.
# This is that moment, in seconds.
RELAYOUT_DELAY = 0.05

# Each open window's backend by its window number, for the mouse monitor.
_windows: dict[int, "MacOsWindowBackend"] = {}
_windows_lock = threading.Lock()
_monitor: Any = None


class MacOsWindowBackend(CustomChrome, MacAlerts, pywebview_backend.PywebviewWindowBackend):
    """A pywebview window (Cocoa with WKWebView) on macOS."""

    GUI = "cocoa"
    platform = WindowPlatform.MACOS
    supports_custom_chrome = True

    def __init__(self, owner: Any, options: Any) -> None:
        super().__init__(owner, options)
        self._ns_window: Any = None
        self._web_view: Any = None
        self._background: Any = None
        self._traffic_lights: TrafficLights | None = None
        self._regions: TitleBarRegions | None = None
        self._observers: list[tuple[Any, Any]] = []
        self._ready_timer: threading.Timer | None = None
        self._ordered_in = False

        # AppKit's fullscreen title bar and its saved state while it's hidden.
        self._fullscreen_bar: tuple[Any, bool, bool] | None = None
        self._closing_animated = False
        self._drops = PendingDrops()

    def _frameless(self) -> bool:
        return self._owner.chrome is ChromeMode.CUSTOM

    # The page should be drawn when the window appears, like on Microslop
    # Windows. But ShitKit (WebKit) doesn't draw a page whose window isn't on
    # screen. So our workaround for Windows won't work ofc. Instead the window
    # goes on screen fully transparent once the page has loaded. That counts
    # as visible for ShitKit. When chrome.js says the page has drawn
    # (window.ready), the window fades in.

    def _before_show(self) -> None:
        from webview.platforms.cocoa import BrowserView

        self._ns_window = window = self.native_window
        self._web_view = BrowserView.instances[self._window.uid].webview

        # The owner's color. It may have changed since pywebview painted the
        # window.
        self._background = _ns_color(self._owner.background_color)
        with _windows_lock:
            _windows[window.windowNumber()] = self

        drags.watch(BrowserView.WebKitHost, _drag_entered, drag_out.owns)

        self._place()
        if self._options.dialog_for is not None:
            self._make_dialog()

        self._observe_window()
        self._observe_appearance()
        self._apply_theme()
        self._apply_backdrop()
        window.setDocumentEdited_(self._owner.edited)
        if self._owner.chrome is ChromeMode.CUSTOM:
            self._install_chrome()

    def _make_dialog(self) -> None:
        window = self._ns_window
        window.setStyleMask_(window.styleMask() & ~AppKit.NSWindowStyleMaskMiniaturizable)

        # Auxiliary instead of primary also lets the dialog show over its
        # parent window while the parent is full screen.
        behavior = window.collectionBehavior() & ~AppKit.NSWindowCollectionBehaviorFullScreenPrimary
        window.setCollectionBehavior_(behavior | AppKit.NSWindowCollectionBehaviorFullScreenAuxiliary)

    def _install_chrome(self) -> None:
        try:
            self._traffic_lights = TrafficLights(self._ns_window)
            self._traffic_lights.show()
            _install_monitor()
        except Exception:
            logger.exception("couldn't give the window the page's title bar")
            for kind in (AppKit.NSWindowCloseButton, AppKit.NSWindowMiniaturizeButton, AppKit.NSWindowZoomButton):
                button = self._ns_window.standardWindowButton_(kind)
                if button is not None:
                    button.setHidden_(False)

            self._traffic_lights = None

    def _page_loaded(self) -> None:
        if not self._options.show_when_loaded or self._shown:
            return

        AppHelper.callAfter(self._order_in_transparent)
        self._ready_timer = threading.Timer(READY_TIMEOUT, self._show_once)
        self._ready_timer.daemon = True
        self._ready_timer.start()

    def _order_in_transparent(self) -> None:
        if self._ordered_in or self._shown or self._closed:
            return

        self._ordered_in = True
        window = self._ns_window
        window.setAlphaValue_(0.0)
        window.setAnimationBehavior_(AppKit.NSWindowAnimationBehaviorNone)
        window.makeKeyAndOrderFront_(None)
        AppKit.NSApp.activateIgnoringOtherApps_(True)

    def page_ready(self) -> None:
        self._show_once()

    def _present(self) -> None:
        if self._ready_timer is not None:
            self._ready_timer.cancel()

        AppHelper.callAfter(self._reveal)

    def _reveal(self) -> None:
        if self._closed:
            return

        # We finished rendering the page. So the window goes off screen and
        # back on, to play the "pop out" animation that macOS normally shows
        # when an app opens a window.

        window = self._ns_window
        if self._ordered_in:
            window.orderOut_(None)

        self._ordered_in = True
        window.setAlphaValue_(1.0)
        window.setAnimationBehavior_(AppKit.NSWindowAnimationBehaviorDocumentWindow)
        window.makeKeyAndOrderFront_(None)
        AppKit.NSApp.activateIgnoringOtherApps_(True)

    def show(self) -> None:
        if self._shown:
            super().show()
        else:
            self._show_once()

    # A Mac window plays its closing animation as it leaves the screen.
    # pywebview takes the page out of the window as soon as the window closes
    # and ends the app with its last window. That cut the animation short or
    # played it on an empty window. Animate the window off screen before
    # allowing pywebview to close it.

    def close(self) -> None:
        AppHelper.callAfter(self._close_animated)

    def _closing(self) -> bool | None:
        # AppKit asks here before it closes the window. Once the window's
        # closing handlers agree, a window closed on purpose closes the
        # animated way instead.
        if self._closing_animated:
            return False

        quitting = not self._closed_on_purpose()
        if not self._owner._handle_closing(quitting):
            return False

        if quitting:
            # Quitting (Cmd+Q, the app menu, the Dock, logging out) takes the
            # windows away at once without their animation, like in any app.
            return None

        AppHelper.callAfter(self._close_animated)
        return False

    def _closed_on_purpose(self) -> bool:
        event = AppKit.NSApp.currentEvent()
        if event is None or event.window() != self._ns_window:
            return False

        if event.type() == AppKit.NSEventTypeKeyDown:
            return event.charactersIgnoringModifiers().lower() == "w"

        return True

    def _close_animated(self) -> None:
        if self._closed or self._closing_animated:
            return

        self._closing_animated = True

        window = self._ns_window

        # A fullscreen or minimized window leaves with its own animation.
        if window.styleMask() & AppKit.NSWindowStyleMaskFullScreen or window.isMiniaturized():
            window.close()
            return

        window.orderOut_(None)
        AppHelper.callLater(CLOSE_ANIMATION, window.close)

    #
    # Dragging out
    #

    def begin_drag_out(self, drag: "DragOut") -> bool:
        if self._web_view is None or self._closed:
            return False

        session = drag_out.MacDragOut(self._owner, drag, self._web_view, self._drops, self._come_forward)
        return bool(call_on(AppHelper.callAfter, lambda: drag_out.begin(session, self._ns_window), False))

    def _come_forward(self) -> None:
        """Take over from the Finder the drop came from."""
        window = self._ns_window
        if window is None or self._closed:
            return

        if window.isMiniaturized():
            window.deminiaturize_(None)

        AppKit.NSApp.activateIgnoringOtherApps_(True)
        window.makeKeyAndOrderFront_(None)

    def set_edited(self, edited: bool) -> None:
        AppHelper.callAfter(self._apply_edited)

    def _apply_edited(self) -> None:
        if self._ns_window is not None and not self._closed:
            self._ns_window.setDocumentEdited_(self._owner.edited)

    def show_devtools(self) -> None:
        def show() -> None:
            from webview.platforms.cocoa import BrowserView

            if self._web_view is None or not BrowserView._open_web_inspector(self._web_view):
                logger.info("couldn't open the web inspector! it's in the page's context menu (Inspect Element)")

        AppHelper.callAfter(show)

    #
    # The window's frame and state
    #

    def frame(self) -> tuple[int, int, int, int]:
        """Return the window's (x, y, width, height) in points.

        y is measured down from the top of the main screen. Any thread may
        call this.
        """
        window = self._ns_window
        if window is None:
            return super().frame()

        def measure() -> tuple[int, int, int, int]:
            frame = window.frame()
            top = AppKit.NSScreen.screens()[0].frame().size.height
            return (
                round(frame.origin.x),
                round(top - frame.origin.y - frame.size.height),
                round(frame.size.width),
                round(frame.size.height),
            )

        return _on_gui_thread(measure)

    def _place(self) -> None:
        options = self._options
        if options.x is None or options.y is None:
            return

        top = AppKit.NSScreen.screens()[0].frame().size.height
        self._ns_window.setFrameTopLeftPoint_(AppKit.NSMakePoint(options.x, top - options.y))

    def minimize(self) -> None:
        AppHelper.callAfter(lambda: self._ns_window.miniaturize_(None))

    def toggle_maximize(self) -> None:
        def toggle() -> None:
            window = self._ns_window
            if window.styleMask() & AppKit.NSWindowStyleMaskFullScreen:
                window.toggleFullScreen_(None)
            else:
                window.zoom_(None)

        AppHelper.callAfter(toggle)

    def toggle_fullscreen(self) -> None:
        AppHelper.callAfter(lambda: self._ns_window.toggleFullScreen_(None))

    def _track_window_state(self, events: Any) -> None:
        pass

    def _observe_window(self) -> None:
        window = self._ns_window
        state = self._owner._handle_state

        def entered_fullscreen() -> None:
            # Hide the bar on the next turn of the run loop, after AppKit has
            # set up its fullscreen bar.
            AppHelper.callLater(0, self._hide_fullscreen_bar)
            state(fullscreen=True, maximized=False)

        def will_enter_fullscreen() -> None:
            if self._traffic_lights is not None:
                self._traffic_lights.release()

        def exited_fullscreen() -> None:
            self._restore_fullscreen_bar()
            self._place_traffic_lights(force=True)

            # AppKit lays its title bar out once more after the animation.
            AppHelper.callLater(RELAYOUT_DELAY, lambda: self._place_traffic_lights(force=True))
            state(fullscreen=False, maximized=bool(window.isZoomed()))

        def became_key() -> None:
            # AppKit restores its fullscreen bar when the window becomes key.
            AppHelper.callLater(0, self._hide_fullscreen_bar)
            state(focused=True)

        def resized() -> None:
            if not window.styleMask() & AppKit.NSWindowStyleMaskFullScreen:
                state(maximized=bool(window.isZoomed()))

        self._observe(
            Foundation.NSNotificationCenter.defaultCenter(),
            window,
            {
                AppKit.NSWindowWillEnterFullScreenNotification: will_enter_fullscreen,
                AppKit.NSWindowDidEnterFullScreenNotification: entered_fullscreen,
                AppKit.NSWindowDidExitFullScreenNotification: exited_fullscreen,
                AppKit.NSWindowDidResizeNotification: resized,
                AppKit.NSWindowDidBecomeKeyNotification: became_key,
                AppKit.NSWindowDidResignKeyNotification: lambda: state(focused=False),
                AppKit.NSWindowDidMiniaturizeNotification: lambda: state(minimized=True),
                AppKit.NSWindowDidDeminiaturizeNotification: lambda: state(minimized=False),
            },
        )

    def _observe(self, center: Any, sender: Any, handlers: dict[str, Callable[[], None]]) -> None:
        for name, handler in handlers.items():

            def notified(notification: Any, handler: Callable[[], None] = handler) -> None:
                try:
                    handler()
                except Exception:
                    logger.exception("a window notification handler failed")

            observer = center.addObserverForName_object_queue_usingBlock_(
                name, sender, Foundation.NSOperationQueue.mainQueue(), notified
            )
            self._observers.append((center, observer))

    #
    # The color behind the page
    #

    def backdrops(self) -> tuple[Backdrop, ...]:
        return Backdrop.NONE, Backdrop.CLEAR

    def set_background_color(self, color: int) -> None:
        def apply() -> None:
            self._background = _ns_color(self._owner.background_color)
            self._apply_backdrop()

        AppHelper.callAfter(apply)

    def set_backdrop(self, backdrop: Backdrop) -> None:
        AppHelper.callAfter(self._apply_backdrop)

    def _apply_backdrop(self) -> None:
        window, web_view = self._ns_window, self._web_view
        if window is None or web_view is None:
            return

        see_through = self._owner.backdrop is not Backdrop.NONE
        window.setOpaque_(not see_through)
        window.setBackgroundColor_(AppKit.NSColor.clearColor() if see_through else self._background)
        web_view.setValue_forKey_(not see_through, "drawsBackground")
        window.setIgnoresMouseEvents_(False)

        # The shadow follows the window's opaque parts, so recompute it.
        window.invalidateShadow()

    # Light or dark
    #
    # The window's appearance is light or dark. AppKit draws the traffic
    # lights for it and WKWebView takes prefers-color-scheme from it.
    # Theme.SYSTEM clears it, so the window follows the system again.

    def set_theme(self, theme: Theme) -> None:
        AppHelper.callAfter(self._apply_theme)

    def _apply_theme(self) -> None:
        window = self._ns_window
        if window is None:
            return

        names = {Theme.LIGHT: AppKit.NSAppearanceNameAqua, Theme.DARK: AppKit.NSAppearanceNameDarkAqua}
        name = names.get(self._owner.theme)
        window.setAppearance_(AppKit.NSAppearance.appearanceNamed_(name) if name else None)
        self._report_dark()

    def _report_dark(self) -> None:
        appearance = self._ns_window.effectiveAppearance()
        best = appearance.bestMatchFromAppearancesWithNames_(
            [AppKit.NSAppearanceNameAqua, AppKit.NSAppearanceNameDarkAqua]
        )
        self._owner._handle_state(dark=best == AppKit.NSAppearanceNameDarkAqua)

    def _observe_appearance(self) -> None:
        # Posted when the system switches between light and dark (also by Auto
        # at sunset). The window's effective appearance follows a moment later.
        def changed() -> None:
            if self._owner.theme is Theme.SYSTEM and not self._closed:
                AppHelper.callLater(0.1, self._report_dark)

        self._observe(
            Foundation.NSDistributedNotificationCenter.defaultCenter(),
            None,
            {"AppleInterfaceThemeChangedNotification": changed},
        )

    def _closed_event(self) -> None:
        if self._ready_timer is not None:
            self._ready_timer.cancel()

        for center, observer in self._observers:
            center.removeObserver_(observer)

        self._observers.clear()

        with _windows_lock:
            for number, backend in list(_windows.items()):
                if backend is self:
                    del _windows[number]

        self._drops.cancel_all()
        super()._closed_event()


def _ns_color(color: int) -> Any:
    """Return 0xRRGGBB as an sRGB NSColor.

    pywebview makes the window's first background the same way.
    """
    red, green, blue = (color >> shift & 0xFF for shift in (16, 8, 0))
    return AppKit.NSColor.colorWithSRGBRed_green_blue_alpha_(red / 255, green / 255, blue / 255, 1.0)


def system_prefers_dark() -> bool:
    """Return whether macOS is in dark mode now, also before NSApp exists.

    AppleInterfaceStyle is "Dark" in dark mode and missing in light mode. With
    Auto it follows the time of day.
    """
    style = Foundation.NSUserDefaults.standardUserDefaults().stringForKey_("AppleInterfaceStyle")
    return style is not None and str(style).lower() == "dark"


def _on_gui_thread(function: Callable[[], Any]) -> Any:
    if threading.current_thread() is threading.main_thread():
        return function()

    done = threading.Event()
    result: list[Any] = []

    def run() -> None:
        try:
            result.append(function())
        finally:
            done.set()

    AppHelper.callAfter(run)
    done.wait()
    if not result:
        raise RuntimeError("AppKit couldn't say.")

    return result[0]


def backend_of(ns_window: Any) -> MacOsWindowBackend | None:
    """Return the backend of an NSWindow, or None for a window of no page."""
    if ns_window is None:
        return None

    with _windows_lock:
        return _windows.get(ns_window.windowNumber())


def _drag_entered(view: Any, drag: int, paths: list[Path]) -> None:
    backend = backend_of(view.window())
    if backend is not None:
        backend._dragged.heard(drag, paths)


def _install_monitor() -> None:
    global _monitor
    if _monitor is not None:
        return

    def pressed(event: Any) -> Any:
        window = event.window()
        if window is None:
            return event

        with _windows_lock:
            backend = _windows.get(window.windowNumber())

        try:
            # A press that the title bar took never reaches the page.
            if backend is not None and backend.mouse_down(event):
                return None
        except Exception:
            logger.exception("the title bar couldn't handle a press")

        return event

    _monitor = AppKit.NSEvent.addLocalMonitorForEventsMatchingMask_handler_(AppKit.NSEventMaskLeftMouseDown, pressed)


def run(*, debug: bool, icon: Path | None) -> None:
    pywebview_backend.run(MacOsWindowBackend.GUI, debug=debug, icon=dock_icon(icon))
