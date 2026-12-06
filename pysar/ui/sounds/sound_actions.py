from bisect import bisect_left
from collections.abc import Callable, Iterable
from typing import Any

from gui_lib import Window
from pysar_core import Family, PysarCoreError
from pysar_core.errors import InUseError
from pysar_core.game_audio.alto import editing as alto_editing
from pysar_core.handles import Archive, SequenceSound, Sound, StreamSound, WaveSound
from pysar_core.model import cleanup
from pysar_core.model import items as model_items
from pysar_core.model.edit_checks import check_name, namesakes
from pysar_core.model.validation.items import IDENTIFIER

from pysar.ui.common import expose_rpcs, is_int, rpc, sound_name, type_of
from pysar.ui.history import edit_history
from pysar.ui.sessions.edits import Refused, editing
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.sounds.kind_changes import possible_kinds
from pysar.ui.wording.errors import failed, sentence
from pysar.ui.wording.words import count, labelled, plural, sound_label

# Renumbered sounds shown in the delete sheet preview.
PREVIEWED = 3

# Maximum selection size for trial delete and silence checks in delete_plan().
TRIED = 64

# Maximum sound IDs accepted in one RPC call.
MOST_SOUNDS = 100_000

# Noun for what each sound kind plays in usages().
PLAYS = {"STRM": "stream file", "WAVE": "wave", "SEQ": "sequence"}


class _Rollback(Exception):
    """Raised inside a trial edit so History rolls it back cleanly."""


class SoundActions:
    """Expose sound menu actions and apply edits with undo support.

    Args:
        on_edit: Callback fired after an edit to refresh tabs and views.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None]) -> None:
        self._sessions = sessions
        self._on_edit = on_edit

    def expose(self, window: Window) -> None:
        """Bind all sound action RPC endpoints on window."""
        expose_rpcs(self, window)

    @rpc("desktop.getSoundMenu")
    def menu(self, session_id: str, sound_ids: Any) -> dict[str, Any]:
        """Return the selection count and the first sound's menu properties.

        The added flag says whether that sound was added in Pysar. kinds lists
        the type codes it can become, such as ["WAVE", "STRM"].
        """
        ids = _ids(sound_ids)
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            first = session.sound(ids[0])
            return {
                "count": len(ids),
                "added": archive.model.provenance.added(first.item),
                "kinds": possible_kinds(session, first),
            }

    @rpc("desktop.checkSoundName")
    def check_name(self, session_id: str, sound_id: int, name: Any) -> dict[str, Any]:
        """Validate name for inline rename, returning {"error": str | None}."""
        session = self._sessions.get(session_id)
        with session.lock:
            return {"error": _name_problem(session, session.sound(sound_id), name)}

    @rpc("desktop.renameSound")
    def rename(self, session_id: str, sound_id: int, name: Any) -> dict[str, Any]:
        """Rename sound_id to name as one undoable edit.

        Returns:
            soundId, name and undo on success, or {"error": ...}.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            sound = session.sound(sound_id)
            problem = _name_problem(session, sound, name)
            if problem is not None:
                return {"error": problem}

            if name in (sound.name, sound_name(sound_id, sound)):
                return {"soundId": sound_id, "name": name, "undo": None}

            before = sound_name(sound_id, sound)
            try:
                with editing(session, f"Rename {before} to {name}"):
                    if session.archive.family is Family.ALTO:
                        alto_editing.rename_recording(session.archive.model, sound.item, name)
                    else:
                        sound.rename(name)
            except (PysarCoreError, Refused) as error:
                return failed(error)

            undo = edit_history.undo_point(session.archive.history)

        self._on_edit()
        return {"soundId": sound_id, "name": name, "undo": undo}

    @rpc("desktop.getDeletePlan")
    def delete_plan(self, session_id: str, sound_ids: Any) -> dict[str, Any]:
        """Preview the effects of deleting the selected sounds.

        The plan includes sound ID changes. For a single sound, it also lists
        resources that would become unused. Small selections are checked for
        references that prevent deletion or errors that prevent silencing.
        """
        ids = sorted(set(_ids(sound_ids)))
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            sounds = [session.sound(sound_id) for sound_id in ids]
            moved, preview = _moved_sounds(archive, ids)

            # Trial edits take a few ms per sound. Skip them on huge selections.
            tried = len(sounds) <= TRIED
            in_use = None
            if tried:
                in_use = _first_in_use(ids, sounds)

            # Unused-item lookup only shows on the single-sound delete sheet.
            unused = []
            if len(sounds) == 1 and in_use is None:
                unused = _unused(archive, sounds[0])

            added = archive.model.provenance.added
            model_sounds = archive.model.sounds
            silence = None
            if tried:
                silence = _silence_problem(session, sounds)

            game = sum(1 for sound in sounds if not added(sound.item))
            moved_game = sum(1 for old, _ in moved if not added(model_sounds[old]))

            return {
                "count": len(ids),
                "first": _ref(ids[0], sounds[0]),
                "renumbered": len(moved),
                "game": game,
                "movedGame": moved_game,
                "preview": preview,
                "unused": unused,
                "inUse": in_use,
                "silence": silence,
            }

    @rpc("desktop.deleteSounds")
    def delete(self, session_id: str, sound_ids: Any) -> dict[str, Any]:
        """Delete sound_ids as one undoable edit, shifting later IDs down.

        Return {"deleted": [...], "undo": ...} with sound references in ID
        order, or {"error": ...} if deletion is refused.
        """
        ids = sorted(set(_ids(sound_ids)), reverse=True)
        session = self._sessions.get(session_id)
        with session.lock:
            sounds = [session.sound(sound_id) for sound_id in ids]
            deleted = _refs(ids, sounds)
            try:
                with editing(session, f"Delete {_named(deleted)}"):
                    # Remove from highest ID down so earlier IDs stay valid.
                    for sound in sounds:
                        sound.remove()
            except InUseError as error:
                held = (ids[0], sounds[0])
                for sound_id, sound in zip(ids, sounds):
                    if sound.item is error.item:
                        held = (sound_id, sound)
                        break

                return {"error": _users_text(*held, error)}
            except (PysarCoreError, Refused) as error:
                return failed(error)

            undo = edit_history.undo_point(session.archive.history)

        self._on_edit()
        return {"deleted": deleted[::-1], "undo": undo}

    @rpc("desktop.silenceSounds")
    def silence(self, session_id: str, sound_ids: Any) -> dict[str, Any]:
        """Silence sound_ids in place while keeping their IDs and names.

        Return {"silenced": [...], "undo": ...} with sound references in ID
        order, or {"error": ...} if silencing is refused.
        """
        ids = sorted(set(_ids(sound_ids)))
        session = self._sessions.get(session_id)
        with session.lock:
            sounds = [session.sound(sound_id) for sound_id in ids]
            silenced = _refs(ids, sounds)
            try:
                with editing(session, f"Silence {_named(silenced)}"):
                    for sound in sounds:
                        sound.silence()
            except (PysarCoreError, Refused) as error:
                return failed(error)

            undo = edit_history.undo_point(session.archive.history)

        self._on_edit()
        return {"silenced": silenced, "undo": undo}

    @rpc("desktop.duplicateSounds")
    def duplicate(self, session_id: str, sound_ids: Any) -> dict[str, Any]:
        """Append copies of sound_ids to the end of the archive as one edit.

        Return {"added": [...], "undo": ...} with the new sound references in
        ID order, or {"error": ...} if duplication is refused.
        """
        ids = sorted(set(_ids(sound_ids)))
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            sounds = [session.sound(sound_id) for sound_id in ids]
            label = _named(_refs(ids, sounds))
            copies = []
            try:
                with editing(session, f"Duplicate {label}"):
                    for sound in sounds:
                        name = None
                        if sound.name is not None:
                            name = archive.model.free_name(sound.item, f"{sound.name}_COPY")

                        # Append copies to preserve existing sound IDs.
                        copy = sound.duplicate(name)
                        copy.move(len(archive.sounds) - 1)
                        copies.append(copy)
            except (PysarCoreError, Refused) as error:
                return failed(error)

            first = len(archive.sounds) - len(copies)
            added = [_ref(first + index, copy) for index, copy in enumerate(copies)]
            undo = edit_history.undo_point(archive.history)

        self._on_edit()
        return {"added": added, "undo": undo}

    @rpc("desktop.getSoundUsages")
    def usages(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """List the groups, sound sets and sounds that use a sound's data."""
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            model = archive.model
            sound = session.sound(sound_id)
            item = sound.item
            file = item.file
            users = model.users(item)
            file_users = []
            path = None
            if file is not None:
                file_users = model.users(file)
                path = file.external_path

            groups = _unique(user.name for user in [*users, *file_users] if isinstance(user, model_items.Group))
            sets = _unique(user.name for user in users if isinstance(user, model_items.SoundSet))
            others = [user for user in file_users if isinstance(user, model_items.Sound) and user is not item]
            positions = {}
            if others:
                positions = {id(each): position for position, each in enumerate(model.sounds)}

            listed = sorted(positions[id(other)] for other in others if id(other) in positions)
            sharing = []
            for position in listed:
                if _plays_same(item, model.sounds[position]):
                    sharing.append(_ref(position, archive.sounds[position]))

            kind = type_of(sound)[0]

            return {
                "soundId": sound_id,
                "name": sound_name(sound_id, sound),
                "groups": [name or "unnamed group" for name in groups],
                "soundSets": [name or "unnamed sound set" for name in sets],
                "sharing": sharing,
                "file": path,
                "fileSounds": len(listed),
                "plays": PLAYS.get(kind, "file"),
            }


def _moved_sounds(archive: Archive, ids: list[int]) -> tuple[list[tuple[int, int]], list[dict[str, Any]]]:
    gone = set(ids)
    moved = []
    for position in range(ids[0] + 1, len(archive.sounds)):
        if position not in gone:
            new = position - bisect_left(ids, position)
            moved.append((position, new))

    preview = []
    for old, new in moved[:PREVIEWED]:
        name = sound_name(old, archive.sounds[old])
        preview.append({"name": name, "from": old, "to": new})

    return moved, preview


def _first_in_use(ids: list[int], sounds: list[Sound[Any]]) -> str | None:
    for sound_id, sound in zip(ids, sounds):
        message = _in_use(sound_id, sound)
        if message is not None:
            return message

    return None


def _ids(sound_ids: Any) -> list[int]:
    if not isinstance(sound_ids, list) or not sound_ids or len(sound_ids) > MOST_SOUNDS:
        raise ValueError(f"sound_ids must be a list of 1-{MOST_SOUNDS} sound IDs, got {sound_ids!r}")

    if not all(is_int(sound_id) for sound_id in sound_ids):
        raise ValueError(f"sound IDs must be ints, got {sound_ids!r}")

    return list(sound_ids)


def _ref(sound_id: int, sound: Sound[Any]) -> dict[str, Any]:
    return {"soundId": sound_id, "name": sound_name(sound_id, sound), "type": type_of(sound)[0]}


def _refs(ids: list[int], sounds: list[Sound[Any]]) -> list[dict[str, Any]]:
    return [_ref(sound_id, sound) for sound_id, sound in zip(ids, sounds)]


def _named(sounds: list[dict[str, Any]]) -> str:
    """Format an edit target for History, such as '#5 SE_JUMP' or '3 sounds'."""
    if len(sounds) == 1:
        return sound_label(sounds[0]["soundId"], sounds[0]["name"])

    return plural(len(sounds), "sound")


def _name_problem(session: Session, sound: Sound[Any], name: Any) -> str | None:
    """Return a user-facing error for an invalid sound name, otherwise None."""
    if not isinstance(name, str) or not name.strip():
        return "Enter a name."

    if not name.isascii() or not name.isprintable():
        return "Names can only use printable ASCII characters."

    archive = session.archive
    model = archive.model
    if archive.family not in (Family.JAUDIO1, Family.JAUDIO2) and not IDENTIFIER.fullmatch(name):
        return "Names use letters, digits and _ only. They can't start with a digit."

    if name == sound.name:
        return None

    for other in namesakes(model, sound.item):
        if other is sound.item or other.name != name:
            continue

        if isinstance(other, model_items.Sound):
            for position, each in enumerate(model.sounds):
                if each is other:
                    label = labelled(position, archive.sounds[position])
                    return f"{label} already has that name."

        return f"The {model_items.kind_name(type(other))} {name} already has that name."

    try:
        check_name(model, sound.item, name)
    except PysarCoreError:
        return "Pysar can't use that name. Try another."

    return None


def _in_use(sound_id: int, sound: Sound[Any]) -> str | None:
    """Return why sound cannot be removed due to references, or None."""
    model = sound.archive.model
    try:
        with model.history.edit("Delete"):
            model.remove(sound.item)
            raise _Rollback
    except _Rollback:
        return None
    except InUseError as error:
        return _users_text(sound_id, sound, error)


def _users_text(sound_id: int, sound: Sound[Any], error: InUseError) -> str:
    user = error.users[0]
    what = model_items.kind_name(type(user))
    name = getattr(user, "name", None)
    label = f"The {what} {name}" if name else f"A {what}"
    verb = "uses"
    if len(error.users) > 1:
        label += f" and {count(len(error.users) - 1)} more"
        verb = "use"

    return f"{label} still {verb} {labelled(sound_id, sound)}."


def _unused(archive: Archive, sound: Sound[Any]) -> list[str]:
    """Name items that become unreferenced if sound is deleted.

    Return display names such as "Bank BANK_BGM" or "3 waves". The list is
    empty if nothing becomes unused or the lookup fails.
    """
    try:
        found = cleanup.unused_after_removing(archive.model, sound.item)
    except PysarCoreError:
        return []

    shown = []
    for bank in found.banks:
        name = "An unnamed bank"
        if bank.name:
            name = f"Bank {bank.name}"
        shown.append(name)

    for file in found.files:
        if file.external_path:
            name = f"File {file.external_path}"
        else:
            name = f"A {file.magic or 'stored'} file"
        shown.append(name)

    for wave_archive in found.wave_archives:
        name = "An unnamed wave archive"
        if wave_archive.name:
            name = f"Wave archive {wave_archive.name}"
        shown.append(name)

    entries, waves = len(found.wave_sound_entries), len(found.waves)
    if entries:
        shown.append(plural(entries, "wave sound entry", "wave sound entries"))
    if waves:
        shown.append(plural(waves, "wave"))

    return shown


def _silence_problem(session: Session, sounds: list[Sound[Any]]) -> str | None:
    """Check whether sounds can be silenced without retaining any changes.

    Return an error sentence on failure, or None if all sounds can be silenced.
    """
    archive = session.archive
    try:
        with archive.edit("Silence"):
            for sound in sounds:
                if not isinstance(sound, StreamSound | WaveSound | SequenceSound):
                    raise Refused(f"{sound.name} plays no audio of its own, so there's nothing to silence.")

                sound.silence()
            raise _Rollback
    except _Rollback:
        return None
    except (PysarCoreError, Refused) as error:
        return sentence(error)


def _plays_same(item: Any, other: Any) -> bool:
    if isinstance(item, model_items.WaveSound):
        return isinstance(other, model_items.WaveSound) and other.index == item.index

    if isinstance(item, model_items.SequenceSound):
        return isinstance(other, model_items.SequenceSound) and other.start_offset == item.start_offset

    return True


def _unique(names: Iterable[str | None]) -> list[str | None]:
    return list(dict.fromkeys(names))
