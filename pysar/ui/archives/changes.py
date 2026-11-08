"""A sound's changes since the last save, and discarding them.

This backs the inspectors' Discard changes (web/src/sounds/DiscardChanges.tsx, SoundChanges
in web/shared/changes.ts). Changes is the host service. plan_discard() works out what a
discard would do. edits_since_save() and list_values() are also used by sound_states.py and
edit_history.py.

pysar_core records every edit as small steps: an attribute set from old to new, or an item
inserted into, removed from or replaced in a list (pysar_core/model/history.py). The history
knows the state the archive was saved in. That gives the edits between now and the
save: those to take back, and after an undo past the save, those to make again. A discard
takes back or remakes the sound's steps of those edits as one new edit. Undo can take
that back.

What counts as part of a sound:

- The sound item and everything inside it: settings, 3D settings, tracks.
- For a wave sound, its entry in the wave sound data (note and envelope) and its wave.
  Those files hold many sounds' entries and waves. Only the sound's own go back, plus what
  its edits added to the files.
- For a stream or sequence sound, the whole file it plays: the stream file (audio and stored
  path) or the sequence file. That includes a DS sequence archive, whose MML the editor
  edits as a whole. Other sounds playing the same file get it back too, and the page warns
  about that first.

Everything a sound's edit did goes back with it, like a file it added to the archive and
its groups. Changes to other sounds' own settings stay, unless they belong to a file that
goes back (like the start offsets of other sounds in a DS sequence archive). Later edits
that build on what goes back are discarded too. Nothing may refer to something that's gone.
The page names those edits. Raised player limits stay because they never stop a sound from
playing.

Safe mode is turned off for the discard. It compares an edit with the edit's starting point,
not with the game. So it would refuse to restore a game value that was changed with safe mode
off. pysar_core's sound checks still apply, and a discard is refused if it would leave
another item referring to a file it removes.

An undo past the save followed by a new edit drops the edits that led to the save from the
history. remember() keeps a copy of that chain whenever the archives' state is published.
Without it, like after the history dropped its oldest edits, discarding isn't offered.
"""

import enum
import logging
import threading
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field, fields, is_dataclass
from typing import Any
from weakref import WeakKeyDictionary

from gui_lib import Window
from pysar_core import PysarCoreError, SequenceSound, StreamSound, WaveSound
from pysar_core.handles import Sound
from pysar_core.model import items as model_items
from pysar_core.model.files import StoredFile
from pysar_core.model.history import Edit, History, InsertItem, RemoveItem, ReplaceItem, SetAttribute, unchanged
from pysar_core.model.validation.checker import Severity
from pysar_core.model.validation.items import ItemChecks
from pysar_core.sounds import sound_formats

from pysar.ui.common import index_of, sound_name
from pysar.ui.archives.sessions import Session, SessionError, Sessions

logger = logging.getLogger(__name__)

# Directions for walking an edit: undo its steps last first, or redo them in order
TAKE_BACK = -1
MAKE_AGAIN = 1
# How many names of other affected sounds and of other discarded edits the page gets
NAMED = 3
# Types that can't contain anything a step could change
_PLAIN = (str, bytes, bytearray, memoryview, int, float, bool, complex, enum.Enum, type, type(None))
# Items a sound refers to that aren't part of it
_ITEMS = (model_items.Sound, model_items.SoundSet, model_items.Bank, model_items.Player, model_items.Group, StoredFile)
# Limits a sound's edit may have raised. They stay raised on discard because they never
# stop a sound from playing and another sound may rely on them by now.
_LIMITS = (model_items.Player, model_items.PlayerLimits)
# File attributes that change the file as a whole rather than parts of its contents
_FILE_LEVEL = frozenset({"_data", "external_path", "external_size", "wave_archive"})
# Sound settings that describe how it plays its file. They change along with the file's
# data for every sound playing it. In a DS sequence archive that's the start offset and
# reserved tracks. In a stream it's the channels and tracks.
_LAYOUT = frozenset({"start_offset", "track_flags", "channel_count", "tracks", "loop", "start_position"})

Step = SetAttribute | InsertItem | RemoveItem | ReplaceItem
Walk = list[tuple[Edit, int]]

# Per history: (the token of the saved state, the edits leading to the save).
# Kept because an undo past the save followed by a new edit drops them from the history.
_chains: "WeakKeyDictionary[History, tuple[object, list[Edit]]]" = WeakKeyDictionary()
_chains_lock = threading.Lock()


class _Refused(ValueError):
    """A refused discard. The message is shown to the user."""


class Changes:
    """Lists a sound's changes since the save and discards them.

    Args:
        on_edit: Called after a discard changed an archive (Archives.publish).
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit

    def expose(self, window: Window) -> None:
        """Expose the change methods to a window's page as desktop.<name>, with arguments in order as `args`."""
        expose = window.content.expose
        expose("desktop.getSoundChanges", lambda args: self.changes(*args))
        expose("desktop.discardSoundChanges", lambda args: self.discard(*args))

    def remember(self, *_: Any) -> None:
        """Record each archive's chain of edits to its saved state while the history still has it.

        Connected to Archives.changed. That fires after every edit, undo, redo and save.
        """
        for session in self._sessions.all():
            with session.lock:
                _saved_chain(session.archive.history)

    def changes(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Describe a sound's changes since the save as a SoundChanges (web/shared/changes.ts)."""
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sound_of(session, sound_id)
            return _report(session, sound_id, sound)

    def discard(self, session_id: str, sound_id: int, revision: Any = None) -> dict[str, Any]:
        """Put a sound back the way it was at the last save, as one undoable edit.

        Args:
            revision: The editRevision the user confirmed against. If the archive changed
                since, nothing is discarded and the result carries an error.

        Returns:
            A DiscardResult (web/shared/changes.ts).
        """
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sound_of(session, sound_id)
            archive = sound.archive
            history = archive.history
            if revision is not None and revision != history.revision:
                return {"error": "The archive changed. Review the sound's changes before discarding them."}
            if history.editing:
                return {"error": "Another edit is in progress. Try again shortly."}
            plan = plan_discard(session, sound)
            if plan.unknown is not None:
                return {"error": plan.unknown}
            if not plan.changed:
                return {"discarded": False, "dirty": history.is_modified, "editRevision": history.revision,
                        "changes": _report(session, sound_id, sound)}
            name = sound_name(sound_id, sound)
            try:
                _apply(archive, plan, f"Discard changes to {name}", sound)
            except (ValueError, PysarCoreError) as error:
                return {"error": _message(error)}
            # If nothing else changed since the save the archive is clean again
            if plan_discard(session, sound, everything=True).changed is False:
                history.mark_saved()
            _saved_chain(history)
            result = {"discarded": True, "description": f"Discard changes to {name}", "dirty": history.is_modified,
                      "editRevision": history.revision, "changes": _report(session, sound_id, sound)}
        if self._on_edit is not None:
            self._on_edit()
        return result


def _saved_chain(history: History) -> list[Edit] | None:
    """Get the edits from the history's start to the saved state. Call with the session's lock held.

    The chain is read from the history when possible and remembered in _chains for when the
    history drops it.

    Returns:
        The edits in order, or None if they're no longer known.
    """
    try:
        undo, redo, saved, base = list(history._undo), list(history._redo), history._saved, history._base
        states = [edit.state for edit in undo], [edit.state for edit in redo]
    except AttributeError:
        # A pysar_core whose History has a different layout
        return None
    chain = None
    position = index_of(states[0], saved)
    if position is not None:
        chain = undo[:position + 1]
    else:
        position = index_of(states[1], saved)
        if position is not None:
            # Redo remakes the most recently undone edit first
            chain = undo + redo[position:][::-1]
    with _chains_lock:
        if chain is not None:
            _chains[history] = (saved, chain)
            return chain
        kept = _chains.get(history)
    if kept is not None and kept[0] is saved:
        return kept[1]
    if saved is base:
        # Saved or opened before any edit. That's known while the history still has its
        # first edit. Undone edits count too because the oldest may have been dropped first.
        return [] if history.limit is None or len(undo) + len(redo) < history.limit else None
    return None


def edits_since_save(history: History) -> Walk | None:
    """Get the edits between the current state and the saved one.

    Returns:
        (edit, TAKE_BACK) pairs last first, then (edit, MAKE_AGAIN) pairs first first. None
        if the saved state isn't known anymore.
    """
    chain = _saved_chain(history)
    if chain is None:
        return None
    undo = list(history._undo)
    # The remembered chain may still have edits the history has since dropped
    offset = index_of(chain, undo[0]) if undo else 0
    if offset is None:
        if history.limit is not None and len(undo) >= history.limit:
            return None
        offset = 0
    shared = 0
    while shared < len(undo) and offset + shared < len(chain) and undo[shared] is chain[offset + shared]:
        shared += 1
    return [(edit, TAKE_BACK) for edit in reversed(undo[shared:])] + [(edit, MAKE_AGAIN) for edit in chain[offset + shared:]]


def _steps(edit: Edit, direction: int) -> Iterator[Step]:
    """Iterate an edit's steps in the order direction applies them."""
    return reversed(edit.steps) if direction == TAKE_BACK else iter(edit.steps)


class _Parts:
    """The objects that make up a sound, now and as the edits since the save had them.

    All lookups are by id(). See the module docstring for what counts. Use with the
    session's lock held.
    """

    def __init__(self, model: Any, sound: model_items.Sound, walk: Walk) -> None:
        self.model = model
        self.sound = sound
        steps = [step for edit, _ in walk for step in edit.steps]
        self.own = _own_parts(sound, steps)
        # Whole files it plays, their group copies, and their parsed contents
        self.files = _whole_files(model, sound, steps)
        self.file_parts: dict[int, object] = {}
        for file in self.files.values():
            for data in _data_of(file, steps):
                if data.contents is not None:
                    _reach(data.contents, self.file_parts, stop=_is_item)
        # Its wave sound data entry, the other entries in those files, and the files
        self.entry, self.other_entries, self.entry_files = _entries(model, sound, steps)
        self._wave: tuple[list[int], int] | None | bool = False
        self._others: dict[int, model_items.Sound] | None = None

    def owns(self, step: Step) -> bool:
        """Whether a step changed part of this sound."""
        target = step.target if isinstance(step, SetAttribute) else step.items
        if id(target) in self.own or id(target) in self.entry or id(target) in self.files or id(target) in self.file_parts:
            return True
        if isinstance(step, ReplaceItem | InsertItem | RemoveItem) and isinstance(self.sound, model_items.WaveSound):
            # Its own slot in its wave archive's list of waves
            wave = self._wave_list()
            return wave is not None and id(step.items) in wave[0] and step.index == wave[1]
        return False

    def foreign(self, step: Step, edit: Edit) -> bool:
        """Whether a step of the sound's edit changed another sound's own parts.

        Those stay on discard. The exception is a setting that goes with one of this sound's
        files that the edit changed (see coupled()).
        """
        target = step.target if isinstance(step, SetAttribute) else step.items
        if id(target) in self.own or id(target) in self.entry or id(target) in self.files or id(target) in self.file_parts:
            return False
        if id(target) in self.other_entries:
            return True
        other = target if isinstance(target, model_items.Sound) and target is not self.sound else self.others().get(id(target))
        if other is not None:
            return self.coupled(step, edit) is None
        if isinstance(target, StoredFile) and id(target) not in self.entry_files:
            # A whole file played by another sound and not by this one
            return any(isinstance(each, model_items.StreamSound | model_items.SequenceSound) and _plays(each, target)
                       for each in self.model.sounds if each is not self.sound)
        return False

    def others(self) -> dict[int, model_items.Sound]:
        """Map the ids of other sounds' parts to their sound. Built on first use."""
        if self._others is None:
            self._others = {}
            for each in self.model.sounds:
                if each is self.sound:
                    continue
                parts: dict[int, object] = {}
                _reach(each, parts, stop=_is_item)
                self._others.update(dict.fromkeys(parts, each))
        return self._others

    def users(self, file: StoredFile) -> list[model_items.Sound]:
        """Get the other sounds that play a file, or the original a group copy was made from."""
        originals = {id(file)} | {id(entry.file) for entry in self.model.group_items() if entry.copy is file}
        return [each for each in self.model.sounds if each is not self.sound
                and any(id(value) in originals for value in (each.file, getattr(each, "prefetch", None)))]

    def sharing_entry(self) -> list[model_items.Sound]:
        """Get the other wave sounds that play this sound's entry."""
        sound = self.sound
        return [each for each in self.model.sounds if each is not sound and isinstance(each, model_items.WaveSound)
                and each.file is sound.file and each.index == sound.index]

    def coupled(self, step: Step, edit: Edit) -> StoredFile | None:
        """Get the file a step's layout setting is tied to, or None.

        A step that sets how another sound plays one of this sound's files (_LAYOUT) is tied
        to that file if the same edit changed the file's data. It then goes back only together
        with the data.
        """
        if not isinstance(step, SetAttribute) or step.name not in _LAYOUT:
            return None
        other = step.target
        if not isinstance(other, model_items.Sound) or other is self.sound:
            return None
        return next((each.target for each in edit.steps if isinstance(each, SetAttribute) and each.name == "_data"
                     and id(each.target) in self.files and _plays(other, each.target)), None)

    def _wave_list(self) -> tuple[list[int], int] | None:
        """Get the id of the wave list holding the sound's wave and its index there, or None."""
        if self._wave is False:
            self._wave = None
            try:
                from pysar_core.model import sources
                wave_archive, index = sources.wave_of(self.model, self.sound)
                contents = wave_archive.peek_contents() if wave_archive.is_loaded else None
                waves = None if contents is None else sound_formats(self.model.family, self.model.platform).wave_archive_files(contents)
                if waves is not None:
                    self._wave = ([id(waves)], index)
            except (PysarCoreError, IndexError, AttributeError, TypeError):
                pass
        return self._wave  # type: ignore[return-value]


def _own_parts(sound: model_items.Sound, steps: list[Step]) -> dict[int, object]:
    """Collect the sound's parts by id, including those it had at any point since the save."""
    own: dict[int, object] = {}
    _reach(sound, own, stop=_is_item)
    while True:
        count = len(own)
        for step in steps:
            if isinstance(step, SetAttribute) and id(step.target) in own:
                for value in (step.old, step.new):
                    if not _is_item(value):
                        _reach(value, own, stop=_is_item)
            elif not isinstance(step, SetAttribute) and id(step.items) in own:
                for value in list_values(step):
                    if not _is_item(value):
                        _reach(value, own, stop=_is_item)
        if len(own) == count:
            break
    return own


def _whole_files(model: Any, sound: model_items.Sound, steps: list[Step]) -> dict[int, StoredFile]:
    """Collect the whole files a stream or sequence sound plays, with their group copies, by id."""
    files: dict[int, StoredFile] = {}
    if isinstance(sound, model_items.StreamSound | model_items.SequenceSound):
        for name in ("file", "prefetch"):
            for value in _values_of(sound, name, steps):
                if isinstance(value, StoredFile):
                    files[id(value)] = value
        for entry in model.group_items():
            if id(entry.file) in files and isinstance(entry.copy, StoredFile):
                files[id(entry.copy)] = entry.copy
    return files


def _entries(model: Any, sound: model_items.Sound, steps: list[Step]
             ) -> tuple[dict[int, object], dict[int, object], dict[int, StoredFile]]:
    """Collect a wave sound's entry parts, the other entries' parts and the files holding them.

    Each is a dict keyed by id(). All are empty for other kinds of sound.
    """
    entry: dict[int, object] = {}
    other_entries: dict[int, object] = {}
    entry_files: dict[int, StoredFile] = {}
    if isinstance(sound, model_items.WaveSound):
        indexes = {value for value in _values_of(sound, "index", steps) if isinstance(value, int)}
        files = [value for value in _values_of(sound, "file", steps) if isinstance(value, StoredFile)]
        files += [each.copy for each in model.group_items()
                  if any(each.file is file for file in files) and isinstance(each.copy, StoredFile)]
        formats = sound_formats(model.family, model.platform)
        for file in files:
            entry_files[id(file)] = file
            for data in _data_of(file, steps):
                if data.contents is None:
                    continue
                try:
                    entries = formats.wave_sound_entries(data.contents)
                except (PysarCoreError, AttributeError, TypeError):
                    entries = None
                for index, each in enumerate(entries or ()):
                    _reach(each, entry if index in indexes else other_entries, stop=_is_item)
    return entry, other_entries, entry_files


def _reach(root: object, into: dict[int, object], *, stop: Callable[[object], bool]) -> None:
    """Add root and everything reachable from it to into by id, not descending where stop() is true."""
    waiting = [root]
    while waiting:
        each = waiting.pop()
        if isinstance(each, _PLAIN) or id(each) in into or (each is not root and stop(each)):
            continue
        into[id(each)] = each
        waiting.extend(_inside(each))


def _inside(thing: object) -> Iterable[object]:
    if isinstance(thing, list | tuple | set | frozenset):
        return thing
    if isinstance(thing, dict):
        return [*thing.keys(), *thing.values()]
    if is_dataclass(thing):
        return [getattr(thing, each.name, None) for each in fields(thing)]
    if hasattr(thing, "__dict__"):
        return list(vars(thing).values())
    names = []
    for base in type(thing).__mro__:
        slots = getattr(base, "__slots__", ())
        names += [slots] if isinstance(slots, str) else list(slots)
    return [getattr(thing, name, None) for name in names if name != "__weakref__"]


def _is_item(value: object) -> bool:
    return isinstance(value, _ITEMS)


def _values_of(target: object, name: str, steps: list[Step]) -> list[Any]:
    """Get an attribute's current value plus every old and new value the steps set."""
    values = [getattr(target, name, None)]
    for step in steps:
        if isinstance(step, SetAttribute) and step.target is target and step.name == name:
            values += [step.old, step.new]
    return values


def _data_of(file: StoredFile, steps: list[Step]) -> list[Any]:
    """Get every data object a file has held since the save, current one included."""
    found = {id(each): each for each in _values_of(file, "_data", steps) if each is not None}
    return list(found.values())


def list_values(step: Step) -> list[Any]:
    """Get the items a list step inserted or removed. A replacement gives both."""
    if isinstance(step, ReplaceItem):
        return [step.old, step.new]
    return [step.item]  # type: ignore[union-attr]


def _plays(sound: model_items.Sound, file: object) -> bool:
    return sound.file is file or getattr(sound, "prefetch", None) is file


@dataclass
class _Plan:
    """What discarding a sound's changes would do."""
    # UI text saying why the saved state isn't known. When set, the rest is empty.
    unknown: str | None = None
    # Attribute values to restore, keyed by (id(target), name)
    values: dict[tuple[int, str], tuple[object, str, Any]] = field(default_factory=dict)
    # List steps to take back or make again, in order
    lists: list[tuple[Step, int]] = field(default_factory=list)
    # Provenance marks by kind: (marks to remove, marks to add back)
    marks: dict[str, tuple[set[Any], set[Any]]] = field(default_factory=dict)
    # How many edits are involved, and the descriptions of those that aren't the sound's own
    edits: int = 0
    also: list[str] = field(default_factory=list)
    parts: _Parts | None = None
    model: Any = None
    # Keys of values that only go back with a file's data, mapped to that file's key
    # (_Parts.coupled()). direct holds the keys that go back regardless.
    coupled: dict[tuple[int, str], tuple[int, str]] = field(default_factory=dict)
    direct: set[tuple[int, str]] = field(default_factory=set)

    @property
    def changed(self) -> bool | None:
        """Whether discarding changes anything, or None if that isn't known."""
        if self.unknown is not None:
            return None
        return bool(self.effective_values() or self.effective_lists() or self.effective_marks())

    def effective_values(self) -> list[tuple[object, str, Any]]:
        """Get the (target, name, value) restores that actually change something.

        Coupled layout settings are skipped unless their file's data changes too.
        """
        found = []
        for key, (target, name, value) in self.values.items():
            if unchanged(getattr(target, name), value):
                continue
            file = self.coupled.get(key) if key not in self.direct else None
            if file is not None and (file not in self.values or unchanged(getattr(*self.values[file][:2]), self.values[file][2])):
                continue
            found.append((target, name, value))
        return found

    def effective_lists(self) -> list[tuple[Step, int]]:
        """Get the list steps whose lists end up different.

        Steps are tried on copies first because lists are restored by content and steps can
        cancel out.
        """
        copies: dict[int, list[Any]] = {}
        for step, direction in self.lists:
            _list_change(copies.setdefault(id(step.items), list(step.items)), step, direction, None)
        changed = {key for key, items in copies.items() if not _same_items(items, self._list(key))}
        return [(step, direction) for step, direction in self.lists if id(step.items) in changed]

    def _list(self, key: int) -> list[Any]:
        return next(step.items for step, _ in self.lists if id(step.items) == key)

    def effective_marks(self) -> dict[str, frozenset[Any]]:
        """Get the provenance mark sets that change, by kind, with their new value."""
        changed = {}
        for name, (taken, given) in self.marks.items():
            current = getattr(self.model.provenance, name)
            after = frozenset((current - taken) | given)
            if after != current:
                changed[name] = after
        return changed


def plan_discard(session: Session, sound: Sound[Any], *, everything: bool = False) -> _Plan:
    """Work out what discarding a sound's changes would do. Call with the session's lock held.

    Args:
        everything: Plan a discard of the whole archive's changes instead. Used to tell
            whether the archive is back at its saved state.
    """
    archive = sound.archive
    model = archive.model
    item = sound.item
    walk = edits_since_save(model.history)
    if walk is None:
        return _Plan(unknown="The saved state is unavailable because its edit history is no longer retained.")
    if not walk:
        return _Plan()
    if not everything and _added(model, item, walk):
        return _Plan(unknown="This sound has no saved version.")

    parts = _Parts(model, item, walk)
    plan = _Plan(parts=parts, model=model)
    owned = {position for position, (edit, _) in enumerate(walk)
             if everything or any(parts.owns(step) for step in edit.steps)}
    chosen = _chosen(walk, owned, parts, everything)
    plan.edits = len(chosen)
    plan.also = [walk[position][0].description for position in sorted(chosen) if position not in owned]
    _put_back(plan, walk, chosen, owned, everything)
    return plan


def _chosen(walk: Walk, owned: set[int], parts: _Parts, everything: bool) -> dict[int, list[Step]]:
    """Pick the steps to restore from each edit that goes back.

    Args:
        owned: Positions in walk of the sound's own edits.

    Returns:
        The chosen steps keyed by position in walk.
    """
    model = parts.model
    # The sound's edits go back, plus edits earlier in walk that touch the same targets as
    # a chosen edit. Going through walk backwards finds them all in one pass.
    chosen: dict[int, list[Step]] = {}
    later: set[tuple[int, str]] = set()
    for position in reversed(range(len(walk))):
        edit, _ = walk[position]
        if position in owned:
            steps = [step for step in edit.steps if everything or not parts.foreign(step, edit)]
        else:
            steps = list(edit.steps)
        keys = {_key(step) for step in steps if _depends(step, model)}
        if position in owned or keys & later:
            chosen[position] = [step for step in steps if everything or not isinstance(_target(step), _LIMITS)]
            later |= keys
    return chosen


def _put_back(plan: _Plan, walk: Walk, chosen: dict[int, list[Step]], owned: set[int], everything: bool) -> None:
    """Record the chosen steps' restores in plan, in the order they'd be applied."""
    parts, model = plan.parts, plan.model
    for position, (edit, direction) in enumerate(walk):
        steps = chosen.get(position)
        if steps is None:
            continue
        taken = set(map(id, steps))
        for step in _steps(edit, direction):
            if id(step) not in taken:
                continue
            if isinstance(step, SetAttribute):
                if step.target is model.provenance and isinstance(step.old, frozenset) and isinstance(step.new, frozenset):
                    _mark(plan, step, direction)
                else:
                    value = step.old if direction == TAKE_BACK else step.new
                    key = (id(step.target), step.name)
                    plan.values[key] = (step.target, step.name, value)
                    file = None if everything or position not in owned else parts.coupled(step, edit)
                    if file is not None:
                        plan.coupled[key] = (id(file), "_data")
                    else:
                        plan.direct.add(key)
            else:
                plan.lists.append((step, direction))


def _added(model: Any, item: model_items.Sound, walk: Walk) -> bool:
    """Whether the edits since the save added the sound to the archive."""
    return any(not isinstance(step, SetAttribute) and step.items is model.sounds
               and any(value is item for value in list_values(step))
               for edit, _ in walk for step in edit.steps)


def _key(step: Step) -> tuple[int, str]:
    if isinstance(step, SetAttribute):
        return id(step.target), step.name
    return id(step.items), "[]"


def _target(step: Step) -> object:
    return step.target if isinstance(step, SetAttribute) else step.items


def _depends(step: Step, model: Any) -> bool:
    """Whether later steps on the same target build on this one.

    Not for provenance marks or limits, since edits add to those rather than replace them.
    """
    target = _target(step)
    return target is not model.provenance and target is not model and not isinstance(target, _LIMITS)


def _mark(plan: _Plan, step: SetAttribute, direction: int) -> None:
    """Record a provenance step's own additions and removals in plan.

    Only this step's marks go back. Marks from other edits stay.
    """
    taken, given = plan.marks.setdefault(step.name, (set(), set()))
    added, removed = step.new - step.old, step.old - step.new
    if direction == MAKE_AGAIN:
        added, removed = removed, added
    # Taking back removes what the step added and restores what it removed
    taken |= added
    given -= added
    given |= removed
    taken -= removed


def _list_change(items: list[Any], step: Step, direction: int, history: History | None) -> bool:
    """Apply a list step in a direction, locating items by content rather than position.

    Other steps may have moved items since. The step's index is only a hint.

    Args:
        items: The list to change. Mutated in place.
        history: Records the change as part of the current edit. None to just try the step
            on a copy.

    Returns:
        Whether the list changed.
    """
    if isinstance(step, ReplaceItem):
        there, coming = (step.new, step.old) if direction == TAKE_BACK else (step.old, step.new)
        position = _find(items, there, step.index)
        if position is None or items[position] is coming:
            return False
        if history is not None:
            history.replace(items, position, coming)
        else:
            items[position] = coming
        return True
    value = step.item  # type: ignore[union-attr]
    if _inserts(step, direction):
        if not _value(value) and index_of(items, value) is not None:
            return False
        index = min(step.index, len(items))
        if history is not None:
            history.insert(items, index, value)
        else:
            items.insert(index, value)
        return True
    position = _find(items, value, step.index)
    if position is None:
        return False
    if history is not None:
        history.delete(items, position)
    else:
        del items[position]
    return True


def _inserts(step: Step, direction: int) -> bool:
    """Whether applying a step in direction inserts its item."""
    return isinstance(step, InsertItem) if direction == MAKE_AGAIN else isinstance(step, RemoveItem)


def _leaving(step: Step, direction: int) -> Any:
    """Get the item applying a step in direction removes from its list, or None."""
    if isinstance(step, ReplaceItem):
        return step.new if direction == TAKE_BACK else step.old
    return None if _inserts(step, direction) else step.item  # type: ignore[union-attr]


def _find(items: list[Any], value: Any, index: int) -> int | None:
    """Find a step's item in its list.

    Items are found by identity. Plain values like numbers are found by equality, preferring
    the step's index and else the first match.
    """
    if not _value(value):
        return index_of(items, value)
    if index < len(items) and items[index] == value:
        return index
    return next((position for position, each in enumerate(items) if each == value), None)


def _same_items(one: list[Any], other: list[Any]) -> bool:
    return len(one) == len(other) and all(unchanged(a, b) for a, b in zip(one, other, strict=True))


def _value(value: object) -> bool:
    """Whether a value is compared by equality, like a number, rather than by identity."""
    return isinstance(value, int | float | complex | str | enum.Enum | type(None))


def _apply(archive: Any, plan: _Plan, description: str, sound: Sound[Any]) -> None:
    """Apply a plan as one edit with safe mode off. See the module docstring for why.

    Raises:
        _Refused: If the result would leave something referring to a removed item, or adds
            errors pysar_core's sound checks didn't find before.
    """
    model = archive.model
    history = model.history
    known = _errors(model, sound.item)
    guarded = archive.safe_mode
    archive.safe_mode = False
    try:
        with archive.edit(description):
            values, lists, marks = plan.effective_values(), plan.effective_lists(), plan.effective_marks()
            for target, name, value in values:
                history.set(target, name, value)
            gone = []
            for step, direction in lists:
                if _list_change(step.items, step, direction, history):
                    leaving = _leaving(step, direction)
                    if _is_item(leaving):
                        gone.append(leaving)
            for name, after in marks.items():
                history.set(model.provenance, name, after)
            # Refuse if anything still in the archive refers to a removed item
            for item in gone:
                if _in_archive(model, item):
                    continue
                users = [user for user in model.users(item) if _in_archive(model, user)]
                if users:
                    user = users[0]
                    called = user.name if isinstance(user, model_items.Sound) and user.name else model_items.describe(user)
                    raise _Refused(f"{called} uses resources added by these changes. Use Undo to remove them.")
            found = [message for message in _errors(model, sound.item) if message not in known]
            if found:
                raise _Refused(" ".join(found))
    finally:
        archive.safe_mode = guarded


def _in_archive(model: Any, item: object) -> bool:
    try:
        return any(each is item for each in model.list_of(item))
    except (TypeError, KeyError, AttributeError):
        return True


def _errors(model: Any, item: model_items.Sound) -> list[str]:
    """Get the error messages pysar_core's checks find for a sound. Saving refuses these."""
    checks = ItemChecks(model)
    checks.check_sound(item)
    return [problem.message for problem in checks.problems if problem.severity is Severity.ERROR]


def _report(session: Session, sound_id: int, sound: Sound[Any]) -> dict[str, Any]:
    """Build a SoundChanges for a sound. Call with the session's lock held."""
    history = sound.archive.history
    report: dict[str, Any] = {"soundId": sound_id, "changed": False, "unknown": None, "others": 0, "otherNames": [],
                              "shared": None, "alsoUndoes": [], "dirty": history.is_modified,
                              "editRevision": history.revision}
    if not history.is_modified:
        return report
    try:
        plan = plan_discard(session, sound)
        changed = plan.changed
    except Exception as error:
        # Don't break the inspector. The page just won't offer to discard.
        logger.exception("couldn't work out what changed of %s", sound_name(sound_id, sound))
        return {**report, "unknown": f"Couldn't compare changes: {_message(error)}"}
    if changed is None:
        return {**report, "unknown": plan.unknown}
    report["changed"] = changed
    if changed and plan.parts is not None:
        others, shared = _others(plan, plan.parts)
        model, handles = sound.archive.model, sound.archive.sounds
        names = []
        for each in others[:NAMED]:
            index = index_of(model.sounds, each)
            # None if a later edit removed it from the archive
            names.append(sound_name(index, handles[index]) if index is not None else each.name or "SOUND_?")
        report.update(others=len(others), otherNames=names, shared=shared if others else None,
                      alsoUndoes=list(dict.fromkeys(plan.also))[:NAMED])
    return report


def _others(plan: _Plan, parts: _Parts) -> tuple[list[model_items.Sound], str | None]:
    """Get the other sounds a discard affects, in archive order, and how they're affected.

    The second value is the first kind that applies: "file" for sounds sharing a file that
    goes back, "entry" for sounds sharing the wave entry, "settings" for sounds whose own
    settings go back (via a later edit that builds on the sound's). None if there are none.
    """
    found: dict[str, dict[int, model_items.Sound]] = {"file": {}, "entry": {}, "settings": {}}
    model = parts.model
    for target, name, _ in plan.effective_values():
        if isinstance(target, model_items.Sound) and target is not parts.sound:
            found["settings"][id(target)] = target
        elif id(target) in parts.files and name in _FILE_LEVEL or id(target) in parts.file_parts:
            files = [target] if id(target) in parts.files else list(parts.files.values())
            for file in files:
                found["file"].update({id(each): each for each in parts.users(file)})
        elif id(target) in parts.entry:
            found["entry"].update({id(each): each for each in parts.sharing_entry()})
        else:
            other = parts.others().get(id(target))
            if other is not None:
                found["settings"][id(other)] = other
    order = {id(each): index for index, each in enumerate(model.sounds)}
    every = {key: value for kind in found.values() for key, value in kind.items()}
    shared = next((kind for kind, sounds in found.items() if sounds), None)
    return sorted(every.values(), key=lambda each: order.get(id(each), 0)), shared


def _sound_of(session: Session, sound_id: int) -> Sound[Any]:
    sound = session.sound(sound_id)
    if not isinstance(sound, SequenceSound | StreamSound | WaveSound):
        raise SessionError(f"Editing {sound_name(sound_id, sound)} isn't supported.")
    return sound


def _message(error: BaseException) -> str:
    return str(error) or type(error).__name__
