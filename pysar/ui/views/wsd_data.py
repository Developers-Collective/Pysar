from typing import Any

from pysar_core import Family, FileArchive
from pysar_core.formats import FileKind
from pysar_core.formats.nw4r import rwsd
from pysar_core.model import wave_contents, wave_sound_entries
from pysar_core.model.archive import SoundArchive
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.files import SoundFile
from pysar_core.model.items import Group, WaveSound
from pysar_core.sounds.nw import wave_archive_index

from pysar.ui.common import UNREADABLE, UserError, index_of, is_int
from pysar.ui.sessions.sessions import Session
from pysar.ui.views.details_edits import ENTRY
from pysar.ui.wording import views as words
from pysar.ui.wording.errors import user_sentence


def wsd_file(model: SoundArchive, index: Any) -> SoundFile:
    """Return a WSD file and load its external data if needed.

    Raise UserError if the file ID is invalid, the file is no longer a WSD or
    its external data is missing. The caller must hold the session lock.
    """
    if not is_int(index) or not 0 <= index < len(model.files):
        raise UserError(words.GONE)

    file = model.files[index]
    if not isinstance(file, SoundFile) or file.kind is not FileKind.WAVE_SOUND:
        raise UserError(words.GONE)

    if not model.hold_external_data(file):
        raise UserError(words.MISSING)

    return file


def wsd_entries(file: SoundFile, *, editing: bool = False) -> list[Any]:
    """Return the entries stored in a WSD file.

    Pass editing=True to retain the parsed contents on the file. Changes to
    those entries then affect the file rather than a temporary parsed copy.
    """
    if editing:
        contents = file.contents
    else:
        contents = file.peek_contents()

    return wave_contents.wave_sound_entries_in(file, contents)


def entry_at(file: SoundFile, index: Any, *, editing: bool = False) -> Any:
    """Return a WSD entry by index, or raise UserError for an invalid index.

    Pass editing=True when changing the entry so the file retains its parsed
    contents and the changes affect the file.
    """
    entries = wsd_entries(file, editing=editing)
    if not is_int(index) or not 0 <= index < len(entries):
        raise UserError(words.ENTRY_GONE)

    return entries[index]


def entry_users(model: SoundArchive, file: SoundFile, index: int) -> list[dict[str, Any]]:
    """Return sound IDs and names for sounds playing one WSD entry."""
    return [
        {"id": at, "name": sound.name or f"#{at}"}
        for at, sound in enumerate(model.sounds)
        if isinstance(sound, WaveSound) and sound.file is file and sound.index == index
    ]


def file_delete_reason(model: SoundArchive, file: SoundFile) -> str | None:
    """Return a deletion blocker, or None when the file can be deleted.

    Group storage can be removed with the file. Explicit group loads still
    block deletion.
    """
    for user in model.users(file):
        if not isinstance(user, Group) or any(load.item is file for load in user.loads):
            return words.IN_USE

    return None


def entry_wave(model: SoundArchive, file: SoundFile, entry: Any) -> dict[str, int] | None:
    """Return the first note's wave location, like {"archive": 0, "index": 2}.

    Return None when the entry has no notes or its wave archive is absent.
    """
    if not entry.notes:
        return None

    note = entry.notes[0]
    if isinstance(entry, rwsd.Wsd):
        archive = index_of(model.wave_archives, file.wave_archive)
        wave = note.wave_index
    else:
        archive = wave_archive_index(note.wave_id)
        wave = note.wave_id.wave_index

    if archive is None or not 0 <= archive < len(model.wave_archives):
        return None

    return {"archive": archive, "index": wave}


def wsd_listing(session: Session) -> dict[str, Any]:
    """Return WSD file rows and the available editing operations.

    The caller must hold the session lock. An unreadable file stays in the
    list with an error instead of its entry count.
    """
    model = session.archive.model
    supported = model.family in (Family.NW4R, Family.CTR, Family.CAFE)
    files = []
    for index, file in enumerate(model.files):
        if not isinstance(file, SoundFile) or file.kind is not FileKind.WAVE_SOUND:
            continue

        row: dict[str, Any] = {"id": index, "entries": None, "error": None}
        try:
            held = wsd_file(model, index)
            row.update(entries=len(wsd_entries(held)), version=str(held.detected.version))
        except (*UNREADABLE, UserError) as error:
            row["error"] = user_sentence(error)
        files.append(row)

    standalone = isinstance(session.archive, FileArchive)
    extension = ""
    if supported:
        extension = FileKind.WAVE_SOUND.extension(model.family)

    return {
        "editRevision": model.history.revision,
        "supported": supported,
        "editable": supported and not capabilities_of(model).read_only,
        "manageFiles": supported and not standalone and not capabilities_of(model).read_only,
        "extension": extension,
        "files": files,
        "players": [{"id": at, "name": player.name or f"#{at}"} for at, player in enumerate(model.players)],
        "groups": [{"id": at, "name": group.name or f"#{at}"} for at, group in enumerate(model.groups)],
    }


def wsd_detail(model: SoundArchive, file: SoundFile, index: int) -> dict[str, Any]:
    """Return a WSD file's entries, settings and deletion restrictions.

    The caller must hold the session lock. Each entry includes its source
    wave and the sounds that use it. Settings that cannot be read produce an
    error on that entry without hiding the other entries.

    Args:
        index: The file's position in the archive's file table.
    """
    entries = []
    stored = wave_sound_entries.stored_settings(file)

    # Keep the selected file parsed so each settings query reuses its contents.
    for at, entry in enumerate(wsd_entries(file, editing=True)):
        row: dict[str, Any] = {
            "index": at,
            "users": entry_users(model, file, at),
            "wave": entry_wave(model, file, entry),
            "settings": None,
            "canBind": len(entry.notes) == 1,
            "error": None,
        }
        try:
            values = wave_sound_entries.entry_settings(file, at)
            row["settings"] = {setting.page: values[setting.name] for setting in ENTRY}
        except UNREADABLE as error:
            row["error"] = user_sentence(error)
        entries.append(row)

    return {
        "id": index,
        "editRevision": model.history.revision,
        "entries": entries,
        "stored": [setting.page for setting in ENTRY if setting.name in stored],
        "deleteReason": file_delete_reason(model, file),
    }
