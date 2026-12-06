import logging
from collections.abc import Callable
from typing import Any

from gui_lib import Window
from pysar_core import PysarCoreError, SequenceSound, StreamSound, WaveSound
from pysar_core.handles import Sound
from pysar_core.model import items as model_items
from pysar_core.model.validation.checker import Severity
from pysar_core.model.validation.items import ItemChecks

from pysar.ui.common import expose_rpcs, index_of, rpc, sound_name
from pysar.ui.history.discard_plan import DiscardPlan, list_change, plan_discard, removed_item
from pysar.ui.history.saved_edits import _chains, dropped_edits, edits_since_save, saved_chain
from pysar.ui.history.sound_parts import SoundParts, is_item, list_values
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.wording.edits import BUSY
from pysar.ui.wording.errors import failed, worded
from pysar.ui.wording.problems import problem_text

# Sound states and tests import these history operations through this module.
__all__ = ["Changes", "_chains", "dropped_edits", "edits_since_save", "list_values", "plan_discard"]

logger = logging.getLogger(__name__)

# Limit previews to three names of affected sounds or dependent edits.
NAMED = 3

# These attributes replace the whole file rather than individual contents.
_FILE_LEVEL = frozenset({"_data", "external_path", "external_size", "wave_archive"})


class _Refused(ValueError):
    """A refused discard. The message is shown to the user."""


class Changes:
    """Inspect and discard changes to individual sounds since the last save.

    A discard restores the sound through a new undoable edit. Shared resources
    and dependent edits are included in the preview before the change applies.

    Args:
        on_edit: Called after a discard changed an archive, so the tabs and
            lists refresh.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit

    def expose(self, window: Window) -> None:
        """Expose the change methods to a window's page as desktop.<name>."""
        expose_rpcs(self, window)

    def remember(self, *_: Any) -> None:
        """Record each archive's chain of edits that leads to its saved state.

        Preserve the chain before an undo followed by a new edit removes it
        from the history. Call after each edit or history change.
        """
        for session in self._sessions.all():
            with session.lock:
                saved_chain(session.archive.history)

    @rpc("desktop.getSoundChanges")
    def changes(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Return the page's SoundChanges: a sound's changes since the save."""
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sound_of(session, sound_id)
            return _report(session, sound_id, sound)

    @rpc("desktop.discardSoundChanges")
    def discard(self, session_id: str, sound_id: int, revision: Any = None) -> dict[str, Any]:
        """Restore a sound's saved state as a single undoable edit.

        The discard may also restore shared resources and dependent edits.
        Undo restores the state from before the discard.

        Args:
            revision: The editRevision the user confirmed against. If given,
                a later edit prevents the discard and returns an error.

        Returns:
            The page's DiscardResult.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sound_of(session, sound_id)
            archive = sound.archive
            history = archive.history
            if revision is not None and revision != history.revision:
                return {"error": "The archive changed. Review the sound's changes before discarding them."}

            if history.editing:
                return {"error": BUSY}

            plan = plan_discard(session, sound)
            if plan.unknown is not None:
                return {"error": plan.unknown}

            if not plan.changed:
                return {
                    "discarded": False,
                    "dirty": history.is_modified,
                    "editRevision": history.revision,
                    "changes": _report(session, sound_id, sound),
                }
            name = sound_name(sound_id, sound)
            try:
                _apply(archive, plan, f"Discard changes to {name}", sound)
            except (ValueError, PysarCoreError) as error:
                return failed(error)

            if plan_discard(session, sound, everything=True).changed is False:
                history.mark_saved()
            saved_chain(history)
            result = {
                "discarded": True,
                "description": f"Discard changes to {name}",
                "dirty": history.is_modified,
                "editRevision": history.revision,
                "changes": _report(session, sound_id, sound),
            }
        if self._on_edit is not None:
            self._on_edit()
        return result


def _apply(archive: Any, plan: DiscardPlan, description: str, sound: Sound[Any]) -> None:
    """Apply a plan as one edit.

    Raises:
        _Refused: If the result would leave something referring to a removed
            item, or adds errors pysar_core's sound checks didn't find before.
    """
    model = archive.model
    history = model.history
    known = _errors(model, sound.item)
    with archive.edit(description):
        values = plan.effective_values()
        lists = plan.effective_lists()
        marks = plan.effective_marks()
        for target, name, value in values:
            history.set(target, name, value)
        gone = []
        for step, direction in lists:
            if list_change(step.items, step, direction, history):
                leaving = removed_item(step, direction)
                if is_item(leaving):
                    gone.append(leaving)
        for name, after in marks.items():
            history.set(model.provenance, name, after)

        # Refuse if anything still in the archive refers to a removed item.
        for item in gone:
            if _in_archive(model, item):
                continue

            users = [user for user in model.users(item) if _in_archive(model, user)]
            if users:
                user = users[0]
                name = model_items.called(user, start=True)
                raise _Refused(f"{name} uses resources added by these changes. Use Undo to remove them.")

        found = [message for message in _errors(model, sound.item) if message not in known]
        if found:
            raise _Refused(" ".join(found))


def _in_archive(model: Any, item: object) -> bool:
    try:
        return any(each is item for each in model.list_of(item))
    except (TypeError, KeyError, AttributeError):
        return True


def _errors(model: Any, item: model_items.Sound) -> list[str]:
    """Return the sound validation errors that would prevent saving."""
    checks = ItemChecks(model)
    checks.check_sound(item)
    errors = []
    for problem in checks.problems:
        if problem.severity is Severity.ERROR:
            errors.append(problem_text(problem.message, problem.item))
    return errors


def _report(session: Session, sound_id: int, sound: Sound[Any]) -> dict[str, Any]:
    """Build a SoundChanges for a sound. Call with the session's lock held."""
    history = sound.archive.history
    report: dict[str, Any] = {
        "soundId": sound_id,
        "changed": False,
        "unknown": None,
        "others": 0,
        "otherNames": [],
        "shared": None,
        "alsoUndoes": [],
        "dirty": history.is_modified,
        "editRevision": history.revision,
    }
    if not history.is_modified:
        return report

    try:
        plan = plan_discard(session, sound)
        changed = plan.changed
    except Exception as error:
        # Keep Details available when comparison fails. Discard remains
        # unavailable because its effects cannot be determined.
        logger.exception("couldn't work out what changed of %s", sound_name(sound_id, sound))
        report["unknown"] = worded(error, "Pysar couldn't compare the changes")
        return report

    if changed is None:
        report["unknown"] = plan.unknown
        return report

    report["changed"] = changed
    if changed and plan.parts is not None:
        others, shared = _others(plan, plan.parts)
        model, handles = sound.archive.model, sound.archive.sounds
        names = []
        for each in others[:NAMED]:
            index = index_of(model.sounds, each)

            # index is None if a later edit removed the sound from the archive.
            if index is None:
                name = each.name or "SOUND_?"
            else:
                name = sound_name(index, handles[index])
            names.append(name)
        descriptions = list(dict.fromkeys(plan.also))[:NAMED]
        report.update(
            others=len(others),
            otherNames=names,
            shared=shared if others else None,
            alsoUndoes=descriptions,
        )
    return report


def _others(plan: DiscardPlan, parts: SoundParts) -> tuple[list[model_items.Sound], str | None]:
    """Return other sounds affected by a discard and the kind of shared change.

    Sounds are returned in archive order. The second value is "file" when
    shared file data is restored or "entry" when wave sound data is shared.
    The value "settings" identifies changes to another sound's own settings.

    If several kinds apply, prefer file changes over entry changes and entry
    changes over settings. The kind is None if no other sound is affected.
    """
    found: dict[str, dict[int, model_items.Sound]] = {"file": {}, "entry": {}, "settings": {}}
    model = parts.model
    for target, name, _ in plan.effective_values():
        if isinstance(target, model_items.Sound) and target is not parts.sound:
            found["settings"][id(target)] = target
        elif id(target) in parts.files and name in _FILE_LEVEL or id(target) in parts.file_parts:
            if id(target) in parts.files:
                files = [target]
            else:
                files = parts.files.values()
            for file in files:
                found["file"].update({id(each): each for each in parts.users(file)})
        elif id(target) in parts.entry:
            found["entry"].update({id(each): each for each in parts.sharing_entry()})
        else:
            other = parts.others().get(id(target))
            if other is not None:
                found["settings"][id(other)] = other
    order = {id(each): index for index, each in enumerate(model.sounds)}
    every = {}
    shared = None
    for kind, sounds in found.items():
        every.update(sounds)
        if sounds and shared is None:
            shared = kind
    others = sorted(every.values(), key=lambda each: order.get(id(each), 0))
    return others, shared


def _sound_of(session: Session, sound_id: int) -> Sound[Any]:
    sound = session.sound(sound_id)
    if not isinstance(sound, SequenceSound | StreamSound | WaveSound):
        raise SessionError(f"Editing {sound_name(sound_id, sound)} isn't supported.")

    return sound
