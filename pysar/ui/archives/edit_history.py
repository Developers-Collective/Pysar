"""An archive's edits as the History view lists them.

Backs web/src/views/HistoryView.tsx (EditHistory in web/shared/sidebar.ts). steps_of()
lists every edit undo and redo can reach, the oldest first, with the archive's position
and the save's, and the settings each edit changed with their values before and after.
changed_sounds() lists the sounds changed since the save.

pysar_core's History (pysar_core/model/history.py) keeps a made stack, an undone stack and
a token of the state the archive was saved in. Each edit holds the token of the state it
leads to. In the order they were made, the edits are the made ones followed by the undone
ones reversed. The archive's position is the number of made edits. Jumping to another
position undoes or redoes the edits in between, and Archives.jump() does that as one step
for the user.

The save's position is right after the saved edit, or 0 for an archive saved or opened
before any edit. The history drops its oldest edits past its limit, and drops undone
edits once a new edit comes in. So the save can be out of reach (None), and then no
position matches the file on disk.

The changed sounds are the ones the sound list's Edited icon marks (sound_states.py).
changes.py tells added sounds from changed ones.
"""

from dataclasses import dataclass
from typing import Any

from pysar_core.model.history import History, SetAttribute

from pysar.ui.archives import changes
from pysar.ui.archives.shown_values import setting_values
from pysar.ui.common import sound_name, type_of
from pysar.ui.archives.sound_states import BITS, EDITED

# The most changed sounds the page lists. It shows how many more there are.
CHANGED_LIMIT = 500
# The most settings an edit lists
SETTINGS_LIMIT = 8


@dataclass(frozen=True)
class Steps:
    """A history's edits, the oldest first, and the positions of the archive and the save.

    Position 0 is before the first edit. saved is None when the save is out of reach.
    """
    descriptions: list[str]
    current: int
    saved: int | None
    # Whether the history dropped older edits past its limit
    trimmed: bool
    # What each edit set, like shown_values.setting_values() lists it
    settings: list[list[dict[str, Any]]]


def steps_of(history: History) -> Steps | None:
    """List a history's edits, or None if pysar_core's History lacks the expected internals.

    Call with the session's lock held.
    """
    try:
        made, undone, saved, base, limit = (list(history._undo), list(history._redo), history._saved, history._base,
                                            history.limit)
        edits = made + undone[::-1]
        at = next((index + 1 for index, edit in enumerate(edits) if edit.state is saved), None)
    except AttributeError:
        return None
    # A full history has dropped its oldest edits, so position 0 isn't the opened file
    trimmed = limit is not None and len(edits) >= limit
    if at is None and saved is base and not trimmed:
        at = 0
    return Steps([edit.description for edit in edits], len(made), at, trimmed,
                 [_settings_of(edit.steps) for edit in edits])


def _settings_of(steps: list[Any]) -> list[dict[str, Any]]:
    """The settings an edit's steps set, each from its first old value to its last new one.

    Internal attributes, like a file's data, and values the page can't show are left out.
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
            found += setting_values(name, before, after)
        if len(found) >= SETTINGS_LIMIT:
            break
    return found[:SETTINGS_LIMIT]


def changed_sounds(archive: Any, bits: list[int]) -> tuple[list[dict[str, Any]], int]:
    """List the sounds the sound list marks as edited.

    Call with the session's lock held.

    Args:
        bits: Each sound's state bits, from sound_states.known_all().

    Returns:
        Up to CHANGED_LIMIT ChangedSound dicts in id order, and the total number edited.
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
        listed.append({"soundId": sound_id, "name": sound_name(sound_id, sound), "soundType": type_of(sound)[0],
                       "added": id(sound.item) in added})
    return listed, len(edited)


def _added_items(model: Any) -> set[int]:
    """Get the id()s of the sound items added since the save.

    Same test as sound_states._added(), done for all sounds at once.
    """
    walk = changes.edits_since_save(model.history)
    if walk is None:
        return set()
    return {id(value) for edit, _ in walk for step in edit.steps
            if not isinstance(step, SetAttribute) and step.items is model.sounds
            for value in changes.list_values(step)}
