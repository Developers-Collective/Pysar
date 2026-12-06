from collections.abc import Callable
from pathlib import Path
from typing import Any

from gui_lib import Window
from pysar_core import Family, FileArchive
from pysar_core.convert.encoding import encode_file
from pysar_core.formats import FileKind
from pysar_core.importing import read_audio_file
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.families import archive_format
from pysar_core.model.files import SoundFile
from pysar_core.model.items import WaveSound
from pysar_core.model.new_files import new_wave_sound_data
from pysar_core.model.wave_sound_edits import wave_version
from pysar_core.sounds import sound_formats

from pysar.ui.common import AUDIO_FILES, UNREADABLE, UserError, expose_rpcs, index_of, is_int, rpc
from pysar.ui.history.edit_history import undo_point
from pysar.ui.sessions.edits import editing
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.views import wsd_edits
from pysar.ui.views.wsd_data import entry_at, file_delete_reason, wsd_detail, wsd_entries, wsd_file, wsd_listing
from pysar.ui.wording import views as words
from pysar.ui.wording.edits import CHANGED, CLOSED, NO_PICKER, READ_ONLY
from pysar.ui.wording.errors import failed


class WaveSoundDataView:
    """Browse and edit WSD files independently of the sounds using them."""

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None]) -> None:
        self._sessions = sessions
        self._on_edit = on_edit

    def expose(self, window: Window) -> None:
        """Register WSD queries and editing calls on a window."""
        expose_rpcs(self, window)

    @rpc("desktop.getWaveSoundData")
    def listing(self, session_id: str) -> dict[str, Any]:
        """Return WSD files and editing support for the current archive."""
        session = self._sessions.get(session_id)
        with session.lock:
            return wsd_listing(session)

    @rpc("desktop.getWaveSoundDataFile")
    def file(self, session_id: str, file_id: Any) -> dict[str, Any]:
        """Return a WSD's entries and the sounds using each entry."""
        session = self._sessions.get(session_id)
        with session.lock:
            try:
                model = session.archive.model
                file = wsd_file(model, file_id)
                detail = wsd_detail(model, file, file_id)
                if isinstance(session.archive, FileArchive):
                    for entry in detail["entries"]:
                        entry["users"] = []
                return detail
            except (*UNREADABLE, UserError) as error:
                return failed(error)

    @rpc("desktop.editWaveSoundData")
    def edit(self, session_id: str, revision: Any, request: Any) -> dict[str, Any]:
        """Apply a WSD edit if the archive still has the supplied revision.

        Return the affected file and entry IDs with the edit result and an
        Undo point. Invalid or stale requests return an error without edits.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            try:
                _check_revision(session, revision)
                if not isinstance(request, dict):
                    raise UserError(words.INVALID)

                with editing(session, "Edit wave sound data") as edited:
                    result = _apply(session, request)
                answer = result
                answer.update(edited.page())
                answer["undo"] = undo_point(session.archive.history)
            except (*UNREADABLE, UserError) as error:
                return failed(error)

        if edited.changed:
            self._on_edit()
        return answer

    @rpc("desktop.importWaveSoundDataAudio", pass_window=True)
    def import_audio(
        self,
        session_id: str,
        revision: Any,
        file_id: Any,
        archive_id: Any = None,
        *,
        window: Window | None = None,
    ) -> dict[str, Any]:
        """Choose an audio file and import it as a new WSD entry.

        Encoding runs outside the session lock. Check the revision again
        before storing the audio so a concurrent edit cannot change its
        destination. Cancelling the picker returns {"changed": False}.

        Args:
            archive_id: Destination wave archive index. None creates a wave
                archive. Wii files always use their companion. A standalone
                WSD file uses its companion or creates one if needed.
        """
        if window is None:
            return {"error": NO_PICKER}

        session = self._sessions.get(session_id)
        try:
            with session.lock:
                _check_revision(session, revision)
                model = session.archive.model
                file = wsd_file(model, file_id)
                target = model.target
                if isinstance(session.archive, FileArchive):
                    archive_id = 0 if model.wave_archives else None
                waves = None
                if model.family is Family.NW4R:
                    waves = file.wave_archive
                if model.family is not Family.NW4R and archive_id is not None:
                    if not is_int(archive_id) or not 0 <= archive_id < len(model.wave_archives):
                        raise UserError(words.NO_WAVE)

                    waves = model.wave_archives[archive_id]
                version = None
                if waves is not None:
                    version = wave_version(model, waves)

            chosen = window.open_dialog([AUDIO_FILES], directory=session.path.parent)
            if not chosen:
                return {"changed": False}

            source = Path(chosen[0]).read_bytes()
            audio = read_audio_file(source).audio
            data = encode_file(audio, FileKind.WAVE, target, version=version)
            with session.lock:
                _check_revision(session, revision)
                file = wsd_file(model, file_id)
                with editing(session, "Import wave sound data audio") as edited:
                    if isinstance(session.archive, FileArchive):
                        archive_id = prepare_companion(session, file)
                    entry = wsd_edits.add_audio_entry(model, file, data, archive_id)
                    add_preview_sound(session, file, entry)
                answer = edited.page()
                answer["file"] = file_id
                answer["entry"] = entry
                answer["message"] = words.ADDED_ENTRY
                answer["undo"] = undo_point(session.archive.history)
        except (*UNREADABLE, UserError) as error:
            return failed(error)

        if edited.changed:
            self._on_edit()
        return answer


def _check_revision(session: Session, revision: Any) -> None:
    if session.closed:
        raise UserError(CLOSED)

    if not is_int(revision) or session.archive.model.history.revision != revision:
        raise UserError(CHANGED)

    if capabilities_of(session.archive.model).read_only:
        raise UserError(READ_ONLY)

    if session.archive.family not in (Family.NW4R, Family.CTR, Family.CAFE):
        raise UserError(words.UNSUPPORTED)


def _apply(session: Session, request: dict[str, Any]) -> dict[str, Any]:
    model = session.archive.model
    action = request.get("action")
    if action in ("create", "delete", "sound") and isinstance(session.archive, FileArchive):
        raise UserError(words.STANDALONE)

    if action == "create":
        file = new_wave_sound_data(model)
        return {"file": index_of(model.files, file), "entry": None, "message": words.ADDED_FILE}

    file_id = request.get("file")
    file = wsd_file(model, file_id)
    entry = request.get("entry")
    if action == "delete":
        reason = file_delete_reason(model, file)
        if reason:
            raise UserError(reason)

        companion = file.wave_archive
        model.remove(file)
        if companion is not None and not model.users(companion):
            model.remove(companion)
        return {"file": None, "entry": None, "message": words.DELETED_FILE}

    if action == "add":
        entry = wsd_edits.add_entry(model, file, request.get("wave"))
        message = words.ADDED_ENTRY
    elif action == "duplicate":
        entry = wsd_edits.duplicate_entry(model, file, entry)
        message = words.DUPLICATED_ENTRY
    elif action == "remove":
        remove_preview_sound(session, file, entry)
        wsd_edits.delete_entry(model, file, entry)
        entry = None
        message = words.DELETED_ENTRY
    elif action == "update":
        wsd_edits.change_entry(model, file, entry, request.get("patch"))
        message = words.EDITED_ENTRY
    elif action == "sound":
        wsd_edits.create_sound(session.archive, file, entry, request)
        message = words.CREATED_SOUND
    else:
        raise UserError(words.INVALID)

    if action in ("add", "duplicate"):
        add_preview_sound(session, file, entry)

    return {"file": file_id, "entry": entry, "message": message}


def remove_preview_sound(session: Session, file: SoundFile, index: int) -> None:
    """Remove a standalone WSD entry's synthetic sound within an open edit."""
    if not isinstance(session.archive, FileArchive):
        return

    entry_at(file, index)
    model = session.archive.model
    for sound in list(model.sounds):
        if isinstance(sound, WaveSound) and sound.file is file and sound.index == index:
            model.remove(sound)


def add_preview_sound(session: Session, file: SoundFile, index: int) -> None:
    """Add a sound that plays a standalone WSD entry through the player.

    The caller must have an edit open. Do nothing for an archive session,
    where sounds are created separately from their WSD entries.
    """
    if not isinstance(session.archive, FileArchive):
        return

    model = session.archive.model
    names = {sound.name for sound in model.sounds}
    number = index
    while f"WSD_{number}" in names:
        number += 1

    sound = WaveSound(name=f"WSD_{number}", file=file, player=model.players[0])
    sound.index = index
    model.add(sound)


def prepare_companion(session: Session, file: SoundFile) -> int | None:
    """Prepare a standalone WSD's companion for imported audio in an edit.

    Empty Wii files get the wave storage their format requires. Raise UserError
    if a Wii WSD has entries but no companion wave archive. Its existing waves
    must be located before importing more audio. The caller must hold the
    session lock and have an edit open.

    Returns:
        The destination wave archive index, or None when the audio import
        must create a wave archive.
    """
    archive = session.archive
    model = archive.model
    if model.family is Family.NW4R and file.wave_archive is None:
        if wsd_entries(file):
            raise UserError(words.COMPANION_MISSING)

        formats = sound_formats(model.family, model.platform)
        target = model.target.with_version(FileKind.WAVE_SOUND, file.detected.version)
        _, waves = formats.empty_wave_sound_data(target)
        store = archive_format(model.family, model.platform).replace_with_waves
        store(model, file, file.data, waves)

    if isinstance(archive, FileArchive) and archive.companion is None:
        companion = session.path.with_suffix(FileKind.WAVE_ARCHIVE.extension(model.family))
        model.history.set(archive, "companion", companion)

    return 0 if model.wave_archives else None
