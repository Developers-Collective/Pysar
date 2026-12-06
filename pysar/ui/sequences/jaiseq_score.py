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
from pysar.ui.wording.errors import mml_mistake

# The kind of mark that each command becomes, by command name.
MARKS = {
    **JUMPS,
    **dict.fromkeys(OPEN_TRACKS, "opentrack"),
    "tempo": "tempo",
    "loop_s": "loop_start",
    "loop_e": "loop_end",
}
BRANCHING = ("call", "jump")


def source_reading(sound: SequenceSound) -> Reading:
    """Return the source-line mapping for the sound's JaiSeq editor text.

    Raises:
        PysarCoreError: If the text can't be built.
        UserError: If the text exceeds MAX_SOURCE.
    """
    own = own_text(sound)
    text = own.listing.text
    if len(text) > MAX_SOURCE:
        raise UserError(TOO_LONG)

    labels = list(mml_text.labels(text))
    return reading_of(labels, own.listing.lines, own.entry or "", text)


def draft_reading(
    archive: Archive,
    text: str,
    symbol: str,
    sound: SequenceSound | None,
) -> tuple[Variation, Reading]:
    """Compile a JaiSeq draft for playback and map its commands to source.

    Args:
        symbol: The fully qualified start label, including a local label's
            enclosing scope.
        sound: The original sound whose SE engine context should wrap the
            draft. Pass None to play the draft directly.

    Raises:
        UserError: For the first MML mistake or a missing label.
    """
    try:
        sequence, start, lines = draft_code(archive, text, symbol)
    except MmlError as error:
        raise UserError(mml_mistake(error.mistakes)) from None

    first = 0
    if sound is not None:
        played = played_with(archive.model, sound.item, sequence, start)
        sequence, start, first = played.sequence, played.start, played.first

    # Commands inserted by the SE engine have no corresponding editor line.
    played_lines = [0] * first + list(lines)
    labels = list(mml_text.labels(text))
    variation = Variation(start, sequence)
    reading = reading_of(labels, played_lines, symbol, text)
    return variation, reading


@dataclass(slots=True)
class _Marked:
    """The label and command marks attached to one JaiSeq command.

    label pairs the command's label with its source line. name is the target
    label of a branch. child is the track opened by an open_track command.
    """

    label: tuple[str, int] | None
    kind: str | None
    line: int
    name: str | None = None
    child: int | None = None


@dataclass(eq=False)
class JaiTracer:
    """A playback tracer that connects JaiSeq events to editor source lines.

    Creating the tracer wraps the player's step method. Each NoteOn records
    its source command index in notes. Labels and control-flow commands are
    stored as marks up to most_marks. The cut flag indicates that additional
    marks were omitted.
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

        # Tracing reports byte offsets but score marks use command indices.
        # Command ends distinguish a taken branch from fallthrough.
        self._places = {offset: code.positions[item] for item, offset in code.offsets.items()}
        offsets = [code.offsets[item] for item in commands]
        self._ends = [*offsets[1:], len(code.data)]
        self._marked = _marked(code.sequence, self.reading)

        # JAudio1 attributes notes to the last command that ran.
        self._place = -1
        player: Any = self.player
        step: Callable[[], list[Event]] = player.step
        if code.sequence.dialect.generation == 1:
            trace = self._trace_jaudio1
        else:
            trace = self._trace_jaudio2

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
        # Notes emitted before this command belong to the previous command.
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

    def _command_mark(
        self,
        time: float,
        tick: int,
        number: int,
        path: tuple[int, ...],
        marked: _Marked,
    ) -> None:
        if marked.kind == "opentrack" and marked.child is not None:
            number = track_number((*path, marked.child))

        self._mark(time, tick, marked.line, number, marked.kind or "", marked.name)


def _marked(sequence: Any, reading: Reading) -> dict[int, _Marked]:
    """Map command indices to their marks for commands that carry any."""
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
            for operand in item.operands:
                if not isinstance(operand, Command):
                    continue

                if operand in positions:
                    found = labels.get(positions[operand])
                    if found is not None:
                        name = found[0]
                break

            if kind == "opentrack":
                child = opened_child(item, dialect)

        if label is None and kind is None:
            continue

        line = lines[place] if place < len(lines) else 0
        marked[place] = _Marked(label, kind, line, name, child)

    return marked
