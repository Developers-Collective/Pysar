from typing import TYPE_CHECKING, Any

import AppKit
import Foundation
from PyObjCTools import AppHelper

from ...windowing.options import ChromeMode
from .title_bar import EDGE_MARGIN

if TYPE_CHECKING:
    from ...windowing.regions import TitleBarRegions


class CustomChrome:
    """The title bar steps of MacOsWindowBackend.

    The backend sets up the state these steps share: _ns_window,
    _traffic_lights, _regions and _fullscreen_bar.
    """

    def chrome_details(self) -> dict[str, Any]:
        """Return where the page leaves the traffic lights their room.

        Without the page's title bar, the dict is empty.
        """
        lights = self._traffic_lights
        if self._owner.chrome is not ChromeMode.CUSTOM or lights is None:
            return {}

        # The page leaves the traffic lights their room at its title bar's left
        # edge. In fullscreen they're gone (see _hide_fullscreen_bar) and the
        # page draws its own in their place.
        return {
            "windowControls": {
                "left": lights.room,
                "right": 0,
                "x": EDGE_MARGIN,
                "width": lights.width,
                "gap": lights.gap,
            }
        }

    def set_title_bar_regions(self, regions: "TitleBarRegions | None") -> None:
        self._regions = regions
        if self._traffic_lights is not None:
            AppHelper.callAfter(self._place_traffic_lights)

    def _place_traffic_lights(self, force: bool = False) -> None:
        if self._traffic_lights is None or self._closed:
            return

        regions = self._regions
        if regions is None:
            return

        _, top, _, height = regions.window_controls or regions.bar
        if height > 0:
            self._traffic_lights.place(top, height, force=force)

    def mouse_down(self, event: Any) -> bool:
        """Drag or zoom the window when a press lands on the page's title bar.

        The app's mouse monitor calls this for every left mouse press.

        Returns:
            Whether the title bar took the press. The page doesn't get it then.
        """
        window = self._ns_window
        if self._traffic_lights is None or window.styleMask() & AppKit.NSWindowStyleMaskFullScreen:
            return False

        content = window.contentView()
        if content is None or content.superview() is None:
            return False

        point = event.locationInWindow()
        hit = content.superview().hitTest_(point)
        if hit is None or not (hit == content or hit.isDescendantOf_(content)):
            return False

        regions = self._regions
        if regions is None or not regions.is_drag(point.x, content.frame().size.height - point.y):
            return False

        if event.clickCount() == 2:
            self._double_click()
        else:
            window.performWindowDragWithEvent_(event)

        return True

    def _double_click(self) -> None:
        action = Foundation.NSUserDefaults.standardUserDefaults().stringForKey_("AppleActionOnDoubleClick")
        if action == "Minimize":
            self._ns_window.miniaturize_(None)
        elif action not in ("None", "Do Nothing"):
            self._ns_window.zoom_(None)

    # Fullscreen
    #
    # In fullscreen, AppKit moves the traffic lights into a title bar of its own
    # that slides down over the page when the pointer reaches the screen's top.
    # The page draws its own buttons there instead.

    def _hide_fullscreen_bar(self) -> None:
        window = self._ns_window
        if self._traffic_lights is None or self._closed:
            return

        # AppKit resets these settings for fullscreen, so apply them again.
        window.setTitleVisibility_(AppKit.NSWindowTitleHidden)
        window.setTitlebarAppearsTransparent_(True)

        close = window.standardWindowButton_(AppKit.NSWindowCloseButton)
        bar = close.window() if close is not None else None
        if not window.styleMask() & AppKit.NSWindowStyleMaskFullScreen or bar is None or bar == window:
            bar = None

        if self._fullscreen_bar is not None and self._fullscreen_bar[0] != bar:
            self._restore_fullscreen_bar()

        if bar is None:
            return

        if self._fullscreen_bar is None:
            self._fullscreen_bar = (bar, bool(bar.contentView().isHidden()), bool(bar.ignoresMouseEvents()))

        bar.contentView().setHidden_(True)
        bar.setIgnoresMouseEvents_(True)

    def _restore_fullscreen_bar(self) -> None:
        if self._fullscreen_bar is None:
            return

        bar, hidden, ignores = self._fullscreen_bar
        self._fullscreen_bar = None
        bar.contentView().setHidden_(hidden)
        bar.setIgnoresMouseEvents_(ignores)
