import math
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, NamedTuple

from pysar_core.sequence.code_flow import Code, FrameKind, State, going_on, is_simple
from pysar_core.sequence.commands import Note, Opcode, OpenTrack
from pysar_core.sequence.holding import RESTRIKE_SECONDS
from pysar_core.sequence.playing import DEFAULT_TEMPO, DEFAULT_TIMEBASE
from pysar_core.sequence.starts import start_of

SECONDS_PER_MINUTE = 60

# Maximum (position, call stack, state) nodes walked per track before falling
# back to full playback timing.
MAX_PLACES = 20_000

# Verdicts: loops forever, cannot repeat forever, or needs timing to tell.
LOOPS, ENDS, UNSURE = "loops", "ends", "unsure"


class TooLong(Exception):
    """Raised when a track exceeds MAX_PLACES reachable nodes."""


class Verdict(NamedTuple):
    """Static loop analysis result returned by sequence_loops()."""

    # LOOPS, ENDS or UNSURE.
    verdict: str

    # True when a track can wait on a note of zero or variable length.
    endless_notes: bool

    # For ENDS only: bank programs the sequence can select, including 0, or
    # None when a variable sets the program.
    programs: frozenset[int] | None = None


def sequence_loops(sequence: Any, start: Any, places: Any, tracks: int | None = None) -> Verdict:
    """Determine whether a sequence loops forever from its decoded commands.

    Return a Verdict with LOOPS when repetition is independent of variable
    values. Use ENDS when no track can cycle infinitely and UNSURE when static
    analysis cannot prove either result.

    ENDS describes command flow only. Zero-length or variable-length notes may
    keep sounding after the commands end. endless_notes flags these notes for
    further analysis with the selected bank programs.

    The analysis follows both sides of comparisons with each track's call
    stack. A track can be classified as looping only if it cannot reach a stop
    and every uncounted cycle plays a finite untied note.

    Args:
        start: Label name or command where playback begins.
        places: Mapping from decoded commands to their sequence positions.
        tracks: Track allocation bitmask including track 0. None uses the
            label's allocation or only track 0 when start is a command.

    Raises:
        TooLong: If any track walks more than MAX_PLACES nodes.
        ValueError: If start is invalid or tracks excludes track 0.
    """
    dialect = sequence.dialect
    code = Code(sequence.commands, places, dialect.call_stack_depth, [], (), State(()), dialect.marks_loops)
    first, allocated = start_of(sequence, start, tracks, places)
    long_note = _long_note_ticks(sequence)
    verdict, opened, surely, endless_notes, programs = _track(code, [(first, (), State(()))], long_note)
    if verdict == LOOPS:
        return Verdict(LOOPS, endless_notes)

    ends = verdict == ENDS
    looked: set[tuple[int, int]] = set()
    pending = [(0, each) for each in opened]
    sure = {(0, each) for each in surely}

    while pending:
        opener, (track, target) = pending.pop()
        if (track, target) in looked:
            continue

        looked.add((track, target))

        # A newly opened track's initial comparison flag is unknown. Try both.
        starts = [(target, (), State((), True)), (target, (), State((), False))]
        found, more, surely_more, notes, set_more = _track(code, starts, long_note)
        endless_notes |= notes
        if programs is None or set_more is None:
            programs = None
        else:
            programs |= set_more
        runs = track != opener and bool(allocated >> track & 1)
        if found == LOOPS and runs and (opener, (track, target)) in sure:
            return Verdict(LOOPS, endless_notes)

        if found != ENDS:
            ends = False

        pending += [(track, each) for each in more]
        if (opener, (track, target)) in sure:
            sure |= {(track, each) for each in surely_more}

    if not ends:
        return Verdict(UNSURE, endless_notes)

    # Every track starts on program 0 before any PRG command runs.
    possible_programs = None
    if programs is not None:
        possible_programs = frozenset({0, *programs})

    return Verdict(ENDS, endless_notes, possible_programs)


def _long_note_ticks(sequence: Any) -> int:
    """Return the shortest note length that can reach the restrike interval.

    The result is in ticks. Return 0 if a variable sets the tempo or timebase
    because the note's duration cannot be determined statically.
    """
    tempos, timebases = [DEFAULT_TEMPO], [DEFAULT_TIMEBASE]
    for command in sequence.commands:
        for opcode, values in ((Opcode.TEMPO, tempos), (Opcode.TIMEBASE, timebases)):
            if is_simple(command, opcode):
                if not isinstance(command.argument, int):
                    return 0

                values.append(command.argument)

    return math.ceil(RESTRIKE_SECONDS * min(tempos) * min(timebases) / SECONDS_PER_MINUTE)


def _track(
    code: Code, starts: list[tuple[int, tuple, State]], long_note: int
) -> tuple[str, set[tuple[int, int]], set[tuple[int, int]], bool, set[int] | None]:
    """Classify one track from starts and list the child tracks it opens.

    Return the verdict, all opened child pairs and guaranteed child pairs.
    Each pair is (track, command position). The last two values are the
    endless-note flag and possible program numbers. The program set is None
    when a variable chooses a program.
    """
    graph = _walk(code, starts, long_note)
    edges, endless_notes, programs = graph.edges, graph.endless_notes, graph.programs
    count = len(edges)
    opened = {each for each in graph.opens if each is not None}
    surely = _surely_opened(graph)

    if _acyclic(count, edges, lambda node: True):
        return ENDS, opened, surely, endless_notes, programs

    if endless_notes or graph.ties:
        return UNSURE, opened, surely, endless_notes, programs

    ending = _ending(graph)
    if any(graph.nodes[start] in ending for start in starts):
        return UNSURE, opened, surely, endless_notes, programs

    # Every cycle plays a note when removing note nodes leaves no cycles.
    if _acyclic(count, edges, lambda node: not graph.notes[node]):
        return LOOPS, opened, surely, endless_notes, programs

    return UNSURE, opened, surely, endless_notes, programs


@dataclass(frozen=True, slots=True)
class _Graph:
    """Reachable execution graph of a single track, indexed by node ID."""

    nodes: dict[tuple, int]
    edges: list[list[tuple[int, bool]]]
    ends: list[bool]
    notes: list[bool]
    opens: list[tuple[int, int] | None]
    endless_notes: bool
    ties: bool
    programs: set[int] | None


@dataclass(slots=True)
class _WalkFlags:
    endless_notes: bool = False
    ties: bool = False
    programs: set[int] | None = field(default_factory=set)


def _walk(code: Code, starts: list[tuple[int, tuple, State]], long_note: int) -> _Graph:
    """Build the execution graph of every state reachable from starts.

    Raises:
        TooLong: If the walk passes MAX_PLACES nodes.
    """
    nodes: dict[tuple, int] = {}
    order: list[tuple] = []
    for start in starts:
        if start not in nodes:
            nodes[start] = len(order)
            order.append(start)

    edges: list[list[tuple[int, bool]]] = []
    ends: list[bool] = []
    notes: list[bool] = []
    opens: list[tuple[int, int] | None] = []
    flags = _WalkFlags()
    at = 0

    while at < len(order):
        if len(order) > MAX_PLACES:
            raise TooLong

        index, stack, state = order[at]
        at += 1
        command = code.at(index)
        if command is None:
            edges.append([])
            ends.append(True)
            notes.append(False)
            opens.append(None)
            continue

        out, is_end, note, opened = _step_command(code, command, index, stack, state, long_note, nodes, order, flags)
        edges.append(out)
        ends.append(is_end)
        notes.append(note)
        opens.append(opened)

    return _Graph(nodes, edges, ends, notes, opens, flags.endless_notes, flags.ties, flags.programs)


def _step_command(
    code: Code,
    command: Any,
    index: int,
    stack: tuple,
    state: State,
    long_note: int,
    nodes: dict[tuple, int],
    order: list[tuple],
    flags: _WalkFlags,
) -> tuple[list[tuple[int, bool]], bool, bool, tuple[int, int] | None]:
    runs = state.compare or not command.conditional
    going = going_on(code, index, stack, state)
    note = runs and isinstance(command, Note)

    if note and not (isinstance(command.length, int) and command.length > 0):
        flags.endless_notes = True
    if runs and is_simple(command, Opcode.TIE, Opcode.MONOPHONIC) and command.argument != 0:
        flags.ties = True
    if note and isinstance(command.length, int) and command.length >= long_note:
        flags.ties = True

    if runs and flags.programs is not None and is_simple(command, Opcode.PRG):
        if isinstance(command.argument, int):
            flags.programs.add(command.argument)
        else:
            flags.programs = None

    counted = runs and is_simple(command, Opcode.LOOP_END) and bool(stack) and stack[-1].kind == FrameKind.LOOP
    out = []
    for position, kept, after in going:
        node = (position, kept, after)
        if node not in nodes:
            nodes[node] = len(order)
            order.append(node)
        out.append((nodes[node], counted and position == stack[-1].position and kept == stack))

    is_end = runs and is_simple(command, Opcode.FIN) and not going
    opened = None
    if runs and isinstance(command, OpenTrack) and command.target is not None:
        opened = (command.track, code.positions[command.target])

    return out, is_end, note, opened


def _surely_opened(graph: _Graph) -> set[tuple[int, int]]:
    """Return each child track's last opening before the first branch.

    Each pair contains the child track number and its starting command position.
    """
    edges, opens = graph.edges, graph.opens
    sure: dict[int, int] = {}
    node, seen = 0, set()

    while node not in seen:
        seen.add(node)
        if opens[node] is not None:
            track, target = opens[node]
            sure[track] = target
        if len(edges[node]) != 1:
            break

        node = edges[node][0][0]

    return set(sure.items())


def _ending(graph: _Graph) -> set[int]:
    """Return every node ID from which the track can reach a stop."""
    edges, ends = graph.edges, graph.ends
    count = len(edges)
    back: list[list[int]] = [[] for _ in range(count)]
    for source, out in enumerate(edges):
        for target, _ in out:
            back[target].append(source)

    ending = {node for node in range(count) if ends[node]}
    todo = list(ending)
    while todo:
        for source in back[todo.pop()]:
            if source not in ending:
                ending.add(source)
                todo.append(source)

    return ending


def _acyclic(count: int, edges: list[list[tuple[int, bool]]], keep: Callable[[int], bool]) -> bool:
    """Return True when nodes accepted by keep() form no uncounted cycles."""
    color = [0] * count
    for root in range(count):
        if color[root] or not keep(root):
            continue

        color[root] = 1
        stack = [(root, 0)]
        while stack:
            node, at = stack[-1]
            out = edges[node]
            if at == len(out):
                color[node] = 2
                stack.pop()
                continue

            stack[-1] = (node, at + 1)
            target, counted = out[at]
            if counted or not keep(target):
                continue

            if color[target] == 1:
                return False

            if color[target] == 0:
                color[target] = 1
                stack.append((target, 0))

    return True
