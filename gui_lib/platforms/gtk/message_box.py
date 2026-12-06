import logging
import threading
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

import gi

gi.require_version("Gtk", "3.0")
from gi.repository import GLib, Gtk

if TYPE_CHECKING:
    from ...windowing.dialogs import MessageBox

logger = logging.getLogger(__name__)


def show(
    parent: Any,
    box: "MessageBox",
    wait_for_answer: Callable[[threading.Event], None],
) -> int:
    """Show box over parent and return the clicked button's index."""
    if threading.current_thread() is threading.main_thread():
        dialog = _dialog(parent, box)
        response = dialog.run()
        dialog.destroy()
        return _answer(box, response)

    done = threading.Event()
    answer = [box.dismissed]

    def responded(dialog: Any, response: int) -> None:
        dialog.destroy()
        answer[0] = _answer(box, response)
        done.set()

    def present() -> bool:
        try:
            dialog = _dialog(parent, box)
            dialog.connect("response", responded)
            dialog.show()
        except Exception:
            logger.exception("couldn't ask the user")
            done.set()
        return False

    GLib.idle_add(present)
    wait_for_answer(done)
    return answer[0]


def _dialog(parent: Any, box: "MessageBox") -> Any:
    dialog = Gtk.MessageDialog(
        transient_for=parent,
        modal=True,
        destroy_with_parent=True,
        message_type=Gtk.MessageType.WARNING if box.warning else Gtk.MessageType.QUESTION,
        buttons=Gtk.ButtonsType.NONE,
        text=box.message,
    )
    if box.detail:
        dialog.format_secondary_text(box.detail)

    for index in box.order(default_first=False):
        # GTK treats "_" as a mnemonic prefix, so double it to show a literal
        # underscore.
        button = dialog.add_button(box.buttons[index].replace("_", "__"), index)
        if index == box.destructive:
            # Adwaita's red destructive button style.
            button.get_style_context().add_class("destructive-action")

    dialog.set_default_response(box.default)
    return dialog


def _answer(box: "MessageBox", response: int) -> int:
    return response if 0 <= response < len(box.buttons) else box.dismissed
