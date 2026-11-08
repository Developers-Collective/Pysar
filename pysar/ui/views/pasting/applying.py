"""Running a paste the sheet chose, as one undoable edit.

paste_sounds() is the entry point and returns the PasteResult. Each sound goes in through a
nested edit of its own. A sound that fails is rolled back alone and the rest still go in.
"""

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

from pysar.ui.archives.sessions import Session
from pysar.ui.common import sound_name, type_of
from pysar.ui.views.pasting.choices import Choices, Chosen, Played, TracksChanged, read_choices
from pysar.ui.views.pasting.planning import PORT, Plan, make_plan, none_going
from pysar.ui.views.pasting.protocol import KINDS, refusal

logger = logging.getLogger(__name__)

PLAYER_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
# Errors reading back a pasted stream or wave. Its loop is then left out of the result.
UNREADABLE = (PysarCoreError, OSError, ValueError, IndexError)

Progress = Callable[[int, int, str | None], None]
# One sound's PastedSound fields: (new id, new name, new kind, notes, error, loop fields)
Outcome = tuple[int | None, str | None, str | None, list[str], str | None, dict[str, Any]]


class _NothingPasted(Exception):
    """No sound went in. Raised inside the edit to roll back the whole paste."""


# The whole paste is one edit ("Paste SE_JUMP", "Paste 3 sounds") that appends to the
# target's sounds. Safe mode allows appending. Each new player is created once, modelled on
# the player of the first sound using it, inside that sound's nested edit. If the sound fails
# the player goes with it. A DS player plays either streams or other sounds. A new player
# shared by both is refused before anything changes. Safe mode judges each sound as it goes
# in (_judge()). Judging the finished edit would roll back every sound for one refusal.

def paste_sounds(source: Session, target: Session, named: list[dict[str, Any]], options: Any,
                 progress: Progress, played: Played = lambda planned: None) -> dict[str, Any]:
    """Paste the named sounds into target as options say. Call with both sessions' locks held.

    Args:
        progress: Called as progress(done, total, current) before each sound and once at the
            end with current None.
        played: Gives the track numbers a sequence plays, None if unknown. A stream layout
            naming another track is reported as a change to the source.

    Returns:
        A PasteResult, or {"error": ...} if nothing can be pasted.

    Raises:
        ValueError: If options are malformed (read_choices()).
    """
    plan = make_plan(source, target, named, suggest=False)
    if plan.blocked is not None:
        return {"error": plan.blocked}
    try:
        chosen = read_choices(options, plan, played)
    except TracksChanged as error:
        # Not a page bug: the source changed after the sheet got the tracks
        return {"error": f"The source archive changed: {error}. Review the paste options again.", "changed": True, "changedArchive": source.id}
    refused = none_going([each.planned for each in chosen.sounds], target)
    if refused is not None:
        return {"error": refused}
    archive = target.archive
    going = [each for each in chosen.sounds if each.planned.blocked is None]
    sharing = _sharing(going)
    refused = _new_player_refusal(target, sharing)
    if refused is not None:
        return {"error": refused}
    # Named like pysar_core's own single paste. The name is fixed when the edit starts and
    # still counts sounds that fail later.
    description = f"Paste {going[0].planned.name}" if len(going) == 1 else f"Paste {len(going)} sounds"
    paste = _Paste(target, plan, chosen, description, [plan.groups[index] for index in chosen.groups], sharing)
    outcomes: dict[int, Outcome] = {}
    try:
        with archive.edit(description):
            for done, each in enumerate(going):
                progress(done, len(going), each.planned.name)
                outcomes[id(each.planned)] = paste.one(each)
            if all(outcome[4] is not None for outcome in outcomes.values()):
                raise _NothingPasted
    except _NothingPasted:
        pass
    except PysarCoreError as error:
        # A new player pysar_core refuses, or safe mode refusing the paste at the end even
        # though every sound passed. Either rolls back everything.
        return {"error": refusal(error)}
    finally:
        progress(len(going), len(going), None)
    history = archive.history
    return {"sounds": _result_rows(plan, outcomes), "description": description, "dirty": history.is_modified,
            "editRevision": history.revision}


def _sharing(going: list[Chosen]) -> dict[str, list[Chosen]]:
    """Group the chosen sounds by the new player name they use."""
    sharing: dict[str, list[Chosen]] = {}
    for each in going:
        if isinstance(each.player, str) and each.planned.sound is not None:
            sharing.setdefault(each.player, []).append(each)
    return sharing


def _new_player_refusal(target: Session, sharing: dict[str, list[Chosen]]) -> str | None:
    """Return the UI message for the first new player that can't be made, else None.

    Call with the session's lock held.
    """
    for name, chosen_with in sharing.items():
        refused = _player_name_refusal(target, name) or _sharing_refusal(target, name, chosen_with)
        if refused is not None:
            return refused
    return None


@dataclass
class _Paste:
    """A paste in progress. Use with both sessions' locks held."""
    target: Session
    plan: Plan
    chosen: Choices
    description: str
    # Target groups the files go to
    groups: list[Any]
    # New player name -> chosen sounds using it
    sharing: dict[str, list[Chosen]]
    # New player name -> player created so far
    made: dict[str, Any] = field(default_factory=dict)

    def one(self, each: Chosen) -> Outcome:
        """Paste one chosen sound inside the paste's edit and return its Outcome."""
        archive, plan, chosen, description = self.target.archive, self.plan, self.chosen, self.description
        made = self.made
        planned = each.planned
        # Changing kind renders it into a new wave or stream, encoded like a port
        kind = KINDS[each.kind] if each.kind != planned.sound_type else None
        sample_format = chosen.sample_format if plan.mode == PORT or kind is not None else None
        # A new player is made in the nested edit of the first sound using it. If that sound
        # fails the player is rolled back too, and the next sound using it makes it again.
        making = isinstance(each.player, str) and each.player not in made
        try:
            # Nested edit: any error rolls back only this sound's steps
            with archive.edit(description):
                if isinstance(each.player, str):
                    if making:
                        first = self.sharing[each.player][0]
                        made[each.player] = archive.add_player(
                            each.player, like=first.planned.sound.player, kind=KINDS[first.kind])
                    player = made[each.player]
                else:
                    player = plan.players[each.player]
                # Pass stream_tracks only when the sheet laid them out
                laid_out = {} if each.stream_tracks is None else {
                    "stream_tracks": [list(entry) for entry in each.stream_tracks]}
                pasted = archive.paste(planned.sound, player=player, groups=self.groups,
                                       sample_format=sample_format, fidelity=chosen.fidelity, kind=kind,
                                       **laid_out)
                new_id = _new_id(archive, pasted.sound)
                new_name = sound_name(new_id, pasted.sound) if new_id is not None else pasted.sound.name
                _judge(archive)
        except Exception as error:
            if making:
                made.pop(str(each.player), None)
            if not isinstance(error, PysarCoreError | ValueError):
                logger.exception("couldn't paste %s into %s", planned.name, self.target.title)
            return (None, None, None, [], refusal(error), {})
        # Report the loop only for newly encoded audio. A plain copy keeps its loop, and its
        # stream file can be large to read.
        anew = plan.mode == PORT or kind is not None
        return (new_id, new_name, type_of(pasted.sound)[0], list(pasted.notes), None,
                _new_loop(pasted.sound) if anew else {})


def _result_rows(plan: Plan, outcomes: dict[int, Outcome]) -> list[dict[str, Any]]:
    """Build the PastedSound rows in plan order.

    Includes chosen sounds and blocked ones with their reason. Sounds the sheet left out are
    skipped.
    """
    sounds = []
    for each in plan.sounds:
        outcome = outcomes.get(id(each))
        if outcome is None and each.blocked is None:
            continue
        new_id, new_name, new_kind, notes, error, loop = outcome or (None, None, None, [], each.blocked, {})
        sounds.append({"soundId": each.sound_id, "name": each.name, "newSoundId": new_id, "newName": new_name,
                       "newKind": new_kind, **loop, "notes": notes, "error": error})
    return sounds


def _judge(archive: Any) -> None:
    """Let safe mode judge the changes since its last check. Call with the session's lock held.

    Called inside a sound's nested edit so a refusal rolls back only that sound. The guard
    (Guard.finish() in pysar_core's model/history.py) only judges what it saw since its last
    check. What it accepts here isn't judged again when the paste ends.

    Raises:
        ProtectedError: If safe mode refuses the changes.
    """
    guard = archive.history.guard
    if guard is not None:
        guard.finish()


def _player_name_refusal(target: Session, name: str) -> str | None:
    """Return the UI message if a new player can't take name, else None.

    Call with the session's lock held. The name must be an identifier and unused by the
    items it must differ from (namesakes()): other players, or every item on newer platforms.
    JAudio archives take no new players at all (PastePlan.newPlayers).
    """
    if is_jaudio(target.archive.model):
        return (f"{target.title} has no room for another player. Choose an existing player.")
    if not PLAYER_NAME.fullmatch(name):
        return (f"Invalid player name {name!r}. Use letters, digits and underscores; start with a letter or underscore.")
    for other in namesakes(target.archive.model, model_items.Player(None)):
        if other.name == name:
            return f"{target.title} has a {kind_name(type(other))} named {name} already."
    return None


def _sharing_refusal(target: Session, name: str, sharing: list[Chosen]) -> str | None:
    """Return the UI message if sounds can't share a new player, else None.

    On the DS a player plays either stream sounds or the other kinds, never both.
    """
    if target.archive.family is not Family.NITRO:
        return None
    streams = [each for each in sharing if KINDS[each.kind] is model_items.StreamSound]
    others = [each for each in sharing if KINDS[each.kind] is not model_items.StreamSound]
    if not streams or not others:
        return None
    return (f"DS players can't mix streams with other sounds. Choose separate players for {streams[0].planned.name} and {others[0].planned.name}.")


def _new_id(archive: Any, sound: Sound[Any]) -> int | None:
    """Find a pasted sound's id, searching from the end where pysar_core normally puts it."""
    items, item = archive.model.sounds, sound.item
    return next((index for index in range(len(items) - 1, -1, -1) if items[index] is item), None)


def _new_loop(sound: Sound[Any]) -> dict[str, Any]:
    """Read PastedSound.newLoop in seconds from a pasted stream or wave header.

    Call with the session's lock held. Doesn't decode audio.

    Returns:
        {"newLoop": None} if it doesn't loop, {} for other kinds or an unreadable file.
    """
    try:
        if isinstance(sound, StreamSound):
            timing = sound.timing()
        elif isinstance(sound, WaveSound):
            data = sound.wave.data
            detected = detect(data)
            family, platform = detected.family, detected.platform
            timing = sound_formats(family, platform).wave_timing(format_of(family, platform, FileKind.WAVE).read(data))
        else:
            return {}
    except UNREADABLE:
        return {}
    except Exception:
        # The sound still went in. Only its loop is missing from the result.
        logger.exception("couldn't tell where %s loops", sound.name)
        return {}
    rate, loop = timing.sample_rate, timing.loop
    if loop is None or rate <= 0:
        return {"newLoop": None}
    return {"newLoop": {"start": loop[0] / rate, "end": loop[1] / rate}}
