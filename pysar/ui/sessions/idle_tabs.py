import gc
import logging
import threading
import time
from collections.abc import Callable

from pysar.ui.sessions.archives import Archives
from pysar.ui.sessions.sessions import Sessions

logger = logging.getLogger(__name__)

IDLE_SECONDS = 10 * 60.0
CHECK_SECONDS = 30.0


class IdleTabs:
    """Unload inactive archives on a background thread to release memory.

    Archives remain loaded while visible or used for playback. Unloaded
    archives keep their tabs and are reopened when needed.

    Args:
        playing: Return whether the given session is used for playback.
        quiet: Return whether all playback has stopped. Full garbage
            collection waits for this condition because holding the GIL may
            otherwise delay an audio callback.
        idle_seconds: Minimum period of inactivity before an archive may be
            unloaded.
    """

    def __init__(
        self,
        sessions: Sessions,
        archives: Archives,
        playing: Callable[[str], bool],
        quiet: Callable[[], bool],
        idle_seconds: float = IDLE_SECONDS,
    ) -> None:
        self._sessions = sessions
        self._archives = archives
        self._playing = playing
        self._quiet = quiet
        self._idle_seconds = idle_seconds

        # Monotonic time of each session's most recent use.
        self._used: dict[str, float] = {}
        self._collect = False
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="pysar-idle-tabs", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        while not self._stop.wait(CHECK_SECONDS):
            try:
                self.check()
            except Exception:
                logger.exception("checking for idle archives failed")

    def check(self, now: float | None = None) -> list[str]:
        """Unload archives that have exceeded the inactivity period.

        Args:
            now: Current monotonic time in seconds. If omitted, read the clock.

        Returns:
            The IDs of the sessions unloaded during this check.
        """
        if now is None:
            now = time.monotonic()
        shown = self._archives.shown_ids()
        sessions = self._sessions.all()
        live = {session.id for session in sessions}
        for gone in self._used.keys() - live:
            del self._used[gone]

        slept = []
        for session in sessions:
            # Keep the timestamp current while unloaded. If background work
            # reopens the archive, allow a full inactivity period before
            # unloading it again.
            if session.sleeping or session.id in shown or self._playing(session.id):
                self._used[session.id] = now
                continue

            used = self._used.setdefault(session.id, now)
            if now - used >= self._idle_seconds and self._archives.sleep(session.id):
                slept.append(session.id)

        # Archive models contain reference cycles. Collect them after unloading
        # to release memory without waiting for Python's next full collection.
        # Wait until a later check because timing workers stop asynchronously
        # and retain the model until they finish.
        if self._collect and not slept and self._quiet():
            gc.collect()
            self._collect = False
        self._collect = self._collect or bool(slept)

        return slept
