"""Work out what runs from a label of the editor's text and where its code branches.

flow() builds the SequenceFlow (web/shared/sequences.ts) the editor shows: the lines that
run from the focused label, every label with what reaches it and every branch. SEQ code is
followed here. JaiSeq uses the same layout with jaiseq_flow.py's edges and runs.
opened_tracks() serves the inspector's check for unreserved tracks.
"""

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

# SequenceFlowEdge.kind for branching opcodes
BRANCHES = {Opcode.JUMP: "jump", Opcode.CALL: "call"}


def flow(sequence: Sequence, lines: list[int], text: str, focus: str | None,
         labels: list[Label] | None = None) -> dict[str, Any]:
    """Build the SequenceFlow of MML text from the label whose symbol is focus.

    What runs comes from runs_from(). Edges are listed for the whole text, including code
    that doesn't run from the label, since the editor can show the entire file. If the
    label isn't found (a draft lost it, say) nothing is marked as left out.

    Args:
        lines: The text's line of each command.
        labels: The text's labels if already known.
    """
    labels = list(mml_text.labels(text)) if labels is None else labels
    commands = sequence.commands
    # A label names the first command after it
    places = {label: bisect_right(lines, label.line) for label in labels}
    focused = next((label for label in labels if label.symbol == focus and places[label] < len(commands)), None)
    runs = None if focused is None else _focused_runs(sequence, focused, places[focused])

    # The first label of each command. Jumps to the command point at its line.
    named: dict[int, Label] = {}
    for label in labels:
        named.setdefault(places[label], label)
    edges = list((jaiseq_flow.edges_of if isinstance(sequence, JaiSequence) else edges_of)(sequence, lines, named))
    return {
        "entryLine": focused.line if focused is not None else 1,
        "regions": _regions(runs, lines, mml_text.lines(text)),
        "labels": _outline(labels, places, named, edges, focused, runs),
        "edges": edges,
        "commandCount": len(runs) if runs is not None else len(commands),
        "totalCommands": len(commands),
    }


def _focused_runs(sequence: Sequence, focused: Label, place: int) -> set[int]:
    """Get the indices of the commands that run from the focused label at place."""
    try:
        # A stored label starts like a sound would, after its alloc_track.
        # A local one starts at its command.
        follow = jaiseq_flow.runs_from if isinstance(sequence, JaiSequence) else runs_from
        runs = follow(sequence, focused.name if focused.stored else sequence.commands[place])
    except (PysarCoreError, ValueError):
        runs = set()
    # Include the label's own command, even an alloc_track the start skips
    runs.add(place)
    return runs


def _regions(runs: set[int] | None, lines: list[int], code_lines: list[str]) -> list[list[int]]:
    """Merge the lines of the running commands into [first, last] regions."""
    regions: list[list[int]] = []
    for place in sorted(runs or ()):
        first = lines[place - 1] + 1 if place else 1
        last = lines[place]
        # Extend over trailing blank and comment lines up to the next code
        while last < len(code_lines) and not COMMENT.split(code_lines[last], maxsplit=1)[0].strip():
            last += 1
        if regions and first <= regions[-1][1] + 1:
            regions[-1][1] = last
        else:
            regions.append([first, last])
    return regions


def _outline(labels: list[Label], places: dict[Label, int], named: dict[int, Label], edges: list[dict[str, Any]],
             focused: Label | None, runs: set[int] | None) -> list[dict[str, Any]]:
    """Build the SequenceFlowLabel list with each label's role."""
    # A label's role comes from what reaches it. Calls and tracks win over jumps.
    targets: dict[int, dict[str, Any]] = {}
    for edge in edges:
        if edge["kind"] in ("call", "track") or edge["targetLine"] not in targets:
            targets[edge["targetLine"]] = edge
    outline = []
    for label in labels:
        place = places[label]
        incoming = targets.get(label.line) if named.get(place) is label else None
        kind = incoming["kind"] if incoming is not None else "label" if label.stored else "branch"
        if label is focused:
            kind = "entry"
        elif kind in ("jump", "loop"):
            kind = "branch"
        outline.append({
            "name": label.name,
            "symbol": label.symbol,
            "line": label.line,
            "public": label.stored,
            "included": runs is None or place in runs,
            "kind": kind,
            **({"track": incoming["track"]} if kind == "track" and incoming is not None else {}),
        })
    return outline


def edges_of(sequence: Sequence, lines: list[int], named: dict[int, Label]) -> Iterator[dict[str, Any]]:
    """Yield a SequenceFlowEdge for every jump, call, open_track and loop end."""
    places = sequence.positions()
    loops: list[int] = []
    for place, command in enumerate(sequence.commands):
        target, extra = None, {}
        if isinstance(command, Jump) and command.target is not None:
            target, kind = places[command.target], BRANCHES.get(command.opcode, "jump")
        elif isinstance(command, OpenTrack) and command.target is not None:
            target, kind, extra = places[command.target], "track", {"track": command.track}
        elif _is(command, Opcode.LOOP_START):
            loops.append(place)
        elif _is(command, Opcode.LOOP_END) and loops:
            # The player goes back to the first command inside the loop
            target, kind = loops.pop() + 1, "loop"
        if target is None or target >= len(lines):
            continue
        label = named.get(target)
        yield {
            "line": lines[place],
            "targetLine": label.line if label is not None else lines[target],
            "target": label.name if label is not None else f"Line {lines[target]}",
            "kind": kind,
            "conditional": isinstance(command, Command) and command.conditional,
            **extra,
        }


def _is(command: Any, opcode: Opcode) -> bool:
    return isinstance(command, Simple) and command.opcode == opcode


def runs_from(sequence: Sequence, start: str | Command) -> set[int]:
    """Get the indices of the commands that can run from a label or command.

    Approximates pysar_core's flow_of() in linear time. flow_of() follows every call and
    loop stack separately and can take minutes on short sequences that call from loops and
    jump out of calls. This only tracks whether it's inside a call. It finds every command
    flow_of() finds and occasionally a few more.

    Rules: execution continues after a call (it returns) and after a ret reached outside
    any call (nothing to return to). It stops at an unconditional fin, at a jump (continuing
    at the target) and at bytes that aren't code. Opened tracks start at their target. A
    label on an alloc_track starts after it (start_of()).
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
    """Get track 0 plus every track a reachable open_track opens.

    A superset of pysar_core's game_interface() tracks, and much cheaper.
    """
    commands = sequence.commands
    return {0} | {commands[place].track for place in runs_from(sequence, start)
                  if isinstance(commands[place], OpenTrack)}
