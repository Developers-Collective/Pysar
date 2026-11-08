"""The speakers: a sounddevice stream that plays the blocks Previews renders.

Output is the only owner of the audio device. Previews' feeder thread renders blocks a
little ahead and queues them here (replace(), add()). Other players, like the sequence
keyboard, mix voices over them (add_voice()). heard() says which frame reaches the
speakers right now, accounting for device latency (a few ms built in, ~0.2 s Bluetooth).

Notes:

- The stream callback runs on PortAudio's audio thread. It only copies queued audio
  and pads with silence. It never renders or waits, since a late callback is a crack.
- The callback is Python and needs the GIL. CoreAudio gives it one callback's worth of
  time (1024 frames, ~23 ms). Full GC collections with a big archive open take 30-56 ms,
  so _FullCollections postpones them while anything is audible and for QUIET_SECONDS after.
- The stream follows the system default output device. On macOS the feeder polls
  CoreAudio every DEVICE_CHECK_SECONDS (moved()) and reopens on a change (reopen()).
  Windows and Linux have no cheap query. There the stream only moves once its device
  fails or stalls. PipeWire, PulseAudio and Windows MME/DirectSound move a stream on the default
  device by themselves. WASAPI stays on its device until it's gone.
- Only the feeder opens and closes the stream, plus _exit() at interpreter shutdown.
"""

import atexit
import gc
import logging
import sys
import threading
import time
from collections import deque
from collections.abc import Callable, Hashable
from typing import Any, Protocol

import numpy

logger = logging.getLogger(__name__)

# ~23 ms at 44.1/48 kHz. 512 frames left a Python callback too little time while other
# threads run Python. Other rates get the same duration (callback_frames()).
CALLBACK_FRAMES = 1024
CALLBACK_SECONDS = CALLBACK_FRAMES / 48000
# Tried when the device refuses its own rate.
FALLBACK_RATES = (48000, 44100)
# Stereo, 16 bits
FRAME_BYTES = 4
# moved() poll interval. The CoreAudio query itself takes ~17 us.
DEVICE_CHECK_SECONDS = 0.25
# No callback for this long means the device is gone, like after sleep. Callbacks
# normally come every few dozen ms, even from Bluetooth headphones still starting up.
STALL_SECONDS = 2.0
# Underflows a device reports while starting don't count.
START_SECONDS = 0.5
# Oldest-generation threshold while audio plays (Python's default is 10). It's a safety
# valve that normal playing and editing never reach.
POSTPONED_COLLECTIONS = 1000
# Full collections stay postponed this long after playback. A deferred collection that
# ran right away tended to land on the start of the next clicked sound.
QUIET_SECONDS = 3.0
# Minimum interval between ran-dry warnings.
DRY_LOG_SECONDS = 60.0


class Block(Protocol):
    """Audio to play: 16-bit stereo samples in native byte order."""

    samples: bytes
    frames: int


class SystemDefault(Protocol):
    """Reports the system's default output device. Only implemented on macOS (watch_default())."""

    def current(self) -> Hashable | None:
        """Return the current default output device, None if unknown."""

    def alive(self, device: Hashable) -> bool:
        """Whether a device still exists."""


class Output:
    """A stream on the default output device and the blocks queued for it.

    The queue is a timeline of frames. Blocks follow each other, the callback hands out
    frames from the cursor, and blocks stay until they've been heard. Opening and closing
    the stream is slow. Only Previews' feeder does it (and _exit() at shutdown).
    """

    def __init__(self) -> None:
        self._stream: Any = None
        self.rate: int | None = None
        # Serializes open, close and moved(). On macOS two threads closing the same stream
        # dispose of its audio unit under each other: PortAudio prints "Error on line 2796:
        # err='-50'" or hangs.
        self._device = threading.Lock()
        # Set at interpreter exit. The stream stays closed after that.
        self._exiting = False
        # Guards the queue and voices. The callback takes it too. Hold it briefly.
        self._lock = threading.Lock()
        # (start frame, block), oldest first.
        self._blocks: deque[tuple[int, Block]] = deque()
        self._end = 0
        self._cursor = 0
        # Per callback: (time its first frame reaches the speakers, first frame, frame count).
        self._heard: deque[tuple[float, int, int]] = deque(maxlen=256)
        self._paused = False
        # The sound's last block is queued. Running out then isn't a gap.
        self._complete = False
        self._latency = 0.0
        self._frames = CALLBACK_FRAMES
        self._silence = bytes(CALLBACK_FRAMES * FRAME_BYTES)
        # Stereo scratch buffer for a mono device, like a headset with its mic on. The
        # callback mixes it down at the end.
        self._stereo: bytearray | None = None
        self._voices: dict[Hashable, _Voice] = {}
        # When the callback first handed out frames of what replace() queued.
        self.started_at: float | None = None
        # Device-reported underflows, and callbacks that found the queue short mid-sound.
        self.underflows = 0
        self.gaps = 0
        # Set up on first open. _opened_on is the default device at that open.
        self._watch: SystemDefault | None = None
        self._watched = False
        self._opened_on: Hashable | None = None
        # PortAudio's device list may be stale. Restart it before the next open.
        self._stale = False
        self._opened_at = 0.0
        self._called = 0.0
        self._checked = 0.0
        # Last ran-dry counts logged by tick().
        self._told = (0, 0)
        self._told_at = -DRY_LOG_SECONDS
        self._heard_at = -QUIET_SECONDS

    @property
    def is_open(self) -> bool:
        return self._stream is not None

    @property
    def callback_seconds(self) -> float:
        """One callback's duration. A voice must be at least this far ahead to never run dry."""
        return self._frames / (self.rate or 48000)

    def open(self) -> int:
        """Open the stream at the device's native rate if it isn't open, and return the rate.

        Callers render at the returned rate. Never open at a console's rate: CoreAudio's
        rate converter can run away on macOS. A 3DS stream at 32728 Hz got the callback
        called ~10,000 times a second and the stream never closed again. At the native rate
        nothing is converted and one stream serves every console.

        Raises:
            RuntimeError: Python is exiting.
        """
        with self._device:
            if self._exiting:
                raise RuntimeError("sound output is closed because Python is exiting")
            if self._stream is not None and self.rate is not None:
                return self.rate
            return self._open_default()

    def reopen(self) -> int:
        """Reopen the stream on the current default output device and return its rate.

        The queue stays and resumes from the last heard frame. Audio the old device had
        buffered but not played yet plays again on the new one. Pause state is kept. If the
        rate changed, the queued blocks are at the wrong rate: the caller compares rates and
        replaces them. Voices are dropped as with close(). On error the stream stays closed.
        """
        with self._device:
            if self._exiting:
                raise RuntimeError("sound output is closed because Python is exiting")
            with self._lock:
                heard = self._heard_frame(time.monotonic())
            self._close()
            with self._lock:
                first = self._blocks[0][0] if self._blocks else self._cursor
                self._cursor = max(first, min(heard, self._cursor))
            # Whatever made it move, PortAudio's device list is out of date.
            self._stale = True
            return self._open_default()

    def moved(self) -> bool:
        """Whether the stream should reopen() on another device.

        True when the default device changed, or the stream's device vanished, failed or
        stopped calling back. Checks at most every DEVICE_CHECK_SECONDS. Returns False
        without blocking while another thread opens or closes the stream.
        """
        now = time.monotonic()
        if self._stream is None or now - self._checked < DEVICE_CHECK_SECONDS:
            return False
        if not self._device.acquire(blocking=False):
            return False
        try:
            stream = self._stream
            if stream is None:
                return False
            self._checked = now
            # Stopped by itself, like when the callback raised.
            if not stream.active:
                return True
            if now - self._called > STALL_SECONDS and now - self._opened_at > STALL_SECONDS:
                return True
            watch, opened_on = self._watch, self._opened_on
            if watch is None or opened_on is None:
                return False
            try:
                current = watch.current()
                return (current is not None and current != opened_on) or not watch.alive(opened_on)
            except Exception:
                logger.debug("couldn't query the default output device", exc_info=True)
                return False
        finally:
            self._device.release()

    def _open_default(self) -> int:
        """Open the stream on the default output device.

        Call with _device held and no stream open.
        """
        # Lazy: sounddevice fails to import without PortAudio, and only playback needs it.
        import sounddevice
        # atexit runs handlers in reverse order, and sounddevice registers its own on first
        # import. Re-registering here makes _exit() run before it.
        atexit.unregister(self._exit)
        atexit.register(self._exit)
        if not self._watched:
            self._watched = True
            self._watch = watch_default()
        # Ask before PortAudio does. A change in between then costs an extra move, not a missed one.
        self._opened_on = self._ask_default()
        # PortAudio only knows the devices present when it started. On macOS a restart takes
        # ~0.5 ms and happens before every open. Elsewhere it's slow and only follows a failure.
        if self._watch is not None or self._stale:
            _restart_portaudio(sounddevice)
        self._stale = False
        device = sounddevice.query_devices(kind="output")
        default = round(device["default_samplerate"])
        channels = 1 if device.get("max_output_channels", 2) == 1 else 2
        error: Exception | None = None
        for rate in dict.fromkeys((default, *FALLBACK_RATES)):
            try:
                self._open(sounddevice, rate, channels)
            except Exception as refused:
                error = error or refused
                continue
            return rate
        tried = list(dict.fromkeys((default, *FALLBACK_RATES)))
        raise error or RuntimeError(f"output device accepted none of the rates {tried}")

    def _ask_default(self) -> Hashable | None:
        if self._watch is None:
            return None
        try:
            return self._watch.current()
        except Exception:
            logger.debug("couldn't query the default output device", exc_info=True)
            return None

    def _open(self, sounddevice: Any, rate: int, channels: int = 2) -> None:
        self._close()
        frames = callback_frames(rate)
        # Set before the callbacks start.
        self._frames = frames
        self._silence = bytes(frames * FRAME_BYTES)
        self._stereo = bytearray(frames * FRAME_BYTES) if channels == 1 else None
        self._opened_at = self._called = time.monotonic()
        stream = sounddevice.RawOutputStream(
            samplerate=rate, channels=channels, dtype="int16", blocksize=frames,
            # A Python callback can be late while another thread holds the GIL. The larger
            # buffer rides that out. heard() compensates for the added latency.
            latency="high", callback=self._callback, extra_settings=_wasapi_settings(sounddevice))
        try:
            stream.start()
        except Exception:
            # A device another program holds can refuse to start.
            stream.close()
            raise
        self._stream, self.rate = stream, rate
        self._latency = float(stream.latency)

    def close(self, *, unless_sounding: bool = False) -> None:
        """Close the stream. Slow.

        Args:
            unless_sounding: Keep it open if a voice plays, including one added while
                waiting for _device.
        """
        with self._device:
            if unless_sounding and self.sounding():
                return
            self._close()

    def _close(self) -> None:
        # Hold _device.
        stream, self._stream, self.rate = self._stream, None, None
        if stream is not None:
            # PortAudio aborts it first if it's still running.
            stream.close()
        with self._lock:
            self._heard.clear()
            self._voices.clear()
        _COLLECTIONS.allow(self)

    def _exit(self) -> None:
        """Close the stream for good at exit, before sounddevice's handler terminates PortAudio.

        Otherwise sounddevice closes the open stream while the feeder still runs. The feeder
        sees a dead device and closes and reopens it too. That's the macOS double close
        ("err='-50'" or a hang). And once the exit handlers have run, the callback can't
        enter Python anymore and stopping a still-open stream blocks forever.
        """
        with self._device:
            self._exiting = True
            self._close()

    def tick(self) -> None:
        """Housekeeping the feeder runs every few ms while the stream is open.

        Postpones full GC collections while audible and for QUIET_SECONDS after, and logs
        new underflows (audible cracks) at most every DRY_LOG_SECONDS.
        """
        now = time.monotonic()
        if self.audible():
            self._heard_at = now
            _COLLECTIONS.postpone(self)
        elif now - self._heard_at >= QUIET_SECONDS:
            _COLLECTIONS.allow(self)
        told = (self.underflows, self.gaps)
        if told != self._told and now - self._told_at >= DRY_LOG_SECONDS:
            logger.warning("sound output ran dry since %s: %d device underflows, %d queue gaps",
                           "it opened" if self._told == (0, 0) else "the last warning",
                           told[0] - self._told[0], told[1] - self._told[1])
            self._told, self._told_at = told, now

    def replace(self, blocks: list[Block], *, complete: bool, paused: bool) -> None:
        """Replace the queue with blocks, starting at the next callback."""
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
            _COLLECTIONS.postpone(self)

    def starting(self) -> None:
        """Postpone full GC collections now, while a sound is still being prepared."""
        self._heard_at = time.monotonic()
        _COLLECTIONS.postpone(self)

    def add(self, block: Block, *, complete: bool) -> None:
        with self._lock:
            self._add(block)
            self._complete = complete

    def _add(self, block: Block) -> None:
        if block.frames:
            self._blocks.append((self._end, block))
            self._end += block.frames

    def stop(self) -> None:
        """Drop the queue. Audio already handed to the device still plays out."""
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
            _COLLECTIONS.postpone(self)

    def cut(self, keep: Callable[[Block], int | None]) -> None:
        """Truncate the queue at the point keep() picks.

        keep(block) returns a frame offset into the block to cut at, or None to look at the
        next block. The first non-None answer wins. Never cuts before the cursor.
        """
        with self._lock:
            at = next((start + frames for start, block in self._blocks
                       if (frames := keep(_whole(block))) is not None), None)
            if at is None:
                return
            at = max(at, self._cursor)
            while self._blocks and self._blocks[-1][0] >= at:
                self._blocks.pop()
            if self._blocks:
                start, block = self._blocks[-1]
                if start + block.frames > at:
                    self._blocks[-1] = (start, _Part(_whole(block), at - start))
            self._end = min(self._end, at)
            self._complete = False

    def queued(self) -> int:
        """Frames queued but not handed to the device yet."""
        with self._lock:
            return self._end - self._cursor

    def heard(self) -> tuple[Block, int] | None:
        """Return (block, frame in it) heard right now, None with nothing queued.

        Once everything is heard, returns the end of the last block. Drops blocks that
        are fully heard.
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
        """Whether the sound's last block is queued and all of it has been heard."""
        with self._lock:
            return self._complete and self._cursor >= self._end and self._heard_frame(time.monotonic()) >= self._end

    def audible(self) -> bool:
        """Whether anything is audible: unpaused blocks not yet heard, or a voice."""
        with self._lock:
            if self._stream is None:
                return False
            return bool(self._voices) or not self._paused and self._heard_frame(time.monotonic()) < self._end

    def _heard_frame(self, now: float) -> int:
        for when, first, count in reversed(self._heard):
            if now >= when:
                return first + min(count, int((now - when) * (self.rate or 1)))
        # Nothing handed out has reached the speakers yet.
        return self._heard[0][1] if self._heard else self._cursor

    def add_voice(self, key: Hashable, samples: bytes, rate: int) -> bool:
        """Mix a voice over the blocks from the next callback, replacing one with the same key.

        samples is 16-bit stereo at rate. Append more with feed_voice(). Returns False if
        the stream isn't open at that rate anymore.
        """
        with self._lock:
            if self._stream is None or self.rate != rate:
                return False
            self._voices[key] = _Voice(bytearray(samples))
        self._heard_at = time.monotonic()
        _COLLECTIONS.postpone(self)
        return True

    def feed_voice(self, key: Hashable, samples: bytes, *, last: bool = False) -> bool:
        """Append audio to a voice. Returns False once it's gone or fading (fade_voice())."""
        with self._lock:
            voice = self._voices.get(key)
            if voice is None or voice.fading:
                return False
            voice.samples += samples
            voice.complete = voice.complete or last
            return True

    def voice_queued(self, key: Hashable) -> int | None:
        """Frames of a voice not handed out yet, None once it's gone."""
        with self._lock:
            voice = self._voices.get(key)
            return None if voice is None else len(voice.samples) // FRAME_BYTES

    def fade_voice(self, key: Hashable, frames: int) -> None:
        """Fade a voice out over frames to avoid a click, then drop it.

        Takes effect at the next callback. The rest of its queue is dropped and
        feed_voice() refuses more.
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
            voice.samples = bytearray((samples * gains).astype(numpy.int16).tobytes())

    def sounding(self) -> bool:
        """Whether any voice is playing."""
        with self._lock:
            return bool(self._voices)

    def _callback(self, output: Any, frames: int, info: Any, status: Any) -> None:
        now = time.monotonic()
        self._called = now
        if status.output_underflow and now - self._opened_at > START_SECONDS:
            self.underflows += 1
        mono = self._stereo is not None
        if mono and len(self._stereo) < frames * FRAME_BYTES:
            self._stereo = bytearray(frames * FRAME_BYTES)
        target = self._stereo if mono else output
        # Some host APIs don't fill in the times. Fall back to the stream's latency.
        delay = info.outputBufferDacTime - info.currentTime
        if not 0 <= delay < 2:
            delay = self._latency
        written = 0
        with self._lock:
            if not self._paused:
                first = self._cursor
                written = self._copy(target, frames)
                if written:
                    self._heard.append((now + delay, first, written))
                    if self.started_at is None:
                        self.started_at = now
                if written < frames and not self._complete and self._blocks:
                    self.gaps += 1
        if written < frames:
            missing = (frames - written) * FRAME_BYTES
            target[written * FRAME_BYTES:frames * FRAME_BYTES] = \
                self._silence[:missing] if missing <= len(self._silence) else bytes(missing)
        if self._voices:
            with self._lock:
                self._mix(target, frames)
        if mono:
            _mix_down(target, output, frames)

    def _mix(self, output: Any, frames: int) -> None:
        """Mix the voices' next frames into output. Hold the lock.

        A voice with nothing ready is silent this callback. A complete voice that ran out
        is removed.
        """
        size = frames * FRAME_BYTES
        mixed = numpy.frombuffer(output, dtype=numpy.int16, count=size // 2).astype(numpy.int32)
        for key, voice in list(self._voices.items()):
            part = voice.samples[:size]
            # Deleting a bytearray's head is cheap: it doesn't move the rest.
            del voice.samples[:size]
            if part:
                mixed[:len(part) // 2] += numpy.frombuffer(part, dtype=numpy.int16)
            if voice.complete and not voice.samples:
                del self._voices[key]
        output[:size] = numpy.clip(mixed, -32768, 32767).astype(numpy.int16).tobytes()

    def _copy(self, output: Any, frames: int) -> int:
        written = 0
        for start, block in self._blocks:
            end = start + block.frames
            if end <= self._cursor:
                continue
            offset = self._cursor - start
            count = min(frames - written, block.frames - offset)
            output[written * FRAME_BYTES:(written + count) * FRAME_BYTES] = \
                block.samples[offset * FRAME_BYTES:(offset + count) * FRAME_BYTES]
            written += count
            self._cursor += count
            if written == frames:
                break
        return written


class _Voice:
    """A voice's audio that the callback hasn't handed out yet."""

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


def callback_frames(rate: int) -> int:
    """Return the smallest power of two lasting at least CALLBACK_SECONDS at rate.

    1024 at 44.1/48 kHz, 2048 at 96 kHz and 512 at 16 kHz.
    """
    frames = 256
    while frames < rate * CALLBACK_SECONDS - 1e-6:
        frames *= 2
    return frames


def _mix_down(stereo: Any, output: Any, frames: int) -> None:
    """Average stereo into a mono device buffer."""
    pairs = numpy.frombuffer(stereo, dtype=numpy.int16, count=frames * 2).reshape(frames, 2).astype(numpy.int32)
    output[:frames * 2] = ((pairs[:, 0] + pairs[:, 1]) >> 1).astype(numpy.int16).tobytes()


class _FullCollections:
    """Postpones full GC collections while any Output is audible.

    A full collection pauses every thread long enough to make the audio callback late
    (see the module). While postponed, only the young generations are collected. That
    takes a few ms at most. Reference cycles that only a full collection frees pile up
    meanwhile. POSTPONED_COLLECTIONS caps that for an hour of playing while editing.
    Raising the oldest threshold is how it postpones. The original is restored once no
    holder is left.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._holders: set[Output] = set()
        # The oldest generation's threshold before postponing. None while not postponed.
        self._kept: int | None = None

    def postpone(self, holder: Output) -> None:
        with self._lock:
            if holder in self._holders:
                return
            self._holders.add(holder)
            if self._kept is None:
                young, middle, old = gc.get_threshold()
                self._kept = old
                gc.set_threshold(young, middle, max(old, POSTPONED_COLLECTIONS))

    def allow(self, holder: Output) -> None:
        with self._lock:
            if holder not in self._holders:
                return
            self._holders.discard(holder)
            if self._holders or self._kept is None:
                return
            young, middle, _ = gc.get_threshold()
            gc.set_threshold(young, middle, self._kept)
            self._kept = None


_COLLECTIONS = _FullCollections()


def watch_default() -> SystemDefault | None:
    """Return a default-device watcher: CoreAudio on macOS, None elsewhere."""
    if sys.platform != "darwin":
        return None
    try:
        return _CoreAudioDefault()
    except (OSError, AttributeError):
        logger.warning("can't query CoreAudio's default output device, sounds stay on the device they started on",
                       exc_info=True)
        return None


class _CoreAudioDefault:
    """The default output device's AudioDeviceID via AudioObjectGetPropertyData (ctypes).

    The query takes ~17 us. The feeder polls it. A CoreAudio property listener would
    call into Python from its own thread instead.
    """

    # kAudioObjectSystemObject, kAudioHardwarePropertyDefaultOutputDevice,
    # kAudioDevicePropertyDeviceIsAlive and kAudioObjectPropertyScopeGlobal
    SYSTEM = 1
    DEFAULT_OUTPUT = int.from_bytes(b"dOut", "big")
    ALIVE = int.from_bytes(b"livn", "big")
    GLOBAL = int.from_bytes(b"glob", "big")

    def __init__(self) -> None:
        import ctypes
        import ctypes.util

        class Address(ctypes.Structure):
            # AudioObjectPropertyAddress
            _fields_ = [("selector", ctypes.c_uint32), ("scope", ctypes.c_uint32), ("element", ctypes.c_uint32)]

        path = ctypes.util.find_library("CoreAudio")
        if path is None:
            raise OSError("CoreAudio framework not found")
        get = ctypes.CDLL(path).AudioObjectGetPropertyData
        get.argtypes = [ctypes.c_uint32, ctypes.POINTER(Address), ctypes.c_uint32, ctypes.c_void_p,
                        ctypes.POINTER(ctypes.c_uint32), ctypes.c_void_p]
        get.restype = ctypes.c_int32
        self._ctypes, self._address, self._get = ctypes, Address, get

    def _value(self, owner: int, selector: int) -> int | None:
        """Read a 32-bit property, None if CoreAudio has none (like for a removed device)."""
        ctypes = self._ctypes
        address = self._address(selector, self.GLOBAL, 0)
        value = ctypes.c_uint32(0)
        size = ctypes.c_uint32(ctypes.sizeof(value))
        status = self._get(owner, ctypes.byref(address), 0, None, ctypes.byref(size), ctypes.byref(value))
        return value.value if status == 0 else None

    def current(self) -> Hashable | None:
        device = self._value(self.SYSTEM, self.DEFAULT_OUTPUT)
        # 0 is kAudioObjectUnknown: no default device.
        return device or None

    def alive(self, device: Hashable) -> bool:
        return isinstance(device, int) and bool(self._value(device, self.ALIVE))


def _restart_portaudio(sounddevice: Any) -> None:
    """Restart PortAudio so it sees devices connected since it started.

    Only call with no stream open: terminating PortAudio closes every stream. Output's
    is the app's only one. Uses sounddevice's private _terminate/_initialize.
    """
    terminate, initialize = getattr(sounddevice, "_terminate", None), getattr(sounddevice, "_initialize", None)
    if terminate is None or initialize is None:
        return
    # A failed initialize left it stopped already.
    if getattr(sounddevice, "_initialized", 1) > 0:
        try:
            terminate()
        except Exception:
            # Keep the stale device list.
            logger.debug("couldn't terminate PortAudio", exc_info=True)
            return
    initialize()


def _wasapi_settings(sounddevice: Any) -> Any:
    """Enable WASAPI's rate conversion. Without it WASAPI refuses all but the device's rate."""
    try:
        device = sounddevice.query_devices(kind="output")
        if "WASAPI" in sounddevice.query_hostapis(device["hostapi"])["name"]:
            return sounddevice.WasapiSettings(auto_convert=True)
    except Exception:
        pass
    return None
