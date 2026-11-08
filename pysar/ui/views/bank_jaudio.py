"""JAudio parts of the Banks view (banks_view.py, web/src/views/JAudioInstrument.tsx).

JAudio banks keep less per region than other platforms and more per instrument. An instrument
plays one envelope, up to two oscillators and its effects on all its regions. A drum key plays
one pan, release and set of effects on all its velocities. Regions keep their wave, volume and
tune, and the root key belongs to the wave (pysar_core's sounds/jaudio_programs.py).

program_extras() adds what the page needs for that to a program of BankDetails: the program's
own BankStores and its JAudioInstrument. spread() makes region edits follow the format.
edited_zones() applies a JAudioInstrumentEdit. snapped_envelope() answers what an envelope
reads back as once stored.

Oscillator tables are sent as they are stored: points of a mode, a time in ticks and a value.
The page shows them in milliseconds and percent.
"""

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

from pysar.ui.archives.sessions import SessionError
from pysar.ui.common import is_int

PARTS = ("attack", "hold", "decay", "sustain", "release")
# Oscillator and effect targets: volume, pitch, pan, effect mix, Dolby, vibrato and tremolo depth
TARGETS = range(7)
SENSE_SOURCES = range(3)
S16 = (-0x8000, 0x7FFF)
MAX_TIME = 0x7FFF
LOOP = 0x0D
LAST_MODE = 0x0F
# Most points a table may have, well above any game's
MAX_POINTS = 64
MAX_VALUE = 127
ONE_ENVELOPE_HINT = "JAudio instruments play one envelope on all their regions."
DRUM_KEY_HINT = "JAudio drum keys play one pan and release on all their velocities."


def program_extras(item: model_items.Bank, number: int, kind: ProgramKind | None, zones: list[Zone],
                   family_stores: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Return a JAudio program's additions to BankProgram, and each region's additions to BankRegion.

    Args:
        zones: The program's zones in BankProgram.regions order.
        family_stores: The BankStores of the bank's family.
    """
    stores = stores_of(item.file, number, kind)
    if stores is None:
        return {}, [{} for _ in zones]
    shape = zones[0].instrument.oscillators if zones else None
    melodic = shape if shape is not None and not stores.drums else Oscillators(())
    extras = {"stores": program_stores(stores, family_stores),
              "jaudio": {"oscillators": [oscillator_json(each) for each in melodic.slots],
                         "effects": [effect_json(each) for each in melodic.effects], "limits": limits(stores),
                         "hint": DRUM_KEY_HINT if stores.drums else ONE_ENVELOPE_HINT}}
    regions = [{"effects": [effect_json(each) for each in _effects(zone)]} if stores.drums else {} for zone in zones]
    return extras, regions


def program_stores(stores: Stores, family_stores: dict[str, Any]) -> dict[str, Any]:
    """Return a JAudio program's BankStores."""
    envelope = ("release" if stores.pans else "none") if stores.drums else "program"
    return {**family_stores, "pan": stores.drums and stores.pans, "envelope": envelope}


def limits(stores: Stores) -> dict[str, Any]:
    return {"oscillators": stores.oscillators, "random": stores.random_effects, "sense": stores.sense_effects,
            "optionalTables": stores.optional_tables}


def program_numbers(item: model_items.Bank) -> dict[str, list[int]]:
    """Return the BankDetails.programNumbers a JAudio bank takes instruments and drum sets at."""
    numbers = {"instruments": bank_edits.program_numbers(item, ProgramKind.SINGLE),
               "drumSets": bank_edits.program_numbers(item, ProgramKind.DRUM_SET)}
    return {name: [each[0], each[-1]] for name, each in numbers.items()}


def oscillator_json(oscillator: Oscillator) -> dict[str, Any]:
    """Return an oscillator as a JAudioOscillator."""
    return {"target": oscillator.target, "rate": oscillator.rate, "width": oscillator.scale, "vertex": oscillator.vertex,
            "attack": _table_json(oscillator.attack), "release": _table_json(oscillator.release),
            "releaseContinues": oscillator.release_continues}


def effect_json(effect: RandomEffect | SenseEffect) -> dict[str, Any]:
    """Return an effect as a JAudioEffect."""
    if isinstance(effect, RandomEffect):
        return {"kind": "random", "target": effect.target, "base": effect.base, "range": effect.range}
    return {"kind": "sense", "target": effect.target, "source": effect.sense, "pivot": effect.max_point,
            "start": effect.start_level, "end": effect.end_level}


def _table_json(table: Any) -> dict[str, Any] | None:
    if table is None:
        return None
    points = [{"mode": mode, "time": time, "value": value} for mode, time, value in table]
    return {"points": points[:-1], "end": points[-1]}


def oscillator_of(given: Any) -> Oscillator:
    """Read a JAudioOscillator. Floats are rounded to what the bank stores.

    Raises:
        SessionError: If it isn't one, or a table has no end or loops to a point it lacks.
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
    release = attack if continues else _table_of(given.get("release"))
    rate, width, vertex = (_f32(given.get(name), name) for name in ("rate", "width", "vertex"))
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
    return mode, max(0, min(MAX_TIME, time)), max(S16[0], min(S16[1], value))


def effect_of(given: Any) -> RandomEffect | SenseEffect:
    """Read a JAudioEffect. Floats are rounded to what the bank stores.

    Raises:
        SessionError: If it isn't one.
    """
    if not isinstance(given, dict) or given.get("kind") not in ("random", "sense"):
        raise SessionError(f"bad effect {given!r}")
    target = given.get("target")
    if not is_int(target) or target not in TARGETS:
        raise SessionError(f"bad effect target {target!r}")
    if given["kind"] == "random":
        return RandomEffect(target, _f32(given.get("base"), "base"), _f32(given.get("range"), "range"))
    source, pivot = given.get("source"), given.get("pivot")
    if not is_int(source) or source not in SENSE_SOURCES or not is_int(pivot):
        raise SessionError(f"bad sense effect {given!r}")
    start, end = _f32(given.get("start"), "start"), _f32(given.get("end"), "end")
    return SenseEffect(target, source, max(0, min(MAX_VALUE, pivot)), start, end)


def _f32(value: Any, name: str) -> float:
    """Return a float as the 32 bits a bank stores it in."""
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
        raise SessionError(f"bad {name} {value!r}")
    try:
        stored: float = struct.unpack(">f", struct.pack(">f", value))[0]
    except OverflowError as error:
        raise SessionError(f"bad {name} {value!r}") from error
    return stored


def _effects(zone: Zone) -> tuple[RandomEffect | SenseEffect, ...]:
    shape = zone.instrument.oscillators
    return () if shape is None else shape.effects


def is_drum_program(item: model_items.Bank, number: int, kind: ProgramKind | None) -> bool | None:
    """Whether a JAudio program is a drum set, None for programs of other banks."""
    stores = stores_of(item.file, number, kind)
    return None if stores is None else stores.drums


def spread(stored: list[Zone], changed: list[Zone], drums: bool) -> list[Zone]:
    """Make edited regions' shared settings apply to the regions that share them.

    An envelope or effects edit of an instrument's region goes to all its regions. A pan, release
    or effects edit of a drum key's region goes to its other velocities.
    """
    names = ("pan", "release") if drums else PARTS
    result = list(changed)
    for old, new in zip(stored, changed, strict=True):
        settings = {name: getattr(new.instrument, name) for name in names
                    if getattr(new.instrument, name) != getattr(old.instrument, name)}
        effects = _effects(new) if _effects(new) != _effects(old) else None
        if not settings and effects is None:
            continue
        for index, zone in enumerate(result):
            if drums and zone.keys != new.keys:
                continue
            instrument = dataclasses.replace(zone.instrument, **settings)
            if effects is not None and instrument.oscillators is not None:
                instrument = dataclasses.replace(instrument, oscillators=dataclasses.replace(instrument.oscillators,
                                                                                             effects=effects))
            result[index] = dataclasses.replace(zone, instrument=instrument)
    return result


def with_effects(instrument: Instrument, given: Any) -> Instrument:
    """Return a JAudio region with BankRegionEdit.effects.

    Raises:
        SessionError: If they aren't JAudioEffects or the region has no oscillators to keep them.
    """
    if not isinstance(given, list) or instrument.oscillators is None:
        raise SessionError(f"bad effects {given!r}")
    effects = tuple(effect_of(each) for each in given)
    return dataclasses.replace(instrument, oscillators=dataclasses.replace(instrument.oscillators, effects=effects))


def edited_zones(zones: list[Zone], drums: bool, change: Any) -> list[Zone]:
    """Apply a JAudioInstrumentEdit to a program's zones.

    An instrument's oscillators and effects go to all its regions. Without an envelope in the
    edit the regions take the one the oscillators read as. With one, the envelope replaces the
    volume oscillator. A drum key's effects go to every velocity of the picked regions' keys.

    Raises:
        SessionError: If the edit isn't a JAudioInstrumentEdit.
    """
    if not isinstance(change, dict):
        raise SessionError(f"bad instrument edit {change!r}")
    oscillators, effects = change.get("oscillators"), change.get("effects")
    if oscillators is not None and not isinstance(oscillators, list) or effects is not None and not isinstance(effects, list):
        raise SessionError(f"bad instrument edit {change!r}")
    slots = None if oscillators is None else tuple(oscillator_of(each) for each in oscillators)
    made = None if effects is None else tuple(effect_of(each) for each in effects)
    envelope = _envelope_of(change.get("envelope"))
    keys = _picked_keys(zones, change.get("regions")) if drums else None
    result = []
    for zone in zones:
        instrument = zone.instrument
        if keys is not None and zone.keys.start not in keys:
            result.append(zone)
            continue
        shape = instrument.oscillators or Oscillators(())
        new = dataclasses.replace(shape, slots=shape.slots if slots is None or drums else slots,
                                  effects=shape.effects if made is None else made)
        settings: dict[str, Any] = {"oscillators": new}
        if not drums and envelope is not None:
            settings.update(envelope)
        elif not drums and slots is not None:
            settings.update(zip(PARTS, envelope_of(new), strict=True))
        result.append(dataclasses.replace(zone, instrument=dataclasses.replace(instrument, **settings)))
    return result


def _picked_keys(zones: list[Zone], regions: Any) -> set[int]:
    if not isinstance(regions, list) or not regions or not all(is_int(each) and 0 <= each < len(zones) for each in regions):
        raise SessionError(f"bad regions {regions!r}")
    return {key for index in regions for key in zones[index].keys}


def _envelope_of(given: Any) -> dict[str, int] | None:
    if given is None:
        return None
    if not isinstance(given, dict) or not all(is_int(given.get(name)) for name in PARTS):
        raise SessionError(f"bad envelope {given!r}")
    return {name: max(0, min(MAX_VALUE, given[name])) for name in PARTS}


def snapped_envelope(zones: list[Zone], drums: bool, regions: Any, envelope: Any) -> dict[str, int]:
    """Return the BankEnvelope the picked regions read as once they store an envelope.

    Raises:
        SessionError: If regions or the envelope aren't ones of the program.
    """
    wanted = _envelope_of(envelope)
    if wanted is None or not zones:
        raise SessionError(f"bad envelope {envelope!r}")
    keys = _picked_keys(zones, regions) if regions is not None else None
    zone = next((each for each in zones if keys is None or each.keys.start in keys), zones[0])
    attack, hold, decay, sustain, release = (wanted[name] for name in PARTS)
    read = stored_envelope(zone.instrument, (attack, hold, decay, sustain, release), drum=drums)
    return dict(zip(PARTS, read, strict=True))
