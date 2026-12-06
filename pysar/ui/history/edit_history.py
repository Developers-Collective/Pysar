import enum
from dataclasses import dataclass, fields, is_dataclass
from typing import Any

from pysar_core.model.files import StoredFile
from pysar_core.model.history import History, SetAttribute

from pysar.ui.common import sound_name, type_of
from pysar.ui.history.saved_edits import dropped_edits, edits_since_save
from pysar.ui.history.sound_parts import list_values
from pysar.ui.sounds.sound_states import BITS, EDITED

# Maximum number of changed sounds returned with the full count for the page.
CHANGED_LIMIT = 500

# Show at most eight setting changes per edit.
SETTINGS_LIMIT = 8

# Lists longer than this show as a count.
LISTED = 16


@dataclass(frozen=True)
class Steps:
    """Edits in chronological order with current and saved positions.

    Position 0 precedes the first edit. saved is None when the history no
    longer contains the saved state. trimmed says whether the history
    dropped older edits past its limit. settings holds each edit's changes
    as rows of values before and after the edit.
    """

    descriptions: list[str]
    current: int
    saved: int | None
    trimmed: bool

    settings: list[list[dict[str, Any]]]


def steps_of(history: History) -> Steps | None:
    """Return ordered edits with the current and saved history positions.

    The caller must hold the session lock. Return None if the history does not
    expose the state needed to reconstruct its edit list.
    """
    try:
        made, undone = list(history._undo), list(history._redo)
        saved, base = history._saved, history._base
        edits = made + undone[::-1]
        at = None
        for index, edit in enumerate(edits, start=1):
            if edit.state is saved:
                at = index
                break

        trimmed = dropped_edits(history, len(edits))
    except AttributeError:
        return None

    # A history that dropped its oldest edits doesn't start at the opened file.
    if at is None and saved is base and not trimmed:
        at = 0

    descriptions = [edit.description for edit in edits]
    settings = [_settings_of(edit.steps) for edit in edits]
    return Steps(descriptions, len(made), at, trimmed, settings)


def undo_point(history: History) -> dict[str, int] | None:
    """Return a position and revision for undoing the latest edit.

    Returns None when no edit can be undone. Pass the result to
    desktop.jumpToHistory. Its revision check rejects the request if the
    archive has changed since the result was created. The caller must hold
    the session lock.
    """
    steps = steps_of(history)
    if steps is None or steps.current == 0:
        return None

    return {"position": steps.current - 1, "revision": history.revision}


def _settings_of(steps: list[Any]) -> list[dict[str, Any]]:
    """Return displayable setting changes grouped by target and attribute.

    Repeated changes to one attribute are combined from its first old value
    to its last new value. Internal attributes and unsupported values are
    omitted. At most SETTINGS_LIMIT rows are returned.
    """
    set_values: dict[tuple[int, str], list[Any]] = {}
    for step in steps:
        if isinstance(step, SetAttribute) and not step.name.startswith("_"):
            known = set_values.get((id(step.target), step.name))
            if known is None:
                set_values[id(step.target), step.name] = [step.name, step.old, step.new]
            else:
                known[2] = step.new
    found: list[dict[str, Any]] = []
    for name, before, after in set_values.values():
        if before is not after and before != after:
            found.extend(setting_values(name, before, after))
        if len(found) >= SETTINGS_LIMIT:
            break

    return found[:SETTINGS_LIMIT]


def changed_sounds(archive: Any, bits: list[int]) -> tuple[list[dict[str, Any]], int]:
    """List the sounds the sound list marks as edited.

    Call with the session's lock held.

    Args:
        bits: Each sound's state bits, from sound_states.known_all().

    Returns:
        Up to CHANGED_LIMIT ChangedSound dicts in ID order and the full count
        of edited sounds.
    """
    edited = [sound_id for sound_id, each in enumerate(bits) if each & BITS[EDITED]]
    if not edited:
        return [], 0

    sounds = archive.sounds
    added = _added_items(archive.model)
    listed = []
    for sound_id in edited[:CHANGED_LIMIT]:
        if sound_id >= len(sounds):
            continue

        sound = sounds[sound_id]
        listed.append(
            {
                "soundId": sound_id,
                "name": sound_name(sound_id, sound),
                "soundType": type_of(sound)[0],
                "added": id(sound.item) in added,
            }
        )
    return listed, len(edited)


def _added_items(model: Any) -> set[int]:
    """Return identities of sounds touched by unsaved sound-list changes.

    Include inserted, removed and replaced items. The sound list uses these
    identities to mark current sounds that have no saved version.
    """
    walk = edits_since_save(model.history)
    if walk is None:
        return set()

    added = set()
    for edit, _ in walk:
        for step in edit.steps:
            if not isinstance(step, SetAttribute) and step.items is model.sounds:
                added.update(map(id, list_values(step)))
    return added


class _Unshown(Exception):
    """Raised when a setting value cannot be represented in the History view."""


def setting_values(setting: str, before: Any, after: Any) -> list[dict[str, Any]]:
    """Return displayable values before and after a setting change.

    A volume change can produce a row with setting="volume", before=80 and
    after=100.

    Dataclass values are expanded into their changed fields with names such
    as "spatial.pan". A value that cannot be displayed produces no rows.
    """
    if is_dataclass(before) and type(before) is type(after):
        prefix = f"{setting}." if setting else ""
        rows = []
        for field in fields(before):
            old = getattr(before, field.name)
            new = getattr(after, field.name)
            if old != new:
                rows.extend(setting_values(prefix + field.name, old, new))
        return rows

    try:
        old, new = _shown(before), _shown(after)
        return [{"setting": setting, "before": old, "after": new}]
    except _Unshown:
        return []


def _shown(value: Any) -> Any:
    """Convert a setting value into a JSON-compatible display value.

    Named objects use their names. Enums use lowercase labels. Long lists and
    lists containing dataclasses become counts such as "17 entries". Unsupported
    objects raise _Unshown.
    """
    if value is None or isinstance(value, bool | str):
        return value

    if isinstance(value, enum.Enum):
        return value.name.lower().replace("_", " ")

    if isinstance(value, int):
        return value

    if isinstance(value, float):
        return round(value, 4)

    if isinstance(value, list | tuple):
        if len(value) > LISTED or any(is_dataclass(each) for each in value):
            return f"{len(value)} entries"

        return [_shown(each) for each in value]

    if isinstance(value, StoredFile) or not hasattr(value, "name"):
        raise _Unshown

    return value.name
