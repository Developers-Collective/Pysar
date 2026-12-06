import shutil
import tempfile
from pathlib import Path
from typing import Any

from gui_lib import Window
from pysar_core import FileArchive, FileKind

from pysar.ui.common import expose_rpcs, rpc
from pysar.ui.sessions.file_kinds import OPENABLE
from pysar.ui.sessions.sessions import Sessions

# Sound kinds accepted by the New sound sheet for each standalone file type.
ADDED_AS = {FileKind.STREAM: "stream", FileKind.WAVE: "wave", FileKind.SEQUENCE: "sequence"}


class SingleFiles:
    """Prepare standalone sounds for adding to an archive.

    Edited sounds are copied to temporary files so the destination receives
    their current contents. Each new copy replaces the session's previous copy.
    Closing the source session removes its copy.
    """

    def __init__(self, sessions: Sessions) -> None:
        self._sessions = sessions
        self._copies: dict[str, Path] = {}

    def expose(self, window: Window) -> None:
        expose_rpcs(self, window)

        # The tab strip opens the files with these extensions when they're
        # dropped on it.
        openable = [f".{extension}" for extension in OPENABLE.extensions]
        window.content.expose("desktop.getOpenableExtensions", lambda args: openable)

    def close_session(self, session_id: str) -> None:
        """Delete a session's temporary copy if one exists."""
        copy = self._copies.pop(session_id, None)
        if copy is not None:
            shutil.rmtree(copy.parent, ignore_errors=True)

    @rpc("desktop.getFileToAdd")
    def file_to_add(self, session_id: str) -> dict[str, Any]:
        """Return a single sound file's path and kind for adding to an archive.

        Write a temporary copy when the file is unsaved or missing from disk.
        The destination then receives the session's current contents.

        Returns:
            A dictionary with path and kind, or an error. The kind is one of
            "stream", "wave" or "sequence" for the New sound sheet.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            if not isinstance(archive, FileArchive):
                return {"error": f"{session.title} is an archive, not a single sound file."}

            kind = ADDED_AS.get(archive.kind)
            if kind is None or not archive.sounds:
                return {"error": f"{session.title} has no sound to add. Streams, waves and sequences have one."}

            path = archive.path
            if path is not None and path.is_file() and not archive.history.is_modified:
                return {"path": str(path), "kind": kind}

            name = f"{session.path.stem}{archive.extension}"
            data = archive.to_bytes()
        copy = self._copy(session_id, name, data)
        return {"path": str(copy), "kind": kind}

    def _copy(self, session_id: str, name: str, data: bytes) -> Path:
        """Replace the session's temporary copy with data saved under name."""
        self.close_session(session_id)
        folder = Path(tempfile.mkdtemp(prefix="pysar-add-"))
        copy = folder / name
        copy.write_bytes(data)
        self._copies[session_id] = copy
        return copy
