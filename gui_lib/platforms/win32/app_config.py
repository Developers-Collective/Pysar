import ctypes
import logging
import sys
import threading
from pathlib import Path

logger = logging.getLogger(__name__)

# The longest AppUserModelID Windows accepts, in characters.
MAX_ID_LENGTH = 128


def apply_name(name: str) -> None:
    app_id = app_user_model_id(name)
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(app_id)
    except (AttributeError, OSError):
        logger.warning("couldn't set the app's taskbar ID", exc_info=True)

    # A packaged app names itself to Windows through its Start menu shortcut.
    # The media controls show that name. From source there's no exe of the
    # app's own to point at.
    if getattr(sys, "frozen", False):
        threading.Thread(
            target=_write_shortcut, args=(name, app_id, Path(sys.executable)), name="gui-start-menu", daemon=True
        ).start()


def app_user_model_id(name: str) -> str:
    # Replace everything besides letters and digits with a dot.
    return "".join(c if c.isalnum() else "." for c in name)[:MAX_ID_LENGTH].strip(".")


def _write_shortcut(name: str, app_id: str, target: Path) -> None:
    from .start_menu import write_shortcut

    try:
        write_shortcut(name, app_id, target)
    except OSError:
        logger.warning("couldn't write the app's Start menu shortcut", exc_info=True)
