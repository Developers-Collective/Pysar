import dataclasses
from typing import Any

from pysar_core import Family
from pysar_core.handles import Archive
from pysar_core.sounds.banks import Instrument, Zone, zones_of
from pysar_core.sounds.programs import program_of

from pysar.ui.common import is_int
from pysar.ui.sessions.sessions import SessionError
from pysar.ui.views import bank_jaudio
from pysar.ui.views.bank_common import EXPECTED, MAX_VALUE

ROOT_KEY_NOTE = "JAudio waves keep their own root key, so the tune changed instead."

# Pitch multipliers spanning four octaves in either direction.
TUNES = (1 / 16, 16.0)

# Maximum length of an edit action received from the page.
ACTION_LENGTH = 60


def action_of(action: Any) -> str:
    """Return the page's action for an edit description.

    Without an action from the page, the description says "Change".
    """
    if not isinstance(action, str) or not action.strip():
        return "Change"

    return action.strip()[:ACTION_LENGTH]


def zone_of(number: int, region: Any) -> Zone:
    """Build a zone of a program from a BankRegion.

    Values out of range are clamped.

    Raises:
        SessionError: If the region or one of its settings has the wrong type.
    """
    if not isinstance(region, dict):
        raise SessionError(f"bad region {region!r} of program {number}")

    wave = region.get("wave")
    if not is_int(wave) or wave < 0:
        raise SessionError(f"bad wave {wave!r}")

    keys = _inclusive(region.get("keys"), "keys")
    velocities = _inclusive(region.get("velocities"), "velocities")
    instrument = changed_instrument(Instrument(wave), region)
    return Zone(number, keys, velocities, instrument)


def _inclusive(span: Any, name: str) -> range:
    """Return a page's inclusive [low, high] as a range, clamped to 0-127."""
    if not isinstance(span, list) or len(span) != 2 or not all(is_int(each) for each in span) or span[0] > span[1]:
        raise SessionError(f"bad {name} {span!r}")

    low, high = (max(0, min(MAX_VALUE, each)) for each in span)
    return range(low, high + 1)


def normalized(zones: list[Zone] | None, number: int) -> list[Zone] | None:
    """Return the zones as the bank model splits them into key regions.

    Passing None returns an empty list for a cleared program. The result is
    None if the bank model refuses the zones.
    """
    try:
        program = None
        if zones is not None:
            program = program_of(zones)

        return zones_of(program, number)
    except EXPECTED:
        return None


def edited_zones(zones: list[Zone], number: int, edits: Any) -> list[Zone]:
    """Return the program's zones with the supplied region edits applied.

    Each edit's region field is an index into zones. Settings outside their
    supported ranges are clamped. The original zones remain unchanged.

    Raises:
        SessionError: If an edit references an invalid region index.
    """
    changed = list(zones)
    for edit in edits:
        index = edit.get("region") if isinstance(edit, dict) else None
        if not is_int(index) or not 0 <= index < len(zones):
            raise SessionError(f"program {number} has no region {index!r}")

        zone = changed[index]
        instrument = changed_instrument(zone.instrument, edit)
        changed[index] = dataclasses.replace(zone, instrument=instrument)

    return changed


def changed_instrument(instrument: Instrument, edit: dict[str, Any]) -> Instrument:
    """Return an instrument with the supplied region settings applied.

    Omitted settings keep their current values. Values outside the supported
    ranges are clamped. The original instrument remains unchanged.

    Raises:
        SessionError: If a setting has the wrong type.
    """
    changes: dict[str, Any] = {}

    def value(name: str, low: int = 0, high: int = MAX_VALUE) -> int | None:
        given = edit.get(name)
        if given is None:
            return None

        if not is_int(given):
            raise SessionError(f"bad {name} {given!r}")

        return max(low, min(high, given))

    for name, field, high in (
        ("rootKey", "original_key", MAX_VALUE),
        ("volume", "volume", 255),
        ("pan", "pan", MAX_VALUE),
        ("alternateAssign", "alternate_assign", MAX_VALUE),
        ("interpolation", "interpolation", 2),
        ("surroundPan", "surround_pan", MAX_VALUE),
    ):
        found = value(name, high=high)
        if found is not None:
            changes[field] = found

    envelope = edit.get("envelope")
    if isinstance(envelope, dict):
        for part in ("attack", "hold", "decay", "sustain", "release"):
            given = envelope.get(part)
            if given is not None:
                if not is_int(given):
                    raise SessionError(f"bad {part} {given!r}")

                changes[part] = max(0, min(MAX_VALUE, given))

    tune = edit.get("tune")
    if tune is not None:
        if not isinstance(tune, (int, float)) or isinstance(tune, bool) or not tune > 0:
            raise SessionError(f"bad tune {tune!r}")

        changes["tune"] = max(TUNES[0], min(TUNES[1], float(tune)))

    ignores = edit.get("ignoresNoteOff")
    if ignores is not None:
        if not isinstance(ignores, bool):
            raise SessionError(f"bad ignoresNoteOff {ignores!r}")

        changes["ignores_note_off"] = ignores

    changed = instrument
    if changes:
        changed = dataclasses.replace(instrument, **changes)

    effects = edit.get("effects")
    if effects is not None:
        changed = bank_jaudio.with_effects(changed, effects)

    return changed


def root_key_notes(archive: Archive, stored: list[Zone], wanted: list[Zone]) -> list[str]:
    """Return a notice when a JAudio root key edit requires a tuning change.

    JAudio stores the root key in the wave. Editing a region's root key keeps
    that stored value and adjusts the instrument's tuning instead.
    """
    if archive.family not in (Family.JAUDIO1, Family.JAUDIO2):
        return []

    keys = {(zone.keys, zone.velocities): zone.instrument.original_key for zone in stored}
    moved = any(
        keys.get((zone.keys, zone.velocities), zone.instrument.original_key) != zone.instrument.original_key
        for zone in wanted
    )
    return [ROOT_KEY_NOTE] if moved else []


def region_indexes(regions: Any, count: int, number: int, empty: bool = False) -> set[int]:
    """Validate region indexes and return them as a set.

    Args:
        empty: Whether an empty selection is allowed.

    Raises:
        SessionError: If the selection is malformed or an index is not in
            range(count).
    """
    if not isinstance(regions, list) or (not regions and not empty):
        raise SessionError(f"bad regions {regions!r} of program {number}")

    for index in regions:
        if not is_int(index) or not 0 <= index < count:
            raise SessionError(f"program {number} has no region {index!r}")

    return set(regions)
