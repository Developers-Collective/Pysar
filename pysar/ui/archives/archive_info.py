"""Data for the Archive Info view and the inspectors' game info.

ArchiveInfos.info() feeds web/src/views/ArchiveInfoView.tsx (ArchiveInfo in
web/shared/archiveInfo.ts): file size and modification time, wave archive and sound set
counts, DS memory growth, and what pysar_core knows of the game beyond the archive
(pysar_core's game_audio/jaudio/info.py). ArchiveInfos.game_info() does the same for one sound
(GameInfo, web/src/sounds/GameInfoSections.tsx). Examples are the stages that play a
piece of music, the objects that play an effect, or event names from the user's main.dol.

memory_budget() lists DS files and groups that take more memory than when the archive
opened, plus the players' heaps. ds_memory.py has the warning shown after a save.
"""

import logging
from collections.abc import Callable
from pathlib import Path
from typing import Any

from gui_lib import Window
from pysar_core import Archive, GameSection, PysarCoreError, Platform
from pysar_core.model.jaudio_game.profiles import game_profile

from pysar.ui.playback import simulations, timing_workers
from pysar.ui.archives.sessions import Sessions

logger = logging.getLogger(__name__)

# The most grown files, and the most grown groups, the info lists. The rest are counted.
LISTED = 20
# How long a sound's game info waits for the timing processes before reading it here
GAME_INFO_SECONDS = 3.0
UNNAMED = "Unnamed"


class ArchiveInfos:
    def __init__(self, sessions: Sessions) -> None:
        self._sessions = sessions

    def expose(self, window: Window) -> None:
        """Expose the archive info calls to a window's page as desktop.<name>."""
        window.content.expose("desktop.getArchiveInfo", lambda args: self.info(*args[:1]))
        window.content.expose("desktop.getGameInfo", lambda args: self.game_info(*args[:2]))

    def info(self, session_id: str) -> dict[str, Any]:
        """Get an archive's current ArchiveInfo."""
        session = self._sessions.get(session_id)
        file = _file(session.path)
        with session.lock:
            archive = session.archive
            return {
                "file": file,
                "waveArchives": len(archive.wave_archives),
                # The DS's sequence archives
                "soundSets": len(archive.sound_sets),
                "dsMemory": memory_budget(archive),
                "game": _sections(archive.game_info),
            }

    def game_info(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Get what the game does with a sound beyond the archive (GameInfo).

        sections is empty for a game pysar_core knows nothing more about.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            sound = session.sound(sound_id)
            state = sound.archive.history.state
            tables = game_profile(sound.archive.model) is not None
        # Reading the game's tables the first time can take up to a second while sounds play.
        # The timing processes do it where they can (simulations.py). Otherwise read here
        # outside the lock so a clicked sound doesn't wait. pysar_core only reads the archive.
        # If an edit came in meanwhile, it's read again under the lock below.
        found = (simulations.wait_for(session, timing_workers.GAME_INFO, (sound_id,), GAME_INFO_SECONDS,
                                      timing_workers.CLICK) if tables else None)
        if not isinstance(found, dict):
            try:
                found = _game_info(sound)
            except Exception:
                # Most likely an edit came in meanwhile. Read again under the lock below.
                logger.debug("couldn't read the game info of sound %s outside the lock", sound_id, exc_info=True)
                found = None
        with session.lock:
            if found is not None and sound.archive.history.state is state:
                return found
            return _game_info(session.sound(sound_id))


def _game_info(sound: Any) -> dict[str, Any]:
    """Build a sound's GameInfo. Call with the session's lock held."""
    try:
        return {"name": sound.game_name, "sections": _sections(sound.game_info)}
    except PysarCoreError as error:
        return {"name": None, "sections": [], "error": str(error)}


def memory_budget(archive: Archive) -> dict[str, Any] | None:
    """Describe how much more DS memory the archive takes than when it opened.

    Call with the session's lock held. Sizes are in bytes, as the archive would be saved now.
    Lists up to LISTED files and groups each and counts the rest.

    Returns:
        A DsMemory (web/shared/archiveInfo.ts), None for other platforms. Has an "error"
        instead of what grew when growth can't be worked out, like for an archive that
        can't be saved as it is.
    """
    if archive.platform is not Platform.DS:
        return None
    heaps = [{"name": player.name or f"PLAYER_{index}", "size": player.heap_size}
             for index, player in enumerate(archive.players) if player.heap_size]
    budget: dict[str, Any] = {"files": [], "moreFiles": 0, "groups": [], "moreGroups": 0, "tables": None,
                              "heaps": heaps}
    try:
        growth = archive.memory_growth()
    except PysarCoreError as error:
        return {**budget, "error": str(error) or "Archive can't be saved. Review Problems."}
    # A file shared by several items (a sequence two sounds play) is named after the first
    files = [{"name": (grown.items[0].name if grown.items else None) or UNNAMED,
              "loaded": grown.loaded_size, "size": grown.size} for grown in growth.files]
    groups = [{"name": grown.group.name or UNNAMED, "loaded": grown.loaded_size, "size": grown.size}
              for grown in growth.groups]
    tables = growth.tables
    return {**budget, "files": files[:LISTED], "moreFiles": max(0, len(files) - LISTED),
            "groups": groups[:LISTED], "moreGroups": max(0, len(groups) - LISTED),
            "tables": {"loaded": tables[0], "size": tables[1]} if tables is not None else None}


def _sections(sections: Callable[[], list[GameSection]]) -> list[dict[str, Any]]:
    """Convert game sections to the page's GameSection. Call with the session's lock held.

    Returns an empty list where pysar_core can't tell.
    """
    try:
        found = sections()
    except PysarCoreError:
        return []
    return [{"title": section.title, "facts": [{"label": label, "value": value} for label, value in section.facts],
             "lines": list(section.lines)} for section in found]


def _file(path: Path) -> dict[str, int | None]:
    """Get a file's size in bytes and modification time in ms since the epoch.

    Both are None for a file that no longer exists.
    """
    try:
        info = path.stat()
    except OSError:
        return {"size": None, "modified": None}
    return {"size": info.st_size, "modified": round(info.st_mtime * 1000)}
