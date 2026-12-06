import logging
import time
from collections.abc import Callable, Hashable
from typing import Any

from gui_lib import Window
from pysar_core import PysarCoreError, SequenceSound, StreamSound
from pysar_core.sounds.timing import Duration

from pysar.ui.playback import scheduling, simulations, timing_workers
from pysar.ui.playback.preview_controls import PlayerControls
from pysar.ui.playback.preview_drafts import Draft, draft_searcher
from pysar.ui.playback.preview_events import EventPreviews
from pysar.ui.playback.preview_facts import QUIET_SECONDS, searcher
from pysar.ui.playback.preview_feeder import Feeder
from pysar.ui.playback.preview_rendering import Preview
from pysar.ui.playback.preview_requests import Request, state_of
from pysar.ui.playback.preview_requests import renderer_of as _renderer_of
from pysar.ui.playback.preview_selection import (
    loop_info,
    sequence_options,
    sequence_track_options,
    stream_track_options,
)
from pysar.ui.playback.preview_timings import SoundTimings
from pysar.ui.sessions.sessions import Session, SessionError

# Renderer factory also exposed through the player module.
__all__ = ["_renderer_of"]

logger = logging.getLogger(__name__)

# The player displays this after "Couldn't play:". The OS error goes to the log.
DEVICE_FAILED = "the audio device didn't open. Check it in the system's sound settings"

# Rendered audio kept for recent sounds so replaying or seeking them is instant.
KEPT_BYTES = 64_000_000

# Each kept Preview also holds a renderer with its native mixer and instrument
# sources. Short sounds would keep hundreds of those before reaching KEPT_BYTES.
MAX_KEPT = 4

# Retry temporarily unavailable devices, such as headphones still connecting.
MOVE_SECONDS = 3.0
MOVE_RETRY_SECONDS = 0.25


class Previews(PlayerControls, EventPreviews, SoundTimings, Feeder):
    """Play sounds and editor drafts through one shared audio output.

    The feeder renders audio in the background. Page calls update the shared
    playback state, while timing and variation searches run independently.
    Recent renderings are retained for replay and seeking.
    """

    def options(self, session_id: str, sound_id: int, draft_token: str | None = None) -> dict[str, Any]:
        """Return the tracks and variations available for a sound or draft.

        Pass draft_token to inspect that editor draft. Slow variation searches
        return complete=False initially and deliver the completed options in a
        desktop.previewOptions event.
        """
        options: dict[str, Any] = {"kind": "none", "tracks": [], "variations": [], "complete": True}
        try:
            session = self._sessions.get(session_id)
            draft = None
            if draft_token is not None:
                draft = self._draft(session_id, {"sequenceDraft": draft_token})
            played = sound_id if draft is None else draft.sound_id
            with session.lock:
                sound = session.sound(played)
                if isinstance(sound, StreamSound):
                    tracks = stream_track_options(sound)
                    options["kind"] = "tracks"
                    options["tracks"] = tracks
                    return options

                if not isinstance(sound, SequenceSound):
                    return options

                tracks = sequence_track_options(sound, draft)
        except (PysarCoreError, SessionError, ValueError):
            return options

        key = ("variations", session.id, played, draft_token)
        found = self._searches.known(session, key)
        if found is not None:
            return sequence_options(tracks, found, complete=True)

        def tell(variations: Any) -> None:
            options = sequence_options(tracks, variations or [], complete=True)
            update = {
                "documentId": session_id,
                "soundId": sound_id,
                "options": options,
            }
            if draft_token is not None:
                update["sequenceDraft"] = draft_token
            self._send("desktop.previewOptions", update)

        self._search_later(session, key, played, draft, tell)
        return sequence_options(tracks, [], complete=False)

    def _search_later(
        self,
        session: Session,
        key: tuple[str, str, int, Hashable],
        played: int,
        draft: Draft | None,
        tell: Callable[[Any], None],
    ) -> None:
        """Search a sequence's variations and call tell(variations) when done.

        tell receives the variations, or an empty list or None if the search
        fails. Results arrive on a worker or collector thread. Cancelling a
        queued search calls tell(None) on the cancelling thread.

        Args:
            key: The Facts cache key the variations are kept under.
            played: The ID of the sound to search. For a draft, the ID of
                the sound whose banks play the draft.
            draft: The editor draft to search instead of the sound's own
                sequence, or None.
        """
        if draft is None:
            state = session.archive.history.state

            def searched(answer: timing_workers.Answer) -> None:
                if answer.lost:
                    self._searches.later(session, key, searcher, tell)
                    return

                found = []
                if answer.error is None and isinstance(answer.value, list):
                    found = answer.value
                self._searches.remember(key, state, found)
                tell(found)

            # Variation searches run after timing the playing sound.
            if simulations.ask(session, timing_workers.VARIATIONS, (played,), searched, timing_workers.OPTIONS, key):
                return

        find = searcher
        if draft is not None:
            find = draft_searcher(draft)
        self._searches.later(session, key, find, tell)

    def expose(self, window: Window) -> None:
        """Expose the player calls to the window's page as desktop.<name>.

        The calls are listed here because the mixins define them.
        """
        self._window = window
        content = window.content
        content.expose("desktop.playSound", lambda args: self.play(*args))
        content.expose("desktop.pausePlayback", lambda args: self.pause())
        content.expose("desktop.resumePlayback", lambda args: self.resume())
        content.expose("desktop.seekPlayback", lambda args: self.seek(*args))
        content.expose("desktop.stopPlayback", lambda args: self.stop())
        content.expose("desktop.setPlaybackLoop", lambda args: self.set_loop(*args))
        content.expose("desktop.getPlaybackState", lambda args: self.state())
        content.expose("desktop.preparePlayback", lambda args: self.warm(*args))
        content.expose("desktop.getSoundDuration", lambda args: self.duration(*args))
        content.expose("desktop.getKnownSoundDuration", lambda args: self.known_duration(*args))
        content.expose("desktop.getPreviewOptions", lambda args: self.options(*args))
        content.expose("desktop.locateMissingFile", lambda args: self.locate(*args))
        content.expose("desktop.prepareSequencePreview", lambda args: self.prepare_sequence_preview(*args))

    # State changes below require the player lock. _follow_device() handles
    # its own locking because reopening the device can block.

    def _play(
        self,
        session_id: str,
        sound_id: int,
        position: float,
        selection: dict[str, Any],
        paused: bool,
        *,
        moving: bool = False,
    ) -> dict[str, Any]:
        """Queue a request for the feeder and publish the new state.

        Hold the player lock. position is measured in seconds.

        Args:
            moving: Continue on a new output device while preserving the
                page's playing or paused status.
        """
        if not moving:
            self._cancel_live()
        if "eventLive" in selection:
            self._looping = False
        self._revision += 1
        request = Request(self._revision, session_id, sound_id, position, selection)
        if not request.same_sound(self._current) or self._timed_for is not state_of(self._sessions, session_id):
            # A different sound or history state invalidates the old duration.
            self._duration = None
            self._loop_info = None
        self._current = self._request = request
        self._output.starting()
        self._timings.keep_quiet()
        self._searches.keep_quiet()
        scheduling.hold("start", QUIET_SECONDS)

        # The new request already uses the current Loop setting.
        self._loop_changed = self._loop_waiting = False
        self._paused = paused
        self._drop()
        self._position = position
        if not moving:
            self._status = "paused" if paused else "loading"
            self._timing = False
            self._clear_keys()
        self._error = ""
        self._missing = None
        self._start_feeder()
        self._wake.notify()
        self._emit()

        return {"revision": self._revision}

    def _stop(self) -> None:
        self._cancel_live()
        self._revision += 1
        self._current = self._request = None
        self._drop()
        self._status = "idle"
        self._position = 0.0
        self._duration = None
        self._loop_info = None
        self._timing = False
        self._error = ""
        self._unsupported = False
        self._missing = None
        self._clear_keys()
        self._emit()
        scheduling.release("timing")

    def _fail(self, error: str, missing: dict[str, Any] | None = None, *, unsupported: bool = False) -> None:
        """Stop playback and publish an error. Hold the player lock.

        Args:
            missing: Missing-file details when locating a file could resolve
                the error.
            unsupported: Mark a format or feature the core cannot play so the
                player can distinguish it from a damaged sound.
        """
        self._cancel_live()
        self._drop()
        self._status = "error"
        self._timing = False
        self._error = error
        self._unsupported = unsupported
        self._missing = missing
        self._clear_keys()
        self._emit()
        scheduling.release("timing")

    def _drop(self) -> None:
        """Drop the sound. Audio already handed to the device plays out."""
        self._preview = None
        self._timing_key = None
        self._complete = False
        self._output.stop()

    def _clear_keys(self) -> None:
        self._notes = ""
        self._note_tracks = []

    def _timed(self, duration: Duration, sequence: bool) -> None:
        self._duration = duration.seconds
        loop = duration.loop
        valid_loop = loop is not None and loop[1] > loop[0]
        if not valid_loop:
            loop = None
        holds = getattr(duration, "holds", False) is True
        self._loop_info = loop_info(duration.seconds, loop, sequence, holds=holds)

    def _state(self) -> dict[str, Any]:
        current = self._current

        # Clamp release tails to the displayed end position.
        position = self._position
        if self._duration is not None:
            position = min(position, self._duration)

        return {
            "revision": self._revision,
            "documentId": None if current is None else current.session_id,
            "soundId": None if current is None else current.sound_id,
            "status": self._status,
            "position": position,
            "duration": self._duration,
            "timing": self._timing,
            "loop": self._loop_info,
            "looping": self._looping,
            "error": self._error,
            "unsupported": bool(self._error) and self._unsupported,
            "missingFile": self._missing,
            "notes": self._notes,
            "noteTracks": self._note_tracks,
        }

    def _emit(self) -> None:
        # In-process simulation slices itself while this is set.
        simulations.playing(self._status in ("loading", "playing"))

        # Sent under the lock so the page gets states in order.
        self._reported = time.monotonic()
        self._send("desktop.playbackState", self._state())

    def _send(self, event: str, payload: Any) -> None:
        if self._window is not None:
            self._window.content.emit(event, payload)

    def _follow_device(self) -> None:
        """Move playback when the system's default output device changes.

        Continue from the audible position and preserve paused state. Reuse
        the queue at the same sample rate or prepare retained audio at the new
        rate. Retry unavailable devices every MOVE_RETRY_SECONDS for at most
        MOVE_SECONDS. Reopening the output drops keyboard voices.
        """
        output = self._output
        now = time.monotonic()
        if self._moving_since is None:
            if not output.moved():
                return

            self._moving_since = now
        elif output.is_open:
            # Opened meanwhile by a new sound, on the current default device.
            self._moving_since = None
            return
        elif now < self._move_at:
            return

        try:
            rate = output.reopen()
        except Exception as error:
            with self._lock:
                waiting = self._current is not None and self._status in ("playing", "paused", "loading")
                if waiting and now - self._moving_since < MOVE_SECONDS:
                    self._move_at = now + MOVE_RETRY_SECONDS
                    return

                self._moving_since = None
                if waiting:
                    logger.warning("sound output didn't open on the new device: %s", error)
                    self._fail(DEVICE_FAILED)
                    return

            # With no active sound, defer device selection until the next play.
            logger.warning("sound output didn't open on the new device: %s", error)
            return

        self._moving_since = None
        with self._lock:
            current, preview, converter = self._current, self._preview, self._converter
            if current is None or preview is None or converter is None or converter.to_rate == rate:
                return

            # The queue is at the old rate. Reopening rewound its cursor to
            # the heard position, where playback must resume.
            heard = output.heard()
            position = self._position
            if heard is not None:
                block, frame = heard
                position = block.position(frame)
            self._play(current.session_id, current.sound_id, position, current.selection, self._paused, moving=True)

    def _keep(self, key: str, preview: "Preview", state: object) -> None:
        """Cache the preview and trim older ones. Hold the player lock."""
        self._kept[key] = (preview, state)
        self._kept.move_to_end(key)
        self._trim_kept()

    def _trim_kept(self) -> None:
        """Discard older previews to meet MAX_KEPT and KEPT_BYTES.

        Always retain the newest preview, even if it exceeds the byte limit.
        Count audio rendered since each preview was cached. Hold the player
        lock.
        """
        total = sum(kept.kept_bytes for kept, _ in self._kept.values())
        while len(self._kept) > 1 and (len(self._kept) > MAX_KEPT or total > KEPT_BYTES):
            dropped, _ = self._kept.popitem(last=False)[1]
            total -= dropped.kept_bytes
