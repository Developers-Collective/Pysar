from collections.abc import Iterator
from typing import Any

from pysar_core.sequence.commands import Command
from pysar_core.sequence.jaiseq import Condition, Instruction, JumpTable, Register
from pysar_core.sequence.jaiseq import Sequence as JaiSequence
from pysar_core.sequence.jaiseq.flow import flow_of

# Branching commands and track openers, mapped to SequenceFlowEdge.kind.
JUMPS = {
    "call": "call",
    "call_f": "call",
    "call_table": "call",
    "jmp": "jump",
    "jmp_f": "jump",
    "jmp_table": "jump",
}
OPEN_TRACKS = ("open_track", "open_track_bros")

# SequenceFlowEdge.kind by command name. set_interrupt counts as a call.
BRANCHES = {**JUMPS, "set_interrupt": "call", **dict.fromkeys(OPEN_TRACKS, "track")}
CONDITIONS = ("call_f", "jmp_f")

# JAudio1 stores open_track's child track in the low nibble of operand 0.
CHILD_MASK = 0x0F


def runs_from(sequence: JaiSequence, start: str | Command) -> set[int]:
    """Return the indices of commands reachable from a label or command."""
    return set(flow_of(sequence, start).tracks)


def edges_of(sequence: JaiSequence, lines: list[int], named: dict[int, Any]) -> Iterator[dict[str, Any]]:
    """Yield a SequenceFlowEdge for each branch, open_track and loop end.

    Jump tables count as conditional. So do call_f and jmp_f unless their
    condition is ALWAYS.
    """
    places = sequence.positions()
    dialect = sequence.dialect
    loops: list[int] = []

    for place, command in enumerate(sequence.commands):
        if not isinstance(command, Instruction):
            continue

        name = dialect.info(command.opcode).name
        targets: list[tuple[int, str]] = []
        child = None
        conditional = False

        if name == "loop_s":
            loops.append(place)
        elif name == "loop_e" and loops:
            # The player jumps back to the first command inside the loop.
            targets.append((loops.pop() + 1, "loop"))
        elif name in BRANCHES:
            targets, conditional, child = _branch_targets(command, name, places, dialect)

        for target, kind in targets:
            if target >= len(lines):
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
                "conditional": conditional,
            }
            if child is not None:
                edge["track"] = child

            yield edge


def _branch_targets(
    command: Instruction,
    name: str,
    places: dict[Any, int],
    dialect: Any,
) -> tuple[list[tuple[int, str]], bool, int | None]:
    """Return branch targets, the conditional flag and any child track ID."""
    kind = BRANCHES[name]
    targets: list[tuple[int, str]] = []
    conditional = False

    for operand in command.operands:
        if isinstance(operand, JumpTable):
            conditional = True
            for target in operand.targets:
                if target in places:
                    targets.append((places[target], kind))
        elif isinstance(operand, Command) and operand in places:
            targets.append((places[operand], kind))

    if name in CONDITIONS:
        condition = command.operands[0] if command.operands else Condition.ALWAYS
        conditional = (
            conditional
            or isinstance(condition, Register)
            or (isinstance(condition, int) and condition & dialect.condition_mask != Condition.ALWAYS)
        )

    child = None
    if kind == "track":
        child = opened_child(command, dialect)

    return targets, conditional, child


def opened_child(command: Instruction, dialect: Any) -> int | None:
    """Return the child track number from an open_track command.

    Return None if the operand is absent or the track number is determined
    during playback rather than stored as an integer.
    """
    first = command.operands[0] if command.operands else None
    if not isinstance(first, int):
        return None

    if dialect.generation == 1:
        return first & CHILD_MASK

    return first
