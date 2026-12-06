import functools
import logging
import sys
import threading
import uuid
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import TYPE_CHECKING, Any

from gui_lib import DragOut, Window

from pysar.ui.common import is_int
from pysar.ui.sessions.sessions import SessionError, Sessions

if TYPE_CHECKING:
    from pysar.ui.sounds.sound_export import SoundExports

logger = logging.getLogger(__name__)

# Writes an archive's sounds into an empty folder with the last export options
# and returns the files and folders it made there.
Render = Callable[[str, list[int], Path], Sequence[Path]]
Finish = Callable[[bool], None]

EXPORT_DROPPED = "desktop.exportDropped"
MAX_LABEL = 80


def last_used_renderer(exports: "SoundExports", sessions: Sessions) -> Render:
    """Create a renderer using the most recently selected export options.

    Dragged files are rendered into a temporary directory. Exporting them
    must not replace the destination remembered by the export sheet.
    """
    # A separate exporter without preferences leaves the saved options intact.
    quiet = type(exports)(sessions)

    def render(archive_id: str, sound_ids: list[int], folder: Path) -> list[Path]:
        options = {
            **exports.choices(archive_id, sound_ids)["defaults"],
            "existing": "number",
            "token": uuid.uuid4().hex,
        }
        result = quiet.export(archive_id, sound_ids, options, str(folder))
        if not result or result.get("status") != "done":
            raise OSError(f"couldn't render the dragged sounds into {folder}: {result!r}")

        # Windows DAWs need individual audio files even for split tracks.
        if sys.platform == "win32":
            return [Path(each["path"]) for each in result["written"]]

        # A sound split into tracks drops as its folder.
        roots = []
        for each in result["written"]:
            relative = Path(each["path"]).relative_to(folder)
            roots.append(folder / relative.parts[0])

        return list(dict.fromkeys(roots))

    return render


class SoundDrags:
    """Manage sound exports initiated by dragging files out of the app.

    Native drop targets may request rendered files immediately or provide a
    destination folder. Folder drops remain pending until the page reports
    whether the export completed.
    """

    def __init__(self, sessions: Sessions, render: Render | None = None) -> None:
        self._sessions = sessions
        self._render = render
        self._lock = threading.Lock()

        # Drops waiting for their page, by token.
        self._waiting: dict[str, tuple[Window, Finish]] = {}

    def use_renderer(self, render: Render | None) -> None:
        """Set the renderer for drop targets that request files immediately.

        Pass None to disable drops that require immediate file rendering.
        """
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
        render_files = None
        if render is not None:
            render_files = functools.partial(render, archive_id, ids)

        def dropped(folder: Path, finish: Finish) -> None:
            self._dropped(window, archive_id, ids, folder, finish)

        drag = DragOut(
            label=label.strip()[:MAX_LABEL],
            folder_dropped=dropped,
            render=render_files,
        )
        return window.drag_out(drag)

    def _dropped(self, window: Window, archive_id: str, sound_ids: list[int], folder: Path, finish: Finish) -> None:
        token = uuid.uuid4().hex
        with self._lock:
            self._waiting[token] = (window, finish)
        window.content.emit(
            EXPORT_DROPPED, {"archiveId": archive_id, "soundIds": sound_ids, "folder": str(folder), "token": token}
        )

    def finish(self, token: Any, ok: Any) -> None:
        """Complete a pending drop with the page's file-write result."""
        waiting = None
        if isinstance(token, str):
            with self._lock:
                waiting = self._waiting.pop(token, None)
        if waiting is None:
            logger.debug("no drop is waiting as %r", token)
            return

        waiting[1](ok is True)

    def window_closed(self, window: Window) -> None:
        """Complete a closed window's pending drops as failed exports.

        The page can no longer report an export result after its window closes.
        """
        with self._lock:
            tokens = [token for token, (each, _) in self._waiting.items() if each is window]
            finishes = [self._waiting.pop(token)[1] for token in tokens]
        for finish in finishes:
            finish(False)
