import threading
import time
import weakref
from array import array
from collections.abc import Callable

from pysar_core.rendering import CHANNELS, Renderer, Rendering, SequenceRenderer
from pysar_core.rendering.audio import DEFAULT_MAX_SECONDS, PIECE_FRAMES
from pysar_core.sounds.timing import Duration

from pysar.ui.common import UserError
from pysar.ui.playback.preview_blocks import Block, Converter
from pysar.ui.playback.preview_keys import HeldKeys
from pysar.ui.playback.preview_loops import Busy, LoopStops

__all__ = ["Block", "Busy", "Converter"]

# Match the core renderer's time limit for sounds that never end with Loop off.
MAX_SECONDS = DEFAULT_MAX_SECONDS

# Cap wave and stream chunks at 40 ms. The core's pieces span 256 renderer
# frames, or 0.77 s on the Wii. They could pass the loop end and render an
# unwanted extra pass.
PIECE_SECONDS = 0.04

# Keep five minutes for instant backward seeks, using a few dozen MB of PCM.
KEEP_SECONDS = 300

# Prefill target past the read position while the length is unknown, and how
# much one prefill() call may render.
PREFILL_SECONDS = 60
PREFILL_STEP_SECONDS = 3.0
PREFILL_PAUSE_SECONDS = 0.001

# Time budget per prefill() call before the feeder tends the device again. A
# renderer that simulates ahead is slow (~0.2 s per 2 s of audio). One 3 s chunk
# ran the device dry for 400 ms.
PREFILL_WORK_SECONDS = 0.004

# retime() only switches renderers within this far into the sound. Past that,
# re-rendering costs too much.
RETIME_SECONDS = 30.0


class Cancelled(Exception):
    """Raised when a new playback request supersedes a pending seek."""


class Preview(LoopStops):
    """Render a sound incrementally and retain audio for replay and seeking.

    Frames count per-channel samples from the start of the current
    rendering. Every rendering starts at the sound's start, and a restart
    begins a new rendering. Rendering operations serialize access to the
    renderer and retained audio with an internal lock.
    """

    def __init__(
        self,
        new_renderer: Callable[..., Renderer | None],
        duration: Duration | None,
        *,
        sequence: bool,
        looping: bool,
    ) -> None:
        self.sequence = sequence
        self.looping = looping

        self.duration: float | None = None
        self.loop: tuple[float, float] | None = None

        # Existing timing lets new renderers skip ahead-of-time simulation.
        self._timed: Duration | None = duration
        if duration is not None:
            self._time(duration)

        # Additional loop passes to render before stopping with Loop off.
        self._passes = 0

        # Rendering can reveal lengths that simulation cannot determine.
        self._found: Duration | None = None
        self._untimed = duration is not None and duration.seconds is None

        self.rendering = 0
        self._new_renderer = new_renderer

        # Build a renderer ahead for the next restart. Building one needs the
        # archive lock, and a save or paste holds it for seconds. A restart
        # that waited for the lock played silence meanwhile.
        self._spare: Renderer | None = None
        self._spare_failed = False

        # Cached timing lets the renderer skip ahead-of-time simulation.
        # retiming requests a replacement renderer once timing becomes known.
        self._ahead = False
        self.retiming = False
        self._lock = threading.Lock()
        self._start()

    def _time(self, duration: Duration) -> None:
        self.duration = duration.seconds
        loop = duration.loop
        self.loop = None
        if loop is not None and loop[1] > loop[0]:
            self.loop = loop

    def _new_rendering(self, catch_up: int = 0) -> None:
        """Begin a new rendering from the sound's start.

        Args:
            catch_up: Number of already retained frames to render again and
                discard before appending new audio.
        """
        release = getattr(self, "_release_rendering", None)
        if release is not None:
            release()
        renderer, self._spare = self._spare, None
        if renderer is None:
            renderer = self._new_renderer(timed=self._timed)
        self._ahead = self._timed is not None and self._timed.ahead is not None
        self.sample_rate = renderer.system.output_rate

        # Runs until it ends by itself or _stop_when_due() stops it.
        self._rendering = Rendering(renderer, loops=None, max_seconds=None)

        # Close the generator to release its owner and native mixer.
        self._release_rendering = weakref.finalize(self, self._rendering.close)
        self._pieces = iter(self._rendering)

        # Loop off cap for sounds that never end by themselves.
        self._last_frame = renderer.system.frames_in(MAX_SECONDS)
        piece_frames = renderer.system.frames_in(PIECE_SECONDS)
        self._piece_frames = max(1, min(PIECE_FRAMES, piece_frames))

        # Count produced frames and those duplicating already retained audio.
        self._made = 0
        self._catch_up = catch_up

    def _start(self) -> None:
        """Start over with a fresh rendering and empty history."""
        self.rendering += 1
        self._new_rendering()

        # Interleaved stereo history from frame _base. It includes played audio
        # for instant seeks back. _trim() drops played audio past KEEP_SECONDS.
        self._audio = array("h")
        self._base = 0
        self._rendered = 0
        self._read = 0
        self._over = False

        # Track the stop frame and consecutive inaudible frames after it.
        self._stopped_at: int | None = None
        self._faded = 0

        # A capped sound reached MAX_SECONDS. A dropped tail must be rendered
        # again if Loop is turned off after resuming playback.
        self._capped = False
        self._fade_dropped = False

        self._keys = HeldKeys()

    def seek(self, position: float, cancelled: Callable[[], bool]) -> float:
        """Seek to position seconds and return the position reached.

        Reuse retained audio when available. Otherwise render until position
        is reached or the sound ends. With Loop off, stop at the loop boundary
        at or after position.

        Raises:
            Cancelled: cancelled() returned True while rendering the audio
                needed to reach the position.
        """
        with self._lock:
            frame = round(position * self.sample_rate)
            if not self.looping and self.loop is not None:
                passes = 0
                if frame > self._wrap(0):
                    passes = self._pass(frame - 1) + 1
                self._stop_after(passes, frame, queued=False)
            self._skip(frame, cancelled)

            return self._position(self._read)

    def prefill(self, frames: int, seconds: float = PREFILL_WORK_SECONDS) -> bool:
        """Render ahead toward a frame limit within a work-time budget.

        frames limits additional audio frames and seconds limits elapsed work
        time. Each limit is checked between whole rendering pieces. A known
        native loop limits prefetching to its end while looping is enabled.

        Return whether more audio remains to prefill. With Loop off, pause at
        the stop boundary without stopping the renderer. Turning Loop on
        before playback gets there then continues the loop.
        """
        with self._lock:
            self._spare_up()
            goal = self._prefill_goal()
            end = self._made + frames
            until = time.perf_counter() + seconds
            while (self._rendered < goal or self._made < self._catch_up) and self._made < end:
                if not self._pull(ahead=True):
                    return False

                if time.perf_counter() >= until:
                    break

            return self._rendered < goal or self._made < self._catch_up

    def _spare_up(self) -> None:
        """Build a spare renderer for the next restart, if one will be needed.

        Timed sounds without a native loop need a fresh renderer to repeat.
        Retry on the next prefill if the archive lock is busy. Native loops
        reuse their renderer and avoid retaining tens of MB of duplicate audio.
        """
        if not (self.looping and self.loop is None and self.duration is not None):
            self._spare = None
        elif self._spare is None and not self._spare_failed:
            try:
                self._spare = self._new_renderer(wait=False, timed=self._timed)
            except Exception:
                # The restart will fail the same way and report it then.
                self._spare_failed = True

    def set_duration(self, duration: Duration) -> None:
        """Apply a measured duration and request a renderer update if needed."""
        with self._lock:
            self._untimed = duration.seconds is None
            self._timed = duration

            # Keep a length rendering found if pysar_core has none.
            if duration.seconds is not None or self.found is None:
                self._time(duration)

            # The spare was built without this timing.
            self._spare, self._spare_failed = None, False
            self.retiming = self.sequence and duration.ahead is not None and not self._ahead

    def retime(self) -> bool:
        """Use known timing to replace a renderer that simulates ahead.

        The replacement uses Duration.ahead instead of simulating ahead. Keep
        the retained audio and render again from the start until the new
        renderer catches up with it.

        Skip replacement after stopping or trimming audio, or after rendering
        RETIME_SECONDS of audio. Return False if the archive lock is busy so
        the caller can retry. Return True when no retry is needed.
        """
        with self._lock:
            if not self.retiming:
                return True

            timed = self._timed
            if (
                timed is None
                or self._stopped_at is not None
                or self._over
                or self._capped
                or self._base > 0
                or self._made < self._catch_up
                or self._rendered > RETIME_SECONDS * self.sample_rate
            ):
                self.retiming = False
                return True

            try:
                renderer = self._new_renderer(wait=False, timed=timed)
            except Exception:
                # Keep the current renderer.
                self.retiming = False
                return True

            if renderer is None:
                return False

            self.retiming = False
            self._spare = renderer
            self._render_anew(self._rendered)
            return True

    @property
    def found(self) -> Duration | None:
        """Return the duration discovered while rendering an untimed sound.

        Return None until rendering finds the duration. For held notes, the
        duration runs from the sound's start through the first loop pass.
        """
        return self._found

    @property
    def kept_bytes(self) -> int:
        """Return the number of bytes of retained PCM audio."""
        return len(self._audio) * self._audio.itemsize

    def read(self, frames: int) -> Block:
        """Read up to frames audio frames, rendering more audio as needed.

        Every block comes from one rendering. Restarts begin a new block.
        """
        with self._lock:
            if self.looping and self._read >= self._rendered and not self._pull():
                self._restart()
            rendering, first = self.rendering, self._read
            samples = array("h")
            spans: list[tuple[int, float]] = []
            notes = [self._keys.marker(0)] if self.sequence else []
            while len(samples) < frames * CHANNELS:
                if self._read >= self._rendered and not self._pull():
                    break

                offset = len(samples) // CHANNELS
                count = min(frames - offset, self._rendered - self._read)
                self._add_spans(spans, offset, self._read, count)
                if self.sequence:
                    self._keys.add_markers(notes, offset, self._read, count)
                start = (self._read - self._base) * CHANNELS
                samples += self._audio[start : start + count * CHANNELS]
                self._read += count
            stopped = self._stopped_at
            if stopped is not None and not self.looping and samples and self._read > stopped:
                # Only check audio after the stop for silence. A track resting
                # before the stop isn't over, and treating it as ended restarted
                # soloed tracks from the start.
                tail_start = max(0, stopped - first) * CHANNELS
                self._fade(samples[tail_start:])
            self._trim()

            # Nonempty looping sounds restart when the next block is requested.
            ended = self._over and self._read >= self._rendered and (not self.looping or not samples)

            length = None
            if ended and self.duration is None and not self._capped:
                length = self._position(self._read)
            if not spans:
                # A resampler tail still needs the sound's final position.
                spans.append((0, self._position(self._read)))

            audio = samples.tobytes()
            count = len(samples) // CHANNELS

            return Block(
                audio,
                count,
                self.sample_rate,
                spans,
                notes,
                rendering,
                first,
                ended,
                length,
            )

    def set_loop(self, enabled: bool, heard: int | None, *, seeking: bool = False, wait: bool = True) -> int | None:
        """Turn Loop on or off while the sound plays.

        Args:
            heard: The audible frame in this rendering. Pass None if the
                device is playing another rendering or has no queued audio.
                The read position then chooses which loop pass to stop after.
            seeking: Leave the stopping pass for seek() to choose because
                playback is about to move to a new position.

        Returns:
            The first frame of a release tail that must be discarded when
            enabling Loop, or None if the queued audio can remain unchanged.

        Raises:
            Busy: wait is False and Loop off needs a new renderer while the
                archive lock is taken. Loop stays on.
        """
        with self._lock:
            if enabled == self.looping:
                return None

            self.looping = enabled
            renderer = self._rendering.renderer
            if not enabled:
                if self.loop is None and isinstance(renderer, SequenceRenderer) and renderer.player.loop is not None:
                    # Not timed yet, but the player saw the loop jump back.
                    found = renderer.player.loop
                    if found.end_time > found.start_time:
                        self.loop = (found.start_time, found.end_time)

                # Stop at the end of the pass heard now, or MAX_SECONDS from
                # now for an endless sound.
                last = self._last_frame
                self._last_frame = renderer.frame + renderer.system.frames_in(MAX_SECONDS)
                if self.loop is not None and not seeking:
                    position = self._read if heard is None else heard
                    passes = self._pass(position) + 1
                    try:
                        self._stop_after(passes, self._read, queued=True, wait=wait)
                    except Busy:
                        self.looping, self._last_frame = True, last
                        raise
                else:
                    self._passes = 0
                return None

            stopped = self._stopped_at
            if stopped is None:
                return None

            # Replace the release tail with another loop pass. Audio before
            # the stop is unchanged. Move back if already reading the tail and
            # let the player discard the queued portion.
            self._move(min(self._read, stopped))
            self._cut(stopped)
            self._over = True
            self._fade_dropped = True
            self._keys.drop(stopped)
            return stopped

    def _pull(self, ahead: bool = False) -> bool:
        """Render the next piece.

        Return False once the sound is over. Pass ahead=True when prefetching
        to pause at a pending stop without releasing the sound's notes.
        """
        if self._over:
            return False

        if not self._stop_when_due(ahead):
            return False

        piece = next(self._pieces, None)
        if piece is None:
            self._over = True
            return False

        made = len(piece) // CHANNELS

        # Skip audio already retained when a replacement renderer catches up.
        known = min(made, max(0, self._catch_up - self._made))
        self._made += made
        if known:
            self._audio += piece[known * CHANNELS :]
        else:
            self._audio += piece
        self._rendered += made - known
        self._keys.take(self._rendering, self._catch_up)

        return True

    def _skip(self, frame: int, cancelled: Callable[[], bool] | None = None) -> None:
        """Move reading to frame, rendering up to it if needed.

        A frame before the kept history starts the sound over.
        """
        if frame < self._base:
            self._start()
        while self._rendered < frame:
            if not self._pull():
                break

            if cancelled is not None and cancelled():
                raise Cancelled

        self._move(min(frame, self._rendered))

    def _move(self, frame: int) -> None:
        """Set the read position within the history.

        The held keys are replayed up to the new position.
        """
        if frame < self._read:
            self._keys.rewind()

        # Silence detection restarts from here.
        self._faded = 0
        self._read = frame
        self._keys.press_until(frame)

    def _cut(self, frame: int) -> None:
        """Truncate the history at frame."""
        del self._audio[(frame - self._base) * CHANNELS :]
        self._rendered = frame

    def _trim(self) -> None:
        """Drop played audio once the history exceeds KEEP_SECONDS.

        Seeks before the read position then re-render from the sound's start.
        """
        if self._rendered - self._base <= KEEP_SECONDS * self.sample_rate or self._read <= self._base:
            return

        del self._audio[: (self._read - self._base) * CHANNELS]
        self._base = self._read
        self._keys.trim()

    def _prefill_goal(self) -> int:
        """Return the target frame for background rendering.

        Use the known sound end, limited to the loop end while looping. With
        no known duration, target PREFILL_SECONDS past the read position.
        Limit the target to KEEP_SECONDS from the sound's start.

        After trimming audio or reaching the end, return the last rendered
        frame so no more audio is prefetched.
        """
        if self._base > 0 or self._over:
            return self._rendered

        if self.duration is None:
            end = self._read / self.sample_rate + PREFILL_SECONDS
        else:
            end = self.duration
            if self.looping and self.loop is not None:
                end = min(end, self.loop[1])
        end_frame = round(end * self.sample_rate)
        kept_frames = round(KEEP_SECONDS * self.sample_rate)

        return min(end_frame, kept_frames)


class LivePreview(Preview):
    """Render live game events without predicting future audio.

    Property changes affect later blocks. Only a short audio history is
    retained so device changes can replay audio that was queued but unheard.
    """

    def prefill(self, frames: int, seconds: float = PREFILL_WORK_SECONDS) -> bool:
        return False

    def _stop_when_due(self, ahead: bool = False) -> bool:
        frames = self._rendering.renderer.system.frames_in(0.01)
        self._rendering.piece_frames = max(1, frames)
        return True

    def seek(self, position: float, cancelled: Callable[[], bool]) -> float:
        # Device changes replay the short tail previously queued for output.
        frame = round(position * self.sample_rate)
        if not self._base <= frame <= self._rendered:
            raise UserError("Live events can't seek. Trigger the event again to restart it.")

        return super().seek(position, cancelled)

    def _trim(self) -> None:
        first = max(self._base, self._read - self.sample_rate)
        del self._audio[: (first - self._base) * CHANNELS]
        self._base = first
