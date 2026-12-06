from typing import Any

from pysar_core.rendering import Rendering, SequenceRenderer

# Number of MIDI keys. A key mask has one bit per key.
KEYS = 128

# Block.notes stores (frame, combined key mask, per-track key masks).
Marker = tuple[int, str, list[dict[str, Any]]]


class HeldKeys:
    """Recorded key changes and held-note counts for a preview's audio history.

    Frame positions refer to the preview's rendering history. Changes are
    retained for seeking until the corresponding audio is discarded. Hold the
    preview's lock for every call.
    """

    def __init__(self) -> None:
        # Changes are (frame, track, key, down). _next identifies the first
        # change after the current read position. Earlier changes remain
        # available to reconstruct held keys after seeking.
        self._changes: list[tuple[int, int, int, bool]] = []
        self._next = 0

        # Note counts by (track, key) at the read position and history's start.
        self._held: dict[tuple[int, int], int] = {}
        self._held_at_base: dict[tuple[int, int], int] = {}

    def take(self, rendering: Rendering, catch_up: int) -> None:
        """Consume new key changes from the most recent rendering step.

        Ignore changes before catch_up because those frames were rendered
        previously and their key changes are already recorded.
        """
        renderer = rendering.renderer
        if not isinstance(renderer, SequenceRenderer) or not renderer.key_changes:
            return

        for change in renderer.key_changes:
            at = rendering.samples_at(change.frame)
            if at >= catch_up:
                self._changes.append((at, change.track, change.key, change.down))
        renderer.key_changes.clear()

    def rewind(self) -> None:
        """Go back to the keys held at the history's start."""
        self._held = dict(self._held_at_base)
        self._next = 0

    def press_until(self, frame: int) -> None:
        """Apply key changes up to frame."""
        while self._next < len(self._changes) and self._changes[self._next][0] <= frame:
            _, track, key, down = self._changes[self._next]
            self._next += 1
            change = 1 if down else -1
            count = self._held.get((track, key), 0) + change
            if count > 0:
                self._held[track, key] = count
            else:
                self._held.pop((track, key), None)

    def add_markers(self, notes: list[Marker], offset: int, first: int, count: int) -> None:
        """Append key markers for count frames starting at first.

        first is a frame in rendering history. offset is the matching frame in
        the output block. Later changes keep their relative offsets.
        """
        while self._next < len(self._changes) and self._changes[self._next][0] < first + count:
            at = self._changes[self._next][0]
            self.press_until(at)
            position = offset + max(0, at - first)
            marker = self.marker(position)
            if notes and notes[-1][0] == marker[0]:
                notes[-1] = marker
            elif not notes or notes[-1][2] != marker[2]:
                notes.append(marker)

    def marker(self, offset: int) -> Marker:
        """Return (offset, combined key mask, per-track masks) for held keys.

        offset is a frame in the output block. Tracks have "track" and "keys"
        fields, like {"track": 0, "keys": "01000000000000000000000000000000"}.
        Masks are 128-bit little-endian hex strings, or "" for no keys.
        """
        by_track: dict[int, int] = {}
        for track, key in self._held:
            if 0 <= key < KEYS:
                by_track[track] = by_track.get(track, 0) | 1 << key

        every = 0
        for keys in by_track.values():
            every |= keys
        tracks = [{"track": track, "keys": key_mask(keys)} for track, keys in sorted(by_track.items())]

        return offset, key_mask(every), tracks

    def drop(self, frame: int) -> None:
        """Drop key changes from frame on."""
        while self._changes and self._changes[-1][0] >= frame:
            self._changes.pop()
        self._next = min(self._next, len(self._changes))

    def trim(self) -> None:
        """Discard key changes before the current read position.

        Preserve the current held keys as the history's new starting state.
        Call this when the preview discards audio that has already played.
        """
        self._held_at_base = dict(self._held)
        del self._changes[: self._next]
        self._next = 0


def key_mask(keys: int) -> str:
    """Encode a 128-bit MIDI key mask as little-endian hexadecimal.

    Key 0 alone gives "01000000000000000000000000000000". No keys gives "".
    """
    return keys.to_bytes(KEYS // 8, "little").hex() if keys else ""
