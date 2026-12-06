import math
from array import array
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pysar_core.rendering import CHANNELS, Rendering, SequenceRenderer
from pysar_core.sounds.timing import Duration

from pysar.ui.playback.preview_keys import HeldKeys

# Conservative render speed as a multiple of real time. Use it to estimate
# whether rendering can catch up before playback reaches the stop. The slowest
# sound seen renders ~245x. CATCH_UP_SECONDS is the queued audio assumed.
CATCH_UP_SPEED = 50
CATCH_UP_SECONDS = 0.2

# Allow for the tick between a loop jump and the sequence's stop.
STOP_SLACK_SECONDS = 0.05

# Loop passes measured to get one pass's length. A DS wave loop can be shorter
# than a frame.
HELD_PASSES = 1000

# After Loop off stops a sound, release tails can run for seconds below
# audibility. Staying below this peak (about -66 dBFS) for FADED_SECONDS counts
# as ended. The player bar would sit at the end otherwise.
FADED_LEVEL = 16
FADED_SECONDS = 0.3

# Limit loop markers per block. Only loops too short to display reach this cap.
MAX_JUMPS = 64


class Busy(Exception):
    """Raised when creating a renderer would wait for the archive's lock."""


@dataclass(frozen=True, slots=True)
class _Held(Duration):
    """A Duration found by rendering a sound that ends holding looping notes.

    The duration runs from the sound's start through the first loop pass.
    Notes continue until the game stops the sound. This supplements timing
    for sounds whose held duration is found only by rendering.
    """

    holds: bool = True


def _sounds_on(renderer: SequenceRenderer) -> bool:
    """Return whether a sequence ended or only sustains looping notes.

    Held notes continue until the game stops the sound. Some sequences keep
    re-tying looping notes instead of ending, like Luigi's Mansion sound
    effects.
    """
    return renderer.player.ended or renderer.holding


class LoopStops:
    """Loop boundaries and stopping behavior shared by preview renderers.

    The methods share Preview's state. Preview sets the attributes below and
    provides the methods that raise NotImplementedError here. Hold the
    Preview's lock for every call.
    """

    loop: tuple[float, float] | None
    looping: bool
    sample_rate: int
    _passes: int
    _found: Duration | None
    _untimed: bool
    _timed: Duration | None
    _spare: Any
    _new_renderer: Callable[..., Any]
    _rendering: Rendering
    _piece_frames: int
    _last_frame: int
    _keys: HeldKeys
    _base: int
    _read: int
    _rendered: int
    _over: bool
    _stopped_at: int | None
    _capped: bool
    _fade_dropped: bool
    _faded: int

    def _time(self, duration: Duration) -> None:
        raise NotImplementedError

    def _start(self) -> None:
        raise NotImplementedError

    def _new_rendering(self, catch_up: int = 0) -> None:
        raise NotImplementedError

    def _skip(self, frame: int, cancelled: Callable[[], bool] | None = None) -> None:
        raise NotImplementedError

    def _move(self, frame: int) -> None:
        raise NotImplementedError

    def _cut(self, frame: int) -> None:
        raise NotImplementedError

    def _stop_when_due(self, ahead: bool = False) -> bool:
        """Stop after the configured loop pass when looping is disabled.

        Use the core renderer's release behavior, as render() with loops=0
        does. Decide the pass count during playback so Loop can still change.
        Return whether to render the next piece. When ahead is True, return
        False at the boundary without stopping the renderer. The user can
        still enable looping before playback reaches that boundary.
        """
        rendering = self._rendering
        renderer = rendering.renderer
        rendering.piece_frames = self._piece_frames
        if self._untimed and self._found is None:
            self._find_held()
        if self.looping or renderer.stopped:
            return True

        if renderer.frame >= self._last_frame:
            return self._stop(ahead, capped=True)

        if isinstance(renderer, SequenceRenderer) and not _sounds_on(renderer):
            # The sequence's own loop, once the player has seen it jump back.
            loop = renderer.player.loop
            if loop is not None and renderer.player.tick >= loop.end_tick + self._passes * loop.ticks:
                return self._stop(ahead)

            return True

        # Self-sustaining notes (waves, streams, notes a sequence holds) stop at
        # their loop end. Size pieces so one ends exactly there.
        end = renderer.loop_end(self._passes)
        last = self._last_frame if end is None else min(end, self._last_frame)
        if renderer.frame >= last:
            return self._stop(ahead, capped=end is None or end > self._last_frame)

        rendering.piece_frames = min(self._piece_frames, last - renderer.frame)
        return True

    def _stop(self, ahead: bool = False, *, capped: bool = False) -> bool:
        """Stop at the current render position, or just pause there when ahead.

        Returns whether rendering continues into the release tail.
        """
        if ahead:
            return False

        self._rendering.stop()
        self._stopped_at = self._rendered
        self._capped = capped
        self._faded = 0
        return True

    def _find_held(self) -> None:
        """Record a duration for an untimed sound holding looping notes.

        The duration reaches the end of the held notes' first loop pass.
        """
        renderer = self._rendering.renderer

        # pysar_core times waves and streams itself, loops included.
        if not isinstance(renderer, SequenceRenderer) or not _sounds_on(renderer):
            return

        first = renderer.loop_end(0)
        if first is None:
            return

        # Average over HELD_PASSES. One pass is under a frame for some DS waves.
        later = renderer.loop_end(HELD_PASSES)
        frames = 1
        if later is not None:
            frames = max((later - first) / HELD_PASSES, 1)
        rate = self.sample_rate

        # A loop from the note's start can round to just before 0, hence max().
        end = self._rendering.samples_at(first) / rate
        start = max(0.0, self._rendering.samples_at(first - frames) / rate)
        if end <= start:
            return

        self._found = _Held(end, (start, end))
        self._time(self._found)

    def _stop_after(self, passes: int, reading: int, *, queued: bool, wait: bool = True) -> None:
        """Schedule a stop at a loop boundary after the playback position.

        passes counts additional passes after the first loop end. reading is
        the read position in audio frames. The renderer stops when it reaches
        the selected boundary.

        With queued, audio queued up to reading plays as is. The stop moves to
        a later pass if needed. Audio rendered past the stop, like extra passes
        rendered while Loop was on, gets re-rendered. If rendering couldn't
        catch up in time, the sound plays one more pass instead.

        Raises:
            Busy: wait is False and re-rendering needs a new renderer while the
                archive lock is taken.
        """
        if queued:
            while self._wrap(passes) < reading:
                passes += 1
        self._passes = passes
        if self._fits(passes):
            return

        stop = self._wrap(passes)

        # Leave room before the stop because sequences stop on tick boundaries.
        keep = max(0, stop - round(STOP_SLACK_SECONDS * self.sample_rate))

        # Re-rendering up to the stop has to finish before playback gets there.
        # If it might not, play one more pass when that's rendered already. It
        # sounds the same.
        if queued and (
            self._base > 0
            or keep < reading
            or stop / CATCH_UP_SPEED > stop - reading + self.sample_rate * CATCH_UP_SECONDS
        ):
            if self._fits(passes + 1) or self._base > 0:
                self._passes = passes + 1
                return

        if not wait and self._spare is None:
            spare = self._new_renderer(wait=False, timed=self._timed)
            if spare is None:
                raise Busy

            self._spare = spare
        if self._base > 0:
            # The history no longer reaches the sound's start. Start over.
            self._start()
            return

        self._render_anew(keep)

    def _fits(self, passes: int) -> bool:
        """Return whether cached audio can stop at the requested loop pass."""
        stop = self._wrap(passes)
        slack = round(STOP_SLACK_SECONDS * self.sample_rate)
        if self._stopped_at is None:
            return self._rendered <= stop + slack

        return abs(self._stopped_at - stop) <= slack and not self._fade_dropped

    def _render_anew(self, keep: int) -> None:
        """Switch to a new rendering that takes over from frame keep.

        Keep audio before keep and discard the replacement's matching frames.
        Rendering catches up during prefill() or subsequent reads.
        """
        keep = min(keep, self._rendered)
        if self._read > keep:
            self._move(keep)
        self._cut(keep)
        self._keys.drop(keep)
        self._over = False
        self._stopped_at = None
        self._capped = False
        self._fade_dropped = False
        self._faded = 0
        last = self._last_frame
        self._new_rendering(catch_up=keep)

        # Preserve the cap: both renderings count from the sound's start.
        self._last_frame = last

    def _fade(self, samples: "array[int]") -> None:
        """End a stopped sound once its tail is inaudible for FADED_SECONDS."""
        loudest = max(max(samples), -min(samples))
        if loudest < FADED_LEVEL:
            self._faded += len(samples) // CHANNELS
        else:
            self._faded = 0

        if self._faded >= FADED_SECONDS * self.sample_rate:
            self._over = True
            self._cut(self._read)
            self._keys.drop(self._read)

    def _restart(self) -> None:
        """Start a new rendering after the sound ended.

        A sound with a loop resumes after its stop. One without a loop starts
        over.
        """
        stopped = self._stopped_at
        resume = 0
        if stopped is not None and self.loop is not None:
            # The equivalent point in the second loop pass is quicker to reach.
            passes = self._pass(stopped)
            resume = stopped
            if passes > 0:
                resume -= self._wrap(passes) - self._wrap(0)
        self._start()
        self._skip(resume)

    def _wrap(self, passes: int) -> int:
        """Return the loop-end frame after passes additional loop passes."""
        assert self.loop is not None
        start, end = self.loop
        seconds = end + passes * (end - start)
        return math.ceil(seconds * self.sample_rate - 1e-6)

    def _pass(self, frame: int) -> int:
        """Return the index of the last loop jump at or before frame.

        Return -1 before the first jump, 0 from that jump to the next, and so on.
        """
        assert self.loop is not None
        start, end = self.loop
        elapsed = frame / self.sample_rate - end
        passes = max(-1, math.floor(elapsed / (end - start)))
        if self._wrap(passes + 1) <= frame:
            passes += 1
        elif passes >= 0 and self._wrap(passes) > frame:
            passes -= 1

        return passes

    def _position(self, frame: int) -> float:
        """Return a frame's position in the sound in seconds.

        Loop passes map onto the loop region. With Loop off, audio after the
        last pass (the release tail) maps past the loop end.
        """
        if self.loop is None:
            return frame / self.sample_rate

        start, end = self.loop
        passes = self._pass(frame)
        if passes < 0:
            return frame / self.sample_rate

        if not self.looping and passes >= self._passes:
            return end + (frame - self._wrap(self._passes)) / self.sample_rate

        return start + (frame - self._wrap(passes)) / self.sample_rate

    def _add_spans(self, spans: list[tuple[int, float]], offset: int, first: int, count: int) -> None:
        """Append position markers for count frames starting at first.

        Each marker is (block frame offset, sound position in seconds).
        offset places the first frame within the output block.
        """
        rate = self.sample_rate
        for frame in [first, *self._jumps(first, first + count)]:
            position = self._position(frame)
            at = offset + frame - first
            if spans:
                # Skip spans that just continue the previous one.
                last_at, last = spans[-1]
                if abs(last + (at - last_at) / rate - position) < 0.5 / rate:
                    continue

            spans.append((at, position))

    def _jumps(self, first: int, end: int) -> list[int]:
        """Return loop jump frames strictly between first and end.

        Limit the result to MAX_JUMPS markers.
        """
        if self.loop is None:
            return []

        jumps = []
        passes = max(0, self._pass(first))
        while len(jumps) < MAX_JUMPS and (self.looping or passes < self._passes):
            frame = self._wrap(passes)
            if frame >= end:
                break

            if frame > first:
                jumps.append(frame)
            passes += 1

        return jumps
