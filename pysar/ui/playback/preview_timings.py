import logging
import threading
import uuid
from collections.abc import Callable, Collection, Hashable
from typing import Any

from pysar_core import StreamSound, Variation
from pysar_core.sounds.timing import Duration

from pysar.ui.common import UserError, is_int
from pysar.ui.playback import locating, scheduling, simulations, timing_workers
from pysar.ui.playback.preview_drafts import Draft, draft_of
from pysar.ui.playback.preview_facts import timer
from pysar.ui.playback.preview_requests import Request, read_ahead, shared_duration, state_of
from pysar.ui.playback.preview_selection import duration_key
from pysar.ui.playback.preview_state import PlayerState
from pysar.ui.sessions.sessions import Session, SessionError

logger = logging.getLogger(__name__)

# Maximum time a duration request waits for the timing worker, in seconds.
DURATION_WAIT_SECONDS = 10.0

# The variations search waits up to this long for the playing sound's
# timing to finish first.
TIMING_QUIET_SECONDS = 2.0

# Playable sequence editor drafts. Each Play in the editor makes one.
MAX_DRAFTS = 16


class SoundTimings(PlayerState):
    """Prepare durations and sequence drafts for playback.

    Timing requests share cached results with the sound list. Drafts remain
    available by token until the cache fills or their session is closed.
    """

    def duration(self, session_id: str, sound_id: int) -> float | None:
        """Return a sound's duration in seconds up to its loop end.

        Wait up to DURATION_WAIT_SECONDS if the duration is not cached.
        Return None if the session has closed or timing does not finish.
        """
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return None

        key = duration_key(session, sound_id, {})
        found = self.known_duration_for(session, key)
        if found is None:
            # Pause background searches so this duration request goes first.
            done = threading.Event()
            answer: list[Any] = []

            def timed(value: Any) -> None:
                answer.append(value)
                done.set()

            self._searches.keep_quiet(TIMING_QUIET_SECONDS)
            scheduling.hold("duration", TIMING_QUIET_SECONDS)
            try:
                self._time_later(session, key, sound_id, None, None, timed, timing_workers.SELECTED)
                done.wait(DURATION_WAIT_SECONDS)
            finally:
                scheduling.release("duration")
            found = answer[0] if answer else None
        if not isinstance(found, Duration):
            return None

        return found.seconds

    def known_duration(self, session_id: str, sound_id: int) -> float | None:
        """Return a sound's cached duration in seconds without timing it.

        Return None when no duration is cached. This call never starts analysis.
        """
        if not is_int(sound_id):
            return None

        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return None

        key = duration_key(session, sound_id, {})
        found = self.known_duration_for(session, key)
        return None if found is None else found.seconds

    def known_duration_for(self, session: Session, key: tuple[str, str, int, Hashable]) -> Duration | None:
        """Return the cached duration for a sound and playback selection.

        Reuse timing for the requested variation or a shared default sequence
        pass. Rendering-derived durations supply missing lengths when available.
        Return None if no cached duration matches the archive's current state.
        """
        timed = self._timings.known(session, key)
        if timed is None and key[3] == (None, None):
            timed = shared_duration(session, key[2])
        if timed is None or timed.seconds is None:
            with self._lock:
                found = self._found.get(key)
            if found is not None and found[0] is session.archive.history.state:
                return found[1]

        return timed

    def _time_later(
        self,
        session: Session,
        key: tuple[str, str, int, Hashable],
        sound_id: int,
        variation: Variation | None,
        draft: Draft | None,
        then: Callable[[Any], None],
        priority: int,
    ) -> None:
        """Request a sound's duration and pass the result to then.

        Use timing processes when they match the current archive state.
        Default sequence playback also gets an overview. Drafts and requests
        that no pool accepts run on the Facts thread. Results arrive on that
        thread or the pool's collector thread. Failed timing returns None.
        Cancellation can call then(None) on the cancelling thread.
        """
        if draft is None:
            state = session.archive.history.state

            def answered(answer: timing_workers.Answer) -> None:
                if state_of(self._sessions, session.id) is None:
                    then(None)
                    return

                if answer.lost or session.archive.history.state is not state:
                    # Retry locally if worker results were lost or became stale.
                    self._timings.later(session, key, timer(variation), then, first=True)
                    return

                found = answer.value
                if variation is None and isinstance(found, tuple):
                    found = found[0]
                if answer.error is not None or not isinstance(found, Duration):
                    found = None
                if variation is not None:
                    self._timings.remember(key, state, found)
                then(found)

            if variation is None:
                asked = simulations.time_sound(session, sound_id, answered, priority)
            else:
                asked = simulations.ask(
                    session, timing_workers.DURATION, (sound_id, variation), answered, priority, key
                )
            if asked:
                return

        self._timings.later(session, key, timer(variation), then, first=True)

    def _ask_later(self, ask: Callable[[], None]) -> None:
        """Run ask() on the asker thread, in FIFO order."""
        with self._asking:
            self._to_ask.append(ask)
            if self._asker is None:
                self._asker = threading.Thread(target=self._ask, name="pysar-sound-asker", daemon=True)
                self._asker.start()
            self._asking.notify()

    def _ask(self) -> None:
        while True:
            with self._asking:
                while not self._to_ask:
                    self._asking.wait()
                ask = self._to_ask.popleft()
            try:
                ask()
            except Exception:
                logger.exception("asking for a sound's timing failed")
            del ask

    def _read_later(self, session: Session, sound_id: int) -> None:
        """Pre-decode a sound on the reader thread.

        Only the latest request is kept.
        """
        with self._reading:
            self._to_read = (session, sound_id)
            if self._reader is None:
                self._reader = threading.Thread(target=self._read, name="pysar-sound-reader", daemon=True)
                self._reader.start()
            self._reading.notify()

    def _read(self) -> None:
        while True:
            with self._reading:
                while self._to_read is None:
                    self._reading.wait()
                session, sound_id = self._to_read
                self._to_read = None
            try:
                # Bank decoding is Python. Slice it while another sound plays.
                with simulations.sliced():
                    read_ahead(session, sound_id)
            except Exception:
                logger.exception("reading ahead sound %s failed", sound_id)
            del session

    def prepare_sequence_preview(self, session_id: str, sound_id: int, request: Any) -> dict[str, Any]:
        """Register a sequence editor draft to play.

        Return {"token": ...} on success or an error report on failure.

        request contains MML in source and the original sequence fingerprint.
        Playback starts at focusLabel when provided, otherwise at entryLabel.
        Pass the returned token as selection.sequenceDraft when playing.
        """
        draft = draft_of(self._sessions, session_id, sound_id, request)
        if not isinstance(draft, Draft):
            return draft

        token = str(uuid.uuid4())
        with self._lock:
            self._drafts[token] = draft
            while len(self._drafts) > MAX_DRAFTS:
                self._drafts.popitem(last=False)
        return {"token": token}

    def _draft(self, session_id: str, selection: Any) -> Draft | None:
        """Return the draft a selection plays.

        Return None when the selection plays the archive's own sequence.
        Raise UserError if a draft token has expired or belongs to a different
        session.
        """
        if not isinstance(selection, dict):
            return None

        token = selection.get("sequenceDraft")
        if token is None:
            return None

        with self._lock:
            draft = None
            if isinstance(token, str):
                draft = self._drafts.get(token)
        if draft is None or draft.session_id != session_id:
            raise UserError("The draft is no longer available. Select Play in the editor again.")

        return draft

    def locate(self, session_id: str, stored: str | None, mode: str = "file") -> Any:
        """Ask the user to locate missing external audio files.

        Pass mode "file" to choose a replacement for stored, or "folder" to
        search a folder for missing files. Locations remain available while
        the archive is open without changing the archive itself.

        Returns:
            True for a file and a FileSearchResult for a folder. None if the
            dialog was cancelled. {"error": ...} if locating failed.
        """
        return locating.locate(self._window, self._sessions, session_id, stored, mode, self._files_found)

    def _files_found(self, session: Session, stored_paths: Collection[str]) -> None:
        """Invalidate cached audio and durations after locating missing files.

        For streams, invalidate only the sounds that use the located files.
        Banks and wave archives can be shared by many sounds, so locating
        either invalidates the whole archive's playback cache.
        """
        if not stored_paths:
            return

        with session.lock:
            streams = {}
            for index, sound in enumerate(session.archive.sounds):
                if isinstance(sound, StreamSound) and sound.item.file is not None:
                    streams[index] = sound.item.file.external_path
        found: set[int] | None = {index for index, stored in streams.items() if stored in stored_paths}
        if not set(stored_paths) <= set(streams.values()):
            found = None
        with self._lock:
            for key in list(self._kept):
                owner, sound_id, _ = key.split("/", 2)
                if owner == session.id and (found is None or int(sound_id) in found):
                    del self._kept[key]
        self._timings.forget(session.id, found)
        if self.on_files_found is not None:
            self.on_files_found()

    def _time_started(
        self,
        request: Request,
        session: Session,
        key: tuple[str, str, int, Hashable],
        played: int,
        variation: Variation | None,
        draft: Draft | None,
        sequence: bool,
    ) -> None:
        """Request the duration of a sound that started before it was timed."""
        # Timing goes first, ahead of the sound's own variations search.
        self._searches.keep_quiet(TIMING_QUIET_SECONDS)
        scheduling.hold("timing", TIMING_QUIET_SECONDS)

        def timed(found: Any) -> None:
            if not isinstance(found, Duration):
                found = None
            self._duration_known(request, found, sequence)

        # Worker startup is too slow for the feeder's initial audio buffer.
        self._ask_later(lambda: self._time_later(session, key, played, variation, draft, timed, timing_workers.CLICK))
