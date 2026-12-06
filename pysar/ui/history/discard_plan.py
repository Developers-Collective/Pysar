import enum
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

from pysar_core.handles import Sound
from pysar_core.model import items as model_items
from pysar_core.model.history import Edit, History, InsertItem, RemoveItem, ReplaceItem, SetAttribute, unchanged

from pysar.ui.common import index_of
from pysar.ui.history.saved_edits import MAKE_AGAIN, TAKE_BACK, Walk, edits_since_save
from pysar.ui.history.sound_parts import SoundParts, Step, list_values
from pysar.ui.sessions.sessions import Session

# Keep raised player limits on discard. Other sounds may now depend on them,
# and higher limits do not prevent playback.
_LIMITS = (model_items.Player, model_items.PlayerLimits)


def _steps(edit: Edit, direction: int) -> Iterator[Step]:
    """Iterate steps backwards for TAKE_BACK or forwards for MAKE_AGAIN."""
    if direction == TAKE_BACK:
        return reversed(edit.steps)

    return iter(edit.steps)


@dataclass
class DiscardPlan:
    """Changes required to restore a sound to its saved state."""

    # User-facing reason the saved state is unknown. Other fields stay empty.
    unknown: str | None = None

    # Attribute values to restore, keyed by (id(target), name).
    values: dict[tuple[int, str], tuple[object, str, Any]] = field(default_factory=dict)

    # List steps to take back or make again, in order.
    lists: list[tuple[Step, int]] = field(default_factory=list)

    # Provenance marks by kind: (marks to remove, marks to add back).
    marks: dict[str, tuple[set[Any], set[Any]]] = field(default_factory=dict)

    # Include descriptions of dependent edits belonging to other sounds.
    edits: int = 0
    also: list[str] = field(default_factory=list)
    parts: SoundParts | None = None
    model: Any = None

    # Layout settings restored only when the corresponding file data changes.
    # Each key maps to the file data's key. Direct changes apply independently.
    coupled: dict[tuple[int, str], tuple[int, str]] = field(default_factory=dict)
    direct: set[tuple[int, str]] = field(default_factory=set)

    @property
    def changed(self) -> bool | None:
        """Whether discarding changes anything, or None if that isn't known."""
        if self.unknown is not None:
            return None

        return bool(self.effective_values() or self.effective_lists() or self.effective_marks())

    def effective_values(self) -> list[tuple[object, str, Any]]:
        """Return attribute restorations that differ from the current values.

        Each entry contains the target object, attribute name and value to
        restore. Coupled layout settings are included only when the associated
        file data also changes. Direct changes to the same setting apply
        independently.
        """
        found = []
        for key, (target, name, value) in self.values.items():
            if unchanged(getattr(target, name), value):
                continue

            file = self.coupled.get(key)
            if key not in self.direct and file is not None:
                restored = self.values.get(file)
                if restored is None:
                    continue

                owner, attribute, data = restored
                if unchanged(getattr(owner, attribute), data):
                    continue

            found.append((target, name, value))
        return found

    def effective_lists(self) -> list[tuple[Step, int]]:
        """Return operations for lists whose final contents would change.

        Steps are tried on copies first because lists are restored by content
        and steps can cancel out.
        """
        copies: dict[int, list[Any]] = {}
        originals = {}
        for step, direction in self.lists:
            key = id(step.items)
            if key not in copies:
                originals[key] = step.items
                copies[key] = list(step.items)
            list_change(copies[key], step, direction, None)
        changed = {key for key, items in copies.items() if not _same_items(items, originals[key])}
        return [(step, direction) for step, direction in self.lists if id(step.items) in changed]

    def effective_marks(self) -> dict[str, frozenset[Any]]:
        """Map each kind of provenance mark that changes to its new set."""
        changed = {}
        for name, (taken, given) in self.marks.items():
            current = getattr(self.model.provenance, name)
            after = frozenset((current - taken) | given)
            if after != current:
                changed[name] = after
        return changed


def plan_discard(session: Session, sound: Sound[Any], *, everything: bool = False) -> DiscardPlan:
    """Build a plan to restore a sound's saved state without changing the model.

    The caller must hold the session lock. If the saved state is unavailable,
    the plan's unknown field explains why restoration cannot be calculated.

    Args:
        everything: Plan a discard of the whole archive's changes instead. Used
            to tell whether the archive is back at its saved state.
    """
    archive = sound.archive
    model = archive.model
    item = sound.item
    walk = edits_since_save(model.history)
    if walk is None:
        return DiscardPlan(unknown="The saved state is unavailable because its edit history is no longer retained.")

    if not walk:
        return DiscardPlan()

    if not everything and _added(model, item, walk):
        return DiscardPlan(unknown="This sound has no saved version.")

    parts = SoundParts(model, item, walk)
    plan = DiscardPlan(parts=parts, model=model)
    owned = set()
    for position, (edit, _) in enumerate(walk):
        if everything or any(parts.owns(step) for step in edit.steps):
            owned.add(position)
    chosen = _chosen(walk, owned, parts, everything)
    plan.edits = len(chosen)
    plan.also = [walk[position][0].description for position in sorted(chosen) if position not in owned]
    _put_back(plan, walk, chosen, owned, everything)
    return plan


def _chosen(walk: Walk, owned: set[int], parts: SoundParts, everything: bool) -> dict[int, list[Step]]:
    """Select steps from the sound's edits and any dependent edits.

    Args:
        owned: Positions in walk of the sound's own edits.

    Returns:
        The chosen steps keyed by position in walk.
    """
    model = parts.model

    # Include the sound's edits and earlier edits in walk that touch the same
    # targets. Walking backwards discovers these dependencies in one pass.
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


def _put_back(plan: DiscardPlan, walk: Walk, chosen: dict[int, list[Step]], owned: set[int], everything: bool) -> None:
    """Record the chosen steps in plan in the order needed for restoration."""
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
                if (
                    step.target is model.provenance
                    and isinstance(step.old, frozenset)
                    and isinstance(step.new, frozenset)
                ):
                    _mark(plan, step, direction)
                else:
                    value = step.old if direction == TAKE_BACK else step.new
                    key = (id(step.target), step.name)
                    plan.values[key] = (step.target, step.name, value)
                    file = None
                    if not everything and position in owned:
                        file = parts.coupled(step, edit)
                    if file is not None:
                        plan.coupled[key] = (id(file), "_data")
                    else:
                        plan.direct.add(key)
            else:
                plan.lists.append((step, direction))


def _added(model: Any, item: model_items.Sound, walk: Walk) -> bool:
    """Return whether unsaved list edits inserted, removed or replaced item."""
    for edit, _ in walk:
        for step in edit.steps:
            if isinstance(step, SetAttribute) or step.items is not model.sounds:
                continue

            if any(value is item for value in list_values(step)):
                return True

    return False


def _key(step: Step) -> tuple[int, str]:
    if isinstance(step, SetAttribute):
        return id(step.target), step.name

    return id(step.items), "[]"


def _target(step: Step) -> object:
    return step.target if isinstance(step, SetAttribute) else step.items


def _depends(step: Step, model: Any) -> bool:
    """Whether later steps on the same target build on this one.

    Provenance marks and limits are independent because edits add to them
    rather than replace them.
    """
    target = _target(step)
    return target is not model.provenance and target is not model and not isinstance(target, _LIMITS)


def _mark(plan: DiscardPlan, step: SetAttribute, direction: int) -> None:
    """Record a provenance step's own additions and removals in plan.

    Marks changed by other edits are preserved.
    """
    taken, given = plan.marks.setdefault(step.name, (set(), set()))
    added, removed = step.new - step.old, step.old - step.new
    if direction == MAKE_AGAIN:
        added, removed = removed, added

    # Taking back removes what the step added and restores what it removed.
    taken |= added
    given -= added
    given |= removed
    taken -= removed


def list_change(items: list[Any], step: Step, direction: int, history: History | None) -> bool:
    """Apply a directed list step, locating objects by identity.

    Plain values such as numbers are matched by equality. Other steps may
    have moved items since, so the step's index is only a hint.

    Args:
        items: The list to change. Mutated in place.
        direction: TAKE_BACK to undo the step or MAKE_AGAIN to replay it.
        history: Records the change as part of the current edit. Pass None
            to mutate items without recording an edit.

    Returns:
        Whether the list changed.
    """
    if isinstance(step, ReplaceItem):
        if direction == TAKE_BACK:
            there, coming = step.new, step.old
        else:
            there, coming = step.old, step.new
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
    if direction == MAKE_AGAIN:
        return isinstance(step, InsertItem)

    return isinstance(step, RemoveItem)


def removed_item(step: Step, direction: int) -> Any:
    """Get the item that applying a step in direction removes, or None.

    Use TAKE_BACK for an undo or MAKE_AGAIN for a replay.
    """
    if isinstance(step, ReplaceItem):
        return step.new if direction == TAKE_BACK else step.old

    if _inserts(step, direction):
        return None

    return step.item  # type: ignore[union-attr]


def _find(items: list[Any], value: Any, index: int) -> int | None:
    """Find a step's item in its list.

    Objects are found by identity. Plain values like numbers are matched by
    equality at the step's index first, then at the first matching position.
    """
    if not _value(value):
        return index_of(items, value)

    if index < len(items) and items[index] == value:
        return index

    for position, each in enumerate(items):
        if each == value:
            return position

    return None


def _same_items(one: list[Any], other: list[Any]) -> bool:
    return len(one) == len(other) and all(unchanged(a, b) for a, b in zip(one, other, strict=True))


def _value(value: object) -> bool:
    """Whether a value is compared by equality rather than by identity.

    Numbers, text, enums and None are. Items and other objects aren't.
    """
    return isinstance(value, int | float | complex | str | enum.Enum | type(None))
