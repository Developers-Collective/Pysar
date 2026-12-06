import logging
import threading
import time
from collections.abc import Callable, Hashable

from pysar_core import PysarCoreError, SequenceSound, StreamSound
from pysar_core.errors import UnsupportedError
from pysar_core.model.families import sound_system
from pysar_core.sounds.timing import Duration

from pysar.ui.playback import scheduling, simulations
from pysar.ui.playback.locating import missing_stream
from pysar.ui.playback.preview_blocks import Block, Converter
from pysar.ui.playback.preview_facts import MAX_FACTS, timer
from pysar.ui.playback.preview_rendering import (
    PREFILL_PAUSE_SECONDS,
    PREFILL_STEP_SECONDS,
    Busy,
    Cancelled,
    LivePreview,
    Preview,
)
from pysar.ui.playback.preview_requests import Request, kept_key_of, message, renderer_of
from pysar.ui.playback.preview_selection import duration_key, way
from pysar.ui.playback.preview_state import PlayerState
from pysar.ui.sessions.sessions import Session
from pysar.ui.sounds.missing_files import missing_file_in
from pysar.ui.wording.errors import missing_text

logger = logging.getLogger(__name__)

# Block duration and render lead, in seconds. Small blocks render in under a
# millisecond and let loop changes take effect within the queued audio.
BLOCK_SECONDS = 0.05
AHEAD_SECONDS = 0.3
LIVE_AHEAD_SECONDS = 0.08

# Use smaller blocks until at least 100 ms of audio is queued.
FIRST_BLOCK_SECONDS = 0.015
LOW_SECONDS = 0.1

# Prefill slightly more than two callbacks. With 1.5 callbacks the second ran
# dry when a page call held the GIL.
START_SECONDS = 0.05

# Feeder loop interval, and the minimum interval between position events.
FEED_SECONDS = 0.01
REPORT_SECONDS = 0.04

# Keep the device open this long when idle so the next sound starts at once.
IDLE_SECONDS = 15.0

# A failing feeder fails every few ms. Log at most this often.
FAILED_LOG_SECONDS = 10.0


class Feeder(PlayerState):
    """Keep the audio output supplied and publish audible playback state.

    The feeder owns rendering and device changes. It takes pending page
    requests under the player lock and prepares their audio outside it.
    """

    def _start_feeder(self) -> None:
        if self._feeder is None:
            simulations.switch_quickly()
            self._feeder = threading.Thread(target=self._feed, name="pysar-sound-feeder", daemon=True)
            self._feeder.start()

    def _feed(self) -> None:
        logged, unlogged = -FAILED_LOG_SECONDS, 0
        while True:
            with self._lock:
                # Sleep while nothing plays and the device is closed.
                while (
                    self._request is None
                    and not self._loop_changed
                    and self._warm_rate is None
                    and self._preview is None
                    and not self._output.is_open
                ):
                    self._wake.wait()
                if self._request is None and not self._loop_changed and self._warm_rate is None:
                    # Shorter wait while there's more to prefill.
                    delay = PREFILL_PAUSE_SECONDS if self._prefilling else FEED_SECONDS
                    self._wake.wait(delay)
                request, self._request = self._request, None
                loop_changed, self._loop_changed = self._loop_changed or self._loop_waiting, False
                warm_rate, self._warm_rate = self._warm_rate, None
                warm_sound, self._warm_sound = self._warm_sound, None

                # Warming is pointless while a sound plays, is paused or starts.
                if self._preview is not None or self._status == "loading":
                    warm_rate = None
                if self._status == "loading":
                    warm_sound = None
            try:
                # First: the next render must be for the right device.
                self._follow_device()
                if warm_rate is not None:
                    try:
                        self._output.open()
                    except Exception as error:
                        # The next playback attempt reports the device error.
                        logger.debug("output device didn't open: %s", error)
                if warm_sound is not None:
                    self._read_later(*warm_sound)
                if request is not None:
                    self._prepare(request)
                if loop_changed:
                    self._change_loop()
                self._fill()

                # Resume background work once audio is queued unless another
                # request is pending. Variations wait until timing finishes.
                if request is not None and self._request is None:
                    self._timings.go_on()
                    if not self._timing:
                        self._searches.go_on()
                    scheduling.release("start")
                self._report()
                self._prefill()
                self._output.tick()
            except Exception:
                now = time.monotonic()
                if now - logged < FAILED_LOG_SECONDS:
                    unlogged += 1
                else:
                    detail = ""
                    if unlogged:
                        detail = f" ({unlogged} more times since the last report)"
                    logger.exception("playing the sound failed%s", detail)
                    logged, unlogged = now, 0
            finally:
                # Don't keep the archive alive while the feeder sleeps.
                warm_sound = None

    def _prepare(self, request: Request) -> None:
        """Prepare requested audio on the feeder, respecting paused state."""
        if "eventLive" in request.selection:
            self._prepare_live(request)
            return

        if "eventPreview" in request.selection:
            self._prepare_event(request)
            return

        def cancelled() -> bool:
            return request.revision != self._revision

        session: Session | None = None
        try:
            session = self._sessions.get(request.session_id)

            # A draft may borrow banks from another sound sharing its sequence.
            draft = self._draft(request.session_id, request.selection)
            played = request.sound_id if draft is None else draft.sound_id
            with session.lock:
                sound = session.sound(played)
                missing = missing_stream(sound)
                if missing is None:
                    tracks, variation = way(sound, request.selection, draft)
                    system = sound_system(sound.archive.model)
            if missing is not None:
                with self._lock:
                    if not cancelled():
                        self._fail(missing_text(missing), missing)
                return

            # The device runs at its native rate. Resample the console audio
            # after rendering so each voice avoids the conversion cost.
            rate = self._output.open()
            key = duration_key(session, played, request.selection)
            duration = self.known_duration_for(session, key)
            sequence = isinstance(sound, SequenceSound)
            if duration is None and isinstance(sound, StreamSound) and draft is None:
                # A stream's header has its duration and reading it is quick.
                duration = self._timings.now(session, key, timer(variation))

            # Reuse rendered audio when replaying or seeking within a sound.
            state = session.archive.history.state
            kept_key = kept_key_of(request)

            def new_preview() -> Preview:
                new_renderer = renderer_of(session, sound, tracks, variation, system)
                return Preview(new_renderer, duration, sequence=sequence, looping=self._looping)

            preview = self._kept_or_new(kept_key, state, new_preview)
            converter = Converter(preview.sample_rate, rate)
            if duration is not None and duration.seconds is None and preview.found is not None:
                duration = preview.found
            position = _within(request.position, duration)
            position = preview.seek(position, cancelled)
            frames = round(START_SECONDS * preview.sample_rate)
            block = preview.read(frames)
            blocks = [converter.convert(block)]
        except Cancelled:
            return
        except Exception as error:
            self._failed(error, cancelled, session)
            return

        with self._lock:
            if cancelled():
                return

            self._commit(preview, converter, blocks, position)
            self._keep(kept_key, preview, state)
            self._show_timing(session, key, state, duration, sequence, blocks[-1].length)
        if duration is None:
            self._time_started(request, session, key, played, variation, draft, sequence)

    def _show_timing(
        self,
        session: Session,
        key: tuple[str, str, int, Hashable],
        state: object,
        duration: Duration | None,
        sequence: bool,
        length: float | None,
    ) -> None:
        """Publish available timing when a sound starts playing.

        Pass duration as None while the sound isn't timed yet. length is the
        length in seconds discovered while rendering the first block, if any.
        Hold the player lock.
        """
        if duration is not None:
            self._timed(duration, sequence)
        elif self._timed_for is not state:
            # Discard stale timing while the edited state is analyzed again.
            self._duration = None
            self._loop_info = None
        self._timed_for = state
        self._timing_key = (session, key, state)
        self._timing = duration is None and self._duration is None
        if duration is not None:
            scheduling.release("timing")
        if length is not None:
            self._duration = length
        self._emit()

    def _kept_or_new(self, kept_key: str, state: object, new: Callable[[], Preview]) -> Preview:
        """Reuse a preview for the same archive state or create one with new.

        A kept Preview gets the current Loop setting.
        """
        with self._lock:
            kept = self._kept.get(kept_key)
        if kept is not None and kept[1] is state:
            preview = kept[0]
            if preview.looping != self._looping:
                preview.set_loop(self._looping, None, seeking=True)
        else:
            preview = new()

        return preview

    def _failed(self, error: Exception, cancelled: Callable[[], bool], session: Session | None = None) -> None:
        """Report a playback error unless a newer request has replaced it.

        Args:
            session: Identify missing files in this archive when the error
                refers to a file. Leave unset if the session could not open.
        """
        missing = None
        if session is not None and isinstance(error, PysarCoreError):
            with session.lock:
                missing = missing_file_in(session.archive, error)
        with self._lock:
            if not cancelled():
                text = message(error, missing)
                unsupported = isinstance(error, UnsupportedError)
                self._fail(text, missing, unsupported=unsupported)

    def _commit(self, preview: Preview, converter: Converter, blocks: list[Block], position: float) -> None:
        """Install a prepared preview and queue its initial audio blocks.

        Keep the player's paused state. position is in seconds. Hold the player
        lock.
        """
        self._preview = preview
        self._converter = converter
        self._complete = blocks[-1].ended
        self._output.replace(blocks, complete=self._complete, paused=self._paused)
        self._position = position
        self._status = "paused" if self._paused else "playing"

    def _duration_known(self, request: Request, duration: Duration | None, sequence: bool) -> None:
        """Apply a duration once timing finished.

        duration is None if the sound couldn't be timed.
        """
        with self._lock:
            if not request.same_sound(self._current):
                return

            self._timing = False
            preview = self._preview
            if duration is not None and duration.seconds is None and preview is not None and preview.found is not None:
                # pysar_core can't tell, but rendering already found it.
                duration = preview.found
            if duration is not None and (duration.seconds is not None or self._duration is None):
                self._timed(duration, sequence)
                if preview is not None:
                    preview.set_duration(duration)
            self._emit()

            # Let the variations search and the Finder resume.
            self._searches.go_on()
            scheduling.release("timing")

    def _change_loop(self) -> None:
        with self._lock:
            self._loop_waiting = False
            preview = self._preview
            if preview is None:
                return

            enabled = self._looping
            heard = self._output.heard()
            frame = None
            if heard is not None and heard[0].rendering == preview.rendering:
                frame = heard[0].rendering_frame(heard[1])
            rendering = preview.rendering
            try:
                # Don't wait for the archive lock here. A save holds it for
                # seconds and page calls would stall.
                stopped = preview.set_loop(enabled, frame, wait=False)
            except Busy:
                self._loop_waiting = True
                return

            if stopped is not None:
                # Replace queued audio beyond the stop with the loop's audio.
                def cut_at(block: Block) -> int | None:
                    if block.rendering != rendering or block.rendering_frame(block.frames) <= stopped:
                        return None

                    return round((stopped - block.first) / block.step)

                self._output.cut(cut_at)
                if self._converter is not None:
                    self._converter.reset()
            if enabled:
                self._complete = False

    def _fill(self) -> None:
        """Top up the device queue to the render-ahead target."""
        preview, converter = self._preview, self._converter
        if preview is None or converter is None or self._complete:
            return

        live = isinstance(preview, LivePreview)
        if live and self._paused:
            return

        ahead = LIVE_AHEAD_SECONDS if live else AHEAD_SECONDS
        while (queued := self._output.queued()) < ahead * converter.to_rate:
            # Small blocks until LOW_SECONDS is queued. Otherwise a renderer
            # that simulates ahead can miss the second callback.
            seconds = FIRST_BLOCK_SECONDS
            if queued >= LOW_SECONDS * converter.to_rate:
                seconds = BLOCK_SECONDS
            if live:
                seconds = min(seconds, 0.02)
            try:
                frames = round(seconds * preview.sample_rate)
                block = preview.read(frames)
                block = converter.convert(block)
            except Exception as error:
                with self._lock:
                    if self._preview is preview:
                        self._fail(message(error))
                return

            with self._lock:
                if self._preview is not preview:
                    return

                self._complete = block.ended
                self._output.add(block, complete=block.ended)
                if block.length is not None:
                    self._duration = block.length
            self._take_found(preview)
            if block.ended:
                return

    def _prefill(self) -> None:
        """Render ahead in small slices while enough audio is queued.

        Seeks within what's rendered are instant.
        """
        preview, converter = self._preview, self._converter
        self._prefilling = False

        # Not while the sound is being timed. That competes for the GIL and
        # the player bar waits for it.
        if (
            preview is None
            or isinstance(preview, LivePreview)
            or converter is None
            or self._request is not None
            or self._timing
            or self._output.queued() < AHEAD_SECONDS * converter.to_rate / 2
        ):
            return

        # New timing lets the renderer skip ahead-of-time simulation.
        try:
            if preview.retiming and not preview.retime():
                self._prefilling = True
                return

            frames = round(PREFILL_STEP_SECONDS * preview.sample_rate)
            self._prefilling = preview.prefill(frames)
        except Exception as error:
            with self._lock:
                if self._preview is preview:
                    self._fail(message(error))
            return

        self._take_found(preview)

    def _take_found(self, preview: Preview) -> None:
        """Apply and cache a duration found by rendering."""
        found = preview.found
        if found is None or self._duration is not None:
            return

        with self._lock:
            # While timing is pending, _duration_known() picks up this result.
            if self._preview is not preview or self._duration is not None or self._timing or self._timing_key is None:
                return

            self._timed(found, preview.sequence)
            session, key, state = self._timing_key
            self._found[key] = (state, found)
            self._found.move_to_end(key)
            while len(self._found) > MAX_FACTS:
                self._found.popitem(last=False)
            self._emit()

    def _report(self) -> None:
        """Publish the position, the keys and the end of the sound.

        Close the device after IDLE_SECONDS without playback or keyboard notes.
        Paused live events keep the device open so they can resume unchanged.
        """
        now = time.monotonic()
        idle = False
        with self._lock:
            self._trim_kept()
            if self._status in ("playing", "loading") or self._output.sounding():
                self._idle_since = now
            elif now - self._idle_since > IDLE_SECONDS:
                idle = self._output.is_open or self._preview is not None
            preview = self._preview
            if isinstance(preview, LivePreview) and self._status == "paused":
                idle = False
            heard = None if preview is None else self._output.heard()
            if preview is not None and self._status == "playing" and self._complete and self._output.finished():
                if heard is not None:
                    self._position = heard[0].position(heard[1])
                self._status = "ended"
                self._preview = None
                self._clear_keys()
                self._emit()
            elif preview is not None and heard is not None:
                block, frame = heard
                position = block.position(frame)
                notes, tracks = "", []
                if preview.sequence:
                    notes, tracks = block.keys(frame)
                if (
                    position != self._position or notes != self._notes or tracks != self._note_tracks
                ) and now - self._reported >= REPORT_SECONDS:
                    self._position = position
                    self._notes, self._note_tracks = notes, tracks
                    self._emit()
            if idle:
                # A paused sound is prepared again on resume. Drop the kept
                # audio too, it can be dozens of MB.
                self._preview = None
                self._kept.clear()
                self._complete = False
                self._output.stop()
        if idle:
            # Not if a keyboard note started meanwhile.
            self._output.close(unless_sounding=True)


def _within(position: float, duration: Duration | None) -> float:
    """Return position in seconds, no later than the end of a known duration."""
    if duration is None or duration.seconds is None:
        return position

    return min(position, duration.seconds)
