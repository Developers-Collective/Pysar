import gc
import threading
import time
from collections import deque
from collections.abc import Callable, Hashable
from typing import Any, Protocol

import numpy

# One frame is two 16-bit samples, left and right.
FRAME_BYTES = 4

# Oldest-generation threshold while audio plays (Python's default is 10). It's
# a safety valve that normal playing and editing never reach.
POSTPONED_COLLECTIONS = 1000


class Block(Protocol):
    """Audio to play: 16-bit stereo samples in native byte order."""

    samples: bytes
    frames: int


class BlockQueue:
    """A queue of audio blocks with additional voices mixed during playback.

    Blocks form a continuous frame timeline. The audio callback advances the
    cursor as it sends frames to the device. Submitted blocks remain in the
    queue until their audio reaches the speakers, so the reported playback
    position accounts for device latency.
    """

    # Most recent audible time, from time.monotonic(). Output initializes it
    # and permits full GC collections after QUIET_SECONDS of silence.
    _heard_at: float

    def __init__(self) -> None:
        # Output opens and closes the stream. The queue only asks whether one
        # is open and at which rate.
        self._stream: Any = None
        self.rate: int | None = None

        # Guard the queue and voices. Keep holds short for the audio callback.
        self._lock = threading.Lock()

        # (start frame, block), oldest first.
        self._blocks: deque[tuple[int, Block]] = deque()
        self._end = 0
        self._cursor = 0

        # Per callback: audible start time, first frame and frame count.
        self._heard: deque[tuple[float, int, int]] = deque(maxlen=256)
        self._paused = False

        self._complete = False
        self._voices: dict[Hashable, _Voice] = {}

        # When the callback first handed out frames of what replace() queued.
        self.started_at: float | None = None

    def replace(self, blocks: list[Block], *, complete: bool, paused: bool) -> None:
        """Replace queued audio and set its completion and pause state.

        Set complete when no more blocks will follow. Unless paused, the new
        blocks start at the next callback. Already submitted audio plays out.
        """
        with self._lock:
            self._blocks.clear()
            self._heard.clear()
            self._end = self._cursor
            for block in blocks:
                self._add(block)
            self._complete = complete
            self._paused = paused
            self.started_at = None
        if not paused and self._stream is not None:
            # Postpone GC now rather than at the feeder's next tick().
            self._heard_at = time.monotonic()
            COLLECTIONS.postpone(self)

    def starting(self) -> None:
        """Postpone full GC collections while preparing a sound to play."""
        self._heard_at = time.monotonic()
        COLLECTIONS.postpone(self)

    def add(self, block: Block, *, complete: bool) -> None:
        with self._lock:
            self._add(block)
            self._complete = complete

    def _add(self, block: Block) -> None:
        if block.frames:
            self._blocks.append((self._end, block))
            self._end += block.frames

    def stop(self) -> None:
        """Drop the queue.

        Audio already handed to the device still plays out.
        """
        with self._lock:
            self._blocks.clear()
            self._heard.clear()
            self._end = self._cursor
            self._complete = False

    def set_paused(self, paused: bool) -> None:
        # Audio already handed to the device plays out and heard() follows it.
        with self._lock:
            self._paused = paused
        if not paused and self._stream is not None:
            self._heard_at = time.monotonic()
            COLLECTIONS.postpone(self)

    def cut(self, keep: Callable[[Block], int | None]) -> None:
        """Truncate the queue at the point keep() picks.

        keep(block) receives each original block and returns a frame offset in
        it, or None to try the next block. The first offset found ends the
        queue, but frames already submitted to the device cannot be removed.
        If every call returns None, leave the queue unchanged. The callback
        runs with the queue's lock held.
        """
        with self._lock:
            at = None
            for start, block in self._blocks:
                frames = keep(_whole(block))
                if frames is not None:
                    at = start + frames
                    break

            if at is None:
                return

            at = max(at, self._cursor)
            while self._blocks and self._blocks[-1][0] >= at:
                self._blocks.pop()
            if self._blocks:
                start, block = self._blocks[-1]
                if start + block.frames > at:
                    kept = _Part(_whole(block), at - start)
                    self._blocks[-1] = (start, kept)
            self._end = min(self._end, at)
            self._complete = False

    def queued(self) -> int:
        """Return how many queued frames weren't handed to the device yet."""
        with self._lock:
            return self._end - self._cursor

    def heard(self) -> tuple[Block, int] | None:
        """Return the audible block and its frame offset, or None if empty.

        Return the original block even if cut() shortened it. Once everything
        is heard, return the end of the last retained block. Discard earlier
        blocks as they finish playing.
        """
        with self._lock:
            frame = self._heard_frame(time.monotonic())
            blocks = self._blocks
            while len(blocks) > 1 and blocks[0][0] + blocks[0][1].frames <= frame:
                blocks.popleft()
            for start, block in blocks:
                if frame < start + block.frames:
                    return _whole(block), max(0, frame - start)

            if blocks:
                block = blocks[-1][1]
                return _whole(block), block.frames

            return None

    def finished(self) -> bool:
        """Return whether the sound's last block is queued and all heard."""
        with self._lock:
            if not self._complete or self._cursor < self._end:
                return False

            return self._heard_frame(time.monotonic()) >= self._end

    def audible(self) -> bool:
        """Return whether the open stream has active playback.

        Count unpaused blocks that have not been heard and any mixed voices.
        A voice waiting for more samples still counts as active.
        """
        with self._lock:
            if self._stream is None:
                return False

            return bool(self._voices) or not self._paused and self._heard_frame(time.monotonic()) < self._end

    def _heard_frame(self, now: float) -> int:
        for when, first, count in reversed(self._heard):
            if now >= when:
                elapsed = int((now - when) * (self.rate or 1))
                return first + min(count, elapsed)

        # Nothing handed out has reached the speakers yet.
        return self._heard[0][1] if self._heard else self._cursor

    def add_voice(self, key: Hashable, samples: bytes, rate: int) -> bool:
        """Add a voice to the audio mixed by the next device callback.

        Replace any voice with the same key. More samples can be appended with
        feed_voice(). Return False if no stream is open at the requested rate.

        Args:
            samples: Interleaved 16-bit stereo PCM in native byte order.
            rate: The sample rate in Hz. It must match the open output stream.
        """
        with self._lock:
            if self._stream is None or self.rate != rate:
                return False

            self._voices[key] = _Voice(bytearray(samples))
        self._heard_at = time.monotonic()
        COLLECTIONS.postpone(self)
        return True

    def feed_voice(self, key: Hashable, samples: bytes, *, last: bool = False) -> bool:
        """Append stereo PCM samples to an existing voice.

        Set last when no further samples will follow. The voice is removed
        after its final samples are submitted to the device. Return False if
        the voice has already been removed or is fading out.
        """
        with self._lock:
            voice = self._voices.get(key)
            if voice is None or voice.fading:
                return False

            voice.samples += samples
            voice.complete = voice.complete or last
            return True

    def voice_queued(self, key: Hashable) -> int | None:
        """Return a voice's frames not handed out yet, None once it's gone."""
        with self._lock:
            voice = self._voices.get(key)
            if voice is None:
                return None

            return len(voice.samples) // FRAME_BYTES

    def fade_voice(self, key: Hashable, frames: int) -> None:
        """Fade a voice out to avoid a click, then remove it.

        The fade uses at most the requested number of queued frames and starts
        at the next callback. Discard later samples and refuse further
        feed_voice() calls for this voice.
        """
        with self._lock:
            voice = self._voices.get(key)
            if voice is None or voice.fading:
                return

            voice.fading = voice.complete = True
            kept = min(len(voice.samples) // FRAME_BYTES, max(0, frames))
            if not kept:
                del self._voices[key]
                return

            samples = numpy.frombuffer(voice.samples, dtype=numpy.int16, count=kept * 2).reshape(kept, 2)
            gains = numpy.linspace(1.0, 0.0, kept)[:, None]
            faded = (samples * gains).astype(numpy.int16)
            voice.samples = bytearray(faded.tobytes())

    def sounding(self) -> bool:
        """Return whether any mixed voice remains, even if awaiting samples."""
        with self._lock:
            return bool(self._voices)

    def _mix(self, output: Any, frames: int) -> None:
        """Mix the voices' next frames into output.

        A voice with nothing ready is silent this callback. A complete voice
        that ran out is removed. Call with the queue's lock held.
        """
        size = frames * FRAME_BYTES
        mixed = numpy.frombuffer(output, dtype=numpy.int16, count=size // 2).astype(numpy.int32)
        for key, voice in list(self._voices.items()):
            part = voice.samples[:size]

            # Deleting a bytearray's head is cheap: it doesn't move the rest.
            del voice.samples[:size]
            if part:
                mixed[: len(part) // 2] += numpy.frombuffer(part, dtype=numpy.int16)
            if voice.complete and not voice.samples:
                del self._voices[key]
        clipped = numpy.clip(mixed, -32768, 32767).astype(numpy.int16)
        output[:size] = clipped.tobytes()

    def _copy(self, output: Any, frames: int) -> int:
        written = 0
        for start, block in self._blocks:
            end = start + block.frames
            if end <= self._cursor:
                continue

            offset = self._cursor - start
            count = min(frames - written, block.frames - offset)
            output[written * FRAME_BYTES : (written + count) * FRAME_BYTES] = block.samples[
                offset * FRAME_BYTES : (offset + count) * FRAME_BYTES
            ]
            written += count
            self._cursor += count
            if written == frames:
                break

        return written


class _Voice:
    """A voice's pending PCM samples and completion state."""

    __slots__ = ("samples", "complete", "fading")

    def __init__(self, samples: bytearray) -> None:
        self.samples = samples
        self.complete = False
        self.fading = False


class _Part:
    """A block truncated by cut()."""

    def __init__(self, block: Block, frames: int) -> None:
        self.block = block
        self.samples = block.samples
        self.frames = frames


def _whole(block: Block) -> Block:
    return block.block if isinstance(block, _Part) else block


class FullCollections:
    """Coordinate deferred garbage collection during audio playback.

    Full collections can delay the audio callback. Active holders raise the
    oldest generation's collection threshold while younger generations retain
    their normal thresholds. The raised threshold still permits occasional
    full collections during prolonged playback.

    Call postpone() when playback starts and allow() when it becomes quiet.
    The original threshold is restored after the last holder releases it.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._holders: set[Hashable] = set()

        # Restore this threshold when the last playback holder releases it.
        self._kept: int | None = None

    def postpone(self, holder: Hashable) -> None:
        with self._lock:
            if holder in self._holders:
                return

            self._holders.add(holder)
            if self._kept is None:
                young, middle, old = gc.get_threshold()
                self._kept = old
                gc.set_threshold(young, middle, max(old, POSTPONED_COLLECTIONS))

    def allow(self, holder: Hashable) -> None:
        with self._lock:
            if holder not in self._holders:
                return

            self._holders.discard(holder)
            if self._holders or self._kept is None:
                return

            young, middle, _ = gc.get_threshold()
            gc.set_threshold(young, middle, self._kept)
            self._kept = None


COLLECTIONS = FullCollections()
