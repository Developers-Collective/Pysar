from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from pysar_core.sequence.commands import TRACKS, Encoding
from pysar_core.sequence.events import Event, NoteOff, NoteOn, PlayerChange, PlayerParameter, TrackStart
from pysar_core.sequence.jaiseq import JaiPlayer
from pysar_core.sequence.player import Player
from pysar_core.sequence.playing import DEFAULT_TEMPO, DEFAULT_TIMEBASE
from pysar_core.sequence.tracks import MAX_VELOCITY, Track
from pysar_core.sequence.variables import s16

from pysar.ui.sequences import jaiseq_score, mml_text
from pysar.ui.sequences.mml_text import COMMENT, Reading
from pysar.ui.sequences.score_events import (
    EVENT_KINDS,
    EX_EVENT_KINDS,
    Evented,
    Marked,
    _written,
    editable,
    event_commands,
    event_kinds,
    mark_commands,
)
from pysar.ui.sequences.score_readings import draft_reading

# Event metadata and draft compilation exposed alongside score tracing.
__all__ = ["EVENT_KINDS", "EX_EVENT_KINDS", "_written", "draft_reading"]

# The most notes, marks, events and tempo changes one score holds.
MAX_NOTES = 30_000
MAX_MARKS = 10_000
MAX_EVENTS = 30_000
MAX_TEMPOS = 4096

# Round score and overview timestamps to 0.1 ms.
DIGITS = 4


def tracer_of(player: Any, reading: Reading) -> "ScoreTracer":
    """Attach a score tracer appropriate for the player's sequence format."""
    if isinstance(player, JaiPlayer):
        return jaiseq_score.JaiTracer(player, reading, MAX_MARKS)

    return Tracer(player, reading)


# A mark as (seconds, tick, line, track, kind, name).
_Mark = tuple[float, int, int, int, str, str | None]


# Event timing and source, with an optional evaluated value and ramp ticks.
_Run = tuple[float, int, int, Evented, int | None, int]

# The signature of Player.note_on(track, key, velocity, length).
_NoteOn = Callable[[Track, int, int, int], None]


class ScoreTracer(Protocol):
    """The playback records required to construct a sequence score.

    The notes list contains each NoteOn's command index in playback order.
    The events list holds control changes and remains empty for JaiSeq. The
    cut flag indicates that the mark or event limit was reached.
    """

    player: Any
    reading: Reading
    notes: list[int]
    marks: list[_Mark]
    events: list[Any]
    cut: bool
    first_track: int

    @property
    def positions(self) -> dict[Any, int]:
        """Map every item of the played sequence to its index."""
        ...


@dataclass(eq=False)
class Tracer:
    """Record SEQ playback commands for score notes, marks and events.

    pysar_core's player has no hooks, so this replaces the player's note_on()
    and the interpreter's run_next() on the instances. note_on() appends the
    NoteOn last, and the track's position is then one past the note command.
    The value a random or a variable gives an event is captured by wrapping the
    interpreter's _value_of() during the run.
    """

    player: Player
    reading: Reading
    notes: list[int] = field(default_factory=list)
    marks: list[_Mark] = field(default_factory=list)
    events: list[_Run] = field(default_factory=list)
    cut: bool = False

    # The track a pass starts on. It opens at the pass's start label.
    first_track: int = 0

    @property
    def positions(self) -> dict[Any, int]:
        return self.player.positions

    def __post_init__(self) -> None:
        player = self.player
        interpreter = player._interpreter
        traced_note_on = self._traced_note_on(player.note_on)
        traced_run_next = self._traced_run_next(interpreter.run_next)
        player.note_on = traced_note_on  # type: ignore[method-assign]
        interpreter.run_next = traced_run_next  # type: ignore[method-assign]

    def _traced_note_on(self, note_on: _NoteOn) -> _NoteOn:
        """Return a note callback that records each emitted NoteOn's command."""
        player, notes = self.player, self.notes

        def traced_note_on(track: Track, key: int, velocity: int, length: int) -> None:
            # Read the list each call. The player starts a new one every tick.
            events = player._events
            count = len(events)
            note_on(track, key, velocity, length)
            if len(events) > count and type(events[-1]) is NoteOn:
                notes.append(track.position - 1)

        return traced_note_on

    def _traced_run_next(self, run_next: Callable[[Track], bool]) -> Callable[[Track], bool]:
        """Return a runner that records score marks and control changes."""
        player, reading = self.player, self.reading
        marked = mark_commands(player.items, player.positions, reading)
        evented = event_commands(player.items, reading, player.dialect)
        interpreter = player._interpreter
        value_of = interpreter._value_of
        marks, events = self.marks, self.events

        def traced_run_next(track: Track) -> bool:
            position = track.position
            found = marked.get(position)
            if found is not None:
                if len(marks) < MAX_MARKS:
                    self._mark(track, found)
                else:
                    self.cut = True
            event = evented.get(position)

            # A command that an if prefix skips doesn't run and makes no event.
            if event is None or event.conditional and not track.compare:
                return run_next(track)

            if len(events) >= MAX_EVENTS:
                self.cut = True
                return run_next(track)

            if event.plain:
                events.append((player.time, player.tick, track.number, event, None, event.ramp or 0))
                return run_next(track)

            at, tick = player.time, player.tick
            done, taken = _run_taking(interpreter, run_next, value_of, track)
            ramp = event.ramp
            if ramp is None:
                ramp = 0
                if event.ramped and len(taken) > 1:
                    ramp = max(0, s16(taken[1]))
            value = taken[0] if taken else None
            events.append((at, tick, track.number, event, value, ramp))
            return done

        return traced_run_next

    def _mark(self, track: Track, marked: Marked) -> None:
        player, marks = self.player, self.marks
        at, tick = player.time, player.tick
        if marked.label is not None:
            name, line = marked.label
            marks.append((at, tick, line, track.number, "label", name))

        # A command that an if prefix skips doesn't run and gets no mark.
        kind = marked.kind
        if kind is None or marked.conditional and not track.compare:
            return

        if kind == "opentrack":
            number = marked.track
            assert number is not None

            # Match the interpreter: only reserved tracks can be opened.
            other = player.tracks[number] if number < TRACKS else None
            if other is not None and other is not track:
                marks.append((at, tick, marked.line, number, kind, marked.name))
            return

        marks.append((at, tick, marked.line, track.number, kind, marked.name))


def _run_taking(
    interpreter: Any, run_next: Callable[[Track], bool], value_of: Any, track: Track
) -> tuple[bool, list[int]]:
    """Run a track's next command and capture its argument values.

    Returns:
        The command result and evaluated arguments in order: value then time.
    """
    taken: list[int] = []

    def taking(track: Track, argument: Any, encoding: Encoding, *, flow: bool = False) -> int:
        value = value_of(track, argument, encoding, flow=flow)
        taken.append(value)
        return value

    interpreter._value_of = taking
    try:
        done = run_next(track)
    finally:
        del interpreter._value_of
    return done, taken


def score_of(
    events: list[Event],
    tracer: ScoreTracer,
    lengths: dict[int, float | None],
    overview: dict[str, Any],
    until: float,
) -> dict[str, Any]:
    """Build the page's SequenceScore from one simulated playback pass.

    Args:
        lengths: Each voice's natural duration in seconds. None means that no
            natural end is known.
        overview: The same pass's overview supplying duration, loop and tracks.
        until: The display end time in seconds for notes still held after
            simulation, unless their wave ends or their release starts sooner.
    """
    played = _played(events, tracer)
    notes = []
    for track, tick, at, released, key, velocity, line, voice in played.notes:
        end = note_end(played.started[voice], released, lengths.get(voice), until)
        end = max(end, at)
        notes.append(
            {
                "track": track,
                "tick": tick,
                "at": round_seconds(at),
                "end": round_seconds(end),
                "key": key,
                "velocity": velocity,
                "line": line,
            }
        )

    marks = []
    for at, tick, line, track, kind, name in _marks(tracer, played.first):
        marks.append({"at": round_seconds(at), "tick": tick, "line": line, "track": track, "kind": kind, "name": name})
    tracks = [{"track": track["track"], "programs": track["programs"]} for track in overview["tracks"]]
    tempo = _tempo(played.tempo)
    controls, kinds = _events(tracer)
    return {
        "seconds": overview["seconds"],
        "loop": overview["loop"],
        "holds": overview["holds"],
        "cut": overview["cut"],
        "timebase": played.timebase,
        "tempo": tempo,
        "tracks": tracks,
        "notes": notes,
        "marks": marks,
        "events": controls,
        "eventKinds": kinds,
        "truncated": played.truncated,
    }


@dataclass(slots=True)
class _Played:
    """The notes, tempo changes and initial track of a simulated performance.

    Each note is [track, tick, at, end, key, velocity, line, voice]. at and end
    are seconds from the pass start. end is None until a note-off or tied
    continuation ends the span. started maps voices to their first note times.
    Each tempo change is [tick, seconds, BPM]. first is the event that opened
    the pass's first track. truncated is True when a score limit dropped notes,
    marks or events.
    """

    notes: list[list[Any]]
    started: dict[int, float]
    tempo: list[list[Any]]
    timebase: int
    first: TrackStart | None
    truncated: bool


def _played(events: list[Event], tracer: ScoreTracer) -> _Played:
    """Collect a pass's notes with source lines and its tempo changes.

    Keep at most MAX_NOTES notes. The result also records the initial timebase
    and the event that opened the first track.
    """
    lines, places = tracer.reading.lines, tracer.notes

    # Map each voice to its last note index, or -1 if the note was dropped.
    notes: list[list[Any]] = []
    latest: dict[int, int] = {}
    started: dict[int, float] = {}
    tempo: list[list[Any]] = []
    timebase = DEFAULT_TIMEBASE
    first: TrackStart | None = None
    truncated = tracer.cut
    count = 0
    for event in events:
        if isinstance(event, NoteOn):
            place = places[count]
            count += 1
            if event.continues:
                # A tied voice changes key here, ending its previous score note.
                index = latest.get(event.voice, -1)
                if index >= 0 and notes[index][3] is None:
                    notes[index][3] = event.time
            else:
                started[event.voice] = event.time
            if len(notes) < MAX_NOTES:
                latest[event.voice] = len(notes)
                velocity = min(max(event.velocity, 0), MAX_VELOCITY)
                notes.append(
                    [event.track, event.tick, event.time, None, event.key, velocity, lines[place], event.voice]
                )
            else:
                latest[event.voice] = -1
                truncated = True
        elif isinstance(event, NoteOff):
            index = latest.get(event.voice, -1)

            # The note's release starts here, or the note stops at once.
            if index >= 0 and notes[index][3] is None:
                notes[index][3] = event.time
        elif isinstance(event, PlayerChange):
            if event.parameter is PlayerParameter.TEMPO:
                # Keep one effective tempo change per tick and omit repeats.
                if tempo and tempo[-1][0] == event.tick:
                    tempo.pop()
                if not tempo or tempo[-1][2] != event.value:
                    tempo.append([event.tick, event.time, event.value])
            elif event.parameter is PlayerParameter.TIMEBASE and event.tick == 0:
                timebase = event.value
        elif isinstance(event, TrackStart) and first is None and event.track == tracer.first_track:
            first = event
    return _Played(notes, started, tempo, timebase, first, truncated)


def _marks(tracer: ScoreTracer, first: TrackStart | None) -> list[_Mark]:
    """Get the tracer's marks, preceded by the first track's opening."""
    if first is None:
        return tracer.marks

    entry = tracer.reading.entry
    place = tracer.positions.get(first.command)
    name = None
    if entry is not None:
        name, line = entry
    elif place is not None:
        line = tracer.reading.lines[place]
    else:
        line = 1
    opening = (first.time, first.tick, line, first.track, "opentrack", name)
    return [opening, *tracer.marks]


def note_end(start: float, released: float | None, length: float | None, until: float) -> float:
    """Return a note's displayed end time, capped at until.

    Use the earliest of released, natural wave end and the display cap.
    Release tails are excluded. All times and lengths are in seconds.

    Args:
        start: When the note's voice started.
        released: When the note was released or continued by a tied note.
            None means neither happened during the pass.
        length: Natural wave duration, or None when no end is known.
    """
    end = until
    if length is not None:
        end = start + length
    if released is not None:
        end = min(released, end)
    return min(end, until)


def _events(tracer: ScoreTracer) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Build a pass's SequenceScore events and the eventKinds they use."""
    runs = tracer.events
    if not runs:
        return [], {}

    rows = mml_text.lines(tracer.reading.text)

    # Cache source parsing for lines reached more than once during playback.
    codes: dict[int, tuple[str, bool]] = {}
    events: list[dict[str, Any]] = []
    for at, tick, track, event, taken, ramp in runs:
        line = event.line
        found = codes.get(line)
        if found is None:
            code = ""
            if 0 < line <= len(rows):
                code = COMMENT.split(rows[line - 1], maxsplit=1)[0].strip()
            found = codes[line] = (code, editable(code, event.kind))
        made: dict[str, Any] = {
            "track": track,
            "tick": tick,
            "at": round_seconds(at),
            "line": line,
            "kind": event.kind,
            "value": event.value,
            "text": found[0],
            "editable": event.plain and not event.conditional and found[1],
        }
        if taken is not None and not isinstance(event.value, int):
            made["played"] = taken
        if ramp:
            made["ramp"] = ramp
        events.append(made)
    known = event_kinds(tracer.player.dialect)
    kinds = {}
    for event in events:
        kind = event["kind"]
        kinds[kind] = known[kind]
    return events, kinds


def _tempo(changes: list[list[Any]]) -> list[dict[str, Any]]:
    """Build the tempo map from [tick, seconds, BPM] changes.

    Start at tick zero. When thinning is needed, changes within 1/MAX_TEMPOS
    of the total tick span replace the previous kept change's BPM.
    """
    if not changes or changes[0][0] > 0:
        changes = [[0, 0.0, DEFAULT_TEMPO], *changes]
    if len(changes) > MAX_TEMPOS:
        # Keep the initial tempo even when later changes need thinning.
        closest = changes[-1][0] / MAX_TEMPOS
        kept = [list(changes[0])]
        for tick, at, bpm in changes[1:]:
            if len(kept) > 1 and tick - kept[-1][0] < closest:
                kept[-1][2] = bpm
            else:
                kept.append([tick, at, bpm])
        changes = kept
    return [{"tick": tick, "at": round_seconds(at), "bpm": bpm} for tick, at, bpm in changes]


def nothing() -> dict[str, Any]:
    """Return an empty score with the default tempo and timebase."""
    return {
        "seconds": 0,
        "loop": None,
        "holds": False,
        "cut": None,
        "timebase": DEFAULT_TIMEBASE,
        "tempo": [{"tick": 0, "at": 0, "bpm": DEFAULT_TEMPO}],
        "tracks": [],
        "notes": [],
        "marks": [],
        "events": [],
        "eventKinds": {},
        "truncated": False,
    }


def round_seconds(seconds: float) -> float:
    """Round seconds to DIGITS decimal places for the page."""
    return round(seconds, DIGITS)
