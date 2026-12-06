from dataclasses import dataclass
from typing import Any

from pysar_core.codec.resampling import StreamResampler
from pysar_core.rendering import CHANNELS


@dataclass(eq=False, slots=True)
class Block:
    """Rendered stereo audio with playback positions and held-key markers."""

    # 16-bit stereo in native byte order, as sounddevice takes it.
    samples: bytes
    frames: int
    sample_rate: int

    # (block frame, position in seconds) at the start and at each loop jump.
    spans: list[tuple[int, float]]

    # (block frame, combined key mask, per-track key masks) at each key change.
    notes: list[tuple[int, str, list[dict[str, Any]]]]

    # Source rendering id and starting frame within that rendering.
    rendering: int
    first: int
    ended: bool

    # Final duration found by rendering, for sounds without a timing result.
    length: float | None

    # Source frames per output frame. Resampling changes this ratio.
    step: float = 1.0

    def rendering_frame(self, frame: int) -> int:
        """Map a block frame to a frame of the rendering."""
        return self.first + round(frame * self.step)

    def position(self, frame: int) -> float:
        """Return a block frame's position in the sound in seconds."""
        at, seconds = self.spans[0]
        for span in self.spans:
            if span[0] > frame:
                break

            at, seconds = span

        return seconds + (frame - at) / self.sample_rate

    def keys(self, frame: int) -> tuple[str, list[dict[str, Any]]]:
        """Return (combined key mask, per-track masks) at a block frame.

        Masks are 128-bit little-endian hex strings. Each track entry has
        "track" and "keys" fields. Return ("", []) when no keys are recorded.
        """
        keys: tuple[str, list[dict[str, Any]]] = ("", [])
        for at, every, tracks in self.notes:
            if at > frame:
                break

            keys = every, tracks

        return keys


class Converter:
    """A streaming resampler from the console's rate to the output device rate.

    Resampling the completed stereo mix is cheaper than rendering every voice
    at the device rate. Large sequences approached real time with per-voice
    conversion. Handling conversion here also avoids CoreAudio's problems
    with unusual console sample rates.
    """

    def __init__(self, from_rate: float, to_rate: int) -> None:
        self.from_rate, self.to_rate = from_rate, to_rate
        self._step = from_rate / to_rate
        self._resampler = None
        if round(from_rate) != to_rate:
            self._resampler = StreamResampler(from_rate, to_rate, CHANNELS)

    def reset(self) -> None:
        """Reset resampler state for a discontinuity, like after a seek."""
        if self._resampler is not None:
            self._resampler.reset()

    def convert(self, block: Block) -> Block:
        """Return the block at the device's rate.

        The last block of a sound also gets the resampler's tail.
        """
        if self._resampler is None:
            return block

        samples = self._resampler.process(block.samples)
        if block.ended:
            samples += self._resampler.flush()

        frames = len(samples) // (CHANNELS * 2)
        scale = 1 / self._step
        spans = [(round(at * scale), seconds) for at, seconds in block.spans]
        notes = [(round(at * scale), every, tracks) for at, every, tracks in block.notes]

        return Block(
            samples,
            frames,
            self.to_rate,
            spans,
            notes,
            block.rendering,
            block.first,
            block.ended,
            block.length,
            self._step,
        )
