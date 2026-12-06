import logging
import threading
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

import AppKit
from PyObjCTools import AppHelper

if TYPE_CHECKING:
    from ...windowing.dialogs import MessageBox

logger = logging.getLogger(__name__)


class MacAlerts:
    """The message boxes of MacOsWindowBackend. The backend sets _ns_window."""

    def message_box(self, box: "MessageBox") -> int:
        """Ask the user with an alert and wait for the answer.

        The alert is a sheet on the window while the window is on screen
        and has no other sheet. Otherwise it's an alert of its own.

        Returns:
            The index of the picked button in box.buttons, or box.dismissed
            when the alert ended some other way.
        """
        if threading.current_thread() is threading.main_thread():
            alert, order = self._alert(box)
            self._match_appearance(alert)
            return self._answer(box, order, alert.runModal())

        done = threading.Event()
        answer = [box.dismissed]

        def finished(choice: int) -> None:
            answer[0] = choice
            done.set()

        AppHelper.callAfter(self._begin_alert, box, finished)
        self._wait_for_answer(done)
        return answer[0]

    def _begin_alert(self, box: "MessageBox", finished: Callable[[int], None]) -> None:
        try:
            alert, order = self._alert(box)
            window = self._ns_window
            AppKit.NSApp.activateIgnoringOtherApps_(True)
            if (
                window is None
                or self._closed
                or window.attachedSheet() is not None
                or not (window.isVisible() or window.isMiniaturized())
            ):
                self._match_appearance(alert)
                finished(self._answer(box, order, alert.runModal()))
                return

            if window.isMiniaturized():
                window.deminiaturize_(None)

            window.makeKeyAndOrderFront_(None)
            alert.beginSheetModalForWindow_completionHandler_(
                window, lambda response, alert=alert: finished(self._answer(box, order, response))
            )
        except Exception:
            logger.exception("couldn't ask the user")
            finished(box.dismissed)

    def _match_appearance(self, alert: Any) -> None:
        """Give an alert of its own the window's light or dark.

        A sheet takes its window's appearance. An alert of its own takes the
        app's, so it gets the window's here.
        """
        window = self._ns_window
        if window is not None:
            alert.window().setAppearance_(window.appearance())

    @staticmethod
    def _alert(box: "MessageBox") -> tuple[Any, list[int]]:
        order = box.order(default_first=True)
        alert = AppKit.NSAlert.alloc().init()
        alert.setMessageText_(box.message)
        alert.setInformativeText_(box.detail)
        alert.setAlertStyle_(AppKit.NSAlertStyleWarning if box.warning else AppKit.NSAlertStyleInformational)
        for index in order:
            button = alert.addButtonWithTitle_(box.buttons[index])
            if index == box.cancel and index != box.default:
                button.setKeyEquivalent_("\x1b")

            # macOS 11 and later draw a destructive button's title in red.
            if index == box.destructive and button.respondsToSelector_(b"setHasDestructiveAction:"):
                button.setHasDestructiveAction_(True)

        return alert, order

    @staticmethod
    def _answer(box: "MessageBox", order: list[int], response: int) -> int:
        position = response - AppKit.NSAlertFirstButtonReturn
        return order[position] if 0 <= position < len(order) else box.dismissed
