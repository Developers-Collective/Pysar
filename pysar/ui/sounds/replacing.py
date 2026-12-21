from collections.abc import Callable
from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, Window
from pysar_core import Family, SequenceSound, StreamSound, WaveSound
from pysar_core.convert.encoding import SampleFormat
from pysar_core.formats import bwav
from pysar_core.game_audio.alto import editing as alto_editing
from pysar_core.importing import read_audio_file
from pysar_core.model import stream_regions as region_edits
from pysar_core.model.families import sound_system
from pysar_core.model.sequence_files import mml_sequence, replace_sequence
from pysar_core.model.stream_edits import give_stream_file, replace_opus_audio, replace_stream_data, stream_file_data
from pysar_core.model.stream_regions import KeptRegions
from pysar_core.opening import opened
from pysar_core.playback.sources import stream_of
from pysar_core.rendering import Renderer, StreamRenderer
from pysar_core.rendering.systems import SoundSystem
from pysar_core.sounds import alto
from pysar_core.sounds.timing import Duration

from pysar.ui.common import DECODED_EXTENSIONS, UNREADABLE, expose_rpcs, is_int, rpc, sound_name
from pysar.ui.playback.previews import Previews
from pysar.ui.sessions.edits import Refused, editing
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.sounds.loop_edits import chosen_loop, looped
from pysar.ui.sounds.replace_files import Replacement, file_types, read_ahead, read_replacement
from pysar.ui.sounds.replace_plans import (
    KINDS,
    OPUS_ENCODING,
    build_plan,
    plays_opus,
    shared_file,
)
from pysar.ui.sounds.source_files import source_extension
from pysar.ui.wording.edits import CHANGED, CHANGED_SINCE, CHANGED_WHILE_ENCODING, NO_PICKER
from pysar.ui.wording.errors import failed
from pysar.ui.wording.words import labelled


class Replacing:
    """Plan, preview and apply audio or sequence replacements.

    A plan describes the source file and its effect on shared archive data.
    Applying the plan validates its revision and records one undoable edit.

    Args:
        sessions: The open archives.
        on_edit: Called after an edit so the tabs and lists refresh.
        previews: Plays the new audio before it's applied. Without it the
            plan has no audition.
    """

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None], previews: Previews | None = None) -> None:
        self._sessions = sessions
        self._on_edit = on_edit
        self._previews = previews

    def expose(self, window: Window) -> None:
        """Let a window's page call the replace sheet's host side."""
        expose_rpcs(self, window)

    def close_session(self, session_id: str) -> None:
        """Accept a session-close notification without retaining archive state.

        Replacement plans carry their own data and require no service cleanup.
        """

    @rpc("desktop.planReplace", pass_window=True)
    def plan(
        self, session_id: str, sound_id: int, path: str | None = None, window: Window | None = None
    ) -> dict[str, Any] | None:
        """Return the changes and choices required to replace a sound's file.

        Without path the user picks the file. The result is None if they
        cancel.
        """
        session = self._sessions.get(session_id)
        if path is None:
            if window is None:
                raise Refused(NO_PICKER)

            with session.lock:
                types = file_types(session.sound(sound_id))
            folder = session.path if session.path.is_dir() else session.path.parent
            chosen = window.open_dialog([*types, ALL_FILES], directory=folder)
            if not chosen:
                return None

            path = str(chosen[0])
        source = Path(path)
        wav = read_ahead(source)
        with session.lock:
            plan = build_plan(session, sound_id, source, wav)
            model = session.archive.model
            family, system = model.family, sound_system(model)
        plan["audition"] = self._audition(session, plan, family, system)
        return plan

    def _audition(self, session: Session, plan: dict[str, Any], family: Family, system: SoundSystem) -> str | None:
        """Register the new audio with Previews for the page to play.

        Returns:
            A playback token, or None when the replacement cannot be previewed.
        """
        facts = plan["replacement"]
        if self._previews is None or plan["blocked"] or plan["kind"] not in ("strm", "wave") or not facts:
            return None

        seconds, loop = facts["seconds"], facts["loop"]
        if seconds is None:
            return None

        if loop:
            duration = Duration(loop["end"], (loop["start"], loop["end"]))
        else:
            duration = Duration(seconds)

        renderer = _audition_renderer(Path(plan["path"]), family, system)
        return self._previews.register_event(session.id, renderer, duration)

    @rpc("desktop.auditionReplace")
    def audition(self, session_id: str, path: str, loop: Any = None) -> dict[str, Any]:
        """Register a decoded audio file to play with the loop set in the sheet.

        A new token replaces the plan's preview when loop settings change.

        Args:
            loop: False for no loop, or {"start": ..., "end": ...} in samples.
                None keeps the file's own loop.

        Returns:
            {"token": playback token}, or {"error": message}.
        """
        session = self._sessions.get(session_id)
        if self._previews is None:
            return {"error": "Nothing can play here."}

        source = Path(path)
        try:
            data = source.read_bytes()
            audio = read_audio_file(data).audio
            chosen = chosen_loop(audio, loop)
        except (Refused, *UNREADABLE) as error:
            return failed(error)

        rate, count = audio.sample_rate, audio.sample_count
        if chosen is True:
            points = audio.loop
        else:
            points = chosen or None
        if points:
            seconds = points[0] / rate, points[1] / rate
            duration = Duration(seconds[1], seconds)
        else:
            seconds = None
            duration = Duration(count / rate)

        with session.lock:
            system = sound_system(session.archive.model)

        # The file is read again when it plays, so a token keeps no audio.
        def renderer() -> Renderer:
            data = source.read_bytes()
            audio = read_audio_file(data).audio
            stream = stream_of(looped(audio, chosen))
            return StreamRenderer(stream, tracks=(1 << len(stream.tracks)) - 1, system=system)

        # A loop set in the sheet is there to be heard, also with Loop off.
        token = self._previews.register_event(session.id, renderer, duration, loops=seconds is not None)
        return {"token": token}

    @rpc("desktop.applyReplace")
    def apply(
        self, session_id: str, sound_id: int, path: str, choices: Any = None, revision: Any = None
    ) -> dict[str, Any]:
        """Replace the sound as one undoable edit.

        Args:
            choices: The sheet's choices, keyed by their field names. Set
                only to True to give a shared stream its own file. Pass an
                encoding value from the plan or None to let the host choose.
                Set loop to False for no loop or a dict such as
                {"start": 0, "end": 32000} in samples. Omitting loop keeps
                the source audio's loop. Set regions to one of the plan's
                region choices, or None for the default.
            revision: The plan's integer revision. When supplied, refuse the
                replacement if the archive has changed since that revision.

        Returns:
            replaced, editRevision, dirty and ownPath, or {"error": ...}.
            ownPath names a new separate stream file. It is "" for a DS
            stream stored inside the archive or None if no file was split.
        """
        chosen = choices if isinstance(choices, dict) else {}
        session = self._sessions.get(session_id)
        source = Path(path)
        try:
            wav = read_ahead(source)
            with session.lock:
                if is_int(revision) and session.archive.history.revision != revision:
                    return {"error": CHANGED}

                sound = session.sound(sound_id)
                if type(sound) not in KINDS:
                    return {"error": f"{labelled(sound_id, sound)} plays no file of its own."}

                replacement = read_replacement(session, sound, source, wav)
                if replacement.blocked:
                    return {"error": replacement.blocked}

                start = session.archive.history.revision
                prepared = _prepare(session, sound, replacement, chosen)
            encoded = None
            if prepared.encode is not None:
                encoded = prepared.encode()

            with session.lock:
                if session.archive.history.revision != start:
                    return {"error": CHANGED_WHILE_ENCODING}

                verb = "notes" if isinstance(sound, SequenceSound) else "audio"
                with editing(session, f"Replace the {verb} of {sound_name(sound_id, sound)}") as edited:
                    prepared.edit(encoded)
                file = sound.item.file
                own = None
                if prepared.own and file is not None:
                    own = file.external_path or ""
        except UNREADABLE as error:
            return failed(error)

        if edited.changed:
            self._on_edit()

        return {"replaced": edited.changed, "editRevision": edited.revision, "dirty": edited.dirty, "ownPath": own}

    @rpc("desktop.undoReplace")
    def undo(self, session_id: str, revision: Any) -> dict[str, Any]:
        """Undo a replacement if revision is still the archive's latest edit.

        Returns:
            undone and editRevision, or {"error": ...}.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            history = archive.history
            if not is_int(revision) or history.revision != revision or not history.can_undo:
                return {"error": CHANGED_SINCE}

            archive.undo()
            undone = history.revision
        self._on_edit()
        return {"undone": True, "editRevision": undone}


class _Prepared:
    """An encoding operation and the archive edit that consumes its result.

    The optional encode callback runs without the session lock. The edit
    callback runs inside an archive edit and receives the encoded result.
    The own flag indicates that a stream receives a separate file.
    """

    def __init__(self, edit: Callable[[Any], None], encode: Callable[[], Any] | None = None, own: bool = False) -> None:
        self.edit = edit
        self.encode = encode
        self.own = own


def _kept_choice(value: Any) -> KeptRegions:
    """Return the region preservation mode selected in the sheet.

    None selects automatic preservation.
    """
    if value is None:
        return KeptRegions.AUTO

    try:
        return KeptRegions(value)
    except ValueError:
        raise Refused(f"That isn't a regions choice: {value!r}.") from None


def _prepare(session: Session, sound: Any, replacement: Replacement, chosen: dict[str, Any]) -> _Prepared:
    """Prepare encoding and editing callbacks for the sheet's choices.

    Call with the session lock held. Neither callback runs during this call.

    Raises:
        Refused: If a requested encoding, loop or region setting is invalid.
    """
    model = session.archive.model
    item = sound.item
    if isinstance(sound, SequenceSound):
        return _Prepared(lambda _: _replace_notes(session, sound, replacement))

    if replacement.native and model.family is not Family.ALTO:
        data = replacement.data
        assert data is not None
        if isinstance(sound, WaveSound):
            return _Prepared(lambda _: sound.use_file(data))

        own = _own(session, sound, chosen)
        return _Prepared(lambda _: replace_stream_data(model, item, data, own=own), own=own)

    audio = replacement.audio
    assert audio is not None
    loop = chosen_loop(audio, chosen.get("loop"))
    encoding = chosen.get("encoding")
    if model.family is Family.ALTO:
        like = alto_editing.recording_data(model, item)
        codec = None
        if isinstance(encoding, str) and encoding.isdigit():
            codec = int(encoding)
        if codec is not None and codec not in alto_editing.codecs_of(model):
            raise Refused("The game doesn't use that encoding.")

        return _Prepared(
            lambda recording: alto_editing.replace_recording(model, item, recording),
            lambda: alto_editing.encode_recording(like, audio, loop=loop, codec=codec),
        )
    sample_format = _sample_format(sound, encoding)
    if isinstance(sound, WaveSound):
        return _Prepared(lambda _: sound.replace_audio(audio, loop=loop, sample_format=sample_format))

    own = _own(session, sound, chosen)
    new = looped(audio, loop)
    if plays_opus(sound) and sample_format is None:
        return _Prepared(lambda _: replace_opus_audio(model, item, new))

    if plays_opus(sound):
        # Another encoding gives the sound a stream file of its own.
        return _Prepared(
            lambda data: give_stream_file(model, item, data),
            lambda: stream_file_data(model, new, sample_format),
            own=True,
        )
    kept = _kept_choice(chosen.get("regions"))
    old = region_edits.regions_file(model, item)
    version = None
    if old is not None:
        version = region_edits.kept_version(old)

    def encode() -> bytes:
        data = stream_file_data(model, new, sample_format, version=version)
        if old is None:
            return data

        return region_edits.kept_regions(old, data, kept)[0]

    return _Prepared(lambda data: replace_stream_data(model, item, data, own=own), encode, own=own)


def _own(session: Session, sound: StreamSound, chosen: dict[str, Any]) -> bool:
    if chosen.get("only") is not True:
        return False

    shared = shared_file(session, sound)
    if shared is None:
        return False

    if not shared["canSplit"]:
        raise Refused("This game can't give a stream sound a file of its own.")

    return True


def _sample_format(sound: Any, encoding: Any) -> SampleFormat | None:
    if encoding is None or (encoding == OPUS_ENCODING and plays_opus(sound)):
        return None

    wave = isinstance(sound, WaveSound)
    sound_type = WaveSound if wave else StreamSound
    formats = sound.archive.sample_formats(sound_type)
    offered = {each.value: each for each in formats}
    if encoding not in offered:
        kinds = "waves" if wave else "streams"
        raise Refused(f"{sound.archive.platform.value} {kinds} can't be encoded as {encoding}.")

    return offered[encoding]


def _replace_notes(session: Session, sound: SequenceSound, replacement: Replacement) -> None:
    data = replacement.data
    assert data is not None
    if replacement.format == "MIDI":
        sound.import_midi(data)
    elif replacement.format == "MML":
        model = session.archive.model
        sequence = mml_sequence(model, data.decode())
        replace_sequence(model, sound.item, sequence)
    else:
        sound.use_file(data)


def _audition_renderer(path: Path, family: Family, system: SoundSystem) -> Callable[[], Renderer]:
    # Defer reading the file until playback, using the archive's sound system.
    def renderer() -> Renderer:
        if source_extension(path) in DECODED_EXTENSIONS:
            # The file's own loop may end before the file does.
            data = path.read_bytes()
            audio = read_audio_file(data).audio
            stream = stream_of(looped(audio, True))
        elif family is Family.ALTO:
            data = path.read_bytes()
            recording = bwav.read(data)
            stream = alto.stream_of(recording)
        else:
            stream = stream_of(opened(path))
        return StreamRenderer(stream, tracks=(1 << len(stream.tracks)) - 1, system=system)

    return renderer
