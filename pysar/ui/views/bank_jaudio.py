import dataclasses
import math
import struct
from typing import Any

from pysar_core.model import bank_edits
from pysar_core.model import items as model_items
from pysar_core.model.jaudio_programs import stores_of
from pysar_core.sounds.banks import Instrument, ProgramKind, Zone
from pysar_core.sounds.jaudio2_banks import envelope_of
from pysar_core.sounds.jaudio_programs import Stores, stored_envelope
from pysar_core.sounds.oscillators import (
    FIRST_END_MODE,
    Oscillator,
    Oscillators,
    RandomEffect,
    SenseEffect,
)

from pysar.ui.common import is_int
from pysar.ui.sessions.sessions import SessionError

PARTS = ("attack", "hold", "decay", "sustain", "release")

# Oscillator and effect targets: volume, pitch, pan, effect mix, Dolby,
# vibrato and tremolo depth.
TARGETS = range(7)
SENSE_SOURCES = range(3)
S16 = (-0x8000, 0x7FFF)
MAX_TIME = 0x7FFF
LOOP = 0x0D
LAST_MODE = 0x0F

# Bound table edits while leaving room beyond the sizes found in games.
MAX_POINTS = 64
MAX_VALUE = 127
ONE_ENVELOPE_HINT = "JAudio instruments play one envelope on all their regions."
DRUM_KEY_HINT = "JAudio drum keys play one pan and release on all their velocities."


def program_extras(
    item: model_items.Bank, number: int, kind: ProgramKind | None, zones: list[Zone], family_stores: dict[str, Any]
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Return JAudio settings for a program and each of its regions.

    The first result contains program-level oscillators and effects. The
    second contains region-specific additions in the same order as zones.

    Args:
        zones: The program's zones in BankProgram.regions order.
        family_stores: The BankStores of the bank's family.
    """
    stores = stores_of(item.file, number, kind)
    if stores is None:
        return {}, [{} for _ in zones]

    melodic = Oscillators(())
    if zones and not stores.drums:
        shape = zones[0].instrument.oscillators
        if shape is not None:
            melodic = shape

    hint = ONE_ENVELOPE_HINT
    if stores.drums:
        hint = DRUM_KEY_HINT

    extras = {
        "stores": program_stores(stores, family_stores),
        "jaudio": {
            "oscillators": [oscillator_json(each) for each in melodic.slots],
            "effects": [effect_json(each) for each in melodic.effects],
            "limits": limits(stores),
            "hint": hint,
        },
    }
    regions: list[dict[str, Any]] = []
    for zone in zones:
        region = {}
        if stores.drums:
            region["effects"] = [effect_json(each) for each in _effects(zone)]
        regions.append(region)

    return extras, regions


def program_stores(stores: Stores, family_stores: dict[str, Any]) -> dict[str, Any]:
    """Combine family settings with the program's pan and envelope support."""
    if not stores.drums:
        envelope = "program"
    elif stores.pans:
        envelope = "release"
    else:
        envelope = "none"

    combined = dict(family_stores)
    combined.update(pan=stores.drums and stores.pans, envelope=envelope)
    return combined


def limits(stores: Stores) -> dict[str, Any]:
    return {
        "oscillators": stores.oscillators,
        "random": stores.random_effects,
        "sense": stores.sense_effects,
        "optionalTables": stores.optional_tables,
    }


def program_numbers(item: model_items.Bank) -> dict[str, list[int]]:
    """Return the supported program ranges for instruments and drum sets.

    Each value contains the first and last valid program numbers for either
    instruments or drum sets.
    """
    numbers = {
        "instruments": bank_edits.program_numbers(item, ProgramKind.SINGLE),
        "drumSets": bank_edits.program_numbers(item, ProgramKind.DRUM_SET),
    }
    return {name: [each[0], each[-1]] for name, each in numbers.items()}


def oscillator_json(oscillator: Oscillator) -> dict[str, Any]:
    """Serialize an oscillator and its attack and release tables."""
    return {
        "target": oscillator.target,
        "rate": oscillator.rate,
        "width": oscillator.scale,
        "vertex": oscillator.vertex,
        "attack": _table_json(oscillator.attack),
        "release": _table_json(oscillator.release),
        "releaseContinues": oscillator.release_continues,
    }


def effect_json(effect: RandomEffect | SenseEffect) -> dict[str, Any]:
    """Serialize a random or key/velocity-dependent oscillator effect."""
    if isinstance(effect, RandomEffect):
        return {"kind": "random", "target": effect.target, "base": effect.base, "range": effect.range}

    return {
        "kind": "sense",
        "target": effect.target,
        "source": effect.sense,
        "pivot": effect.max_point,
        "start": effect.start_level,
        "end": effect.end_level,
    }


def _table_json(table: Any) -> dict[str, Any] | None:
    if table is None:
        return None

    points = [{"mode": mode, "time": time, "value": value} for mode, time, value in table]
    return {"points": points[:-1], "end": points[-1]}


def oscillator_of(given: Any) -> Oscillator:
    """Create an oscillator from the settings supplied by the page.

    Floating-point values are rounded to the bank's 32-bit representation.

    Raises:
        SessionError: If the settings are invalid or a table has no valid
            ending. A loop must point to an existing table entry.
    """
    if not isinstance(given, dict):
        raise SessionError(f"bad oscillator {given!r}")

    target = given.get("target")
    if not is_int(target) or target not in TARGETS:
        raise SessionError(f"bad oscillator target {target!r}")

    continues = given.get("releaseContinues")
    if not isinstance(continues, bool):
        raise SessionError(f"bad releaseContinues {continues!r}")

    attack = _table_of(given.get("attack"))
    if continues:
        release = attack
    else:
        release = _table_of(given.get("release"))
    rate = _f32(given.get("rate"), "rate")
    width = _f32(given.get("width"), "width")
    vertex = _f32(given.get("vertex"), "vertex")

    return Oscillator(target, rate, attack, release, width, vertex, release_continues=continues and attack is not None)


def _table_of(given: Any) -> tuple[tuple[int, int, int], ...] | None:
    if given is None:
        return None

    if not isinstance(given, dict) or not isinstance(given.get("points"), list) or len(given["points"]) > MAX_POINTS:
        raise SessionError(f"bad table {given!r}")

    points = [_point_of(each) for each in [*given["points"], given.get("end")]]
    if any(mode >= FIRST_END_MODE for mode, _, _ in points[:-1]) or points[-1][0] < FIRST_END_MODE:
        raise SessionError(f"table {given!r} doesn't end once at its last point")

    mode, _, to = points[-1]
    if mode == LOOP and not 0 <= to < len(points) - 1:
        raise SessionError(f"table loops to point {to!r} of {len(points) - 1}")

    return tuple(points)


def _point_of(given: Any) -> tuple[int, int, int]:
    if not isinstance(given, dict) or not all(is_int(given.get(name)) for name in ("mode", "time", "value")):
        raise SessionError(f"bad table point {given!r}")

    mode, time, value = given["mode"], given["time"], given["value"]
    if not 0 <= mode <= LAST_MODE:
        raise SessionError(f"bad table point mode {mode!r}")

    time = max(0, min(MAX_TIME, time))
    value = max(S16[0], min(S16[1], value))
    return mode, time, value


def effect_of(given: Any) -> RandomEffect | SenseEffect:
    """Create an effect from the settings supplied by the page.

    Floating-point values are rounded to the bank's 32-bit representation.

    Raises:
        SessionError: If the settings do not describe a supported effect.
    """
    if not isinstance(given, dict) or given.get("kind") not in ("random", "sense"):
        raise SessionError(f"bad effect {given!r}")

    target = given.get("target")
    if not is_int(target) or target not in TARGETS:
        raise SessionError(f"bad effect target {target!r}")

    if given["kind"] == "random":
        base = _f32(given.get("base"), "base")
        extent = _f32(given.get("range"), "range")
        return RandomEffect(target, base, extent)

    source, pivot = given.get("source"), given.get("pivot")
    if not is_int(source) or source not in SENSE_SOURCES or not is_int(pivot):
        raise SessionError(f"bad sense effect {given!r}")

    start = _f32(given.get("start"), "start")
    end = _f32(given.get("end"), "end")
    pivot = max(0, min(MAX_VALUE, pivot))
    return SenseEffect(target, source, pivot, start, end)


def _f32(value: Any, name: str) -> float:
    """Round a finite number to the bank's 32-bit floating-point format."""
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
        raise SessionError(f"bad {name} {value!r}")

    try:
        packed = struct.pack(">f", value)
        stored: float = struct.unpack(">f", packed)[0]
    except OverflowError as error:
        raise SessionError(f"bad {name} {value!r}") from error

    return stored


def _effects(zone: Zone) -> tuple[RandomEffect | SenseEffect, ...]:
    shape = zone.instrument.oscillators
    return () if shape is None else shape.effects


def is_drum_program(item: model_items.Bank, number: int, kind: ProgramKind | None) -> bool | None:
    """Return whether a JAudio program is a drum set.

    Return None when the bank does not use a JAudio instrument format.
    """
    stores = stores_of(item.file, number, kind)
    return None if stores is None else stores.drums


def spread(stored: list[Zone], changed: list[Zone], drums: bool) -> list[Zone]:
    """Apply edited settings to all regions that share those settings.

    Envelope and effects edits apply to every region of an instrument. Drum
    key edits to pan, release or effects apply to every velocity of that key.
    stored and changed must contain the same regions in the same order.
    """
    names = ("pan", "release") if drums else PARTS
    result = list(changed)
    for old, new in zip(stored, changed, strict=True):
        settings = {
            name: getattr(new.instrument, name)
            for name in names
            if getattr(new.instrument, name) != getattr(old.instrument, name)
        }
        effects = _effects(new)
        if effects == _effects(old):
            effects = None

        if not settings and effects is None:
            continue

        for index, zone in enumerate(result):
            if drums and zone.keys != new.keys:
                continue

            instrument = dataclasses.replace(zone.instrument, **settings)
            if effects is not None and instrument.oscillators is not None:
                oscillators = dataclasses.replace(instrument.oscillators, effects=effects)
                instrument = dataclasses.replace(instrument, oscillators=oscillators)
            result[index] = dataclasses.replace(zone, instrument=instrument)

    return result


def with_effects(instrument: Instrument, given: Any) -> Instrument:
    """Return an instrument with its effects replaced by the given settings.

    Raises:
        SessionError: If the effects are invalid or the instrument has no
            oscillators to store them.
    """
    if not isinstance(given, list) or instrument.oscillators is None:
        raise SessionError(f"bad effects {given!r}")

    effects = tuple(effect_of(each) for each in given)
    oscillators = dataclasses.replace(instrument.oscillators, effects=effects)
    return dataclasses.replace(instrument, oscillators=oscillators)


def edited_zones(zones: list[Zone], drums: bool, change: Any) -> list[Zone]:
    """Return a program's zones with the requested JAudio settings applied.

    Instrument oscillators and effects apply to all regions. An explicit
    envelope sets the instrument's envelope fields. Without one, oscillator
    edits also update those fields from the new oscillators. Drum effects
    apply to every velocity region of the selected keys.

    Raises:
        SessionError: If the edit isn't a JAudioInstrumentEdit.
    """
    if not isinstance(change, dict):
        raise SessionError(f"bad instrument edit {change!r}")

    oscillators, effects = change.get("oscillators"), change.get("effects")
    if (
        oscillators is not None
        and not isinstance(oscillators, list)
        or effects is not None
        and not isinstance(effects, list)
    ):
        raise SessionError(f"bad instrument edit {change!r}")

    slots, made, keys = None, None, None
    if oscillators is not None:
        slots = tuple(oscillator_of(each) for each in oscillators)
    if effects is not None:
        made = tuple(effect_of(each) for each in effects)
    envelope = _envelope_of(change.get("envelope"))
    if drums:
        keys = _picked_keys(zones, change.get("regions"))

    result = []
    for zone in zones:
        instrument = zone.instrument
        if keys is not None and zone.keys.start not in keys:
            result.append(zone)
            continue

        shape = instrument.oscillators or Oscillators(())
        new_slots = shape.slots
        if slots is not None and not drums:
            new_slots = slots
        new_effects = shape.effects if made is None else made
        new = dataclasses.replace(shape, slots=new_slots, effects=new_effects)
        settings: dict[str, Any] = {"oscillators": new}
        if not drums and envelope is not None:
            settings.update(envelope)
        elif not drums and slots is not None:
            settings.update(zip(PARTS, envelope_of(new), strict=True))
        instrument = dataclasses.replace(instrument, **settings)
        result.append(dataclasses.replace(zone, instrument=instrument))

    return result


def _picked_keys(zones: list[Zone], regions: Any) -> set[int]:
    if (
        not isinstance(regions, list)
        or not regions
        or not all(is_int(each) and 0 <= each < len(zones) for each in regions)
    ):
        raise SessionError(f"bad regions {regions!r}")

    keys: set[int] = set()
    for index in regions:
        keys.update(zones[index].keys)

    return keys


def _envelope_of(given: Any) -> dict[str, int] | None:
    if given is None:
        return None

    if not isinstance(given, dict) or not all(is_int(given.get(name)) for name in PARTS):
        raise SessionError(f"bad envelope {given!r}")

    return {name: max(0, min(MAX_VALUE, given[name])) for name in PARTS}


def snapped_envelope(zones: list[Zone], drums: bool, regions: Any, envelope: Any) -> dict[str, int]:
    """Return the envelope after conversion to the instrument's stored format.

    Use the first zone on a selected key as the conversion template. regions
    contains indexes into zones. Pass None to use the program's first zone.

    Raises:
        SessionError: If the region selection or envelope settings are invalid.
    """
    wanted = _envelope_of(envelope)
    if wanted is None or not zones:
        raise SessionError(f"bad envelope {envelope!r}")

    zone = zones[0]
    if regions is not None:
        keys = _picked_keys(zones, regions)
        for each in zones:
            if each.keys.start in keys:
                zone = each
                break

    attack, hold, decay, sustain, release = (wanted[name] for name in PARTS)
    read = stored_envelope(zone.instrument, (attack, hold, decay, sustain, release), drum=drums)
    return dict(zip(PARTS, read, strict=True))
