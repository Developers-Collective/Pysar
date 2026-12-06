import logging
import math
import threading
import time
import uuid
from typing import Any

from pysar_core.codec.audio import Audio
from pysar_core.codec.resampling import StreamResampler
from pysar_core.playback.renderers import source_renderer
from pysar_core.rendering import CHANNELS
from pysar_core.rendering.engine import to_pcm16

from pysar.ui.playback.output import FRAME_BYTES
from pysar.ui.playback.previews import Previews

logger = logging.getLogger(__name__)

# How far rendering leads playback, and the feeder thread's poll interval.
LEAD_SECONDS = 0.08
FEED_SECONDS = 0.01

# Play limits for looping and one-shot waves. The stop fade avoids a click.
LOOP_SECONDS = 30.0
MAX_SECONDS = 600.0
FADE_SECONDS = 0.02


class _Voice:
    """A playing wave, rendered at the device's rate like a platform's stream.

    The starting thread renders the initial audio before handing ownership
    to the feeder thread. Concurrent rendering is not supported. Only the
    rendering thread updates the stopping frame in limit. Other threads
    change looping, and the rendering thread applies that setting.
    """

    def __init__(self, renderer: Any, rate: int, loop: tuple[float, float] | None, looping: bool) -> None:
        self.token = uuid.uuid4().hex
        self.key = ("pysar-wave", self.token)
        self.rate = rate

        # Output-frame counters: audio already queued, the maximum playback
        # length and the current stopping position.
        self.fed = 0
        seconds = MAX_SECONDS
        if loop is not None:
            seconds = LOOP_SECONDS
        self.cap = max(1, round(seconds * rate))
        self.limit = self.cap
        self.complete = False
        self.stopped = False

        # The loop's end and its length in frames. With looping off, the
        # wave stops at the end of the current loop iteration.
        self.loop = None
        if loop is not None:
            self.loop = loop[1] * rate, (loop[1] - loop[0]) * rate
        self.looping = looping
        self._followed = True
        self._renderer = renderer
        system = renderer.system
        self._frame_samples = system.frame_samples
        self._step = system.output_rate / rate

        # Resample to the device rate like previews and keyboard notes do.
        self._resampler = None
        if round(system.output_rate) != rate:
            self._resampler = StreamResampler(system.output_rate, rate, CHANNELS)
        self.follow_loop(0)

    def follow_loop(self, heard: int) -> int | None:
        """Update the playback limit after a change to the loop setting.

        Call from the rendering thread. Disabling looping stops at the end of
        the iteration containing the heard frame. Enabling looping restores
        the maximum playback length. heard counts output frames already played.

        Returns:
            The stopping frame if audio beyond it is already queued. The
            caller must fade the queued voice at that frame. Otherwise return
            None and apply the limit during subsequent rendering.
        """
        loop = self.loop
        if loop is None or self.complete or self.looping == self._followed:
            return None

        self._followed = self.looping
        if self.looping:
            self.limit = self.cap
            return None

        end = _pass_end(loop, heard)
        if end >= self.fed:
            self.limit = min(end, round(MAX_SECONDS * self.rate))
            return None

        self.fed = end
        self.complete = True
        return end

    def render(self, frames: int) -> bytes:
        """Render the next chunk as 16-bit stereo PCM at the device rate.

        frames is the requested output frame count. Rendering uses whole engine
        blocks, so the returned count may differ. Fade out at the playback limit.
        """
        count = max(1, math.ceil(frames * self._step / self._frame_samples))
        chunk = self._renderer.render(count)
        samples = to_pcm16(chunk).tobytes()
        over = self._renderer.finished
        if self._resampler is not None:
            samples = self._resampler.process(samples)
            if over:
                samples += self._resampler.flush()
        rendered = len(samples) // FRAME_BYTES
        if self.fed + rendered >= self.limit:
            samples = samples[: (self.limit - self.fed) * FRAME_BYTES]
            fade_frames = round(FADE_SECONDS * self.rate)
            samples = _faded(samples, fade_frames)
            over = True
        self.fed += len(samples) // FRAME_BYTES
        self.complete = over
        return samples


class WavePlayer:
    """Play one wave at a time through the shared preview audio output.

    Starting a new wave stops the previous wave. A background thread renders
    audio ahead of playback and applies changes to the loop setting.
    """

    def __init__(self, previews: Previews) -> None:
        self._previews = previews
        self._output = previews.output

        # Guard _current and _last. The feeder waits on _wake between sounds.
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._current: _Voice | None = None

        # The last voice is kept after it ends so state() can report that it
        # finished.
        self._last: _Voice | None = None
        self._thread: threading.Thread | None = None

    def play(self, data: bytes | Audio, row: dict[str, Any], *, looping: bool = True) -> dict[str, Any]:
        """Start wave playback and stop the previously playing wave.

        data is the wave file's bytes, or the decoded Audio of a JAudio wave.
        row is the wave's row of the WaveList. Without looping, a wave that
        loops plays once up to its loop end.

        Returns:
            WavePlayback, or {"error": ...} if the speakers weren't ready.
        """
        loop = _loop_seconds(row)
        renderer = source_renderer(data)
        rate = self._previews.open_output()
        voice = _Voice(renderer, rate, loop, looping)
        first = voice.render(round(LEAD_SECONDS * rate))
        with self._lock:
            self._silence()
            if not self._output.add_voice(voice.key, first, rate):
                # The Output closed meanwhile, as it does after a long silence.
                return {"error": "The speakers weren't ready. Play the wave again."}

            if voice.complete:
                self._output.feed_voice(voice.key, b"", last=True)
            self._current = self._last = voice
            self._start()
            self._wake.notify()
        rate = row["sampleRate"]
        page = {"token": voice.token, "duration": 0, "loop": None, "limit": None}
        if rate > 0:
            page["duration"] = row["samples"] / rate
        if loop is not None:
            page["loop"] = {"start": loop[0], "end": loop[1]}
        if row["loop"] is not None:
            page["limit"] = LOOP_SECONDS

        return page

    def stop(self, token: str | None) -> None:
        with self._lock:
            if self._current is not None and token in (None, self._current.token):
                self._silence()

    def set_loop(self, token: str, looping: bool) -> None:
        """Change whether the selected wave repeats its loop.

        Disabling looping stops playback at the end of the current iteration.
        The feeder checks this setting every FEED_SECONDS while rendering.
        A token that does not match the current voice has no effect.
        """
        with self._lock:
            if self._current is not None and self._current.token == token:
                self._current.looping = looping

    def state(self) -> dict[str, Any]:
        with self._lock:
            voice = self._last
            if voice is None:
                return {"token": None, "playing": False, "elapsed": 0}

            queued = None
            if voice is self._current:
                queued = self._output.voice_queued(voice.key)
            playing = voice is self._current and queued is not None
            heard = voice.fed - (queued or 0)
            return {"token": voice.token, "playing": playing, "elapsed": max(0, heard) / voice.rate}

    def _silence(self) -> None:
        """Stop the playing wave with a short fade. Call with the lock held."""
        voice, self._current = self._current, None
        if voice is not None:
            voice.stopped = True
            self._output.fade_voice(voice.key, round(FADE_SECONDS * voice.rate))

    def _start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(target=self._feed, name="pysar-wave-preview", daemon=True)
            self._thread.start()

    def _feed(self) -> None:
        while True:
            with self._lock:
                while self._current is None:
                    self._wake.wait()
                voice = self._current
            try:
                self._top_up(voice)
            except Exception:
                logger.exception("a wave failed to play")
                with self._lock:
                    if self._current is voice:
                        self._silence()
            time.sleep(FEED_SECONDS)

    def _top_up(self, voice: _Voice) -> None:
        """Keep enough rendered audio queued for uninterrupted playback.

        Apply loop changes before rendering more samples. Release the current
        voice when its queued audio has finished or the output has closed.
        """
        queued = self._output.voice_queued(voice.key)
        if queued is not None:
            heard = voice.fed - queued
            end = voice.follow_loop(heard)
            if end is not None:
                # The output has queued audio beyond the current loop iteration.
                # Fade the rest of this iteration and discard the later audio.
                self._output.fade_voice(voice.key, end - heard)
        if queued is not None and not voice.complete:
            lead = round(max(LEAD_SECONDS, 2 * self._output.callback_seconds) * voice.rate)
            if queued < lead:
                with self._lock:
                    if self._current is not voice:
                        return

                samples = voice.render(lead - queued)
                if not self._output.feed_voice(voice.key, samples, last=voice.complete):
                    queued = None
        if queued is None:
            # The Output dropped the voice. It played out, was stopped or the
            # device went away.
            with self._lock:
                if self._current is voice:
                    self._current = None


def _loop_seconds(row: dict[str, Any]) -> tuple[float, float] | None:
    """Return a row's loop start and end in seconds. None for a one-shot."""
    loop, rate = row["loop"], row["sampleRate"]
    if loop is None or rate <= 0:
        return None

    return loop[0] / rate, loop[1] / rate


def _pass_end(loop: tuple[float, float], frame: int) -> int:
    """Return the end frame of the loop iteration containing frame.

    loop contains the initial loop end and loop length in output frames.
    The first iteration ends at the loop end. Each later iteration ends one
    loop length after the previous one.
    """
    end, length = loop
    if frame <= end or length <= 0:
        return round(end)

    return round(end + math.ceil((frame - end) / length) * length)


def _faded(samples: bytes, frames: int) -> bytes:
    """Fade the last frames of 16-bit stereo samples to silence."""
    import numpy

    count = len(samples) // FRAME_BYTES
    frames = min(count, max(0, frames))
    if not frames:
        return samples

    pcm = numpy.frombuffer(samples, dtype=numpy.int16, count=count * 2)
    stereo = pcm.reshape(count, 2).astype(numpy.float32)
    stereo[count - frames :] *= numpy.linspace(1.0, 0.0, frames)[:, None]
    return stereo.astype(numpy.int16).tobytes()
