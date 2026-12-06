import time
from typing import Any

from pysar_core.rendering.systems import SOUND_SYSTEMS

from pysar.ui.common import is_int, is_number
from pysar.ui.playback import simulations, timing_workers
from pysar.ui.playback.output import Output
from pysar.ui.playback.preview_selection import duration_key, forget_other_tracks
from pysar.ui.playback.preview_state import PlayerState
from pysar.ui.sessions.sessions import SessionError


class PlayerControls(PlayerState):
    """Playback controls exposed to the page and other host services."""

    def play(
        self,
        session_id: str,
        sound_id: int,
        position: float = 0,
        loop: bool = False,
        selection: dict[str, Any] | None = None,
        paused: bool = False,
    ) -> dict[str, Any]:
        """Play a sound from position seconds, or prepare it there paused.

        Return {"revision": n}. Ignore states older than that revision while
        waiting for this request to take effect.
        """
        if not is_number(position) or position < 0:
            position = 0.0
        if not isinstance(selection, dict):
            selection = {}

        with self._lock:
            self._looping = loop is True
            return self._play(session_id, sound_id, float(position), selection, paused is True)

    def seek(self, position: float) -> dict[str, Any] | None:
        """Request playback at position seconds within the current sound.

        Clamp the position to the known sound duration. A paused or ended sound
        stays paused. Return {"revision": n}, or None if the position is invalid
        or the current sound cannot seek. Live game events cannot seek.
        """
        with self._lock:
            current = self._current
            if current is None or self._status in ("idle", "error") or not is_number(position):
                return None

            if "eventLive" in current.selection:
                return None

            position = max(0.0, float(position))
            if self._duration is not None:
                position = min(position, self._duration)
            paused = self._status in ("paused", "ended")

            return self._play(current.session_id, current.sound_id, position, current.selection, paused)

    def pause(self) -> None:
        with self._lock:
            if self._status not in ("playing", "loading"):
                return

            self._paused = True
            self._status = "paused"

            # Position follows the remaining audio already sent to the device.
            self._output.set_paused(True)
            self._emit()

    def resume(self) -> None:
        """Resume a paused sound.

        A sound dropped during a long pause is prepared again where it was.
        """
        with self._lock:
            if self._status != "paused" or self._current is None:
                return

            self._paused = False
            if self._preview is not None:
                self._status = "playing"
                self._output.set_paused(False)
            elif self._request is None:
                # Dropped after a long pause. Prepare it again where it was.
                current = self._current
                self._play(current.session_id, current.sound_id, self._position, current.selection, False)
                return
            else:
                self._status = "loading"
            self._wake.notify()
            self._emit()

    def stop(self) -> None:
        with self._lock:
            self._stop()

    def set_loop(self, enabled: bool) -> None:
        with self._lock:
            if self._current is not None and "eventLive" in self._current.selection:
                return

            enabled = enabled is True
            if enabled == self._looping:
                return

            self._looping = enabled
            self._loop_changed = True
            self._wake.notify()
            self._emit()

    def state(self) -> dict[str, Any]:
        with self._lock:
            return self._state()

    def warm(self, session_id: str | None = None, sound_id: int | None = None) -> None:
        """Open the device early and pre-decode the selected sound.

        session_id defaults to the newest archive. Pass sound_id to read that
        sound ahead and queue its timing. Initial decoding can take tens of ms.
        """
        try:
            if session_id:
                session = self._sessions.get(session_id)
            else:
                sessions = self._sessions.all()
                session = sessions[-1] if sessions else None
        except SessionError:
            return

        if session is None:
            return

        rate = SOUND_SYSTEMS[session.archive.family].output_rate
        with self._lock:
            self._warm_rate = rate
            self._warm_sound = None
            if is_int(sound_id):
                self._warm_sound = (session, sound_id)
            self._idle_since = time.monotonic()
            self._start_feeder()
            self._wake.notify()

        if not is_int(sound_id):
            return

        key = duration_key(session, sound_id, {})
        if self.known_duration_for(session, key) is None:
            # Start timing on selection, before it's played.
            simulations.time_sound(session, sound_id, lambda answer: None, timing_workers.SELECTED)

    @property
    def output(self) -> Output:
        """The shared audio output used by previews and keyboard voices.

        Other players may mix additional voices into this output.
        """
        return self._output

    def open_output(self) -> int:
        """Open the shared output for another player and return its rate in Hz.

        Start the feeder to monitor the device. The device remains open for
        IDLE_SECONDS after all players become quiet.
        """
        rate = self._output.open()
        with self._lock:
            self._idle_since = time.monotonic()
            self._start_feeder()
            self._wake.notify()

        return rate

    def plays(self, session_id: str) -> bool:
        """Return whether this session owns the current playback request."""
        with self._lock:
            return self._current is not None and self._current.session_id == session_id

    def close_session(self, session_id: str) -> None:
        """Stop a closed archive's sound and drop everything cached for it."""
        with self._lock:
            if self._current is not None and self._current.session_id == session_id:
                self._stop()
            if self._current is None:
                # The timing's history state is only needed during playback.
                # Keeping it here would keep the closed archive's history alive.
                self._timed_for = None
            for key in [key for key in self._found if key[1] == session_id]:
                del self._found[key]
            if self._timing_key is not None and self._timing_key[0].id == session_id:
                self._timing_key = None
            if self._warm_sound is not None and self._warm_sound[0].id == session_id:
                self._warm_sound = None
            for key in [key for key in self._kept if key.startswith(f"{session_id}/")]:
                del self._kept[key]
            for token in [token for token, draft in self._drafts.items() if draft.session_id == session_id]:
                del self._drafts[token]
            for token in [token for token, entry in self._event_previews.items() if entry[0] == session_id]:
                del self._event_previews[token]
            for token in [token for token, entry in self._live_events.items() if entry.session_id == session_id]:
                self._live_events.pop(token).renderer.stop()
        self._timings.forget(session_id)
        self._searches.forget(session_id)
        with self._reading:
            if self._to_read is not None and self._to_read[0].id == session_id:
                self._to_read = None

        # The closed archive is already gone from the sessions at this point.
        histories = {id(session.archive.history) for session in self._sessions.all() if session.id != session_id}
        forget_other_tracks(histories)
