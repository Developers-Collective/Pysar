"""JaiSeq counterparts of sequence_flow.py's runs_from() and edges_of().

sequence_flow.flow() calls these for JaiSeq text. What runs from a label comes from
pysar_core's JaiSeq flow (jaiseq/flow.py). JUMPS and OPEN_TRACKS are also used for the
marks of a JaiSeq score (jaiseq_score.py).
"""

from collections.abc import Iterator
from typing import Any

from pysar_core.sequence.commands import Command
from pysar_core.sequence.jaiseq import Condition, Instruction, JumpTable, Register
from pysar_core.sequence.jaiseq import Sequence as JaiSequence
from pysar_core.sequence.jaiseq.flow import flow_of

# Calling and jumping commands mapped to SequenceFlowEdge.kind, and the track openers
JUMPS = {
    "call": "call", "call_f": "call", "call_table": "call",
    "jmp": "jump", "jmp_f": "jump", "jmp_table": "jump",
}
OPEN_TRACKS = ("open_track", "open_track_bros")
# SequenceFlowEdge.kind by command name. set_interrupt counts as a call.
BRANCHES = {**JUMPS, "set_interrupt": "call", **dict.fromkeys(OPEN_TRACKS, "track")}
CONDITIONS = ("call_f", "jmp_f")
# JAudio1 stores open_track's child track in the low nibble of the first operand
CHILD_MASK = 0x0F


def runs_from(sequence: JaiSequence, start: str | Command) -> set[int]:
    """Get the indices of the commands that can run from a label or command."""
    return set(flow_of(sequence, start).tracks)


def edges_of(sequence: JaiSequence, lines: list[int], named: dict[int, Any]) -> Iterator[dict[str, Any]]:
    """Yield a SequenceFlowEdge for every jump, call, jump table, open_track and loop end.

    Jump tables count as conditional, as do call_f and jmp_f unless their condition is ALWAYS.
    """
    places = sequence.positions()
    dialect = sequence.dialect
    loops: list[int] = []
    for place, command in enumerate(sequence.commands):
        if not isinstance(command, Instruction):
            continue
        name = dialect.info(command.opcode).name
        targets: list[tuple[int, str]] = []
        extra: dict[str, Any] = {}
        conditional = False
        if name == "loop_s":
            loops.append(place)
        elif name == "loop_e" and loops:
            # The player goes back to the first command inside the loop
            targets.append((loops.pop() + 1, "loop"))
        elif name in BRANCHES:
            kind = BRANCHES[name]
            for operand in command.operands:
                if isinstance(operand, JumpTable):
                    conditional = True
                    targets += [(places[target], kind) for target in operand.targets if target in places]
                elif isinstance(operand, Command) and operand in places:
                    targets.append((places[operand], kind))
            if name in CONDITIONS:
                condition = command.operands[0] if command.operands else Condition.ALWAYS
                conditional = conditional or isinstance(condition, Register) or (
                    isinstance(condition, int) and condition & dialect.condition_mask != Condition.ALWAYS)
            child = opened_child(command, dialect) if kind == "track" else None
            if child is not None:
                extra = {"track": child}
        for target, kind in targets:
            if target >= len(lines):
                continue
            label = named.get(target)
            yield {
                "line": lines[place],
                "targetLine": label.line if label is not None else lines[target],
                "target": label.name if label is not None else f"Line {lines[target]}",
                "kind": kind,
                "conditional": conditional,
                **extra,
            }


def opened_child(command: Instruction, dialect: Any) -> int | None:
    """Get the child track an open_track opens, None if its first operand isn't a number."""
    first = command.operands[0] if command.operands else None
    if not isinstance(first, int):
        return None
    return first & CHILD_MASK if dialect.generation == 1 else first
