"""Sounds dragged out of a window into the Finder, Explorer or a Linux file manager.

The page hands its sound drag to the system as it leaves the window (desktop.dragSoundsOut,
gui_lib's Window.drag_out). A drop on a folder reaches the page it came from as
desktop.exportDropped with a token. The page opens the export sheet for that folder and
answers with desktop.finishExportDrop once the files are written or the user cancelled.

Drops that can't name a folder (Explorer, Wayland and GNOME file managers) take files
written right away instead, with the last export options (last_used_renderer()).
"""

import functools
import logging
import threading
import uuid
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import TYPE_CHECKING, Any

from gui_lib import DragOut, Window
from pysar.ui.archives.sessions import SessionError, Sessions
from pysar.ui.common import is_int

if TYPE_CHECKING:
    from pysar.ui.archives.sound_export import SoundExports

logger = logging.getLogger(__name__)

# Writes an archive's sounds into an empty folder with the last export options and returns
# the files and folders it made there
Render = Callable[[str, list[int], Path], Sequence[Path]]
Finish = Callable[[bool], None]

EXPORT_DROPPED = "desktop.exportDropped"
MAX_LABEL = 80


def last_used_renderer(exports: "SoundExports", sessions: Sessions) -> Render:
    """Render with the export sheet's last choices, without them remembering the folder.

    The sheet remembers the folder of each export. A temporary one would become its start.
    """
    # Without preferences it remembers nothing
    quiet = type(exports)(sessions)

    def render(archive_id: str, sound_ids: list[int], folder: Path) -> list[Path]:
        options = {**exports.choices(archive_id, sound_ids)["defaults"], "existing": "number",
                   "token": uuid.uuid4().hex}
        result = quiet.export(archive_id, sound_ids, options, str(folder))
        if not result or result.get("status") != "done":
            raise OSError(f"couldn't render the dragged sounds into {folder}: {result!r}")
        # A sound split into tracks drops as its folder
        return list(dict.fromkeys(folder / Path(each["path"]).relative_to(folder).parts[0]
                                  for each in result["written"]))

    return render


class SoundDrags:
    def __init__(self, sessions: Sessions, render: Render | None = None) -> None:
        self._sessions = sessions
        self._render = render
        self._lock = threading.Lock()
        # Drops waiting for their page, by token
        self._waiting: dict[str, tuple[Window, Finish]] = {}

    def use_renderer(self, render: Render | None) -> None:
        """Set how drops that take files at once get them. None turns those drops off."""
        self._render = render

    def expose(self, window: Window) -> None:
        expose = window.content.expose
        expose("desktop.dragSoundsOut", lambda args: self.drag_out(window, *args))
        expose("desktop.finishExportDrop", lambda args: self.finish(*args))
        window.closed.connect(self.window_closed)

    def drag_out(self, window: Window, archive_id: Any, sound_ids: Any, label: Any) -> bool:
        """Start the system drag of an archive's sounds.

        Returns:
            Whether it began. The page keeps its own drag otherwise.
        """
        if not isinstance(archive_id, str):
            raise TypeError(f"expected an archive id, got {archive_id!r}")
        if not isinstance(sound_ids, list) or not sound_ids or not all(is_int(each) for each in sound_ids):
            raise TypeError(f"expected a list of sound ids, got {sound_ids!r}")
        if not isinstance(label, str) or not label.strip():
            raise TypeError(f"expected a drag label, got {label!r}")
        try:
            self._sessions.get(archive_id)
        except SessionError:
            return False
        ids = list(dict.fromkeys(sound_ids))
        render = self._render

        def dropped(folder: Path, finish: Finish) -> None:
            self._dropped(window, archive_id, ids, folder, finish)

        drag = DragOut(label=label.strip()[:MAX_LABEL], folder_dropped=dropped,
                       render=functools.partial(render, archive_id, ids) if render is not None else None)
        return window.drag_out(drag)

    def _dropped(self, window: Window, archive_id: str, sound_ids: list[int], folder: Path, finish: Finish) -> None:
        token = uuid.uuid4().hex
        with self._lock:
            self._waiting[token] = (window, finish)
        window.content.emit(EXPORT_DROPPED, {"archiveId": archive_id, "soundIds": sound_ids, "folder": str(folder),
                                             "token": token})

    def finish(self, token: Any, ok: Any) -> None:
        """The page's answer to a drop: whether it wrote the files"""
        with self._lock:
            waiting = self._waiting.pop(token, None) if isinstance(token, str) else None
        if waiting is None:
            logger.debug("no drop is waiting as %r", token)
            return
        waiting[1](ok is True)

    def window_closed(self, window: Window) -> None:
        """A closed page answers nothing, so its drops end with nothing written."""
        with self._lock:
            tokens = [token for token, (each, _) in self._waiting.items() if each is window]
            finishes = [self._waiting.pop(token)[1] for token in tokens]
        for finish in finishes:
            finish(False)
