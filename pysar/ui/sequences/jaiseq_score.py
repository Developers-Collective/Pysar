"""Tie a JaiSeq sound's score to the lines of its text.

The JaiSeq counterpart of sequence_score.py, run by the same score_of(). Every note gets
the line of the command that played it. Labels, jumps, calls, tempo changes and opened
tracks become marks.

Lines are those of the text the editor shows (jaiseq_editing.py), with a line for every
item of the file, including items the text leaves out. A draft plays the way the sound
would. For a sound effect inside an SE engine, the engine's own items get line 0.

JaiTracer reads what pysar_core's C JaiSeq player records while tracing (trace(),
take_traced()): each command's position, where the track continued and the step's events.
The dialects attribute notes differently. In JAudio2 a note belongs to the command that
played it and a jump or call is marked only when taken. In JAudio1 a note belongs to the
last command that ran, and jumps and calls aren't marked.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from pysar_core import SequenceSound, Variation
from pysar_core.errors import MmlError
from pysar_core.handles import Archive
from pysar_core.model.jaiseq_sequences import played_with
from pysar_core.sequence.commands import Command
from pysar_core.sequence.events import Event, NoteOn
from pysar_core.sequence.jaiseq import Instruction, Item, JaiPlayer
from pysar_core.sequence.jaiseq.tracks import FIRST_TRACK, track_number

from pysar.ui.common import UserError
from pysar.ui.sequences import mml_text
from pysar.ui.sequences.jaiseq_editing import draft_code, own_text
from pysar.ui.sequences.jaiseq_flow import JUMPS, OPEN_TRACKS, opened_child
from pysar.ui.sequences.mml_text import MAX_SOURCE, TOO_LONG, Reading, reading_of

# Mark kind by command name
MARKS = {**JUMPS, **dict.fromkeys(OPEN_TRACKS, "opentrack"), "tempo": "tempo", "loop_s": "loop_start",
         "loop_e": "loop_end"}
BRANCHING = ("call", "jump")


def source_reading(sound: SequenceSound) -> Reading:
    """Get the Reading of the text the editor shows for a sound (jaiseq_editing.source()).

    Raises:
        PysarCoreError: If the text can't be made.
        UserError: If the text is too long for the editor.
    """
    own = own_text(sound)
    text = own.listing.text
    if len(text) > MAX_SOURCE:
        raise UserError(TOO_LONG)
    return reading_of(list(mml_text.labels(text)), own.listing.lines, own.entry or "", text)


def draft_reading(archive: Archive, text: str, symbol: str,
                  sound: SequenceSound | None) -> tuple[Variation, Reading]:
    """Get how a sound plays a draft from a label, with the draft's Reading.

    Args:
        symbol: The label's symbol (SequenceFlowLabel).

    Raises:
        UserError: For the first mistake in the text, or if it has no such label.
    """
    try:
        sequence, start, lines = draft_code(archive, text, symbol)
    except MmlError as error:
        line, message = error.mistakes[0]
        raise UserError(f"Line {line}: {message}") from None
    first = 0
    if sound is not None:
        played = played_with(archive.model, sound.item, sequence, start)
        sequence, start, first = played.sequence, played.start, played.first
    # The engine's items around a sound effect's own code have no line
    played_lines = [0] * first + list(lines)
    return Variation(start, sequence), reading_of(list(mml_text.labels(text)), played_lines, symbol, text)


@dataclass(slots=True)
class _Marked:
    """A command's marks: its label with that label's line, and its own mark kind.

    name is the label the command goes to. child is the track an open_track opens.
    """

    label: tuple[str, int] | None
    kind: str | None
    line: int
    name: str | None = None
    child: int | None = None


@dataclass(eq=False)
class JaiTracer:
    """Record what a JaiSeq player runs, as a ScoreTracer for sequence_score.score_of().

    notes holds the command index of each NoteOn in order. marks holds up to most_marks
    marks and cut is set when more were dropped. Wraps player.step on creation.
    """

    player: JaiPlayer
    reading: Reading
    most_marks: int
    notes: list[int] = field(default_factory=list)
    marks: list[tuple[float, int, int, int, str, str | None]] = field(default_factory=list)
    events: list[Any] = field(default_factory=list)
    cut: bool = False
    # The track a pass starts on. It opens at the pass's start label.
    first_track: int = FIRST_TRACK

    def __post_init__(self) -> None:
        code = self.player.code
        self.positions: dict[Item, int] = code.positions
        commands = code.sequence.commands
        # Item index by offset, and each command's end offset
        self._places = {offset: code.positions[item] for item, offset in code.offsets.items()}
        offsets = [code.offsets[item] for item in commands]
        self._ends = [*offsets[1:], len(code.data)]
        self._marked = _marked(code.sequence, self.reading)
        # JAudio1: the last command that ran. Its notes follow it.
        self._place = -1
        player: Any = self.player
        step: Callable[[], list[Event]] = player.step
        trace = self._trace_jaudio1 if code.sequence.dialect.generation == 1 else self._trace_jaudio2

        def traced_step() -> list[Event]:
            tick, time = player.tick, player.time
            try:
                events = step()
            finally:
                traced = player.take_traced()
            trace(events, traced, time, tick)
            return events

        player.trace()
        player.step = traced_step

    def _trace_jaudio2(self, events: list[Event], traced: list[Any], time: float, tick: int) -> None:
        for number, path, position, after, first, last in traced:
            place = self._places.get(position, -1)
            marked = self._marked.get(place)
            if marked is not None and marked.label is not None:
                self._mark(time, tick, marked.label[1], number, "label", marked.label[0])
            self._take_notes(events, first, last, place)
            if marked is not None and marked.kind is not None:
                taken = after != self._ends[place]
                if marked.kind not in BRANCHING or taken:
                    self._command_mark(time, tick, number, path, marked)

    def _trace_jaudio1(self, events: list[Event], traced: list[Any], time: float, tick: int) -> None:
        # Notes before a command belong to the previous one
        seen = 0
        for number, path, position, _after, first, _last in traced:
            self._take_notes(events, seen, first, self._place)
            seen = first
            place = self._place = self._places.get(position, -1)
            marked = self._marked.get(place)
            if marked is not None:
                if marked.label is not None:
                    self._mark(time, tick, marked.label[1], number, "label", marked.label[0])
                if marked.kind is not None and marked.kind not in BRANCHING:
                    self._command_mark(time, tick, number, path, marked)
        self._take_notes(events, seen, len(events), self._place)

    def _take_notes(self, events: list[Event], since: int, until: int, place: int) -> None:
        for event in events[since:until]:
            if type(event) is NoteOn:
                self.notes.append(max(place, 0))

    def _mark(self, time: float, tick: int, line: int, number: int, kind: str, name: str | None) -> None:
        if len(self.marks) >= self.most_marks:
            self.cut = True
            return
        self.marks.append((time, tick, line, number, kind, name))

    def _command_mark(self, time: float, tick: int, number: int, path: tuple[int, ...], marked: _Marked) -> None:
        if marked.kind == "opentrack" and marked.child is not None:
            number = track_number((*path, marked.child))
        self._mark(time, tick, marked.line, number, marked.kind or "", marked.name)


def _marked(sequence: Any, reading: Reading) -> dict[int, _Marked]:
    """Map command indices to their marks, for commands that have any."""
    lines, labels = reading.lines, reading.labels
    positions = sequence.positions()
    dialect = sequence.dialect
    marked: dict[int, _Marked] = {}
    for place, item in enumerate(sequence.commands):
        label = labels.get(place)
        kind = name = child = None
        if isinstance(item, Instruction):
            command = dialect.info(item.opcode).name
            kind = MARKS.get(command)
            target = next((operand for operand in item.operands if isinstance(operand, Command)), None)
            found = labels.get(positions[target]) if target is not None and target in positions else None
            name = None if found is None else found[0]
            if kind == "opentrack":
                child = opened_child(item, dialect)
        if label is None and kind is None:
            continue
        line = lines[place] if place < len(lines) else 0
        marked[place] = _Marked(label, kind, line, name, child)
    return marked

