import re
from dataclasses import dataclass
from typing import Any

from pysar_core.sequence.commands import (
    Command,
    ExCommand,
    ExOpcode,
    Jump,
    Opcode,
    OpenTrack,
    Random,
    Simple,
    Variable,
    encoding_of,
)
from pysar_core.sequence.dialect import Dialect
from pysar_core.sequence.interpreter import MAX_PROGRAM, MAX_TEMPO
from pysar_core.sequence.mml import key_of
from pysar_core.sequence.mml.names import CONSTANTS, EX_NAMES, NAMES, SWITCH_NAMES
from pysar_core.sequence.tracks import MAX_ENVELOPE
from pysar_core.sequence.variables import s16

from pysar.ui.sequences.mml_text import Reading
from pysar.ui.sequences.sequence_flow import BRANCHES

# Event kind by Simple command opcode. SDK names, except prg is "program".
_EVENT_OPCODES = (
    Opcode.PRG,
    Opcode.BANK_SELECT,
    Opcode.VOLUME,
    Opcode.VOLUME2,
    Opcode.MAIN_VOLUME,
    Opcode.PAN,
    Opcode.INIT_PAN,
    Opcode.SURROUND_PAN,
    Opcode.TEMPO,
    Opcode.PITCH_BEND,
    Opcode.BEND_RANGE,
    Opcode.TRANSPOSE,
    Opcode.MOD_DEPTH,
    Opcode.MOD_SPEED,
    Opcode.MOD_RANGE,
    Opcode.MOD_TYPE,
    Opcode.MOD_DELAY,
    Opcode.MOD_PHASE,
    Opcode.MOD_CURVE,
    Opcode.MOD_PERIOD,
    Opcode.PORTA,
    Opcode.PORTA_SW,
    Opcode.PORTA_TIME,
    Opcode.SWEEP_PITCH,
    Opcode.MUTE,
    Opcode.DAMPER,
    Opcode.ATTACK,
    Opcode.DECAY,
    Opcode.SUSTAIN,
    Opcode.RELEASE,
    Opcode.ENV_HOLD,
    Opcode.PRIO,
    Opcode.VELOCITY_RANGE,
    Opcode.LPF_CUTOFF,
    Opcode.BIQUAD_TYPE,
    Opcode.BIQUAD_VALUE,
    Opcode.MAINSEND,
    Opcode.FXSEND_A,
    Opcode.FXSEND_B,
    Opcode.FXSEND_C,
    Opcode.FRONT_BYPASS,
)
EVENT_KINDS = {opcode: NAMES[opcode] for opcode in _EVENT_OPCODES}
EVENT_KINDS[Opcode.PRG] = "program"


# Extended commands for the 3DS's LFOs 2 to 4.
_EX_EVENT_OPCODES = (
    *range(ExOpcode.MOD2_CURVE, ExOpcode.MOD4_RANGE + 1),
    *range(ExOpcode.MOD2_DELAY, ExOpcode.MOD4_PERIOD + 1),
)
EX_EVENT_KINDS = {opcode: EX_NAMES[opcode] for opcode in _EX_EVENT_OPCODES}

# Loop and tempo commands also mark positions in the score.
SIMPLE_MARKS = {Opcode.LOOP_START: "loop_start", Opcode.LOOP_END: "loop_end", Opcode.TEMPO: "tempo"}


# Value ranges accepted by playback when narrower than the encoded argument.
# For example, volume uses 0 to 127 while mute has only four modes.
_FULL = (0, 127)
_MEANINGFUL: dict[int, tuple[int, int]] = {
    Opcode.PRG: (0, MAX_PROGRAM),
    **dict.fromkeys(
        (
            Opcode.VOLUME,
            Opcode.VOLUME2,
            Opcode.MAIN_VOLUME,
            Opcode.PAN,
            Opcode.INIT_PAN,
            Opcode.SURROUND_PAN,
            Opcode.VELOCITY_RANGE,
            Opcode.DAMPER,
            Opcode.MAINSEND,
            Opcode.FXSEND_A,
            Opcode.FXSEND_B,
            Opcode.FXSEND_C,
            Opcode.PORTA,
        ),
        _FULL,
    ),
    **dict.fromkeys((Opcode.ATTACK, Opcode.DECAY, Opcode.SUSTAIN, Opcode.RELEASE, Opcode.ENV_HOLD), (0, MAX_ENVELOPE)),
    Opcode.MUTE: (0, 3),
    Opcode.MOD_TYPE: (0, 2),
    Opcode.PORTA_SW: (0, 1),
}


_EX_TYPES = {ExOpcode.MOD2_TYPE, ExOpcode.MOD3_TYPE, ExOpcode.MOD4_TYPE}


# Commands that ramp over a time prefix's ticks. _TIMED_VOLUMES ramp only in
# dialects with timed volumes.
_RAMPED = {Opcode.VOLUME, Opcode.PAN, Opcode.SURROUND_PAN, Opcode.PITCH_BEND}
_TIMED_VOLUMES = {Opcode.VOLUME2, Opcode.MAIN_VOLUME}


# Values an edit can overwrite: decimal or hex numbers. editable() also takes
# constants like MUTE_STOP and notes for porta.
_NUMBER = re.compile(r"-?[0-9]+|0[xX][0-9a-fA-F]+")


_RAW = ("raw", ".raw")


@dataclass(frozen=True, slots=True)
class Evented:
    """A control-setting command represented as an event in the score.

    The value preserves the written argument as an integer, [minimum, maximum]
    for a random range or [number] for a variable reference. The plain flag
    indicates that value and time need no runtime evaluation. The ramp is
    measured in ticks and is None when its duration is determined during
    playback. The ramped flag identifies commands whose time prefix produces
    a gradual change.
    """

    kind: str
    line: int
    value: int | list[int]
    conditional: bool
    plain: bool
    ramp: int | None
    ramped: bool


def event_commands(commands: list[Any], reading: Reading, dialect: Dialect) -> dict[int, Evented]:
    """Map supported control commands to score events by command index."""
    lines = reading.lines
    timed = dialect.timed_volumes
    evented: dict[int, Evented] = {}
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
        if not plain_time:
            ramp = None
        elif ramped and time is not None:
            ramp = max(0, s16(time))
        else:
            ramp = 0

        value = _written(argument)
        plain = isinstance(argument, int) and plain_time
        evented[place] = Evented(kind, lines[place], value, command.conditional, plain, ramp, ramped)
    return evented


def _written(argument: Any) -> int | list[int]:
    """Return a command argument without evaluating randoms or variables.

    A fixed argument is an integer. A random is [minimum, maximum] and a
    variable reference is [variable number].
    """
    if isinstance(argument, Random):
        return [argument.minimum, argument.maximum]

    if isinstance(argument, Variable):
        return [argument.number]

    return int(argument)


def event_kinds(dialect: Dialect) -> dict[str, dict[str, Any]]:
    """Get each event kind the dialect knows, with its command and value range.

    The page reads this as eventKinds, like
    {"volume": {"command": "volume", "min": 0, "max": 127}}.
    """
    kinds: dict[str, dict[str, Any]] = {}
    for opcode, kind in EVENT_KINDS.items():
        if dialect.knows(opcode):
            low, high = _values(opcode, dialect)
            kinds[kind] = {"command": NAMES[opcode], "min": low, "max": high}
    if dialect.lfos > 1:
        for opcode, kind in EX_EVENT_KINDS.items():
            if dialect.knows_ex(opcode):
                # The value is one byte, or a u16 for delays and periods.
                high = 0xFF if opcode in dialect.byte_ex_opcodes else 0xFFFF
                if opcode in _EX_TYPES:
                    high = 2
                kinds[kind] = {"command": EX_NAMES[opcode], "min": 0, "max": high}
    return kinds


def _values(opcode: int, dialect: Dialect) -> tuple[int, int]:
    """Get the meaningful range of a command's plain argument in a dialect.

    A tempo of 0 stops the song, so tempo starts at 1. DS permits the encoded
    maximum because its tempo arithmetic wraps. Other dialects stop at
    MAX_TEMPO.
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


def editable(code: str, kind: str) -> bool:
    """Return whether an event's written value can be edited in place.

    Accept a number or named constant as the first argument. porta also
    accepts a note name. Bare switches such as porta_on are editable too.
    Raw byte commands are not editable.
    """
    parts = code.split(None, 1)
    if not parts:
        return False

    name = parts[0].lower()
    rest = parts[1] if len(parts) > 1 else ""
    if name in _RAW:
        return False

    if name in SWITCH_NAMES:
        return not rest.strip()

    value = rest.split(",", 1)[0].strip()
    if _NUMBER.fullmatch(value) or value in CONSTANTS:
        return True

    return kind == "porta" and key_of(value) is not None


@dataclass(slots=True)
class Marked:
    """The label and command marks attached to one SEQ command.

    label pairs the command's label with its source line. name is the target
    label of a jump, call or open_track. track is the track that open_track
    opens.
    """

    label: tuple[str, int] | None
    kind: str | None
    line: int
    conditional: bool
    name: str | None = None
    track: int | None = None


def mark_commands(commands: list[Any], positions: dict[Any, int], reading: Reading) -> dict[int, Marked]:
    """Map SEQ command indices to their source labels and command marks.

    positions maps command objects to their sequence indices. reading supplies
    source lines and labels for the same commands.
    """
    lines, labels = reading.lines, reading.labels
    marked: dict[int, Marked] = {}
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

        name = None
        if target is not None and target in positions:
            found = labels.get(positions[target])
            if found is not None:
                name = found[0]
        conditional = isinstance(command, Command) and command.conditional
        marked[place] = Marked(label, kind, lines[place], conditional, name, track)

    return marked
