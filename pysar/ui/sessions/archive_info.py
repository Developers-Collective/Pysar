import logging
from collections.abc import Callable
from pathlib import Path
from typing import Any

from gui_lib import Window
from pysar_core import GameSection, PysarCoreError
from pysar_core.model.jaudio_game.profiles import game_profile

from pysar.ui.common import expose_rpcs, rpc
from pysar.ui.playback import simulations, timing_workers
from pysar.ui.sessions.sessions import Sessions
from pysar.ui.wording.errors import failed

logger = logging.getLogger(__name__)

# Wait up to three seconds for timing workers before reading game info here.
GAME_INFO_SECONDS = 3.0


class ArchiveInfos:
    """Provide archive metadata and game-specific sound usage for the page."""

    def __init__(self, sessions: Sessions) -> None:
        self._sessions = sessions

    def expose(self, window: Window) -> None:
        """Expose the archive info calls to a window's page."""
        expose_rpcs(self, window)

    @rpc("desktop.getArchiveInfo")
    def info(self, session_id: str) -> dict[str, Any]:
        """Get an archive's current ArchiveInfo."""
        session = self._sessions.get(session_id)
        file = _file(session.path)
        with session.lock:
            archive = session.archive
            return {
                "file": file,
                "waveArchives": len(archive.wave_archives),
                "soundSets": len(archive.sound_sets),
                "game": _sections(archive.game_info),
            }

    @rpc("desktop.getGameInfo")
    def game_info(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Return the sound's game name and game-specific usage information.

        The sections list is empty when no game-specific information is
        available. Timing workers are used when possible to avoid blocking
        playback while the game's tables are read.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            sound = session.sound(sound_id)
            state = sound.archive.history.state
            tables = game_profile(sound.archive.model) is not None

        # Reading the game's tables can take up to a second. Prefer a timing
        # worker, then try without the session lock to keep playback responsive.
        # If an edit occurs during the read, repeat it under the lock below.
        found = None
        if tables:
            found = simulations.wait_for(
                session, timing_workers.GAME_INFO, (sound_id,), GAME_INFO_SECONDS, timing_workers.CLICK
            )

        if not isinstance(found, dict):
            try:
                found = _game_info(sound)
            except Exception:
                # A concurrent edit may have invalidated this read. Retry below
                # while holding the session lock.
                logger.debug("couldn't read the game info of sound %s outside the lock", sound_id, exc_info=True)
                found = None
        with session.lock:
            if found is not None and sound.archive.history.state is state:
                return found

            return _game_info(session.sound(sound_id))


def _game_info(sound: Any) -> dict[str, Any]:
    """Build game usage information for a sound.

    Hold the session lock or verify the history state after reading. A caller
    reading without the lock must retry if an edit invalidates the result.
    """
    try:
        return {"name": sound.game_name, "sections": _sections(sound.game_info)}
    except PysarCoreError as error:
        result = {"name": None, "sections": []}
        result.update(failed(error))
        return result


def _sections(sections: Callable[[], list[GameSection]]) -> list[dict[str, Any]]:
    """Read game sections and convert their facts and lines to page data.

    Return an empty list when pysar_core cannot provide the sections. The
    caller must hold the session lock or validate the history state afterward.
    """
    try:
        found = sections()
    except PysarCoreError:
        return []

    result = []
    for section in found:
        facts = [{"label": label, "value": value} for label, value in section.facts]
        lines = list(section.lines)
        result.append({"title": section.title, "facts": facts, "lines": lines})

    return result


def _file(path: Path) -> dict[str, int | None]:
    """Get a file's size in bytes and modification time in ms since the epoch.

    Both are None when the file's information cannot be read.
    """
    try:
        info = path.stat()
    except OSError:
        return {"size": None, "modified": None}

    return {"size": info.st_size, "modified": round(info.st_mtime * 1000)}
