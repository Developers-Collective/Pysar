"""Tie the notes of one pass of a sequence sound to the lines of its MML.

score_of() builds the SequenceScore (web/shared/sequences.ts) for the editor's lanes.
Clicking a note jumps to the command that played it. The cursor's line highlights every
note that line played, however often the code ran it.

The pass is the overview's (sequence_overview.py). Both come from one player run on the
overview's thread, so seconds, loop, holds and cut match the player bar. While the player
runs, Tracer records each note's command and the commands worth a mark by index. The
Reading maps indices to lines.

Lines are those of the text the editor shows: getSequenceSource's text (source_reading())
including any label injected for an unlabelled start, or a draft's own text
(draft_reading()). A file shared by many sounds, like a DS sequence archive, has one text.

Notes: only audible notes count. Notes without an instrument or on a muted track are left
out. A note lasts until released, else until its wave ends (one-shots), else until the end
of the pass (held notes, notes still sounding at the loop end). Ties and monophonic tracks
keep the voice across notes. Each note command still gets its own note ending where the
next starts, so every line has its own notes.

Marks: reaching a label (the first label before the command, at the label's line),
loop_start, loop_end, a jump or call (named by its target label), tempo and opened tracks.
Track 0 opens at the start label's line. Other tracks open at their open_track, named by
their target label. Commands skipped by an if prefix get no mark, but their labels do.

Events: every command the dialect knows that sets a track or player control (EVENT_KINDS,
named as in the SDK except prg is "program"). Each has its command's line, its value as
written (a random's range or a variable's number), the value the player took if not plain,
and the line's code. An event is editable when its value is a plain number on its line:
no _if, _r or _v and no expression. eventKinds lists each kind's command and value range
in the dialect (0-127 for a volume, 1-1023 for a Wii tempo). If-skipped commands are no
events either.

Limits: the first MAX_NOTES notes, MAX_MARKS marks and MAX_EVENTS events, with truncated
set past them. The tempo map starts at tick 0 and is thinned to MAX_TEMPOS changes.
"""

import re
import threading
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from pysar_core import SequenceSound, Variation
from pysar_core.handles import Archive
from pysar_core.sequence.bytecode import Sequence
from pysar_core.sequence.commands import (TRACKS, Command, Encoding, ExCommand, ExOpcode, Jump, Opcode, OpenTrack, Random,
                                       Simple, Variable, encoding_of)
from pysar_core.sequence.dialect import Dialect
from pysar_core.sequence.events import Event, NoteOff, NoteOn, PlayerChange, PlayerParameter, TrackStart
from pysar_core.sequence.interpreter import MAX_PROGRAM, MAX_TEMPO
from pysar_core.sequence.mml import key_of, listing
from pysar_core.sequence.mml.names import CONSTANTS, EX_NAMES, NAMES, SWITCH_NAMES
from pysar_core.sequence.player import Player
from pysar_core.sequence.playing import DEFAULT_TEMPO, DEFAULT_TIMEBASE
from pysar_core.sequence.tracks import MAX_ENVELOPE, MAX_VELOCITY, Track
from pysar_core.sequence.variables import s16

from pysar_core.sequence.jaiseq import JaiPlayer
from pysar_core.sequence.languages import SeqLanguage, language_of

from pysar.ui.common import UserError
from pysar.ui.sequences import jaiseq_editing, jaiseq_score, mml_text
from pysar.ui.sequences.mml_text import COMMENT, MAX_SOURCE, TOO_LONG, Reading, reading_of
from pysar.ui.sequences.sequence_flow import BRANCHES
from pysar.ui.sequences.sequences import entry_label, start_labels, with_start_label

# Per-score limits
MAX_NOTES = 30_000
MAX_MARKS = 10_000
MAX_EVENTS = 30_000
MAX_TEMPOS = 4096
# Seconds sent to the page are rounded to 0.1 ms, in the score and the overview
DIGITS = 4
# Mark kind by Simple command opcode
SIMPLE_MARKS = {Opcode.LOOP_START: "loop_start", Opcode.LOOP_END: "loop_end", Opcode.TEMPO: "tempo"}
# _listing() cache size
MAX_LISTINGS = 4

# Event kind by Simple command opcode. SDK names, except prg is "program".
EVENT_KINDS: dict[int, str] = {
    opcode: "program" if opcode == Opcode.PRG else NAMES[opcode]
    for opcode in (
        Opcode.PRG, Opcode.BANK_SELECT, Opcode.VOLUME, Opcode.VOLUME2, Opcode.MAIN_VOLUME, Opcode.PAN, Opcode.INIT_PAN,
        Opcode.SURROUND_PAN, Opcode.TEMPO, Opcode.PITCH_BEND, Opcode.BEND_RANGE, Opcode.TRANSPOSE, Opcode.MOD_DEPTH,
        Opcode.MOD_SPEED, Opcode.MOD_RANGE, Opcode.MOD_TYPE, Opcode.MOD_DELAY, Opcode.MOD_PHASE, Opcode.MOD_CURVE,
        Opcode.MOD_PERIOD, Opcode.PORTA, Opcode.PORTA_SW, Opcode.PORTA_TIME, Opcode.SWEEP_PITCH, Opcode.MUTE,
        Opcode.DAMPER, Opcode.ATTACK, Opcode.DECAY, Opcode.SUSTAIN, Opcode.RELEASE, Opcode.ENV_HOLD, Opcode.PRIO,
        Opcode.VELOCITY_RANGE, Opcode.LPF_CUTOFF, Opcode.BIQUAD_TYPE, Opcode.BIQUAD_VALUE, Opcode.MAINSEND,
        Opcode.FXSEND_A, Opcode.FXSEND_B, Opcode.FXSEND_C, Opcode.FRONT_BYPASS,
    )
}
# Extended commands for the 3DS's LFOs 2 to 4
EX_EVENT_KINDS: dict[int, str] = {
    opcode: EX_NAMES[opcode]
    for opcode in (*range(ExOpcode.MOD2_CURVE, ExOpcode.MOD4_RANGE + 1),
                   *range(ExOpcode.MOD2_DELAY, ExOpcode.MOD4_PERIOD + 1))
}
# Meaningful value ranges where they're narrower than the argument's encoding. Volumes,
# pans, sends and envelopes stop at 127. Mute modes and LFO targets are a handful.
_FULL = (0, 127)
_MEANINGFUL: dict[int, tuple[int, int]] = {
    Opcode.PRG: (0, MAX_PROGRAM),
    **dict.fromkeys((Opcode.VOLUME, Opcode.VOLUME2, Opcode.MAIN_VOLUME, Opcode.PAN, Opcode.INIT_PAN,
                     Opcode.SURROUND_PAN, Opcode.VELOCITY_RANGE, Opcode.DAMPER, Opcode.MAINSEND, Opcode.FXSEND_A,
                     Opcode.FXSEND_B, Opcode.FXSEND_C, Opcode.PORTA), _FULL),
    **dict.fromkeys((Opcode.ATTACK, Opcode.DECAY, Opcode.SUSTAIN, Opcode.RELEASE, Opcode.ENV_HOLD),
                    (0, MAX_ENVELOPE)),
    Opcode.MUTE: (0, 3),
    Opcode.MOD_TYPE: (0, 2),
    Opcode.PORTA_SW: (0, 1),
}
_EX_TYPES = {ExOpcode.MOD2_TYPE, ExOpcode.MOD3_TYPE, ExOpcode.MOD4_TYPE}
# Commands that ramp over a time prefix's ticks. _TIMED_VOLUMES ramp only in dialects
# with timed volumes.
_RAMPED = {Opcode.VOLUME, Opcode.PAN, Opcode.SURROUND_PAN, Opcode.PITCH_BEND}
_TIMED_VOLUMES = {Opcode.VOLUME2, Opcode.MAIN_VOLUME}
# Values an edit can overwrite: decimal or hex numbers. _editable() also takes constants
# like MUTE_STOP and notes for porta.
_NUMBER = re.compile(r"-?[0-9]+|0[xX][0-9a-fA-F]+")
_RAW = ("raw", ".raw")


_LISTINGS: "OrderedDict[int, _Listing]" = OrderedDict()
_LISTINGS_LOCK = threading.Lock()


def source_reading(sound: SequenceSound) -> Reading:
    """Get the Reading of the MML the editor shows for a sound, as Sequences.source() builds it.

    JaiSeq sounds go through jaiseq_score.py.

    Raises:
        PysarCoreError: If the sequence can't be read.
        UserError: If the text is too long for the editor.
    """
    if jaiseq_editing.is_jaiseq(sound):
        reading: Reading = jaiseq_score.source_reading(sound)
        return reading
    sequence = sound.sequence
    listed = _listing(sequence)
    text, lines, labels = listed.text, listed.lines, listed.labels
    entry = entry_label(sound, listed.starts)
    if entry is None:
        text, lines, entry = with_start_label(sound, sequence, text, lines)
        labels = list(mml_text.labels(text))
    if len(text) > MAX_SOURCE:
        raise UserError(TOO_LONG)
    return reading_of(labels, lines, entry, text)


def draft_reading(archive: Archive, text: str, symbol: str,
                  sound: SequenceSound | None = None) -> tuple[Variation, Reading]:
    """Get how a sound plays a draft from a label, with the draft's Reading.

    Matches sequences.draft_variation(). JaiSeq drafts go through jaiseq_score.py.

    Args:
        symbol: The label's symbol (SequenceFlowLabel).

    Raises:
        UserError: For the first mistake in the text, or if it has no such label.
    """
    if not isinstance(language_of(archive.family), SeqLanguage):
        variation, reading = jaiseq_score.draft_reading(archive, text, symbol, sound)
        return variation, reading
    read, mistakes = mml_text.read(text, archive.family)
    if read is None:
        line, message = mistakes[0]
        raise UserError(f"Line {line}: {message}")
    sequence, lines = read.sequence, read.lines
    labels = list(mml_text.labels(text))
    label = next((label for label in labels if label.symbol == symbol), None)
    if label is None:
        raise UserError(f"The sequence has no label {symbol.split('::')[-1]}.")
    if label.stored:
        variation = Variation(label.name, sequence)
    else:
        # A Variation must start at a stored label, so store the local one for the pass
        variation = Variation(*mml_text.stored_label(sequence, lines, label))
    return variation, reading_of(labels, lines, symbol, text)


def tracer_of(player: Any, reading: Reading) -> "ScoreTracer":
    """Make the score tracer for a player: Tracer, or JaiTracer for JaiSeq."""
    if isinstance(player, JaiPlayer):
        return jaiseq_score.JaiTracer(player, reading, MAX_MARKS)
    return Tracer(player, reading)


@dataclass(frozen=True, slots=True)
class _Listing:
    """A sequence's MML listing with its labels and start_labels() offsets."""

    sequence: Sequence
    text: str
    lines: list[int]
    labels: list[Any]
    starts: dict[int, str]


def _listing(sequence: Sequence) -> _Listing:
    """Get the cached MML listing of a sequence.

    All sounds of a file share it, and a DS sequence archive is slow to list. pysar_core
    decodes an unchanged file only once, so the sequence's identity is a valid cache key.
    """
    with _LISTINGS_LOCK:
        found = _LISTINGS.get(id(sequence))
        if found is not None and found.sequence is sequence:
            _LISTINGS.move_to_end(id(sequence))
            return found
    text, lines = listing(sequence)
    made = _Listing(sequence, text, lines, list(mml_text.labels(text)), start_labels(sequence))
    with _LISTINGS_LOCK:
        _LISTINGS[id(sequence)] = made
        while len(_LISTINGS) > MAX_LISTINGS:
            _LISTINGS.popitem(last=False)
    return made


# (seconds, tick, line, track, kind, name)
_Mark = tuple[float, int, int, int, str, str | None]


@dataclass(slots=True)
class _Marked:
    """A command's marks: its label with that label's line, and its own mark kind."""

    label: tuple[str, int] | None
    kind: str | None
    line: int
    conditional: bool
    # The target label's name, and the track an open_track opens
    name: str | None = None
    track: int | None = None


@dataclass(frozen=True, slots=True)
class _Evented:
    """A control-setting command that makes an event each time it runs.

    value is as written (see the module docstring). ramp is the change's length in ticks,
    None when a random time or a variable decides it.
    """

    kind: str
    line: int
    value: int | list[int]
    conditional: bool
    # Value and time are plain numbers, not random or from a variable
    plain: bool
    ramp: int | None
    # The change ramps over a time prefix's ticks
    ramped: bool


# (seconds, tick, track, command, value taken if not plain else None, ramp ticks)
_Run = tuple[float, int, int, _Evented, int | None, int]
# Player.note_on(track, key, velocity, length)
_NoteOn = Callable[[Track, int, int, int], None]


class ScoreTracer(Protocol):
    """What score_of() needs from a tracer: Tracer or JaiTracer."""

    player: Any
    reading: Reading
    # The command index of each NoteOn, in order
    notes: list[int]
    marks: list[_Mark]
    # Control events. Always empty for JaiTracer.
    events: list[Any]
    cut: bool
    first_track: int

    @property
    def positions(self) -> dict[Any, int]:
        """Map every item of the played sequence to its index."""
        ...


@dataclass(eq=False)
class Tracer:
    """Record what a SEQ player runs: each NoteOn's command, and the marks and events.

    pysar_core's player has no hooks, so this replaces the player's note_on() and the
    interpreter's run_next() on the instances. note_on() appends the NoteOn last, and the
    track's position is then one past the note command. The value a random or a variable
    gives an event is captured by wrapping the interpreter's _value_of() during the run.
    """

    player: Player
    reading: Reading
    notes: list[int] = field(default_factory=list)
    marks: list[_Mark] = field(default_factory=list)
    events: list[_Run] = field(default_factory=list)
    # Set when marks or events were dropped past MAX_MARKS or MAX_EVENTS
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
        """Wrap note_on() to record the command of every NoteOn."""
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
        """Wrap run_next() to record the marks and events of the commands it runs."""
        player, reading = self.player, self.reading
        marked = _marked(player.items, player.positions, reading)
        evented = _evented(player.items, reading, player.dialect)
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
            # Commands skipped by an if prefix don't run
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
                ramp = max(0, s16(taken[1])) if event.ramped and len(taken) > 1 else 0
            events.append((at, tick, track.number, event, taken[0] if taken else None, ramp))
            return done

        return traced_run_next

    def _mark(self, track: Track, marked: _Marked) -> None:
        player, marks = self.player, self.marks
        at, tick = player.time, player.tick
        if marked.label is not None:
            name, line = marked.label
            marks.append((at, tick, line, track.number, "label", name))
        # Commands skipped by an if prefix don't run
        kind = marked.kind
        if kind is None or marked.conditional and not track.compare:
            return
        if kind == "opentrack":
            number = marked.track
            assert number is not None
            # Match the interpreter's _open_track(). It only opens reserved tracks.
            other = player.tracks[number] if number < TRACKS else None
            if other is not None and other is not track:
                marks.append((at, tick, marked.line, number, kind, marked.name))
            return
        marks.append((at, tick, marked.line, track.number, kind, marked.name))


def _run_taking(interpreter: Any, run_next: Callable[[Track], bool], value_of: Any,
                track: Track) -> tuple[bool, list[int]]:
    """Run a track's next command and capture its argument values.

    Returns:
        run_next()'s result, and the values _value_of() gave the arguments (value, then time).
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


def _marked(commands: list[Any], positions: dict[Any, int], reading: Reading) -> dict[int, _Marked]:
    """Map command indices to their marks, for commands that have any."""
    lines, labels = reading.lines, reading.labels
    marked: dict[int, _Marked] = {}
    for place, command in enumerate(commands):
        kind, target, track = None, None, None
        if isinstance(command, Jump):
            kind, target = BRANCHES.get(command.opcode, "jump"), command.target
        elif isinstance(command, OpenTrack):
            kind, target, track = "opentrack", command.target, command.track
        elif isinstance(command, Simple):
            kind = SIMPLE_MARKS.get(command.opcode)
        label = labels.get(place)
        if kind is None and label is None:
            continue
        found = labels.get(positions[target]) if target is not None and target in positions else None
        marked[place] = _Marked(label, kind, lines[place], isinstance(command, Command) and command.conditional,
                                None if found is None else found[0], track)
    return marked


def _evented(commands: list[Any], reading: Reading, dialect: Dialect) -> dict[int, _Evented]:
    """Map command indices to events, for event commands the dialect knows."""
    lines = reading.lines
    timed = dialect.timed_volumes
    evented: dict[int, _Evented] = {}
    for place, command in enumerate(commands):
        kind_of = type(command)
        if kind_of is Simple:
            kind = EVENT_KINDS.get(command.opcode)
            if kind is None or not dialect.knows(command.opcode):
                continue
            argument, time = command.argument, command.time
            ramped = command.opcode in _RAMPED or timed and command.opcode in _TIMED_VOLUMES
        elif kind_of is ExCommand and dialect.lfos > 1:
            kind = EX_EVENT_KINDS.get(command.opcode)
            if kind is None or not dialect.knows_ex(command.opcode):
                continue
            argument, time, ramped = command.argument, None, False
        else:
            continue
        if argument is None:
            continue
        plain_time = time is None or isinstance(time, int)
        ramp = (max(0, s16(time)) if ramped and time is not None else 0) if plain_time else None
        evented[place] = _Evented(kind, lines[place], _written(argument), command.conditional,
                                  isinstance(argument, int) and plain_time, ramp, ramped)
    return evented


def _written(argument: Any) -> int | list[int]:
    """Get a command's value as written: a number, a random's [min, max] or a variable's [number]."""
    if isinstance(argument, Random):
        return [argument.minimum, argument.maximum]
    if isinstance(argument, Variable):
        return [argument.number]
    return int(argument)


def event_kinds(dialect: Dialect) -> dict[str, dict[str, Any]]:
    """Get each event kind the dialect knows with its command and value range (eventKinds)."""
    kinds: dict[str, dict[str, Any]] = {}
    for opcode, kind in EVENT_KINDS.items():
        if dialect.knows(opcode):
            low, high = _values(opcode, dialect)
            kinds[kind] = {"command": NAMES[opcode], "min": low, "max": high}
    if dialect.lfos > 1:
        for opcode, kind in EX_EVENT_KINDS.items():
            if dialect.knows_ex(opcode):
                # One byte, or u16 for delays and periods
                high = 0xFF if opcode in dialect.byte_ex_opcodes else 0xFFFF
                kinds[kind] = {"command": EX_NAMES[opcode], "min": 0, "max": 2 if opcode in _EX_TYPES else high}
    return kinds


def _values(opcode: int, dialect: Dialect) -> tuple[int, int]:
    """Get the meaningful value range of a command's plain argument in a dialect.

    A tempo of 0 stops the song, so tempo starts at 1. The DS tempo wraps and goes as high
    as its MML writes it. Other dialects stop at MAX_TEMPO.
    """
    encoding = encoding_of(opcode)
    assert encoding is not None
    low, high = encoding.minimum, encoding.maximum
    if opcode == Opcode.TEMPO:
        meaning = (1, high if dialect.tempo_wraps else MAX_TEMPO)
    elif opcode == Opcode.BANK_SELECT:
        meaning = (0, dialect.banks - 1)
    else:
        meaning = _MEANINGFUL.get(opcode, (low, high))
    return max(low, meaning[0]), min(high, meaning[1])


def _editable(code: str, kind: str) -> bool:
    """Whether an event's value can be overwritten on its line.

    True for a written-out command (not raw bytes) whose first argument is a number, a
    constant or (for porta) a note, and for a bare switch like porta_on.
    """
    parts = code.split(None, 1)
    if not parts:
        return False
    name, rest = parts[0].lower(), parts[1] if len(parts) > 1 else ""
    if name in _RAW:
        return False
    if name in SWITCH_NAMES:
        return not rest.strip()
    value = rest.split(",", 1)[0].strip()
    if _NUMBER.fullmatch(value) or value in CONSTANTS:
        return True
    return kind == "porta" and key_of(value) is not None


def score_of(events: list[Event], tracer: ScoreTracer, lengths: dict[int, float | None], overview: dict[str, Any],
             until: float) -> dict[str, Any]:
    """Build the page's SequenceScore of a pass.

    Args:
        lengths: How long each voice's wave sounds on its own, None if it doesn't end
            (sequence_passes.Voices).
        overview: The pass's overview. The score shares its seconds, loop and tracks.
        until: Where notes still sounding end (see _overview()).
    """
    played = _played(events, tracer)
    notes = played.notes
    for note in notes:
        voice = note[7]
        # Ends at release, the wave's own end or the end of the pass
        note[3] = max(note_end(played.started[voice], note[3], lengths.get(voice), until), note[2])
    marks = _marks(tracer, played.first)
    controls, kinds = _events(tracer)
    return {
        "seconds": overview["seconds"],
        "loop": overview["loop"],
        "holds": overview["holds"],
        "cut": overview["cut"],
        "timebase": played.timebase,
        "tempo": _tempo(played.tempo),
        # Instruments as in the overview
        "tracks": [{"track": track["track"], "programs": track["programs"]} for track in overview["tracks"]],
        "notes": [{"track": track, "tick": tick, "at": round_seconds(at), "end": round_seconds(end), "key": key,
                   "velocity": velocity, "line": line}
                  for track, tick, at, end, key, velocity, line, _ in notes],
        "marks": [{"at": round_seconds(at), "tick": tick, "line": line, "track": track, "kind": kind, "name": name}
                  for at, tick, line, track, kind, name in marks],
        "events": controls,
        "eventKinds": kinds,
        "truncated": played.truncated,
    }


@dataclass(slots=True)
class _Played:
    """What _played() takes from a pass's events."""

    # [track, tick, at, end, key, velocity, line, voice], end None while still sounding.
    # started has each voice's start time.
    notes: list[list[Any]]
    started: dict[int, float]
    # Tempo changes as [tick, seconds, BPM]
    tempo: list[list[Any]]
    timebase: int
    # Where the pass's first track opens. truncated is set when notes were dropped.
    first: TrackStart | None
    truncated: bool


def _played(events: list[Event], tracer: ScoreTracer) -> _Played:
    """Collect a pass's notes with their lines (up to MAX_NOTES), tempo changes, timebase and start."""
    lines, places = tracer.reading.lines, tracer.notes
    # latest maps a voice to its last kept note's index, -1 if that note was dropped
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
                # The voice continues with a new key. End the previous note here.
                index = latest.get(event.voice, -1)
                if index >= 0 and notes[index][3] is None:
                    notes[index][3] = event.time
            else:
                started[event.voice] = event.time
            if len(notes) < MAX_NOTES:
                latest[event.voice] = len(notes)
                velocity = min(max(event.velocity, 0), MAX_VELOCITY)
                notes.append([event.track, event.tick, event.time, None, event.key, velocity, lines[place],
                              event.voice])
            else:
                latest[event.voice] = -1
                truncated = True
        elif isinstance(event, NoteOff):
            index = latest.get(event.voice, -1)
            # Release starts, or the note stops at once
            if index >= 0 and notes[index][3] is None:
                notes[index][3] = event.time
        elif isinstance(event, PlayerChange):
            if event.parameter is PlayerParameter.TEMPO:
                # Keep the last change of a tick, and only if it differs from the one before
                if tempo and tempo[-1][0] == event.tick:
                    tempo.pop()
                if not tempo or tempo[-1][2] != event.value:
                    tempo.append([event.tick, event.time, event.value])
            elif event.parameter is PlayerParameter.TIMEBASE and event.tick == 0:
                timebase = event.value
        elif isinstance(event, TrackStart) and first is None and event.track == tracer.first_track:
            # The player opens the first track where the pass starts
            first = event
    return _Played(notes, started, tempo, timebase, first, truncated)


def _marks(tracer: ScoreTracer, first: TrackStart | None) -> list[_Mark]:
    """Get the tracer's marks, preceded by the first track's opening."""
    marks = tracer.marks
    if first is not None:
        # The first track opens at the pass's start label
        lines = tracer.reading.lines
        entry = tracer.reading.entry
        place = tracer.positions.get(first.command)
        line = entry[1] if entry is not None else lines[place] if place is not None else 1
        marks = [(first.time, first.tick, line, first.track, "opentrack", None if entry is None else entry[0]),
                 *marks]
    return marks


def note_end(start: float, released: float | None, length: float | None, until: float) -> float:
    """Get when a note stops sounding, capped at until (the end of the pass).

    That's its release, else when its wave ends on its own (start + length), else until.

    Args:
        start: When the note's voice started.
        length: The wave's own length, None if it doesn't end.
    """
    natural = until if length is None else start + length
    return min(natural if released is None else min(released, natural), until)


def _events(tracer: ScoreTracer) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Build a pass's SequenceScore events and the eventKinds they use."""
    runs = tracer.events
    if not runs:
        return [], {}
    rows = mml_text.lines(tracer.reading.text)
    # Per line: its code and whether the event value there is editable
    codes: dict[int, tuple[str, bool]] = {}
    events: list[dict[str, Any]] = []
    for at, tick, track, event, taken, ramp in runs:
        line = event.line
        found = codes.get(line)
        if found is None:
            code = COMMENT.split(rows[line - 1], maxsplit=1)[0].strip() if 0 < line <= len(rows) else ""
            found = codes[line] = (code, _editable(code, event.kind))
        made: dict[str, Any] = {"track": track, "tick": tick, "at": round_seconds(at), "line": line,
                                "kind": event.kind, "value": event.value, "text": found[0],
                                "editable": event.plain and not event.conditional and found[1]}
        if taken is not None and not isinstance(event.value, int):
            made["played"] = taken
        if ramp:
            made["ramp"] = ramp
        events.append(made)
    known = event_kinds(tracer.player.dialect)
    kinds = {kind: known[kind] for kind in dict.fromkeys(each["kind"] for each in events)}
    return events, kinds


def _tempo(changes: list[list[Any]]) -> list[dict[str, Any]]:
    """Build the tempo map from [tick, seconds, BPM] changes.

    It starts at tick 0 and has at most MAX_TEMPOS entries. A change closer than
    1/MAX_TEMPOS of the length to the kept one before it replaces that one's BPM.
    """
    if not changes or changes[0][0] > 0:
        changes = [[0, 0.0, DEFAULT_TEMPO], *changes]
    if len(changes) > MAX_TEMPOS:
        # Thinned like the overview's. The change at 0 is never touched.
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
    """Get the score of a sound that plays nothing, matching its overview (_nothing())."""
    return {"seconds": 0, "loop": None, "holds": False, "cut": None, "timebase": DEFAULT_TIMEBASE,
            "tempo": [{"tick": 0, "at": 0, "bpm": DEFAULT_TEMPO}], "tracks": [], "notes": [], "marks": [],
            "events": [], "eventKinds": {}, "truncated": False}


def round_seconds(seconds: float) -> float:
    """Round seconds to DIGITS digits for the page."""
    return round(seconds, DIGITS)
