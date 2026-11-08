"""Render a sound incrementally for the player in previews.py.

A Preview renders a little ahead of what's heard and keeps what it rendered. Seeking
back is instant. With Loop off it stops the sound the way the game does. Each Block
carries the position in the sound and the keys held, for the player bar and keyboard.
Converter resamples blocks to the output device's rate, and previews.py's feeder queues
them on the Output. LivePreview is the variant for live game events.

A Preview isn't shared between threads except through its own lock. The feeder is its
only regular caller.
"""

import math
import threading
import time
import weakref
from array import array
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pysar_core.codec.resampling import StreamResampler
from pysar_core.rendering import CHANNELS, Renderer, Rendering, SequenceRenderer
from pysar_core.rendering.audio import DEFAULT_MAX_SECONDS, PIECE_FRAMES
from pysar_core.sounds.timing import Duration

from pysar.ui.common import UserError

# Loop off cuts a sound that never ends by itself after this, like pysar_core's render().
MAX_SECONDS = DEFAULT_MAX_SECONDS
# Conservative render speed as a multiple of real time. _stop_after() uses it to decide
# whether _render_anew() catches up before playback reaches the stop. The slowest sound seen
# renders ~245x. CATCH_UP_SECONDS is the queued audio assumed meanwhile.
CATCH_UP_SPEED = 50
CATCH_UP_SECONDS = 0.2
# Tolerance for a stop near a loop end. A sequence stops at the tick after its loop jumps back.
STOP_SLACK_SECONDS = 0.05
# Loop passes measured to get one pass's length (_find_held()). A DS wave loop can be shorter than a frame.
HELD_PASSES = 1000
# Piece size cap for waves and streams. pysar_core's 256-frame pieces are 0.77 s on the
# Wii, and rendering that far past the loop end made Loop off play one extra pass.
PIECE_SECONDS = 0.04
# After Loop off stops a sound, release tails can run for seconds below audibility.
# Staying below this peak (about -66 dBFS) for FADED_SECONDS counts as ended. The player
# bar would sit at the end otherwise.
FADED_LEVEL = 16
FADED_SECONDS = 0.3
# Rendered history kept for instant seeks back. Minutes of 16-bit stereo is a few dozen MB.
KEEP_SECONDS = 300
# Prefill target past the read position while the length is unknown, and how much one
# prefill() call may render.
PREFILL_SECONDS = 60
PREFILL_STEP_SECONDS = 3.0
PREFILL_PAUSE_SECONDS = 0.001
# Time budget per prefill() call before the feeder tends the device again. A renderer
# that simulates ahead is slow (~0.2 s per 2 s of audio). One 3 s chunk ran the device
# dry for 400 ms.
PREFILL_WORK_SECONDS = 0.004
# retime() only switches renderers within this far into the sound. Past that, re-rendering costs too much.
RETIME_SECONDS = 30.0
# Cap on loop jumps recorded per block. Only loops of a few ms hit it, too short to show anyway.
MAX_JUMPS = 64
KEYS = 128


@dataclass(eq=False, slots=True)
class Block:
    """A chunk of a sound's audio with its position and held keys."""

    # 16-bit stereo in native byte order, as sounddevice takes it.
    samples: bytes
    frames: int
    sample_rate: int
    # (block frame, position in seconds) at the start and at each loop jump.
    spans: list[tuple[int, float]]
    # (block frame, all keys, keys by track) wherever the held keys change.
    notes: list[tuple[int, str, list[dict[str, Any]]]]
    # The Preview.rendering these frames come from, and the frame they start at there.
    rendering: int
    first: int
    ended: bool
    # Length found by rendering a sound pysar_core can't time, on its last block.
    length: float | None
    # Rendering frames per block frame. Not 1.0 after Converter resampled the block.
    step: float = 1.0

    def rendering_frame(self, frame: int) -> int:
        """Map a block frame to a frame of the rendering."""
        return self.first + round(frame * self.step)

    def position(self, frame: int) -> float:
        at, seconds = self.spans[0]
        for span in self.spans:
            if span[0] > frame:
                break
            at, seconds = span
        return seconds + (frame - at) / self.sample_rate

    def keys(self, frame: int) -> tuple[str, list[dict[str, Any]]]:
        keys: tuple[str, list[dict[str, Any]]] = ("", [])
        for at, every, tracks in self.notes:
            if at > frame:
                break
            keys = every, tracks
        return keys


class Cancelled(Exception):
    """The page sent another request meanwhile."""


class Busy(Exception):
    """A new renderer is needed but another thread holds the archive's lock."""


@dataclass(frozen=True, slots=True)
class _Held(Duration):
    """A Duration found by rendering a sound that ends holding looping notes.

    The game plays such notes until it stops the sound. The length is one pass through
    their loop (Preview.found). pysar_core's own Duration may set holds too.
    """

    holds: bool = True


def _sounds_on(renderer: SequenceRenderer) -> bool:
    """Whether a sequence has ended except for notes that sound until the game stops it.

    Covers sequences that ended and ones that only keep re-tying looping notes, like
    some Luigi's Mansion sound effects (renderer.holding).
    """
    return renderer.player.ended or renderer.holding


class Preview:
    """A sound rendered as it plays.

    Frames count per-channel samples from the start of the current rendering. Every
    rendering starts at the sound's start, and a restart begins a new rendering.
    """

    def __init__(self, new_renderer: Callable[..., Renderer | None], duration: Duration | None,
                 *, sequence: bool, looping: bool) -> None:
        self.sequence = sequence
        self.looping = looping
        # Set once the sound is timed.
        self.duration: float | None = None
        self.loop: tuple[float, float] | None = None
        # pysar_core's timing, passed to new renderers so they skip simulating ahead.
        self._timed: Duration | None = duration
        if duration is not None:
            self._time(duration)
        # With Loop off, loop passes left before the stop (_stop_when_due()).
        self._passes = 0
        # Length found by rendering, for sounds pysar_core can't time (found).
        self._found: Duration | None = None
        self._untimed = duration is not None and duration.seconds is None
        # Counter identifying the current rendering in Blocks.
        self.rendering = 0
        self._new_renderer = new_renderer
        # Renderer built ahead for the next restart (_spare_up()). Building one needs the
        # archive lock, and a save or paste holds it for seconds. A restart that waited for
        # it played silence meanwhile.
        self._spare: Renderer | None = None
        self._spare_failed = False
        # _ahead: the renderer has Duration.ahead and doesn't simulate ahead. retiming: switch
        # to such a renderer once possible (retime()).
        self._ahead = False
        self.retiming = False
        self._lock = threading.Lock()
        self._start()

    def _time(self, duration: Duration) -> None:
        self.duration = duration.seconds
        loop = duration.loop
        self.loop = loop if loop is not None and loop[1] > loop[0] else None

    def _new_rendering(self, catch_up: int = 0) -> None:
        """Begin a new rendering from the sound's start.

        Args:
            catch_up: Frames already rendered. This rendering renders them again without
                keeping them (_render_anew()).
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
        # Rendering's generator keeps its owner and native mixer alive until closed.
        self._release_rendering = weakref.finalize(self, self._rendering.close)
        self._pieces = iter(self._rendering)
        # Loop off cap for sounds that never end by themselves.
        self._last_frame = renderer.system.frames_in(MAX_SECONDS)
        self._piece_frames = max(1, min(PIECE_FRAMES, renderer.system.frames_in(PIECE_SECONDS)))
        # Frames this rendering produced, and how many of those duplicate kept audio.
        self._made = 0
        self._catch_up = catch_up

    def _start(self) -> None:
        """Start over with a fresh rendering and empty history."""
        self.rendering += 1
        self._new_rendering()
        # Interleaved stereo history from frame _base. It includes played audio for instant
        # seeks back. _trim() drops played audio past KEEP_SECONDS.
        self._audio = array("h")
        self._base = 0
        self._rendered = 0
        self._read = 0
        self._over = False
        # Frame of the Loop off stop, None before it. _faded: consecutive inaudible frames since.
        self._stopped_at: int | None = None
        self._faded = 0
        # _capped: stopped at MAX_SECONDS, not at its own end. _fade_dropped: Loop on dropped
        # the release tail after the stop.
        self._capped = False
        self._fade_dropped = False
        # Key changes from _base on as (frame, track, key, down). Changes before the read
        # position stay so a seek knows what's held. _next_change: first one not yet passed.
        self._changes: list[tuple[int, int, int, bool]] = []
        self._next_change = 0
        # Note counts by (track, key) at the read position and at _base.
        self._held: dict[tuple[int, int], int] = {}
        self._held_at_base: dict[tuple[int, int], int] = {}

    def seek(self, position: float, cancelled: Callable[[], bool]) -> float:
        """Move reading to position seconds and return the position reached.

        Instant where audio is rendered already, otherwise renders up to there. Positions
        are in the loop's first pass. With Loop off the sound then plays to the end of that
        pass (_stop_after()).

        Raises:
            Cancelled: cancelled() returned True while rendering up to the position.
        """
        with self._lock:
            frame = round(position * self.sample_rate)
            if not self.looping and self.loop is not None:
                self._stop_after(0 if frame <= self._wrap(0) else self._pass(frame - 1) + 1, frame, queued=False)
            self._skip(frame, cancelled)
            return self._position(self._read)

    def prefill(self, frames: int, seconds: float = PREFILL_WORK_SECONDS) -> bool:
        """Render up to frames more towards the end (or loop end) within a time budget.

        Returns whether there's more to prefill. With Loop off it pauses where the sound
        is due to stop rather than stopping it (_stop_when_due()). Turning Loop on before
        playback gets there then just continues the loop.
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

        Only for a timed sound without a loop while Loop is on. It restarts at its end
        (read()). Skipped if the archive lock is taken, and tried again next prefill. Sounds
        with a loop don't get a spare: they loop within their rendering, and a spare stream
        renderer would hold tens of MB of decoded audio.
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
        """Switch to a renderer with the sound's timing (Duration.ahead), if still worth it.

        The new renderer re-renders from the start without keeping the duplicate audio
        (_render_anew()) and takes over from the current position. Gives up for good after
        a stop, a trim or past RETIME_SECONDS. Returns False if the archive lock is taken.
        The feeder retries then.
        """
        with self._lock:
            if not self.retiming:
                return True
            timed = self._timed
            if (timed is None or self._stopped_at is not None or self._over or self._capped or self._base > 0
                    or self._made < self._catch_up or self._rendered > RETIME_SECONDS * self.sample_rate):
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
        """Length found by rendering for a sound pysar_core can't time, None until found.

        One pass through the loop of the notes held at the end, like a sequence ending in a
        length-0 note on a looping wave.
        """
        return self._found

    @property
    def kept_bytes(self) -> int:
        """Bytes of rendered audio held."""
        return len(self._audio) * self._audio.itemsize

    def read(self, frames: int) -> Block:
        """Return the next block of up to frames frames.

        A restart always begins a new block. A block's frames all come from one rendering.
        """
        with self._lock:
            if self.looping and self._read >= self._rendered and not self._pull():
                self._restart()
            rendering, first = self.rendering, self._read
            samples = array("h")
            spans: list[tuple[int, float]] = []
            notes = [self._marker(0)] if self.sequence else []
            while len(samples) < frames * CHANNELS:
                if self._read >= self._rendered and not self._pull():
                    break
                offset = len(samples) // CHANNELS
                count = min(frames - offset, self._rendered - self._read)
                self._add_spans(spans, offset, self._read, count)
                if self.sequence:
                    self._add_notes(notes, offset, self._read, count)
                start = (self._read - self._base) * CHANNELS
                samples += self._audio[start:start + count * CHANNELS]
                self._read += count
            stopped = self._stopped_at
            if stopped is not None and not self.looping and samples and self._read > stopped:
                # Only check audio after the stop for silence. A track resting before the stop
                # isn't over, and treating it as ended restarted soloed tracks from the start.
                self._fade(samples[max(0, stopped - first) * CHANNELS:])
            self._trim()
            # A looping sound restarts in the next block unless this one is empty.
            ended = self._over and self._read >= self._rendered and (not self.looping or not samples)
            # The found length, unless MAX_SECONDS cut it off.
            length = self._position(self._read) if ended and self.duration is None and not self._capped else None
            if not spans:
                # Empty, but Converter may still flush its tail. That plays at the end position.
                spans.append((0, self._position(self._read)))
            return Block(samples.tobytes(), len(samples) // CHANNELS, self.sample_rate, spans, notes,
                          rendering, first, ended, length)

    def set_loop(self, enabled: bool, heard: int | None, *, seeking: bool = False, wait: bool = True) -> int | None:
        """Turn Loop on or off while the sound plays.

        Args:
            heard: The rendering frame heard now, if it's this rendering. It decides which
                loop pass Loop off stops after.
            seeking: The sound is about to play from elsewhere, and seek() decides the pass.

        Returns:
            When Loop on undoes a stop, the frame from which queued audio isn't the loop.
            The player cuts its queue there. Otherwise None.

        Raises:
            Busy: wait is False and Loop off needs a new renderer while the archive lock is
                taken. Loop stays on.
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
                    self.loop = (found.start_time, found.end_time) if found.end_time > found.start_time else None
                # Stop at the end of the pass heard now, or MAX_SECONDS from now for an endless sound.
                last, self._last_frame = self._last_frame, renderer.frame + renderer.system.frames_in(MAX_SECONDS)
                if self.loop is not None and not seeking:
                    passes = self._pass(self._read if heard is None else heard) + 1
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
            # Audio after the stop (the release tail) isn't the loop. Up to the stop it's the
            # same. Cut there and let read() restart into the loop. If reading is already in
            # the tail, move it back. The player drops the queued tail.
            self._move(min(self._read, stopped))
            self._cut(stopped)
            self._over = True
            self._fade_dropped = True
            self._drop_changes(stopped)
            return stopped

    def _pull(self, ahead: bool = False) -> bool:
        """Render the next piece. Returns False once over, or with ahead at a pending stop."""
        if self._over:
            return False
        if not self._stop_when_due(ahead):
            return False
        piece = next(self._pieces, None)
        if piece is None:
            self._over = True
            return False
        made = len(piece) // CHANNELS
        # Skip what a new rendering duplicates (_render_anew()).
        known = min(made, max(0, self._catch_up - self._made))
        self._made += made
        self._audio += piece[known * CHANNELS:] if known else piece
        self._rendered += made - known
        self._take_keys()
        return True

    def _stop_when_due(self, ahead: bool = False) -> bool:
        """With Loop off, stop the sound like the game does once it's through its loop.

        Same as pysar_core's render() with loops=0, but the pass count is decided while
        playing so Loop can change. Returns whether to render the next piece. With ahead
        it returns False at the stop instead of stopping. Loop can then still change.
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
        # Self-sustaining notes (waves, streams, notes a sequence holds) stop at their loop
        # end. Size pieces so one ends exactly there.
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
        """Set found for an untimed sound that ends holding looping notes: one loop pass."""
        renderer = self._rendering.renderer
        # pysar_core times waves and streams itself, loops included.
        if not isinstance(renderer, SequenceRenderer) or not _sounds_on(renderer):
            return
        first = renderer.loop_end(0)
        if first is None:
            return
        # Average over HELD_PASSES. One pass is under a frame for some DS waves.
        later = renderer.loop_end(HELD_PASSES)
        frames = max((later - first) / HELD_PASSES if later is not None else 0, 1)
        rate = self.sample_rate
        # A loop from the note's start can round to just before 0, hence max().
        end, start = self._rendering.samples_at(first) / rate, max(0.0, self._rendering.samples_at(first - frames) / rate)
        if end <= start:
            return
        self._found = _Held(end, (start, end))
        self._time(self._found)

    def _stop_after(self, passes: int, reading: int, *, queued: bool, wait: bool = True) -> None:
        """With Loop off, stop after passes more loop passes from reading (_stop_when_due()).

        With queued, audio queued up to reading plays as is. The stop moves to a later pass
        if needed. Audio rendered past the stop, like extra passes rendered while Loop
        was on, gets re-rendered (_render_anew()). If that couldn't catch up in time, the
        sound plays one more pass instead.

        Raises:
            Busy: wait is False and re-rendering needs a new renderer while the archive
                lock is taken. Nothing changes then.
        """
        if queued:
            while self._wrap(passes) < reading:
                passes += 1
        self._passes = passes
        if self._fits(passes):
            return
        stop = self._wrap(passes)
        # Keep audio up to a little before the stop. A sequence stops on a tick boundary.
        keep = max(0, stop - round(STOP_SLACK_SECONDS * self.sample_rate))
        # Re-rendering up to the stop has to finish before playback gets there. If it might
        # not, play one more pass when that's rendered already. It sounds the same.
        if queued and (self._base > 0 or keep < reading
                       or stop / CATCH_UP_SPEED > stop - reading + self.sample_rate * CATCH_UP_SECONDS):
            if self._fits(passes + 1) or self._base > 0:
                self._passes = passes + 1
                return
        if not wait and self._spare is None:
            spare = self._new_renderer(wait=False, timed=self._timed)
            if spare is None:
                raise Busy
            # _new_rendering() picks it up.
            self._spare = spare
        if self._base > 0:
            # The history no longer reaches the sound's start. Start over.
            self._start()
            return
        self._render_anew(keep)

    def _fits(self, passes: int) -> bool:
        """Whether the rendered audio already matches a stop after passes loop passes."""
        stop = self._wrap(passes)
        slack = round(STOP_SLACK_SECONDS * self.sample_rate)
        if self._stopped_at is None:
            return self._rendered <= stop + slack
        return abs(self._stopped_at - stop) <= slack and not self._fade_dropped

    def _render_anew(self, keep: int) -> None:
        """Switch to a new rendering that takes over from frame keep.

        Audio before keep stays. The new rendering re-renders up to keep without keeping
        it, during prefill() or when reading gets there.
        """
        keep = min(keep, self._rendered)
        if self._read > keep:
            self._move(keep)
        self._cut(keep)
        self._drop_changes(keep)
        self._over = False
        self._stopped_at = None
        self._capped = False
        self._fade_dropped = False
        self._faded = 0
        last = self._last_frame
        self._new_rendering(catch_up=keep)
        # Both renderings count frames from the sound's start. The cap carries over.
        self._last_frame = last

    def _fade(self, samples: "array[int]") -> None:
        """End a stopped sound once its tail stayed inaudible for FADED_SECONDS."""
        loudest = max(max(samples), -min(samples))
        self._faded = self._faded + len(samples) // CHANNELS if loudest < FADED_LEVEL else 0
        if self._faded >= FADED_SECONDS * self.sample_rate:
            self._over = True
            self._cut(self._read)
            self._drop_changes(self._read)

    def _restart(self) -> None:
        """Start a new rendering: resume a looping sound after its stop, or restart one without a loop."""
        stopped = self._stopped_at
        resume = 0
        if stopped is not None and self.loop is not None:
            # Resume at the same spot in the loop's second pass. It's quicker to reach.
            passes = self._pass(stopped)
            resume = stopped - (self._wrap(passes) - self._wrap(0)) if passes > 0 else stopped
        self._start()
        self._skip(resume)

    def _skip(self, frame: int, cancelled: Callable[[], bool] | None = None) -> None:
        """Move reading to frame, rendering up to it if needed. Restarts for a trimmed frame."""
        if frame < self._base:
            self._start()
        while self._rendered < frame:
            if not self._pull():
                break
            if cancelled is not None and cancelled():
                raise Cancelled
        self._move(min(frame, self._rendered))

    def _move(self, frame: int) -> None:
        """Set the read position within the history and replay key state up to it."""
        if frame < self._read:
            self._held = dict(self._held_at_base)
            self._next_change = 0
        # Silence detection restarts from here.
        self._faded = 0
        self._read = frame
        self._press_until(frame)

    def _cut(self, frame: int) -> None:
        """Truncate the history at frame."""
        del self._audio[(frame - self._base) * CHANNELS:]
        self._rendered = frame

    def _drop_changes(self, frame: int) -> None:
        """Drop key changes from frame on."""
        while self._changes and self._changes[-1][0] >= frame:
            self._changes.pop()
        self._next_change = min(self._next_change, len(self._changes))

    def _trim(self) -> None:
        """Drop played audio once the history exceeds KEEP_SECONDS.

        Seeks before the read position then re-render from the sound's start.
        """
        if self._rendered - self._base <= KEEP_SECONDS * self.sample_rate or self._read <= self._base:
            return
        del self._audio[:(self._read - self._base) * CHANNELS]
        self._base = self._read
        self._held_at_base = dict(self._held)
        del self._changes[:self._next_change]
        self._next_change = 0

    def _prefill_goal(self) -> int:
        """Return the frame prefill() renders up to.

        That's the sound's end, or its loop end while looping, else PREFILL_SECONDS past the
        read position. Capped at KEEP_SECONDS.
        """
        if self._base > 0 or self._over:
            return self._rendered
        if self.duration is None:
            end = self._read / self.sample_rate + PREFILL_SECONDS
        else:
            end = self.duration
            if self.looping and self.loop is not None:
                end = min(end, self.loop[1])
        return min(round(end * self.sample_rate), round(KEEP_SECONDS * self.sample_rate))

    def _wrap(self, passes: int) -> int:
        """Return the frame where the loop jumps back after passes more passes."""
        assert self.loop is not None
        start, end = self.loop
        return math.ceil((end + passes * (end - start)) * self.sample_rate - 1e-6)

    def _pass(self, frame: int) -> int:
        """Return the loop jumps before frame, minus one.

        -1 before the first loop end, 0 in the second pass, and so on.
        """
        assert self.loop is not None
        start, end = self.loop
        passes = max(-1, math.floor((frame / self.sample_rate - end) / (end - start)))
        if self._wrap(passes + 1) <= frame:
            passes += 1
        elif passes >= 0 and self._wrap(passes) > frame:
            passes -= 1
        return passes

    def _position(self, frame: int) -> float:
        """Return a frame's position in the sound in seconds.

        Loop passes map onto the loop region. With Loop off, audio after the last pass
        (the release tail) maps past the loop end.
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
        """Append position spans for count frames from first, placed at offset in the block."""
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
        """Return the loop jump frames in (first, end)."""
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

    def _take_keys(self) -> None:
        """Collect key changes from the piece just rendered."""
        renderer = self._rendering.renderer
        if not isinstance(renderer, SequenceRenderer) or not renderer.key_changes:
            return
        for change in renderer.key_changes:
            at = self._rendering.samples_at(change.frame)
            # Changes in re-rendered audio are known already (_render_anew()).
            if at >= self._catch_up:
                self._changes.append((at, change.track, change.key, change.down))
        renderer.key_changes.clear()

    def _press_until(self, frame: int) -> None:
        """Apply key changes up to frame."""
        while self._next_change < len(self._changes) and self._changes[self._next_change][0] <= frame:
            _, track, key, down = self._changes[self._next_change]
            self._next_change += 1
            count = self._held.get((track, key), 0) + (1 if down else -1)
            if count > 0:
                self._held[track, key] = count
            else:
                self._held.pop((track, key), None)

    def _add_notes(self, notes: list[tuple[int, str, list[dict[str, Any]]]], offset: int, first: int, count: int) -> None:
        """Append key markers for count frames from first, placed at offset in the block."""
        while self._next_change < len(self._changes) and self._changes[self._next_change][0] < first + count:
            at = self._changes[self._next_change][0]
            self._press_until(at)
            marker = self._marker(offset + max(0, at - first))
            if notes and notes[-1][0] == marker[0]:
                notes[-1] = marker
            elif not notes or notes[-1][2] != marker[2]:
                notes.append(marker)

    def _marker(self, offset: int) -> tuple[int, str, list[dict[str, Any]]]:
        """Return (offset, all keys, PreviewNoteTrack list) for the keys held now."""
        by_track: dict[int, int] = {}
        for track, key in self._held:
            if 0 <= key < KEYS:
                by_track[track] = by_track.get(track, 0) | 1 << key
        every = 0
        for keys in by_track.values():
            every |= keys
        tracks = [{"track": track, "keys": _keys(keys)} for track, keys in sorted(by_track.items())]
        return offset, _keys(every), tracks


class LivePreview(Preview):
    """A Preview for live game events. It only renders the next blocks, since future game input is unknown."""

    def prefill(self, frames: int, seconds: float = PREFILL_WORK_SECONDS) -> bool:
        return False

    def _stop_when_due(self, ahead: bool = False) -> bool:
        self._rendering.piece_frames = max(1, self._rendering.renderer.system.frames_in(0.01))
        return True

    def seek(self, position: float, cancelled: Callable[[], bool]) -> float:
        # Only used when moving devices, to replay the short tail that was queued.
        frame = round(position * self.sample_rate)
        if not self._base <= frame <= self._rendered:
            raise UserError("Live events can't seek. Trigger the event again to restart it.")
        return super().seek(position, cancelled)

    def _trim(self) -> None:
        first = max(self._base, self._read - self.sample_rate)
        del self._audio[:(first - self._base) * CHANNELS]
        self._base = first


class Converter:
    """Resample blocks from the console's rate to the device's.

    Resampling the final stereo mix is cheap. Rendering every voice at the device rate
    instead (SoundSystem.best_at()) was too slow for big sequences, close to real time.
    Letting CoreAudio convert runs away (see Output.open()).
    """

    def __init__(self, from_rate: float, to_rate: int) -> None:
        self.from_rate, self.to_rate = from_rate, to_rate
        self._step = from_rate / to_rate
        self._resampler = None if round(from_rate) == to_rate else StreamResampler(from_rate, to_rate, CHANNELS)

    def reset(self) -> None:
        """Reset resampler state for a discontinuity, like after a seek."""
        if self._resampler is not None:
            self._resampler.reset()

    def convert(self, block: Block) -> Block:
        if self._resampler is None:
            return block
        samples = self._resampler.process(block.samples)
        if block.ended:
            samples += self._resampler.flush()
        scale = 1 / self._step
        return Block(samples, len(samples) // (CHANNELS * 2), self.to_rate,
                      [(round(at * scale), seconds) for at, seconds in block.spans],
                      [(round(at * scale), every, tracks) for at, every, tracks in block.notes],
                      block.rendering, block.first, block.ended, block.length, self._step)


def _keys(keys: int) -> str:
    """Encode a key mask as the page expects: 128 bits little-endian in hex, "" for none."""
    return keys.to_bytes(KEYS // 8, "little").hex() if keys else ""
