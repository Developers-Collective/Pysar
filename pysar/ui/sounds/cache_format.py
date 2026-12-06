import math
from dataclasses import dataclass, field
from typing import Any

from pysar_core.sequence.heard_ahead import Ahead
from pysar_core.sequence.loops import Loop
from pysar_core.sounds.timing import Duration

from pysar.ui.common import is_int

FORMAT = 2

# Reject entries with implausibly large sound counts.
MAX_SOUNDS = 1 << 20

# A sound's cached sound_facts.Facts: missing reason, empty reason, holds,
# loops and tracks.
Kept = tuple[str | None, str | None, bool, bool, int]
NOTHING: Kept = (None, None, False, False, 0)

# Reject stream track counts that do not fit in one byte.
MAX_TRACKS = 255
_HOLDS, _LOOPS = 1, 2

# Cached Duration.ahead spares the renderer from playing the sequence ahead
# again when playback starts. Older entries may have no ahead data.
Timed = Duration

# Matches SequenceOverview in web/shared/sequences.ts.
Overview = dict[str, Any]

MAX_OVERVIEWS = 32


@dataclass(frozen=True)
class Entry:
    """The sound analysis retained on disk for one archive.

    count is the archive's sound count. sounds omits entries equal to NOTHING.
    unknown contains sound IDs whose analysis must resume on the next open.
    durations stores sequence timing for the player. overviews stores sequence
    overviews with the most recently used first. overviews_version identifies
    the code that produced them.

    surroundings fingerprints files that supply external archive data. folder
    records the archive's directory so cached facts about external streams
    are discarded after a move.
    """

    count: int
    sounds: dict[int, Kept] = field(default_factory=dict)
    surroundings: Any = None
    folder: str | None = None
    unknown: frozenset[int] = frozenset()
    durations: dict[int, Timed] = field(default_factory=dict)
    overviews: dict[int, Overview] = field(default_factory=dict)
    overviews_version: str | None = None

    def of(self, sound_id: int) -> Kept:
        """Return the cached facts of a sound, NOTHING for one without any."""
        return self.sounds.get(sound_id, NOTHING)


def is_overview(value: Any) -> bool:
    """Return whether a value has the basic shape of a sequence overview."""
    return (
        isinstance(value, dict)
        and "error" not in value
        and isinstance(value.get("tracks"), list)
        and isinstance(value.get("tempo"), list)
        and all(isinstance(track, dict) for track in value["tracks"])
    )


def encode(entry: Entry, key: str, version: str) -> dict[str, Any]:
    """Encode a cache entry as a JSON-compatible dictionary."""
    reasons: dict[str, int] = {}

    def reason(text: str | None) -> int:
        return -1 if text is None else reasons.setdefault(text, len(reasons))

    sounds = []
    for sound_id, facts in sorted(entry.sounds.items()):
        if facts == NOTHING:
            continue

        missing, empty, holds, loops, tracks = facts
        bits = 0
        if holds:
            bits |= _HOLDS
        if loops:
            bits |= _LOOPS
        missing_reason = reason(missing)
        empty_reason = reason(empty)
        sounds.append([sound_id, bits, missing_reason, empty_reason, tracks])

    encoded = {
        "format": FORMAT,
        "key": key,
        "version": version,
        "count": entry.count,
        "folder": entry.folder,
        "surroundings": entry.surroundings,
        "reasons": list(reasons),
        "sounds": sounds,
    }
    if entry.unknown:
        encoded["unknown"] = _runs(entry.unknown)
    if entry.durations:
        timed = sorted(entry.durations.items())
        encoded["durations"] = [_timed_row(sound_id, duration) for sound_id, duration in timed]
    if entry.overviews:
        # Preserve most-recently-used order across cache writes.
        encoded["overviews"] = {
            "version": entry.overviews_version,
            "sounds": [[sound_id, overview] for sound_id, overview in entry.overviews.items()],
        }

    return encoded


def decode(data: Any, key: str, version: str) -> Entry | None:
    """Validate and decode a stored cache entry.

    Returns:
        The entry if its format, key and version match. Return None if a
        validation check fails.

    Raises:
        ValueError, TypeError, LookupError or AttributeError: If malformed
            data cannot be decoded. Callers must also handle these failures.
    """
    if not isinstance(data, dict) or data.get("format") != FORMAT or data.get("key") != key:
        return None

    if data.get("version") != version:
        return None

    count = data["count"]
    if not is_int(count) or not 0 <= count <= MAX_SOUNDS:
        return None

    folder = data.get("folder")
    if folder is not None and not isinstance(folder, str):
        return None

    found = _sounds(data["reasons"], data["sounds"], count)
    unknown = _unknown(data.get("unknown", []), count)
    durations = _durations(data.get("durations", []), count)
    drawn = _overviews(data.get("overviews", {"version": None, "sounds": []}), count)
    if found is None or unknown is None or durations is None or drawn is None:
        return None

    if unknown.intersection(found):
        return None

    overviews_version, overviews = drawn
    if not overviews:
        overviews_version = None
    surroundings = _frozen(data.get("surroundings"))

    return Entry(count, found, surroundings, folder, unknown, durations, overviews, overviews_version)


def _sounds(reasons: Any, sounds: Any, count: int) -> dict[int, Kept] | None:
    """Decode compact sound rows and resolve their missing and empty reasons."""
    if not isinstance(reasons, list) or not isinstance(sounds, list):
        return None

    if not all(isinstance(each, str) for each in reasons):
        return None

    def reason(index: Any) -> str | None:
        if not is_int(index) or not -1 <= index < len(reasons):
            raise ValueError(f"reason index must be -1 to {len(reasons) - 1}, got {index!r}")

        return None if index == -1 else reasons[index]

    found: dict[int, Kept] = {}
    for each in sounds:
        sound_id, bits, missing, empty, tracks = each
        if not is_int(sound_id) or not 0 <= sound_id < count or not is_int(bits) or bits & ~(_HOLDS | _LOOPS):
            return None

        if not is_int(tracks) or not 0 <= tracks <= MAX_TRACKS:
            return None

        missing_reason = reason(missing)
        empty_reason = reason(empty)
        found[sound_id] = (missing_reason, empty_reason, bool(bits & _HOLDS), bool(bits & _LOOPS), tracks)

    return found


def _unknown(runs: Any, count: int) -> frozenset[int] | None:
    """Decode [start, stop) ranges identifying sounds awaiting analysis."""
    unknown: set[int] = set()
    for start, stop in runs:
        if not is_int(start) or not is_int(stop) or not 0 <= start < stop <= count:
            return None

        unknown.update(range(start, stop))

    return frozenset(unknown)


def _durations(rows: Any, count: int) -> dict[int, Timed] | None:
    """Decode cached sequence durations, or return None for damaged rows."""
    durations: dict[int, Timed] = {}
    for row in rows:
        if not isinstance(row, list) or len(row) not in (6, 7):
            return None

        sound_id, seconds, start, end, holds, heard = row[:6]
        if (
            not is_int(sound_id)
            or not 0 <= sound_id < count
            or not isinstance(holds, bool)
            or not isinstance(heard, bool)
        ):
            return None

        if (
            not _is_time(seconds, None)
            or not _is_time(start, None)
            or not _is_time(end, None)
            or (start is None) != (end is None)
        ):
            return None

        loop = None if start is None else (start, end)
        ahead = None
        if len(row) == 7:
            ahead = _ahead(row[6])
        durations[sound_id] = Duration(seconds, loop, holds, heard, ahead=ahead)

    return durations


def _overviews(drawn: Any, count: int) -> tuple[str | None, dict[int, Overview]] | None:
    """Decode the overview version and sound-ID mapping in stored order."""
    version, rows = drawn["version"], drawn["sounds"]
    if not isinstance(version, str | None) or not isinstance(rows, list) or len(rows) > MAX_OVERVIEWS:
        return None

    overviews: dict[int, Overview] = {}
    for sound_id, overview in rows:
        if not is_int(sound_id) or not 0 <= sound_id < count or sound_id in overviews or not is_overview(overview):
            return None

        overviews[sound_id] = overview

    return version, overviews


def _timed_row(sound_id: int, duration: Duration) -> list[Any]:
    """Encode a duration as a positional row for the disk cache."""
    row = [sound_id, duration.seconds, *(duration.loop or (None, None)), duration.holds, duration.heard]
    if duration.ahead is not None:
        ahead: list[Any] = []
        for value in duration.ahead:
            if isinstance(value, Loop):
                value = {"loop": list(_loop_values(value))}
            ahead.append(value)
        row.append(ahead)

    return row


def _loop_values(loop: Loop) -> tuple[Any, ...]:
    return loop.start_tick, loop.start_time, loop.end_tick, loop.end_time, loop.exact, loop.random


def _ahead(data: Any) -> Ahead | None:
    """Decode a cached Duration.ahead.

    Returns:
        The values, or None if they do not match the installed Ahead type.
    """
    if not isinstance(data, list) or len(data) != len(Ahead._fields):
        return None

    values: list[Any] = []
    for value in data:
        if isinstance(value, dict):
            value = _loop(value.get("loop"))
            if value is None:
                return None
        elif value is not None and not is_int(value):
            return None

        values.append(value)

    try:
        return Ahead(*values)
    except TypeError:
        return None


def _loop(found: Any) -> Loop | None:
    """Decode a cached loop, or return None for damaged values."""
    if not isinstance(found, list) or len(found) != 6:
        return None

    start_tick, start_time, end_tick, end_time, exact, random = found
    if not (
        is_int(start_tick)
        and is_int(end_tick)
        and _is_time(start_time, None)
        and _is_time(end_time, None)
        and isinstance(exact, bool)
        and isinstance(random, bool)
    ):
        return None

    return Loop(start_tick, start_time, end_tick, end_time, exact, random)


def _runs(ids: frozenset[int]) -> list[list[int]]:
    """Encode sound IDs as [start, stop) ranges of consecutive IDs."""
    runs: list[list[int]] = []
    for each in sorted(ids):
        if runs and runs[-1][1] == each:
            runs[-1][1] = each + 1
        else:
            runs.append([each, each + 1])

    return runs


def _frozen(value: Any) -> Any:
    """Convert nested JSON lists to tuples for cache token comparisons."""
    if isinstance(value, list):
        return tuple(_frozen(each) for each in value)

    return value


def _is_time(value: Any, missing: Any) -> bool:
    """Return whether a value is a number of seconds, or is missing.

    A number of seconds is finite and not negative.
    """
    if value is missing:
        return True

    return isinstance(value, int | float) and not isinstance(value, bool) and math.isfinite(value) and value >= 0
