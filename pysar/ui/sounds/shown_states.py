import logging
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

from pysar_core.model.history import SetAttribute

from pysar.ui.history import changes
from pysar.ui.sessions.sessions import Session
from pysar.ui.sounds.sound_facts import Facts

logger = logging.getLogger(__name__)

# In the page's display order, the most important first.
MISSING, EMPTY, EDITED, HOLDS, LOOPS = "missing", "empty", "edited", "holds", "loops"
ORDER = (MISSING, EMPTY, EDITED, HOLDS, LOOPS)

# Bits in getSoundPage's types, above the kind bits (common.SOUND_TYPES).
# Setting any of them keeps only sounds with one of those states.
BITS = {LOOPS: 8, HOLDS: 16, EDITED: 32, MISSING: 64, EMPTY: 128}
STATE_BITS = sum(BITS.values())


@dataclass(frozen=True, slots=True)
class Shown:
    """The cached sound properties currently available for a list row.

    facts and edited are None until their values are known. The exact flag is
    True only when both values describe the current archive state. Otherwise
    the row may temporarily display results from an earlier state.
    """

    facts: Facts | None
    edited: bool | None
    exact: bool

    @property
    def bits(self) -> int:
        return bits_of(self.facts, self.edited)

    @property
    def tracks(self) -> int:
        """Return how many tracks a stream plays, or 0 if that's unknown."""
        return self.facts.tracks if self.facts is not None else 0

    @property
    def look(self) -> tuple[int, int]:
        """Return the state bits and track count used to detect row changes."""
        return self.bits, self.tracks

    def states(self) -> dict[str, str]:
        """Map the sound's active states to their reasons for the page.

        Missing and empty states carry their reason. Other states use an empty
        string, as in {"edited": "", "loops": ""}. Omit inactive states.
        """
        facts = self.facts or Facts()
        found = {
            MISSING: facts.missing,
            EMPTY: facts.empty,
            EDITED: "" if self.edited else None,
            HOLDS: "" if facts.holds else None,
            LOOPS: "" if facts.loops else None,
        }
        return {state: reason for state, reason in found.items() if reason is not None}


@dataclass(frozen=True, slots=True)
class Known:
    """The display states and analysis progress for an archive's sound list.

    bits holds each sound's state bits by sound ID. unknown lists sounds that
    need analysis for the current state. unseen counts sounds still missing
    facts or an edit flag after checking older states. counting hides filter
    counts during initial analysis and stays False after that pass finishes.
    """

    bits: list[int]
    unknown: list[int]
    unseen: int

    counting: bool = False


def counts(bits: Iterable[int]) -> dict[str, int]:
    """Count the sounds with each state.

    Pass each sound's bits, as Known.bits holds them.
    """
    found = dict.fromkeys(ORDER, 0)
    for each, count in Counter(bits).items():
        for state in ORDER:
            if each & BITS[state]:
                found[state] += count

    return found


def bits_of(facts: Facts | None, edited: bool | None) -> int:
    """Return the known states as a bitmask of BITS."""
    bits = BITS[EDITED] if edited else 0
    if facts is None:
        return bits

    if facts.missing:
        bits |= BITS[MISSING]
    if facts.empty:
        bits |= BITS[EMPTY]
    if facts.holds:
        bits |= BITS[HOLDS]
    if facts.loops:
        bits |= BITS[LOOPS]

    return bits


def edited_since_save(session: Session, sound_id: int, sound: Any) -> bool:
    """Return whether a sound was added or changed since the last save.

    Use the same change detection as Discard changes. Return False if the
    comparison fails. Call with the session lock held.
    """
    if not sound.archive.history.is_modified:
        return False

    try:
        changed = changes.plan_discard(session, sound).changed
        return changed is True or (changed is None and _added(sound))
    except Exception:
        # A failed comparison must not prevent the sound list from loading.
        logger.exception("couldn't tell whether sound %s changed", sound_id)
        return False


def _added(sound: Any) -> bool:
    """Return whether unsaved sound-list changes include this sound.

    Include inserted, removed and replaced items. Discard changes treats these
    sounds as having no saved version to restore.
    """
    model = sound.archive.model
    walk = changes.edits_since_save(model.history)
    if walk is None:
        return False

    for edit, _ in walk:
        for step in edit.steps:
            if isinstance(step, SetAttribute) or step.items is not model.sounds:
                continue

            for value in changes.list_values(step):
                if value is sound.item:
                    return True

    return False
