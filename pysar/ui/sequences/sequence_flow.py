from bisect import bisect_right
from collections.abc import Iterator
from typing import Any

from pysar_core import PysarCoreError
from pysar_core.sequence.bytecode import Sequence
from pysar_core.sequence.commands import Command, Jump, Opcode, OpenTrack, Simple
from pysar_core.sequence.jaiseq import Sequence as JaiSequence
from pysar_core.sequence.starts import start_of

from pysar.ui.sequences import jaiseq_flow, mml_text
from pysar.ui.sequences.mml_text import COMMENT, Label

# The SequenceFlowEdge.kind of each branching opcode.
BRANCHES = {Opcode.JUMP: "jump", Opcode.CALL: "call"}


def flow(
    sequence: Sequence,
    lines: list[int],
    text: str,
    focus: str | None,
    labels: list[Label] | None = None,
) -> dict[str, Any]:
    """Describe reachable source regions and all branches in the sequence.

    The returned SequenceFlow includes branches from the entire text so the
    editor can show references in unreachable sections. If the focused label
    cannot be found, all commands are treated as included.

    Args:
        lines: Editor line number of each command.
        focus: The fully qualified label from which reachability is checked.
            Pass None to include the entire sequence.
        labels: Pre-parsed labels of text, if already computed.
    """
    if labels is None:
        labels = list(mml_text.labels(text))
    commands = sequence.commands

    # Labels name the command after their line. Keep the first at each command
    # so jumps point at its label line.
    places: dict[Label, int] = {}
    named: dict[int, Label] = {}
    focused = None
    for label in labels:
        place = bisect_right(lines, label.line)
        places[label] = place
        named.setdefault(place, label)
        if focused is None and label.symbol == focus and place < len(commands):
            focused = label

    runs = None
    entry_line = 1
    command_count = len(commands)
    if focused is not None:
        runs = _focused_runs(sequence, focused, places[focused])
        entry_line = focused.line
        command_count = len(runs)

    if isinstance(sequence, JaiSequence):
        edges = list(jaiseq_flow.edges_of(sequence, lines, named))
    else:
        edges = list(edges_of(sequence, lines, named))
    code_lines = mml_text.lines(text)
    regions = _regions(runs, lines, code_lines)
    outline = _outline(labels, places, named, edges, focused, runs)

    return {
        "entryLine": entry_line,
        "regions": regions,
        "labels": outline,
        "edges": edges,
        "commandCount": command_count,
        "totalCommands": len(commands),
    }


def _focused_runs(sequence: Sequence, focused: Label, place: int) -> set[int]:
    """Return command indices reachable from focused at command index place."""
    try:
        # Stored labels start after alloc_track. Local labels start at place.
        start = sequence.commands[place]
        if focused.stored:
            start = focused.name
        if isinstance(sequence, JaiSequence):
            runs = jaiseq_flow.runs_from(sequence, start)
        else:
            runs = runs_from(sequence, start)
    except (PysarCoreError, ValueError):
        runs = set()

    # Include the label's own command even when start_of() skips alloc_track.
    runs.add(place)
    return runs


def _regions(runs: set[int] | None, lines: list[int], code_lines: list[str]) -> list[list[int]]:
    """Merge reachable commands into one-based [first, last] line spans.

    Include labels before each command and blank or comment lines after it.
    Both ends are inclusive. Return an empty list when runs is None.
    """
    regions: list[list[int]] = []
    for place in sorted(runs or ()):
        first = lines[place - 1] + 1 if place else 1
        last = lines[place]

        # Extend the span across the blank and comment lines that follow, up
        # to the next line of code.
        while last < len(code_lines):
            code = COMMENT.split(code_lines[last], maxsplit=1)[0].strip()
            if code:
                break

            last += 1

        if regions and first <= regions[-1][1] + 1:
            regions[-1][1] = last
        else:
            regions.append([first, last])

    return regions


def _outline(
    labels: list[Label],
    places: dict[Label, int],
    named: dict[int, Label],
    edges: list[dict[str, Any]],
    focused: Label | None,
    runs: set[int] | None,
) -> list[dict[str, Any]]:
    """Build SequenceFlowLabel dicts assigning each label its role."""
    # Calls and open_track edges take precedence over plain jumps.
    targets: dict[int, dict[str, Any]] = {}
    for edge in edges:
        if edge["kind"] in ("call", "track") or edge["targetLine"] not in targets:
            targets[edge["targetLine"]] = edge

    outline = []
    for label in labels:
        place = places[label]
        incoming = None
        if named.get(place) is label:
            incoming = targets.get(label.line)
        if incoming is not None:
            kind = incoming["kind"]
        elif label.stored:
            kind = "label"
        else:
            kind = "branch"
        if label is focused:
            kind = "entry"
        elif kind in ("jump", "loop"):
            kind = "branch"

        row = {
            "name": label.name,
            "symbol": label.symbol,
            "line": label.line,
            "public": label.stored,
            "included": runs is None or place in runs,
            "kind": kind,
        }

        # A JaiSeq open_track with a register operand has no static track ID.
        if kind == "track" and incoming is not None:
            track = incoming.get("track")
            if track is not None:
                row["track"] = track
        outline.append(row)

    return outline


def edges_of(sequence: Sequence, lines: list[int], named: dict[int, Label]) -> Iterator[dict[str, Any]]:
    """Yield a SequenceFlowEdge per jump, call, open_track and loop end."""
    places = sequence.positions()
    loops: list[int] = []
    for place, command in enumerate(sequence.commands):
        target = None
        if isinstance(command, Jump) and command.target is not None:
            target, kind = places[command.target], BRANCHES.get(command.opcode, "jump")
        elif isinstance(command, OpenTrack) and command.target is not None:
            target, kind = places[command.target], "track"
        elif _is(command, Opcode.LOOP_START):
            loops.append(place)
        elif _is(command, Opcode.LOOP_END) and loops:
            # The player jumps back to the first command inside the loop.
            target, kind = loops.pop() + 1, "loop"

        if target is None or target >= len(lines):
            continue

        label = named.get(target)
        target_line = lines[target]
        target_name = f"Line {target_line}"
        if label is not None:
            target_line, target_name = label.line, label.name
        edge = {
            "line": lines[place],
            "targetLine": target_line,
            "target": target_name,
            "kind": kind,
            "conditional": isinstance(command, Command) and command.conditional,
        }
        if isinstance(command, OpenTrack):
            edge["track"] = command.track

        yield edge


def _is(command: Any, opcode: Opcode) -> bool:
    return isinstance(command, Simple) and command.opcode == opcode


def runs_from(sequence: Sequence, start: str | Command) -> set[int]:
    """Return command indices that may be reached from a label or command.

    Approximates pysar_core's flow_of() in linear time. flow_of() unrolls call
    and loop stacks separately and can stall on short sequences that call from
    loops and jump out of calls. Tracking only whether execution is inside a
    call visits every command flow_of() finds in linear time.

    Visit both the call target and the following command. Continue past an
    outer ret with no caller. Unconditional jumps visit only their target.
    Stop at an unconditional fin or at non-command bytes. Opened tracks start
    outside any call. A start label on alloc_track skips that command.
    """
    commands = sequence.commands
    positions = sequence.positions()
    first, _ = start_of(sequence, start, None, positions)
    seen: set[tuple[int, bool]] = set()
    todo = [(first, False)]

    while todo:
        place, called = todo.pop()
        if (place, called) in seen or not 0 <= place < len(commands):
            continue

        command = commands[place]
        if not isinstance(command, Command):
            continue

        seen.add((place, called))
        after = place + 1
        if isinstance(command, Jump) and command.target is not None:
            target = positions[command.target]
            if command.opcode == Opcode.CALL:
                todo += [(target, True), (after, called)]
            else:
                todo.append((target, called))
                if command.conditional:
                    todo.append((after, called))
        elif isinstance(command, OpenTrack) and command.target is not None:
            todo += [(positions[command.target], False), (after, called)]
        elif _is(command, Opcode.RET) and not command.conditional:
            if not called:
                todo.append((after, called))
        elif not (_is(command, Opcode.FIN) and not command.conditional):
            todo.append((after, called))

    return {place for place, _ in seen}


def opened_tracks(sequence: Sequence, start: str | Command) -> set[int]:
    """Return track 0 plus every track opened by a reachable open_track."""
    tracks = {0}
    for place in runs_from(sequence, start):
        command = sequence.commands[place]
        if isinstance(command, OpenTrack):
            tracks.add(command.track)

    return tracks
