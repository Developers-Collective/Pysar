import logging
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from pysar_core import Family, PysarCoreError
from pysar_core.formats import FileKind
from pysar_core.formats.detection import detect
from pysar_core.formats.support import format_of
from pysar_core.handles import Sound, StreamSound, WaveSound
from pysar_core.model import items as model_items
from pysar_core.model.edit_checks import namesakes
from pysar_core.model.items import kind_name
from pysar_core.pasting.jaudio_targets import is_jaudio
from pysar_core.sounds import sound_formats

from pysar.ui.common import KINDS, UNREADABLE, sound_name, type_of
from pysar.ui.sessions.sessions import Session
from pysar.ui.views.pasting.choices import Choices, Chosen, Played, TracksChanged, read_choices
from pysar.ui.views.pasting.planning import PORT, Plan, make_plan, none_going
from pysar.ui.wording.errors import details, sentence

logger = logging.getLogger(__name__)

PLAYER_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")

Progress = Callable[[int, int, str | None], None]

# Called between two sounds with both locks held, and returns with them held
# again. Raises Stopped to end the paste.
Pause = Callable[[], None]

# One sound's PastedSound fields. The tuple holds the new ID, the new name
# and the new kind. Then come the notes, the error and its Details. Last is
# a dict of the loop fields.
Outcome = tuple[int | None, str | None, str | None, list[str], str | None, str | None, dict[str, Any]]


class _NothingPasted(Exception):
    """Roll back the paste transaction when every selected sound failed."""


class Stopped(Exception):
    """Raised when a paste is cancelled or one of its archives closes.

    The message tells the user which of the two happened.
    """


def paste_sounds(
    source: Session,
    target: Session,
    named: list[dict[str, Any]],
    options: Any,
    progress: Progress,
    played: Played = lambda planned: None,
    pause: Pause = lambda: None,
) -> dict[str, Any]:
    """Copy sounds into the target archive using the sheet's paste options.

    The caller must hold both session locks. The entire paste is one edit,
    such as "Paste SE_JUMP" or "Paste 3 sounds". Individual failures roll back
    only that sound and its new player. Cancelling rolls back the whole paste.

    Args:
        progress: Called before each sound as progress(done, total, name).
            Called with name None when the loop ends, including on failure.
        played: Returns the sequence's track numbers or None if unknown.
            A layout naming a missing track is reported as a source change.
        pause: Called between sounds with both locks held. It may release the
            locks while waiting but must reacquire them before returning.
            Raise Stopped to cancel the paste.

    Returns:
        A PasteResult with individual sound results. Return {"error": ...}
        if planning fails and add "stopped": True if the paste is cancelled.

    Raises:
        ValueError: If the paste options are malformed.
    """
    plan = make_plan(source, target, named, suggest=False)
    if plan.blocked is not None:
        return {"error": plan.blocked}

    try:
        chosen = read_choices(options, plan, played)
    except TracksChanged as error:
        # Refresh the choices if the source changed after its tracks loaded.
        return {
            "error": f"{sentence(error)} Review the paste options again.",
            "changed": True,
            "changedArchive": source.id,
        }
    refused = none_going([each.planned for each in chosen.sounds], target)
    if refused is not None:
        return {"error": refused}

    archive = target.archive
    going = [each for each in chosen.sounds if each.planned.blocked is None]
    sharing = _sharing(going)
    refused = _new_player_refusal(target, sharing)
    if refused is not None:
        return {"error": refused}

    # Match pysar_core's edit names and count even sounds that later fail.
    if len(going) == 1:
        description = f"Paste {going[0].planned.name}"
    else:
        description = f"Paste {len(going)} sounds"
    groups = [plan.groups[index] for index in chosen.groups]
    paste = _Paste(target, plan, chosen, description, groups, sharing)
    try:
        outcomes = _paste_each(paste, going, progress, pause)
    except Stopped as stopped:
        return {"error": sentence(stopped), "stopped": True}
    except PysarCoreError as error:
        # An archive-level failure rolls back every sound in the transaction.
        return {"error": sentence(error), "details": details(error)}
    finally:
        progress(len(going), len(going), None)
    history = archive.history
    return {
        "sounds": _result_rows(plan, outcomes),
        "description": description,
        "dirty": history.is_modified,
        "editRevision": history.revision,
    }


def _paste_each(paste: "_Paste", going: list[Chosen], progress: Progress, pause: Pause) -> dict[int, Outcome]:
    """Paste the chosen sounds one by one inside the paste's edit.

    The outcomes are keyed by the id() of each sound's plan. If every sound
    fails, roll back the entire edit and return the individual errors.

    Raises:
        Stopped: If pause stopped the paste. Everything rolls back.
        PysarCoreError: If pysar_core refuses the outer archive edit.
    """
    outcomes: dict[int, Outcome] = {}
    try:
        with paste.target.archive.edit(paste.description):
            for done, each in enumerate(going):
                if done:
                    pause()

                progress(done, len(going), each.planned.name)
                outcomes[id(each.planned)] = paste.one(each)

            if all(outcome[4] is not None for outcome in outcomes.values()):
                raise _NothingPasted
    except _NothingPasted:
        pass

    return outcomes


def _sharing(going: list[Chosen]) -> dict[str, list[Chosen]]:
    """Group the chosen sounds by the new player name they use."""
    sharing: dict[str, list[Chosen]] = {}
    for each in going:
        if isinstance(each.player, str) and each.planned.sound is not None:
            sharing.setdefault(each.player, []).append(each)
    return sharing


def _new_player_refusal(target: Session, sharing: dict[str, list[Chosen]]) -> str | None:
    """Return the UI message for the first new player that can't be made.

    The result is None when every new player can be made.

    Call with the session's lock held.
    """
    for name, chosen_with in sharing.items():
        refused = _player_name_refusal(target, name) or _sharing_refusal(target, name, chosen_with)
        if refused is not None:
            return refused

    return None


@dataclass
class _Paste:
    """State shared by the sounds in one paste transaction.

    Use with both session locks held. groups contains the destination groups
    for copied files. sharing maps new player names to their selected sounds.
    made keeps the players already created by this paste.
    """

    target: Session
    plan: Plan
    chosen: Choices
    description: str
    groups: list[Any]
    sharing: dict[str, list[Chosen]]
    made: dict[str, Any] = field(default_factory=dict)

    def one(self, each: Chosen) -> Outcome:
        """Paste one sound and return its new identity or failure details.

        A failed sound rolls back its own changes without affecting earlier
        sounds in the paste. The caller must have the outer paste edit open.
        """
        archive = self.target.archive
        plan, chosen = self.plan, self.chosen
        made = self.made
        planned = each.planned

        # Kind conversions render new audio and need the port's encoding choice.
        kind = None
        if each.kind != planned.sound_type:
            kind = KINDS[each.kind]
        anew = plan.mode == PORT or kind is not None
        sample_format = chosen.sample_format if anew else None

        # A new player is made in the nested edit of the first sound using
        # it. If that sound fails the player is rolled back too, and the next
        # sound using it makes it again.
        making = isinstance(each.player, str) and each.player not in made
        try:
            with archive.edit(self.description):
                if isinstance(each.player, str):
                    if making:
                        first = self.sharing[each.player][0]
                        made[each.player] = archive.add_player(
                            each.player, like=first.planned.sound.player, kind=KINDS[first.kind]
                        )
                    player = made[each.player]
                else:
                    player = plan.players[each.player]

                laid_out = {}
                if each.stream_tracks is not None:
                    laid_out["stream_tracks"] = [list(entry) for entry in each.stream_tracks]
                pasted = archive.paste(
                    planned.sound,
                    player=player,
                    groups=self.groups,
                    sample_format=sample_format,
                    fidelity=chosen.fidelity,
                    kind=kind,
                    **laid_out,
                )
                new_id = _new_id(archive, pasted.sound)
                new_name = pasted.sound.name
                if new_id is not None:
                    new_name = sound_name(new_id, pasted.sound)
        except Exception as error:
            if making:
                made.pop(str(each.player), None)
            if not isinstance(error, PysarCoreError | ValueError):
                logger.exception("couldn't paste %s into %s", planned.name, self.target.title)
            return (None, None, None, [], sentence(error), details(error), {})

        # Report the loop only for newly encoded audio. A plain copy keeps its
        # loop, and its stream file can be large to read.
        new_kind = type_of(pasted.sound)[0]
        notes = list(pasted.notes)
        loop = {}
        if anew:
            loop = _new_loop(pasted.sound)

        return new_id, new_name, new_kind, notes, None, None, loop


def _result_rows(plan: Plan, outcomes: dict[int, Outcome]) -> list[dict[str, Any]]:
    """Build the PastedSound rows in plan order.

    Include every blocked sound and every chosen sound with an outcome. Skip
    unchosen sounds that were not blocked.
    """
    sounds = []
    for each in plan.sounds:
        outcome = outcomes.get(id(each))
        if outcome is None and each.blocked is None:
            continue

        new_id, new_name, new_kind, notes, error, why, loop = outcome or (None, None, None, [], each.blocked, None, {})
        row = {
            "soundId": each.sound_id,
            "name": each.name,
            "newSoundId": new_id,
            "newName": new_name,
            "newKind": new_kind,
        }
        row.update(loop)
        row.update(notes=notes, error=error, errorDetails=why)
        sounds.append(row)

    return sounds


def _player_name_refusal(target: Session, name: str) -> str | None:
    """Return a reason the new player name is invalid or None if accepted.

    The caller must hold the session lock. Player names must be identifiers
    and unique among players. Newer platforms also require uniqueness across
    other item kinds. JAudio archives cannot add players.
    """
    if is_jaudio(target.archive.model):
        return f"{target.title} has no room for another player. Choose an existing player."

    if not PLAYER_NAME.fullmatch(name):
        return f"Invalid player name {name!r}. Use letters, digits and underscores; start with a letter or underscore."

    for other in namesakes(target.archive.model, model_items.Player(None)):
        if other.name == name:
            return f"{target.title} has a {kind_name(type(other))} named {name} already."

    return None


def _sharing_refusal(target: Session, name: str, sharing: list[Chosen]) -> str | None:
    """Return the UI message if sounds can't share a new player, else None.

    DS players cannot mix stream sounds with other sound kinds.
    """
    if target.archive.family is not Family.NITRO:
        return None

    streams = [each for each in sharing if KINDS[each.kind] is model_items.StreamSound]
    others = [each for each in sharing if KINDS[each.kind] is not model_items.StreamSound]
    if not streams or not others:
        return None

    return (
        "DS players can't mix streams with other sounds. "
        f"Choose separate players for {streams[0].planned.name} and {others[0].planned.name}."
    )


def _new_id(archive: Any, sound: Sound[Any]) -> int | None:
    """Return a pasted sound's index or None if it is absent from the archive.

    The search starts at the end, where pysar_core normally puts it.
    """
    items, item = archive.model.sounds, sound.item
    for index in range(len(items) - 1, -1, -1):
        if items[index] is item:
            return index

    return None


def _new_loop(sound: Sound[Any]) -> dict[str, Any]:
    """Read PastedSound.newLoop in seconds from a pasted stream or wave header.

    Call with the session's lock held. Read the header without decoding audio.

    Returns:
        {"newLoop": {"start": 1.0, "end": 5.0}} for a loop from 1 to 5 seconds.
        Return {"newLoop": None} for a non-looping sound, or {} for other sound
        kinds and unreadable files.
    """
    try:
        if isinstance(sound, StreamSound):
            timing = sound.timing()
        elif isinstance(sound, WaveSound):
            data = sound.wave.data
            detected = detect(data)
            family, platform = detected.family, detected.platform
            formats = sound_formats(family, platform)
            wave = format_of(family, platform, FileKind.WAVE).read(data)
            timing = formats.wave_timing(wave)
        else:
            return {}
    except UNREADABLE:
        return {}
    except Exception:
        # The paste succeeded. Only the loop is missing from the result.
        logger.exception("couldn't tell where %s loops", sound.name)
        return {}

    rate, loop = timing.sample_rate, timing.loop
    if loop is None or rate <= 0:
        return {"newLoop": None}

    return {"newLoop": {"start": loop[0] / rate, "end": loop[1] / rate}}
