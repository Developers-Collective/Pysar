from collections.abc import Callable
from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, FileType, Window
from pysar_core import Family
from pysar_core.formats import FileKind
from pysar_core.handles import Archive, Sound
from pysar_core.model.stream_edits import STREAM_FOLDER

from pysar.ui.common import UNREADABLE, expose_rpcs, index_of, rpc, sound_name
from pysar.ui.sessions.edits import Refused, editing
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.sounds.loop_edits import chosen_loop, looped
from pysar.ui.sounds.new_sound_checks import (
    KINDS,
    check_kind,
    fits,
    kind_reasons,
    name_problem,
    sound_extensions,
    sound_problem,
    stored_note,
    stored_problem,
    suggested_name,
)
from pysar.ui.sounds.new_sound_files import Source, fitting, picker_type, read_source, source_problem
from pysar.ui.sounds.new_sound_forms import (
    banks_of,
    chosen_format,
    copies,
    encoding_choices,
    first_player,
    formats_of,
    game_stream_codec,
    name_prefix,
    next_id,
    own_choices,
    own_setup,
    pick_template,
    stored_folder,
    template_of,
)
from pysar.ui.wording.edits import BUSY, CHANGED_SINCE, CLOSED, NO_PICKER
from pysar.ui.wording.errors import failed

__all__ = ["SOUND_TYPES", "Creating", "fits", "kind_reasons", "sound_extensions", "suggested_name"]

SOUND_TYPES = {"stream": "STRM", "wave": "WAVE", "sequence": "SEQ"}


class Creating:
    """Validate source files and add sounds through the New sound sheet.

    Single additions and batches are recorded as one undoable archive edit.
    The page receives format choices and validation results before adding.

    Args:
        sessions: The open archives.
        on_edit: Called after an edit so the tabs and lists refresh.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None]) -> None:
        self._sessions = sessions
        self._on_edit = on_edit

        # Cache the game's music encoding per session to avoid rereading files.
        self._usual: dict[str, str | None] = {}

    def expose(self, window: Window) -> None:
        """Let a window's page call the New sound sheet's host side."""
        expose_rpcs(self, window)

    def close_session(self, session_id: str) -> None:
        """Remove the cached stream encoding for a closed archive."""
        self._usual.pop(session_id, None)

    @rpc("desktop.getNewSoundKinds")
    def kinds(self, session_id: str) -> dict[str, Any]:
        """Return supported sound kinds, file extensions and the next sound ID.

        Each unavailable sound kind includes the reason it cannot be added.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            reasons = kind_reasons(archive)
            answer = {
                "kinds": [{"kind": kind, "reason": reasons[kind]} for kind in KINDS],
                "extensions": sound_extensions(archive),
            }
            answer.update(next_id(archive))
            return answer

    @rpc("desktop.getNewSoundForm")
    def form(self, session_id: str, kind: str, like: Any = None, selected: Any = None) -> dict[str, Any]:
        """Build the creation form for the requested sound kind.

        Include template sounds, available encodings and stream destinations.

        Args:
            like: The preferred template sound's ID. Pass None to choose a
                template from the selection or the archive's sounds.
            selected: The selected sound's ID. Used when like is unavailable
                and the selected sound has the requested kind.
        """
        check_kind(kind)
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            reason = kind_reasons(archive)[kind]
            if reason is not None:
                return {"error": reason}

            sounds = []
            for sound_id, sound in enumerate(archive.sounds):
                if isinstance(sound, KINDS[kind]):
                    sounds.append((sound_id, sound))

            chosen, why = pick_template(archive, kind, sounds, like, selected)
            platform = archive.platform
            stored = None
            if kind == "stream":
                stored = stored_folder(archive)
            formats = ()
            if kind != "sequence":
                formats = formats_of(archive, kind)

            usual_wanted = kind == "stream" and len(formats) > 1
            answer: dict[str, Any] = {
                "likes": [{"soundId": sound_id, "name": sound_name(sound_id, sound)} for sound_id, sound in sounds],
                "like": chosen,
                "likeWhy": why,
                "copies": copies(archive, kind),
                "stored": stored,
                "prefix": name_prefix(archive, kind),
            }
            answer.update(own_choices(archive, kind))
            answer.update(next_id(archive))

        usual = None
        if usual_wanted:
            usual = self._usual_encoding(session)
        answer.update(encoding_choices(formats, platform, kind, usual))
        return answer

    @rpc("desktop.readNewSoundFile", pass_window=True)
    def read_file(
        self, session_id: str, kind: str, path: Any = None, window: Window | None = None
    ) -> dict[str, Any] | None:
        """Read a source file and return its metadata and validation result.

        Open a file picker when path is omitted. Read potentially large audio
        files without holding the session lock.

        Returns:
            NewSoundFile, or None if the user cancelled the picker. Its error
            says why the file can't be added.
        """
        check_kind(kind)
        session = self._sessions.get(session_id)
        if path is None:
            if window is None:
                return {"error": NO_PICKER}

            with session.lock:
                own = picker_type(session.archive, kind)
            folder = session.path if session.path.is_dir() else session.path.parent
            chosen = window.open_dialog([own, ALL_FILES], directory=folder)
            if not chosen:
                return None

            path = str(chosen[0])
        if not isinstance(path, str):
            raise TypeError(f"path must be a string, got {path!r}")

        file = Path(path)
        answer: dict[str, Any] = {"path": path, "fileName": file.name, "suggestedName": suggested_name(file.stem)}
        with session.lock:
            reason = kind_reasons(session.archive)[kind]
        if reason is not None:
            answer["error"] = reason
            return answer

        try:
            source = read_source(kind, file)
        except Refused as error:
            answer.update(failed(error))
            return answer

        with session.lock:
            source = fitting(session.archive, source)
            problem = source_problem(session.archive, kind, source)
        answer.update(error=problem, encoded=source.form == "audio")
        answer.update(source.facts)
        return answer

    @rpc("desktop.checkNewSound")
    def check(self, session_id: str, kind: str, name: Any, stored: Any = None) -> dict[str, Any]:
        """Check a name and a stream's stored path as they're typed.

        stored is relative to the archive's folder, like "strm/song.brstm".
        Omit it for sounds without an external stream file.

        Returns:
            {name: problem or None, stored: problem or None,
            storedNote: a warning or None}.
        """
        check_kind(kind)
        session = self._sessions.get(session_id)
        if not isinstance(name, str):
            name = ""
        with session.lock:
            archive = session.archive
            problem = name_problem(archive, kind, name)
            if kind != "stream" or archive.family is Family.NITRO or not isinstance(stored, str):
                return {"name": problem, "stored": None, "storedNote": None}

            return {
                "name": problem,
                "stored": stored_problem(archive, stored),
                "storedNote": stored_note(archive, stored),
            }

    @rpc("desktop.checkNewSounds")
    def check_many(self, session_id: str, sounds: Any) -> list[str | None]:
        """Check a batch's names and stream paths against the archive.

        The page checks for repeated names within the batch.

        Args:
            sounds: {kind, name, stored} for each sound. stored is relative
                to the archive's folder, or None for an embedded file.

        Returns:
            One error message per sound, or None when its values are valid.
        """
        if not isinstance(sounds, list) or not all(isinstance(sound, dict) for sound in sounds):
            raise TypeError(f"sounds must be a list of {{kind, name, stored}}, got {sounds!r}")

        for sound in sounds:
            check_kind(sound.get("kind"))
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            problems = []
            for sound in sounds:
                problem = sound_problem(archive, sound["kind"], sound.get("name"), sound.get("stored"))
                problems.append(problem)

            return problems

    @rpc("desktop.chooseNewStreamPath", pass_window=True)
    def choose_path(self, session_id: str, stored: Any, window: Window | None = None) -> dict[str, Any] | None:
        """Ask where a new stream file goes, inside the archive's folder.

        stored is the suggested path relative to the archive's folder.

        Returns:
            {path} relative to the archive's folder, {error}, or None if
            the user cancelled.
        """
        if not isinstance(stored, str):
            raise TypeError(f"stored path must be a string, got {stored!r}")

        if window is None:
            return {"error": NO_PICKER}

        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            directory = archive.model.directory
            extension = FileKind.STREAM.extension(archive.family)
            own = FileType(f"{archive.platform.value} stream", (extension[1:],))
        if directory is None:
            return {"error": "This archive has no folder to put stream files in."}

        folder, _, file_name = stored.rpartition("/")
        start = directory
        if folder:
            candidate = directory.joinpath(*folder.split("/"))
            if candidate.is_dir():
                start = candidate
        chosen = window.save_dialog([own], name=file_name, directory=start)
        if chosen is None:
            return None

        if chosen.suffix.lower() != extension:
            chosen = chosen.with_name(f"{chosen.name}{extension}")
        try:
            relative = chosen.resolve().relative_to(directory.resolve())
        except ValueError:
            return {"error": f"{chosen.parent} isn't inside the archive's folder {directory.name}."}

        return {"path": relative.as_posix()}

    @rpc("desktop.addNewSound")
    def add(self, session_id: str, request: Any) -> dict[str, Any]:
        """Add a sound from a NewSoundRequest as one undoable edit.

        Returns:
            NewSoundResult: the new sound's ID, name and type with the
            edit's revision, or {error}.
        """
        kind, path, name = _request_fields(request)
        session = self._sessions.get(session_id)
        try:
            source = read_source(kind, Path(path))
            with session.lock, editing(session, f"Add {name}") as edited:
                added = _add(session.archive, kind, name, source, request)
        except Refused as error:
            return failed(error)
        except UNREADABLE as error:
            return failed(error, f"Couldn't add {name}")

        if edited.changed:
            self._on_edit()
        added.update(edited.page())
        return added

    @rpc("desktop.addNewSounds", pass_window=True)
    def add_many(
        self, session_id: str, requests: Any, token: Any = None, window: Window | None = None
    ) -> dict[str, Any]:
        """Add sounds from several NewSoundRequests as one undoable edit.

        The files are read and encoded one after the other with the session
        lock held.

        Args:
            token: Sent back with each desktop.newSoundProgress event. The
                event says how many sounds are added so far.
            window: The window that gets the progress events.

        Returns:
            The new sounds and the edit's fields, like
            {sounds: [{soundId, name, soundType}], editRevision, ...}. A file
            that stops the batch returns {error, path} instead. Then nothing
            is added.
        """
        if not isinstance(requests, list) or not requests:
            raise TypeError(f"requests must be a list of NewSoundRequests, got {requests!r}")

        fields = [_request_fields(request) for request in requests]
        session = self._sessions.get(session_id)
        total = len(requests)

        def progress(done: int) -> None:
            if window is not None and token is not None:
                window.content.emit("desktop.newSoundProgress", {"token": token, "done": done, "total": total})

        if total == 1:
            description = f"Add {fields[0][2]}"
        else:
            description = f"Add {total} sounds"
        added: list[dict[str, Any]] = []
        path = fields[0][1]
        try:
            with session.lock, editing(session, description) as edited:
                for request, (kind, path, name) in zip(requests, fields):
                    progress(len(added))
                    source = read_source(kind, Path(path))
                    sound = _add(session.archive, kind, name, source, request)
                    added.append(sound)
        except Refused as error:
            answer = failed(error)
            answer["path"] = path
            return answer
        except UNREADABLE as error:
            answer = failed(error, f"Couldn't add {Path(path).name}")
            answer["path"] = path
            return answer

        progress(total)
        if edited.changed:
            self._on_edit()
        answer = {"sounds": added}
        answer.update(edited.page())
        return answer

    @rpc("desktop.openDroppedFiles", pass_window=True)
    def open_dropped(self, paths: Any, window: Window | None = None) -> None:
        """Forward files rejected by a sheet to the window's archive opener.

        The files_dropped event applies the same opening behavior as a drop
        outside any specific target.
        """
        if not isinstance(paths, list) or not all(isinstance(path, str) for path in paths):
            raise TypeError(f"paths must be a list of strings, got {paths!r}")

        if window is not None and paths:
            window.files_dropped.emit(window, [Path(path) for path in paths])

    @rpc("desktop.undoNewSound")
    def undo(self, session_id: str, revision: Any) -> dict[str, Any]:
        """Undo a sound addition if its revision is still the latest edit.

        Args:
            revision: The editRevision returned by add() or add_many().
        """
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return {"error": CLOSED}

        with session.lock:
            archive = session.archive
            history = archive.history
            if history.revision != revision or not history.can_undo:
                return {"error": CHANGED_SINCE}

            if history.editing:
                return {"error": BUSY}

            archive.undo()
        self._on_edit()
        return {"undone": True}

    def _usual_encoding(self, session: Session) -> str | None:
        """Return the encoding label of the game's music, like DSP-ADPCM.

        Returns:
            The first readable game stream's label, or None if that encoding
            cannot be identified or no game stream can be read.
        """
        if session.id in self._usual:
            return self._usual[session.id]

        with session.lock:
            usual = game_stream_codec(session.archive)
        if not session.closed:
            self._usual[session.id] = usual
        return usual


def _add(archive: Archive, kind: str, name: str, source: Source, request: dict[str, Any]) -> dict[str, Any]:
    """Add one sound inside an edit. Call with the session lock held.

    Returns:
        The new sound's soundId, name and soundType.

    Raises:
        Refused: With the reason the sound can't be added.
    """
    source = fitting(archive, source)
    problem = kind_reasons(archive)[kind] or name_problem(archive, kind, name) or source_problem(archive, kind, source)
    if problem is not None:
        raise Refused(problem)

    template = template_of(archive, kind, request.get("like"))
    sample_format = chosen_format(archive, kind, request.get("encoding"))

    own_bank = None
    settings = None
    if template is None:
        own_player, own_bank = own_setup(archive, request.get("setup"))
        player = own_player or first_player(archive)
    else:
        player = template.player
        settings = {"volume": template.volume}
    sounds = archive.sounds

    audio = None
    if source.form == "audio":
        loop = chosen_loop(source.value, request.get("loop"))
        audio = looped(source.value, loop)

    if kind == "stream":
        stored = _stream_path(archive, name, source, request.get("stored"))
        if source.form == "stream":
            added: Sound[Any] = sounds.add_stream(name, file=stored, player=player, settings=settings)
        else:
            added = sounds.add_stream(
                name, audio, player=player, path=stored, sample_format=sample_format, settings=settings
            )
    elif kind == "wave":
        groups = ()
        if template is not None:
            groups = template.groups
        wave = source.value if audio is None else audio
        added = sounds.add_wave(
            name,
            wave,
            player=player,
            groups=groups,
            sample_format=sample_format,
            settings=settings,
        )
    else:
        banks = banks_of(archive, template, own_bank)
        given = {"midi": "midi", "mml": "mml", "sequence": "file"}[source.form]
        added = sounds.add_sequence(name, player=player, banks=banks, settings=settings, **{given: source.value})
        if template is not None and added.file is not None:
            for group in template.groups:
                group.add_file(added.file)
    sound_id = index_of(archive.model.sounds, added.item)
    assert sound_id is not None
    return {"soundId": sound_id, "name": sound_name(sound_id, added), "soundType": SOUND_TYPES[kind]}


def _stream_path(archive: Archive, name: str, source: Source, stored: Any) -> str | None:
    """Validate the stored path and register a native source file for adding.

    Return None for decoded audio without an external path. Call with the
    session lock held inside an archive edit.
    """
    if archive.family is Family.NITRO:
        stored = None
    if stored is not None:
        if not isinstance(stored, str):
            raise TypeError(f"stored path must be a string, got {stored!r}")

        problem = stored_problem(archive, stored)
        if problem is not None:
            raise Refused(problem)

    if source.form != "stream":
        return stored

    extension = FileKind.STREAM.extension(archive.family)
    if not stored:
        if archive.family is Family.NITRO:
            stored = source.file.name
        else:
            stored = f"{STREAM_FOLDER}/{name}{extension}"

    # Native streams must be registered where the archive expects them before
    # adding the sound. DS streams are copied inside the archive instead.
    archive.pick(stored, source.file)
    return stored


def _request_fields(request: Any) -> tuple[str, str, str]:
    """Return the kind, path and name of a NewSoundRequest."""
    if not isinstance(request, dict):
        raise TypeError(f"request must be a NewSoundRequest, got {request!r}")

    kind, path, name = request.get("kind"), request.get("path"), request.get("name")
    check_kind(kind)
    if not isinstance(path, str) or not isinstance(name, str):
        raise TypeError(f"request needs a path and a name, got {request!r}")

    return kind, path, name
