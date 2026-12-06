import atexit
import logging
import threading
import time
from collections.abc import Hashable
from typing import Any

import numpy

from pysar.ui.playback.output_devices import (
    SystemDefault,
    restart_portaudio,
    wasapi_default,
    wasapi_settings,
    watch_default,
)
from pysar.ui.playback.output_devices import WindowsDefault as _WindowsDefault
from pysar.ui.playback.output_queue import COLLECTIONS as _COLLECTIONS
from pysar.ui.playback.output_queue import (
    FRAME_BYTES,
    POSTPONED_COLLECTIONS,
    Block,
    BlockQueue,
)
from pysar.ui.playback.output_queue import FullCollections as _FullCollections

__all__ = [
    "FRAME_BYTES",
    "POSTPONED_COLLECTIONS",
    "Block",
    "SystemDefault",
    "_COLLECTIONS",
    "_FullCollections",
    "_WindowsDefault",
    "watch_default",
]

logger = logging.getLogger(__name__)

# About 21 to 23 ms at 48/44.1 kHz. A 512-frame buffer ran dry when other
# threads held the GIL. Other sample rates use an equivalent duration.
CALLBACK_FRAMES = 1024
CALLBACK_SECONDS = CALLBACK_FRAMES / 48000

# Tried when the device refuses its own rate.
FALLBACK_RATES = (48000, 44100)

# moved() poll interval. The CoreAudio query itself takes ~17 us.
DEVICE_CHECK_SECONDS = 0.25

# No callback for this long means the device is gone, like after sleep.
# Callbacks normally come every few dozen ms, even from Bluetooth headphones
# still starting up.
STALL_SECONDS = 2.0

# Underflows a device reports while starting don't count.
START_SECONDS = 0.5

# Wait three seconds after playback before allowing full GC. Collecting
# immediately tended to delay the next clicked sound.
QUIET_SECONDS = 3.0

# Minimum interval between ran-dry warnings.
DRY_LOG_SECONDS = 60.0


class Output(BlockQueue):
    """An audio output stream with queued blocks and independently mixed voices.

    The stream follows the system's default output device. Opening or closing
    a device may block, so those operations belong on the feeder thread. The
    exit handler also closes the stream during application shutdown.
    """

    def __init__(self) -> None:
        super().__init__()

        # Serializes open, close and moved(). On macOS two threads closing the
        # same stream dispose of its audio unit under each other: PortAudio
        # prints "Error on line 2796: err='-50'" or hangs.
        self._device = threading.Lock()

        # Set at interpreter exit. The stream stays closed after that.
        self._exiting = False

        self._latency = 0.0
        self._frames = CALLBACK_FRAMES
        self._silence = bytes(CALLBACK_FRAMES * FRAME_BYTES)

        # Stereo scratch buffer for a mono device, like a headset with its mic
        # on. The callback mixes it down at the end.
        self._stereo: bytearray | None = None

        # Count device underflows separately from gaps in the queued audio.
        self.underflows = 0
        self.gaps = 0

        # Record the default at open time so later device changes are detected.
        self._watch: SystemDefault | None = None
        self._watched = False
        self._opened_on: Hashable | None = None

        # PortAudio's device list may be stale. Restart it before the next open.
        self._stale = False
        self._opened_at = 0.0
        self._called = 0.0
        self._checked = 0.0

        self._told = (0, 0)
        self._told_at = -DRY_LOG_SECONDS
        self._heard_at = -QUIET_SECONDS

    @property
    def is_open(self) -> bool:
        return self._stream is not None

    @property
    def callback_seconds(self) -> float:
        """Return one callback's duration in seconds.

        Keep at least this much audio queued per voice between callbacks.
        """
        return self._frames / (self.rate or 48000)

    def open(self) -> int:
        """Open the default output device and return its sample rate in Hz.

        Prefer the device's native rate and try FALLBACK_RATES if it refuses
        that rate. An existing stream remains open and returns its current rate.

        Callers render at the returned rate. Never open at a console's rate:
        CoreAudio's rate converter can run away on macOS. A 3DS stream at
        32728 Hz got the callback called ~10,000 times a second and the stream
        never closed again. At the native rate nothing is converted and one
        stream serves every console.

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
        """Reopen the default device and return its sample rate in Hz.

        The queue stays and resumes from the last heard frame. Audio the old
        device had buffered but not played yet plays again on the new one. Pause
        state is kept. If the rate changed, the queued blocks are at the wrong
        rate: the caller compares rates and replaces them. Voices are dropped as
        with close(). On error the stream stays closed.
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
        """Return whether the stream needs to reopen on the default device.

        Return True when the default changes or the stream's device stops
        working. Check at most every DEVICE_CHECK_SECONDS. Return False without
        blocking while another thread opens or closes the stream.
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
        # Import only for playback: sounddevice needs PortAudio installed.
        import sounddevice

        # atexit runs handlers in reverse order, and sounddevice registers its
        # own on first import. Re-registering here makes _exit() run before it.
        atexit.unregister(self._exit)
        atexit.register(self._exit)
        if not self._watched:
            self._watched = True
            self._watch = watch_default()

        # Query the default before PortAudio opens it. A switch between queries
        # causes an extra reopen instead of leaving the change undetected.
        self._opened_on = self._ask_default()

        # PortAudio only knows the devices present when it started. Refresh
        # before each open when default-device monitoring is available, or
        # after a device failure. A restart takes ~0.5 ms on macOS.
        if self._watch is not None or self._stale:
            restart_portaudio(sounddevice)
        self._stale = False
        error: Exception | None = None

        # PortAudio's default on Windows is MME. MME adds ~180 ms before
        # anything is heard, WASAPI ~40 ms. Sounds play through WASAPI only
        # while _WindowsDefault can tell when the default moves. MME is the
        # fallback.
        wasapi = None
        if isinstance(self._watch, _WindowsDefault):
            wasapi = wasapi_default(sounddevice)

        for index in dict.fromkeys((wasapi, None)):
            if index is None:
                device = sounddevice.query_devices(kind="output")
            else:
                device = sounddevice.query_devices(index)

            default = round(device["default_samplerate"])
            channels = 1 if device.get("max_output_channels", 2) == 1 else 2
            for rate in dict.fromkeys((default, *FALLBACK_RATES)):
                try:
                    self._open(sounddevice, rate, channels, index)
                except Exception as refused:
                    error = error or refused
                    continue

                if index is None and wasapi is not None:
                    logger.warning("WASAPI refused the output device, sounds play through MME: %s", error)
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

    def _open(self, sounddevice: Any, rate: int, channels: int = 2, device: int | None = None) -> None:
        """Open the stream on a PortAudio device index.

        Pass None for PortAudio's default device.
        """
        self._close()
        frames = callback_frames(rate)

        self._frames = frames
        self._silence = bytes(frames * FRAME_BYTES)
        self._stereo = bytearray(frames * FRAME_BYTES) if channels == 1 else None
        self._opened_at = self._called = time.monotonic()
        chosen = {}
        if device is not None:
            chosen["device"] = device

        settings = wasapi_settings(sounddevice, device)
        stream = sounddevice.RawOutputStream(
            samplerate=rate,
            channels=channels,
            dtype="int16",
            blocksize=frames,
            # Buffer against callbacks delayed by other threads holding the
            # GIL. heard() accounts for the added latency.
            latency="high",
            callback=self._callback,
            extra_settings=settings,
            **chosen,
        )
        try:
            stream.start()
        except Exception:
            # A device another program holds can refuse to start.
            stream.close()
            raise

        self._stream, self.rate = stream, rate
        self._latency = float(stream.latency)

    def close(self, *, unless_sounding: bool = False) -> None:
        """Close the device stream and discard its mixed voices.

        Closing a device may block. Call this from the feeder thread.

        Args:
            unless_sounding: Keep it open if a voice plays, including one added
                while waiting for _device.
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
        """Close the stream for good at exit.

        This runs before sounddevice's exit handler terminates PortAudio.

        Otherwise sounddevice closes the open stream while the feeder still
        runs. The feeder sees a dead device and closes and reopens it too.
        That's the macOS double close ("err='-50'" or a hang). And once the exit
        handlers have run, the callback can't enter Python anymore and stopping
        a still-open stream blocks forever.
        """
        with self._device:
            self._exiting = True
            self._close()

    def tick(self) -> None:
        """Defer full GC during playback and log new output underflows.

        Call every few milliseconds while the stream is open. Full collections
        stay deferred for QUIET_SECONDS after audio becomes quiet. Log warnings
        at most every DRY_LOG_SECONDS.
        """
        now = time.monotonic()
        if self.audible():
            self._heard_at = now
            _COLLECTIONS.postpone(self)
        elif now - self._heard_at >= QUIET_SECONDS:
            _COLLECTIONS.allow(self)
        told = (self.underflows, self.gaps)
        if told != self._told and now - self._told_at >= DRY_LOG_SECONDS:
            since = "it opened" if self._told == (0, 0) else "the last warning"
            logger.warning(
                "sound output ran dry since %s: %d device underflows, %d queue gaps",
                since,
                told[0] - self._told[0],
                told[1] - self._told[1],
            )
            self._told, self._told_at = told, now

    def _callback(self, output: Any, frames: int, info: Any, status: Any) -> None:
        now = time.monotonic()
        self._called = now
        if status.output_underflow and now - self._opened_at > START_SECONDS:
            self.underflows += 1

        mono = self._stereo is not None
        if mono and len(self._stereo) < frames * FRAME_BYTES:
            self._stereo = bytearray(frames * FRAME_BYTES)
        target = self._stereo if mono else output

        # Use stream latency when the host API supplies no valid timestamps.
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
            if missing <= len(self._silence):
                silence = self._silence[:missing]
            else:
                silence = bytes(missing)

            target[written * FRAME_BYTES : frames * FRAME_BYTES] = silence

        if self._voices:
            with self._lock:
                self._mix(target, frames)
        if mono:
            _mix_down(target, output, frames)


def callback_frames(rate: int) -> int:
    """Return a power-of-two frame count for a sample rate in Hz.

    Use at least 256 frames and cover CALLBACK_SECONDS of audio. The result is
    1024 at 44.1/48 kHz, 2048 at 96 kHz and 512 at 16 kHz.
    """
    frames = 256
    while frames < rate * CALLBACK_SECONDS - 1e-6:
        frames *= 2
    return frames


def _mix_down(stereo: Any, output: Any, frames: int) -> None:
    """Average stereo into a mono device buffer."""
    samples = numpy.frombuffer(stereo, dtype=numpy.int16, count=frames * 2)
    pairs = samples.reshape(frames, 2).astype(numpy.int32)
    mono = ((pairs[:, 0] + pairs[:, 1]) >> 1).astype(numpy.int16)
    output[: frames * 2] = mono.tobytes()
