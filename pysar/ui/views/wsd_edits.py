from copy import deepcopy
from typing import Any

from pysar_core import Archive, Family
from pysar_core.formats.nw4r import rwsd
from pysar_core.model import group_loads, wave_archive_lists, wave_contents, wave_sound_entries
from pysar_core.model.archive import SoundArchive
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.files import SoundFile, WaveArchive
from pysar_core.model.items import WaveSound
from pysar_core.model.limits import make_room
from pysar_core.model.new_files import new_wave_archive
from pysar_core.model.sound_sets import new_wave_sound_set
from pysar_core.model.wave_archive_numbers import relayout_wave_ids, wave_archives_named_by
from pysar_core.model.wave_sound_edits import single_note_entry

from pysar.ui.common import UserError, is_int, is_number
from pysar.ui.sounds.new_sound_checks import name_problem
from pysar.ui.views.details_edits import ENTRY
from pysar.ui.views.wsd_data import entry_at, entry_users
from pysar.ui.wording import views as words


def picked_wave(model: SoundArchive, choice: Any) -> tuple[WaveArchive, int]:
    """Return the wave archive and index selected by the page.

    choice contains archive and index keys, such as {"archive": 0, "index": 2}.
    The caller must hold the session lock. Invalid selections raise UserError.
    """
    if not isinstance(choice, dict):
        raise UserError(words.NO_WAVE)

    archive, index = choice.get("archive"), choice.get("index")
    if not is_int(archive) or not 0 <= archive < len(model.wave_archives):
        raise UserError(words.NO_WAVE)

    waves = model.wave_archives[archive]
    if not is_int(index) or not 0 <= index < wave_contents.wave_count(model, waves):
        raise UserError(words.NO_WAVE)

    return waves, index


def destination_wave(model: SoundArchive, file: SoundFile, choice: Any) -> tuple[WaveArchive, int]:
    """Return the source wave that a WSD entry can reference.

    Wii entries can only use their WSD file's companion wave archive. Copy a
    wave selected from another archive into that companion before returning
    its new location. The caller must hold the session lock and have an edit
    open.
    """
    waves, index = picked_wave(model, choice)
    if model.family is Family.NW4R and waves is not file.wave_archive:
        if file.wave_archive is None:
            raise UserError(words.NO_WAVE)

        data = wave_contents.wave(model, waves, index)
        waves = file.wave_archive
        index = wave_contents.add_wave(model, waves, data)

    return waves, index


def add_entry(model: SoundArchive, file: SoundFile, choice: Any) -> int:
    """Append a single-note entry and return its index within the WSD file.

    choice identifies the source wave as {"archive": 0, "index": 2}. The caller
    must hold the session lock and have an edit open.
    """
    waves, index = destination_wave(model, file, choice)
    entry = single_note_entry(model, file, waves, index)
    return wave_contents.add_wave_sound_entry(model, file, entry)


def add_audio_entry(model: SoundArchive, file: SoundFile, data: bytes, archive: Any) -> int:
    """Store encoded audio and return the new entry's index.

    The caller must hold the session lock and have an edit open. On Wii, audio
    goes into the file's companion archive. Elsewhere, archive selects a wave
    archive by index. Pass None to create a wave archive.
    """
    if model.family is Family.NW4R:
        waves = file.wave_archive
        if waves is None:
            raise UserError(words.NO_WAVE)
    elif archive is None:
        waves = new_wave_archive(model)
    elif is_int(archive) and 0 <= archive < len(model.wave_archives):
        waves = model.wave_archives[archive]
    else:
        raise UserError(words.NO_WAVE)

    index = wave_contents.add_wave(model, waves, data)
    entry = single_note_entry(model, file, waves, index)
    return wave_contents.add_wave_sound_entry(model, file, entry)


def duplicate_entry(model: SoundArchive, file: SoundFile, index: Any) -> int:
    """Append a copy of an entry and return its new index.

    Update the WSD file's group copies as part of the caller's open edit. The
    caller must hold the session lock.
    """
    entry = entry_at(file, index)
    duplicate = deepcopy(entry)
    return wave_contents.add_wave_sound_entry(model, file, duplicate)


def delete_entry(model: SoundArchive, file: SoundFile, index: Any) -> None:
    """Remove an unused entry and update later sound references.

    Raise UserError if a sound still uses the entry. The caller must hold the
    session lock and have an edit open.
    """
    entry_at(file, index)
    if entry_users(model, file, index):
        raise UserError(words.ENTRY_IN_USE)

    wave_contents.remove_wave_sound_entry(model, file, index)


def change_entry(model: SoundArchive, file: SoundFile, index: Any, patch: Any) -> None:
    """Validate and apply playback settings to a WSD entry.

    A wave selection in patch replaces the source wave of a single-note
    entry. Entries with several notes cannot change their source this way.
    The caller must hold the session lock and have an edit open.
    """
    entry_at(file, index)
    if not isinstance(patch, dict) or set(patch) - {"wave", *(setting.page for setting in ENTRY)}:
        raise UserError(words.INVALID)

    values = {}
    for setting in ENTRY:
        if setting.page not in patch:
            continue

        value = patch[setting.page]
        if setting.kind is int:
            valid = is_int(value)
        else:
            valid = is_number(value)
        if not valid or not setting.low <= value <= setting.high:
            raise UserError(words.INVALID)

        values[setting.name] = value

    if values:
        wave_sound_entries.set_entry(model, file, index, **values)
    if "wave" in patch:
        _bind_wave(model, file, index, patch["wave"])


def _bind_wave(model: SoundArchive, file: SoundFile, index: int, choice: Any) -> None:
    files = [file, *model.group_copies(file)]
    if any(stored.wave_archive is not file.wave_archive for stored in files):
        raise UserError(words.INVALID)

    entries = [entry_at(stored, index, editing=True) for stored in files]
    if any(len(entry.notes) != 1 for entry in entries):
        raise UserError(words.COMPLEX)

    named = wave_archives_named_by(file)
    waves, wave = destination_wave(model, file, choice)
    replacement = single_note_entry(model, file, waves, wave)
    for stored, entry in zip(files, entries, strict=True):
        if isinstance(entry, rwsd.Wsd):
            model.history.set(entry.notes[0], "wave_index", wave)
        else:
            wave_id = deepcopy(replacement.notes[0].wave_id)
            model.history.set(entry.notes[0], "wave_id", wave_id)
            relayout_wave_ids(model.history, stored.contents)

    wave_archive_lists.follow(model, file, named)


def create_sound(archive: Archive, file: SoundFile, index: Any, request: dict[str, Any]) -> None:
    """Create a named sound using an existing WSD entry within an open edit.

    request supplies the sound's name and player index. An optional group index
    loads the new sound in that group. Hold the session lock for this edit.
    """
    entry_at(file, index)
    name = request.get("name")
    if not isinstance(name, str):
        raise UserError(words.INVALID)

    problem = name_problem(archive, "wave", name)
    if problem:
        raise UserError(problem)

    model = archive.model
    player = request.get("player")
    if not is_int(player) or not 0 <= player < len(model.players):
        raise UserError(words.NO_PLAYER)

    group = request.get("group")
    if group is not None and (not is_int(group) or not 0 <= group < len(model.groups)):
        raise UserError(words.INVALID)

    sound = WaveSound(name=name, file=file, player=model.players[player], index=index)
    model.add(sound)
    loaded = sound
    if capabilities_of(model).sound_sets:
        loaded = new_wave_sound_set(model, sound)
    if group is not None:
        group_loads.load(model, model.groups[group], loaded)
    make_room(model, sound)
