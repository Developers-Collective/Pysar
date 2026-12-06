import gc
import sys
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from pysar_core.formats import slink
from pysar_core.game_audio.alto import sound_events
from pysar_core.game_audio.alto.structure import SoundEvent, Structure

# Maximum number of sounds, events or references shown in Details.
FIRST_ITEMS = 12

# Interpreter switch interval in seconds while any structure is linked.
LINKING_SWITCH_INTERVAL = 0.0005
_linking = 0
_linking_lock = threading.Lock()
_switch_interval = 0.0

SETTING_NAMES = {
    "Volume": "Volume",
    "Pitch": "Pitch",
    "Delay": "Delay",
    "GroupName": "Group",
    "DistanceParamSetName": "Attenuation",
    "FadeInTime": "Fade in",
    "StartTimePos": "Start",
}


@contextmanager
def background_work() -> Iterator[None]:
    """Temporarily adjust garbage collection and thread scheduling for linking.

    Linking allocates enough objects to trigger full garbage collections.
    Each collection scans the open archive while holding the GIL. This can
    take over 100 ms for Mario Kart World and interrupt playback. Existing
    objects are frozen during linking to exclude them from those scans.

    The thread switch interval is also reduced so input and audio threads can
    run more frequently. Both changes apply to the entire process and remain
    active until the last linking operation ends.
    """
    global _linking, _switch_interval
    with _linking_lock:
        if not _linking:
            _switch_interval = sys.getswitchinterval()
            sys.setswitchinterval(min(_switch_interval, LINKING_SWITCH_INTERVAL))
            gc.freeze()
        _linking += 1
    try:
        yield
    finally:
        with _linking_lock:
            _linking -= 1
            if not _linking:
                gc.unfreeze()
                sys.setswitchinterval(_switch_interval)


def trigger_row(trigger: slink.Trigger) -> dict[str, Any]:
    """Serialize an event trigger for the page."""
    return {"kind": trigger.kind, "source": trigger.source, "slot": trigger.slot, "global": trigger.global_property}


def recording_ref(name: str, ids: dict[str, list[int]]) -> dict[str, Any]:
    """Return a recording's name and the ID of the first sound that plays it.

    The soundId field is None when ids contains no sound for this recording.
    """
    found = ids.get(name)
    sound_id = None
    if found:
        sound_id = found[0]

    return {"name": name, "soundId": sound_id}


def step_row(step: sound_events.Step, ids: dict[str, list[int]]) -> dict[str, Any]:
    """Serialize an event call and all of its child calls.

    ids maps each recording's name to the IDs of sounds that play it. A step
    that plays a recording links to the first of those sounds.
    """
    recording = step.recording
    sound_id = None
    if recording is not None and recording in ids:
        sound_id = ids[recording][0]

    return {
        "call": step.call,
        "key": step.key,
        "kind": step.kind,
        "recording": recording,
        "soundId": sound_id,
        "settings": [[SETTING_NAMES.get(name, name), _setting(value)] for name, value in step.settings.items()],
        "weight": step.weight,
        "condition": step.condition,
        "property": step.property_name,
        "target": step.target,
        "children": [step_row(child, ids) for child in step.children],
    }


def _setting(value: sound_events.Setting) -> str:
    if isinstance(value, bool):
        if value:
            return "On"

        return "Off"

    if isinstance(value, float):
        return f"{value:.3g}"

    if isinstance(value, tuple):
        return f"{value[0]:.3g} to {value[1]:.3g}"

    if isinstance(value, slink.Curve):
        return f"Curve on {value.property_name}"

    if isinstance(value, slink.Reference):
        return f"Reference {value.kind}:{value.index}"

    return str(value)


def mix_rows(structure: Structure, counts: dict[str, int] | None) -> list[dict[str, Any]]:
    """Create the Players rows with mix groups followed by buses.

    counts maps each mix group's name to the number of events assigned to
    that group. Pass None while event linking is incomplete. Each group's
    events field is then None.
    """
    rows: list[dict[str, Any]] = []
    groups = ()
    if structure.group_settings:
        groups = structure.group_settings.groups

    for group in groups:
        kind = "group"
        if group.folder:
            kind = "folder"

        events = None
        if counts is not None:
            events = counts.get(group.name, 0)

        rows.append(
            {
                "index": len(rows),
                "name": group.name,
                "label": group.name,
                "path": group.path,
                "kind": kind,
                "events": events,
            }
        )

    for bus in structure.buses:
        rows.append(
            {
                "index": len(rows),
                "name": bus.name,
                "label": bus.name,
                "path": bus.name,
                "kind": "bus",
                "events": None,
            }
        )

    return rows


def bus_details(structure: Structure, number: int) -> dict[str, Any]:
    """Return the details of a bus, with the buses and groups that send to it.

    number is the bus's row in mix_rows(), so it counts the mix groups too.
    """
    groups = ()
    if structure.group_settings:
        groups = structure.group_settings.groups
    bus = structure.buses[number - len(groups)]
    senders = []
    for other in structure.buses:
        for send in other.sends:
            if send.destination == bus.name:
                senders.append({"name": other.name, "kind": "bus", "volume": send.volume})

    for group in groups:
        for send in group.sends:
            if send.bus == bus.name:
                senders.append({"name": group.name, "kind": "group", "volume": send.volume})

    return {
        "index": number,
        "kind": "bus",
        "name": bus.name,
        "label": bus.name,
        "channels": bus.channels,
        "volume": bus.volume,
        "effects": list(bus.effects),
        "sends": [{"name": send.destination, "volume": send.volume} for send in bus.sends],
        "sources": senders,
    }


def group_details(structure: Structure, number: int, events: list[SoundEvent]) -> dict[str, Any]:
    """Return the settings and linked events of the specified mix group.

    number is the group's row index in mix_rows(). Pass the complete list of
    events that play in the group. The result includes the total event count
    and the first FIRST_ITEMS events.
    """
    settings = structure.group_settings
    assert settings is not None
    groups = settings.groups
    group = groups[number]
    kind = "group"
    if group.folder:
        kind = "folder"

    parent = None
    if group.parent is not None:
        parent = groups[group.parent].name

    return {
        "index": number,
        "kind": kind,
        "name": group.name,
        "label": group.name,
        "path": group.path,
        "parent": parent,
        "children": [groups[child].name for child in group.children],
        "sends": [{"name": send.bus, "volume": send.volume} for send in group.sends],
        "ducking": [
            {
                "preset": preset,
                "volume": _number(target.get("Volume")),
                "duckIn": _number(target.get("DuckInTime")),
                "duckOut": _number(target.get("DuckOutTime")),
            }
            for preset, target in settings.ducking_targets(group.name)
        ],
        "pauses": settings.pause_presets(group.name),
        "eventCount": len(events),
        "events": [
            {"index": event.index, "key": event.key, "user": structure.users[event.user].label}
            for event in events[:FIRST_ITEMS]
        ],
    }


def _number(value: Any) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)

    return None
