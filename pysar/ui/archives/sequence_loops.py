"""Static analysis of whether a sequence loops forever.

sequence_loops() follows every path a sequence's tracks can take, the way pysar_core's player
runs them. sound_facts.py uses its answer for the sound list's Loops and Holds states where
it's certain.

It only reads already decoded commands. It can run without the session's lock.
"""

import math
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, NamedTuple

from pysar_core.sequence.code_flow import Code, FrameKind, State, going_on, is_simple
from pysar_core.sequence.commands import Note, Opcode, OpenTrack
from pysar_core.sequence.holding import RESTRIKE_SECONDS
from pysar_core.sequence.playing import DEFAULT_TEMPO, DEFAULT_TIMEBASE
from pysar_core.sequence.starts import start_of

# Tempos are in beats per minute
SECONDS_PER_MINUTE = 60
# Most (position, call stack, state) nodes walked per track. Past it, callers fall back on timing.
MAX_PLACES = 20_000
# Verdicts: loops forever, can't repeat anything, or can't tell
LOOPS, ENDS, UNSURE = "loops", "ends", "unsure"


class TooLong(Exception):
    """Raised when a track has more than MAX_PLACES nodes to walk."""


class Verdict(NamedTuple):
    """The result of sequence_loops()."""
    # LOOPS, ENDS or UNSURE
    verdict: str
    # Whether it can wait on a note that never ends by itself (length 0 or from a variable)
    endless_notes: bool
    # For ENDS only: the programs its notes can play, including the initial program 0.
    # None if any program is possible, like one set from a variable.
    programs: frozenset[int] | None = None


def sequence_loops(sequence: Any, start: Any, places: Any, tracks: int | None = None) -> Verdict:
    """Decide from the code alone whether a sequence loops forever.

    LOOPS means it loops whatever the game sets its variables to. ENDS means it can't repeat
    anything forever. Anything else is UNSURE. It's conservative and only answers LOOPS or
    ENDS when sure.

    Each track is walked the way pysar_core's code_flow follows the player (going_on()):
    through calls, loops and returns with their stack, taking both branches at every
    comparison. A track loops if it can't reach a fin from its start and every cycle plays a
    note. Counted loops don't count as cycles. Those notes must not wait forever or retie a
    note in tie or monophonic mode, since that only holds a note (Duration.holds).

    The sequence loops if its first track loops, or a track it surely opens does. A track is
    surely opened before the first branch, and only if the sound allocates it. The sequence
    ends if no track can return to a place it has been, except through a counted loop.

    Args:
        start: A label or command, as pysar_core's start_of() takes it.
        places: The position of each command, as start_of() takes it.
        tracks: The sound's track_flags, or None to use the label's or the first track.

    Raises:
        TooLong: If a track has more than MAX_PLACES nodes to walk.
        ValueError: From start_of() for a start that isn't in the sequence.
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
        # A reopened track's last comparison result is unknown. Try both.
        starts = [(target, (), State((), True)), (target, (), State((), False))]
        found, more, surely_more, notes, set_more = _track(code, starts, long_note)
        endless_notes |= notes
        programs = None if programs is None or set_more is None else programs | set_more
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
    # Every track starts with program 0
    return Verdict(ENDS, endless_notes, None if programs is None else frozenset({0, *programs}))


def _long_note_ticks(sequence: Any) -> int:
    """Get the shortest note length in ticks that lasts RESTRIKE_SECONDS.

    That's at the slowest tempo and timebase the sequence sets, or the player's defaults.
    A note this long that's struck again in a loop only holds (Duration.holds). Returns 0 if
    a variable sets the tempo or timebase.
    """
    tempos, timebases = [DEFAULT_TEMPO], [DEFAULT_TIMEBASE]
    for command in sequence.commands:
        for opcode, values in ((Opcode.TEMPO, tempos), (Opcode.TIMEBASE, timebases)):
            if is_simple(command, opcode):
                if not isinstance(command.argument, int):
                    return 0
                values.append(command.argument)
    return math.ceil(RESTRIKE_SECONDS * min(tempos) * min(timebases) / SECONDS_PER_MINUTE)


def _track(code: Code, starts: list[tuple[int, tuple, State]], long_note: int
           ) -> tuple[str, set[tuple[int, int]], set[tuple[int, int]], bool, set[int] | None]:
    """Classify one track from its starts. See sequence_loops().

    Args:
        long_note: Notes this many ticks or longer only hold when struck again (_long_note_ticks()).

    Returns:
        The verdict, the (track, position) pairs it opens, those it surely opens, whether it
        has endless notes, and the programs it sets (None if any is possible).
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
    # Every cycle plays a note if removing the note nodes leaves no cycles
    if _acyclic(count, edges, lambda node: not graph.notes[node]):
        return LOOPS, opened, surely, endless_notes, programs
    return UNSURE, opened, surely, endless_notes, programs


@dataclass(frozen=True, slots=True)
class _Graph:
    """The nodes a track reaches from its starts (_walk()). Lists are indexed by node number."""
    nodes: dict[tuple, int]
    edges: list[list[tuple[int, bool]]]
    ends: list[bool]
    notes: list[bool]
    opens: list[tuple[int, int] | None]
    endless_notes: bool
    ties: bool
    programs: set[int] | None


def _walk(code: Code, starts: list[tuple[int, tuple, State]], long_note: int) -> _Graph:
    """Walk every node a track can reach from its starts the way the player runs it.

    Raises:
        TooLong: If there are more than MAX_PLACES nodes.
    """
    nodes: dict[tuple, int] = {}
    order: list[tuple] = []
    for start in starts:
        if start not in nodes:
            nodes[start] = len(order)
            order.append(start)
    # Per node: successors with whether the edge is a counted loop's jump back, whether the
    # track ends there, whether it plays a note, and the (track, position) it opens.
    edges: list[list[tuple[int, bool]]] = []
    ends: list[bool] = []
    notes: list[bool] = []
    opens: list[tuple[int, int] | None] = []
    endless_notes = False
    # Tie or monophonic mode, or a note long enough to be struck again at its end. Looping
    # over those holds a note instead of playing new ones (Duration.holds).
    ties = False
    programs: set[int] | None = set()
    at = 0
    while at < len(order):
        if len(order) > MAX_PLACES:
            raise TooLong
        index, stack, state = order[at]
        at += 1
        command = code.at(index)
        if command is None:
            # Not a command. The track stops here.
            edges.append([])
            ends.append(True)
            notes.append(False)
            opens.append(None)
            continue
        runs = state.compare or not command.conditional
        going = going_on(code, index, stack, state)
        note = runs and isinstance(command, Note)
        if note and not (isinstance(command.length, int) and command.length > 0):
            endless_notes = True
        if runs and is_simple(command, Opcode.TIE, Opcode.MONOPHONIC) and command.argument != 0:
            ties = True
        if note and isinstance(command.length, int) and command.length >= long_note:
            ties = True
        if runs and programs is not None and is_simple(command, Opcode.PRG):
            if isinstance(command.argument, int):
                programs.add(command.argument)
            else:
                programs = None
        counted = runs and is_simple(command, Opcode.LOOP_END) and bool(stack) and stack[-1].kind == FrameKind.LOOP
        out = []
        for position, kept, after in going:
            node = (position, kept, after)
            if node not in nodes:
                nodes[node] = len(order)
                order.append(node)
            out.append((nodes[node], counted and position == stack[-1].position and kept == stack))
        edges.append(out)
        ends.append(runs and is_simple(command, Opcode.FIN) and not going)
        notes.append(note)
        opens.append((command.track, code.positions[command.target])
                     if runs and isinstance(command, OpenTrack) and command.target is not None else None)
    return _Graph(nodes, edges, ends, notes, opens, endless_notes, ties, programs)


def _surely_opened(graph: _Graph) -> set[tuple[int, int]]:
    """Get the (track, position) pairs a track opens before its first branch."""
    edges, opens = graph.edges, graph.opens
    # Follow the first start while there's only one way to go. A track opened again on the
    # way replaces the earlier start position.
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
    """Get the nodes from which a track can reach an end."""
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
    """Whether the nodes keep() accepts have no cycles other than counted loops."""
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
