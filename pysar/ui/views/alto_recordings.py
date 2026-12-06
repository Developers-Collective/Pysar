from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, FileType, Window
from pysar_core import PysarCoreError, StreamSound
from pysar_core.codec.audio import Audio
from pysar_core.convert.encoding import Loop
from pysar_core.formats import amta, bwav
from pysar_core.game_audio.alto import editing, voice_tables
from pysar_core.game_audio.alto.resources import Collection, layout_of
from pysar_core.importing import AUDIO_EXTENSIONS, read_audio_file
from pysar_core.sounds import alto

from pysar.ui.common import UserError, is_int
from pysar.ui.sessions.sessions import Session
from pysar.ui.views.view_edits import Refused
from pysar.ui.views.view_edits import editing as archive_edit
from pysar.ui.wording.edits import CHANGED, CHANGED_WHILE_ENCODING
from pysar.ui.wording.errors import details, failed, refused

# The audio files Pysar imports, plus BWAV recordings of other games.
AUDIO_FILES = FileType("Audio files", (*(extension[1:] for extension in AUDIO_EXTENSIONS), "bwav"))
UNREADABLE = (PysarCoreError, OSError, ValueError)


def recording_info(sound: StreamSound) -> dict[str, Any] | None:
    """Return the sound's recording metadata and available edits.

    Return None outside an Alto collection or when the sound has no recording
    file. The caller must hold the session lock.
    """
    model = sound.archive.model
    collection = layout_of(model)
    file = sound.item.file
    if collection is None or file is None:
        return None

    entries = collection.entries_of(file)
    table = voice_tables.table_of(collection, file)
    mod_folder = None
    if collection.mod is not None:
        mod_folder = str(collection.mod)

    voice_table = None
    if table is not None:
        voice_table = table.as_posix()

    return {
        "codecs": [
            {"value": code, "label": editing.CODEC_NAMES[code]} for code in editing.codecs_of(model, sound.item)
        ],
        "streamed": any(entry.prefetch is not None for _, entry in entries),
        "resources": sorted({resource.path for resource, _ in entries}),
        "sounds": sum(1 for each in model.sounds if each.file is file),
        "modFolder": mod_folder,
        "metadata": _metadata(collection, sound),
        "voiceTable": voice_table,
    }


def _metadata(collection: Collection, sound: StreamSound) -> dict[str, Any] | None:
    """Return the recording metadata stored in a sound's BARS entry.

    Prefer the sound's own entry. If it has no entry, use the first entry that
    plays the same recording. Return None if no entry exists or its metadata
    cannot be read as AMTA version 5.
    """
    found = collection.entry_of(sound.item)
    if not found:
        entries = collection.entries_of(sound.item.file)
        found = next(iter(entries), None)

    if found is None or not amta.is_version_5(found[1].amta):
        return None

    resource, entry = found
    try:
        record = amta.read(entry.amta)
    except PysarCoreError:
        return None

    return {
        "resource": resource.path,
        "loops": record.loops,
        "streamed": record.streamed,
        "peak": record.peak,
        "momentary": record.momentary,
        "integrated": record.integrated,
        "markers": [
            {"id": marker.id, "name": marker.name, "start": marker.start, "length": marker.length}
            for marker in record.markers
        ],
    }


def change_recording(sound: StreamSound, patch: dict[str, Any]) -> None:
    """Apply loop and marker changes to a Switch recording.

    The caller must hold the session lock and have an active archive edit.
    Loop boundaries and marker starting positions are measured in samples.

    Raises:
        UserError: If the patch changes something a recording doesn't store.
    """
    unknown = sorted(set(patch) - {"loop", "markers"})
    if unknown:
        raise UserError(f"Switch recordings don't store {', '.join(unknown)}.")

    try:
        if "loop" in patch:
            loop = patch["loop"]
            if loop is not None and not (
                isinstance(loop, dict) and is_int(loop.get("start")) and is_int(loop.get("end"))
            ):
                raise UserError("That isn't a loop.")

            points = None
            if loop is not None:
                points = (loop["start"], loop["end"])
            editing.set_loop(sound.archive.model, sound.item, points)

        if "markers" in patch:
            markers = _markers(sound, patch["markers"])
            editing.set_markers(sound.archive.model, sound.item, markers)
    except PysarCoreError as error:
        raise refused(error) from error


def _markers(sound: StreamSound, starts: Any) -> list[amta.Marker]:
    """Create recording markers with the given starting positions in samples.

    Markers keep their stored order and lengths. The bridge flattens objects
    nested this deep, so the page sends starting positions as a flat list.

    Raises:
        UserError: If starts does not contain one integer position for each
            existing marker.
    """
    collection = layout_of(sound.archive.model)
    metadata = None
    if collection is not None:
        metadata = _metadata(collection, sound)
    stored = metadata["markers"] if metadata is not None else []
    if not isinstance(starts, list) or len(starts) != len(stored) or not all(is_int(start) for start in starts):
        raise UserError(f"That isn't a start for each of the recording's {len(stored)} markers.")

    return [
        amta.Marker(marker["id"], marker["name"], start, marker["length"])
        for marker, start in zip(stored, starts, strict=True)
    ]


def replace(session: Session, sound_id: int, revision: Any, codec: Any, window: Window) -> dict[str, Any]:
    """Select an audio file and replace the recording as one undoable edit.

    Audio is encoded with the lock released. Pass a BWAV codec number from
    RecordingInfo.codecs, or None to retain the recording's current codec.
    Pass the page's archive revision to reject a stale sound ID, or None to
    skip that check. Any edit made during encoding cancels the replacement.

    Returns:
        Whether the recording changed and the resulting archive revision.
        Cancellation returns replaced=False. Failed replacements return an
        error message and optional technical details.
    """
    with session.lock:
        sound = session.sound(sound_id)
        model = sound.archive.model
        if not isinstance(sound, StreamSound) or layout_of(model) is None:
            return {"error": "Only Switch recordings can be replaced here."}

        if is_int(revision) and model.history.revision != revision:
            return {"error": CHANGED}

        if codec is not None and codec not in editing.codecs_of(model, sound.item):
            return {"error": "The game doesn't use that encoding."}

        try:
            like = editing.recording_data(model, sound.item)
        except UNREADABLE as error:
            return failed(error, "The recording can't be read")

        start = model.history.revision
    old = bwav.read(like).channels[0]
    picked = _picked(window, session, old)
    if isinstance(picked, dict):
        return picked

    audio, loop = picked
    try:
        recording = editing.encode_recording(like, audio, loop=loop, codec=codec)
    except UNREADABLE as error:
        return failed(error, "The audio can't be encoded")

    with session.lock:
        if model.history.revision != start:
            return {"error": CHANGED_WHILE_ENCODING}

        try:
            with archive_edit(session, f"Replace the audio of {sound.name}") as edited:
                editing.replace_recording(model, sound.item, recording)
        except (Refused, *UNREADABLE) as error:
            return failed(error)

    return {"replaced": edited.changed, "editRevision": edited.revision, "dirty": edited.dirty}


def _picked(window: Window, session: Session, old: bwav.Channel) -> tuple[Audio, Loop] | dict[str, Any]:
    """Select an audio file or BWAV recording and determine its loop.

    Return the decoded audio and loop setting. Cancellation returns a
    dictionary containing replaced=False. An unreadable file returns a
    dictionary containing the error message and technical details.
    """
    folder = session.path
    if not folder.is_dir():
        folder = folder.parent

    chosen = window.open_dialog([AUDIO_FILES, ALL_FILES], directory=folder)
    if not chosen:
        return {"replaced": False}

    path = Path(chosen[0])
    try:
        data = path.read_bytes()
        if data[:4] == bwav.MAGIC:
            recording = bwav.read(data)
            audio = alto.stream_of(recording).audio
        else:
            audio = read_audio_file(data).audio
    except (*UNREADABLE, IndexError) as error:
        if isinstance(error, OSError):
            return failed(error)

        return {"error": f"{path.name} isn't an audio file Pysar can read.", "details": details(error)}

    loop: Loop = True
    if audio.loop is None and old.loop is not None:
        asked = _ask_loop(window, path.name, old, audio)
        if asked is None:
            return {"replaced": False}

        loop = asked

    return audio, loop


def _ask_loop(window: Window, name: str, old: bwav.Channel, audio: Audio) -> Loop | None:
    """Choose a loop for replacement audio that has no loop of its own.

    The existing recording must have a loop. Its starting position can be
    kept if the sample rates match and the position fits the replacement.
    Otherwise the offered loop covers the entire replacement.

    Return the loop boundaries in samples, False to disable looping or None
    if the user cancels.
    """
    assert old.loop is not None
    start = old.loop[0]
    fits = audio.sample_rate == old.sample_rate and start < audio.sample_count
    action = "Loop all"
    if fits:
        action = "Keep loop"

    answer = window.message_box(
        f"Loop {name}?",
        f"The recording loops from {start / old.sample_rate:.2f} s to its end.",
        (action, "Don't loop", "Cancel"),
        default=0,
        cancel=2,
    )
    if answer == 2:
        return None

    if answer == 1:
        return False

    if fits:
        return start, audio.sample_count

    return 0, audio.sample_count
