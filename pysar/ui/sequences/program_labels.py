from pysar_core.formats.nitro.sbnk import INST_NOISE, INST_PSG
from pysar_core.rendering.instruments import Banks
from pysar_core.sounds.banks import Bank, Program
from pysar_core.sounds.waves import Waves

# Display names for pysar_core's ProgramKind values. A key-regions program may
# represent either a drum set or a key split. Its regions determine the label.
KIND_LABELS = {
    "psg": "PSG",
    "noise": "Noise",
    "drum set": "Drum set",
    "key split": "Key split",
    "velocity split": "Velocity split",
}
SINGLE_KINDS = frozenset({"single", "direct pcm"})
KEY_REGIONS = "key regions"


def program_label(banks: Banks, slot: int, program: int) -> str | None:
    """Return a short description of the instrument used by a program.

    Use the kind stored by the bank when available. Generic key regions are
    described as a drum set or key split according to their key ranges. Banks
    without stored kinds, such as SoundFonts, are classified from their
    regions alone. A single wave is identified by its number in the bank.

    Return None for an empty bank slot and "No instrument" for a missing or
    empty program. Other examples include "Drum set", "PSG" and "Wave 3".
    """
    instruments = banks.bank(slot)
    if instruments is None:
        return None

    bank = instruments.bank
    if not 0 <= program < len(bank.programs):
        return "No instrument"

    regions = bank.programs[program]
    if not regions:
        return "No instrument"

    kind = _kind(bank, program)
    waves = _program_waves(regions)

    # A DS key split with one range over all keys plays like its single wave.
    # Label it by the wave. stored_kind() reports the stored kind.
    if _whole_key_split(kind, regions, waves):
        return _wave(bank.waves, min(waves))

    if kind in KIND_LABELS:
        return KIND_LABELS[kind]

    if kind in SINGLE_KINDS:
        return _wave(bank.waves, min(waves))

    # One key per region, like DS drum sets and Wii key tables.
    if all(len(region.keys) == 1 for region in regions):
        return "Drum set"

    if kind == KEY_REGIONS:
        if len(regions) > 1:
            return "Key split"

        if len(regions[0].velocities) > 1:
            return "Velocity split"

        return _wave(bank.waves, min(waves))

    if len(waves) == 1:
        return _wave(bank.waves, waves.pop())

    if len(regions) > 1:
        return "Key split"

    return "Velocity split"


def _program_waves(regions: Program) -> set[int]:
    waves = set()
    for region in regions:
        for velocity in region.velocities:
            waves.add(velocity.instrument.wave)
    return waves


def _whole_key_split(kind: str | None, regions: Program, waves: set[int]) -> bool:
    """Return whether one wave covers all keys in a single key-split region."""
    return kind == "key split" and len(regions) == 1 and len(regions[0].keys) == 128 and len(waves) == 1


def stored_kind(banks: Banks, slot: int, program: int) -> str | None:
    """Return the stored instrument kind when it differs from its label.

    A key split containing one wave across all keys is labelled by that wave.
    Return "Key split" for this case so Details can show the stored kind in a
    tooltip. Return None when no alternate description is needed.
    """
    instruments = banks.bank(slot)
    if instruments is None:
        return None

    bank = instruments.bank
    if not 0 <= program < len(bank.programs):
        return None

    regions = bank.programs[program]
    if not regions:
        return None

    kind = _kind(bank, program)
    waves = _program_waves(regions)
    if _whole_key_split(kind, regions, waves):
        return KIND_LABELS["key split"]

    return None


def _kind(bank: Bank, program: int) -> str | None:
    """Get the ProgramKind value a bank file stores for a program, else None."""
    kind = bank.kind(program)
    return None if kind is None else kind.value


def _wave(waves: Waves, index: int) -> str:
    """Return a bank wave label, like "Wave 3", "PSG" or "Noise".

    DS banks include generated PSG squares and noise in their wave numbering.
    """
    psg = getattr(waves, "psg_data", None)
    found = None
    if psg is not None:
        found = psg(index)
    if found is not None and found[0] == INST_PSG:
        return "PSG"

    if found is not None and found[0] == INST_NOISE:
        return "Noise"

    return f"Wave {index}"
