"""Host side of editing Switch recordings in the stream inspector.

Switch games keep their sounds as BWAV recordings in BARS resources and stream folders (pysar_core's
game_audio/alto). A recording stores its audio, codec, channel layout and loop and nothing else a sound
inspector edits. recording_info() tells the inspector what it can change. change_recording() applies a loop
edit. replace() asks for new audio and encodes it like the old recording, outside the archive's lock.

Details (details.py) calls these for Alto sounds.
"""

from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, FileType, Window
from pysar_core import PysarCoreError, StreamSound
from pysar_core.codec.audio import Audio
from pysar_core.convert.encoding import Loop
from pysar_core.formats import bwav
from pysar_core.formats.wav import read_wav
from pysar_core.game_audio.alto import editing
from pysar_core.game_audio.alto.resources import layout_of
from pysar_core.sounds import alto

from pysar.ui.archives.sessions import Session
from pysar.ui.common import UserError, is_int
from pysar.ui.views.view_edits import Refused
from pysar.ui.views.view_edits import editing as archive_edit

AUDIO_FILES = FileType("Audio", ("wav", "bwav"))
UNREADABLE = (PysarCoreError, OSError, ValueError)


def recording_info(sound: StreamSound) -> dict[str, Any] | None:
    """Return the inspector's RecordingInfo, None if the sound has no recording. Call with the lock held."""
    model = sound.archive.model
    collection = layout_of(model)
    file = sound.item.file
    if collection is None or file is None:
        return None
    entries = collection.entries_of(file)
    return {
        "codecs": [{"value": code, "label": editing.CODEC_NAMES[code]} for code in editing.codecs_of(model)],
        "streamed": any(entry.prefetch is not None for _, entry in entries),
        "resources": sorted({resource.path for resource, _ in entries}),
        "sounds": sum(each.file is file for each in model.sounds),
        "modFolder": None if collection.mod is None else str(collection.mod),
    }


def change_recording(sound: StreamSound, patch: dict[str, Any]) -> None:
    """Apply a recording's part of a StreamEntryPatch. Call inside an edit.

    Raises:
        UserError: If the patch changes something a recording doesn't store.
    """
    unknown = sorted(set(patch) - {"loop"})
    if unknown:
        raise UserError(f"Switch recordings don't store {', '.join(unknown)}.")
    if "loop" not in patch:
        return
    loop = patch["loop"]
    if loop is not None and not (isinstance(loop, dict) and is_int(loop.get("start")) and is_int(loop.get("end"))):
        raise UserError("That isn't a loop.")
    try:
        editing.set_loop(sound.archive.model, sound.item, None if loop is None else (loop["start"], loop["end"]))
    except PysarCoreError as error:
        raise UserError(str(error)[:1].upper() + str(error)[1:] + ".") from error


def replace(session: Session, sound_id: int, revision: Any, codec: Any, window: Window) -> dict[str, Any]:
    """Ask for new audio and replace a recording with it, as one undoable edit.

    The audio is encoded like the old recording with the lock released. codec is a BWAV codec number from
    RecordingInfo.codecs, or None to keep the recording's.

    Returns:
        StreamReplaceResult.
    """
    with session.lock:
        sound = session.sound(sound_id)
        model = sound.archive.model
        if not isinstance(sound, StreamSound) or layout_of(model) is None:
            return {"error": "Only Switch recordings can be replaced here."}
        if is_int(revision) and model.history.revision != revision:
            return {"error": "The archive changed. Try again."}
        if codec is not None and codec not in editing.codecs_of(model):
            return {"error": "The game doesn't use that encoding."}
        try:
            like = editing.recording_data(model, sound.item)
        except UNREADABLE as error:
            return {"error": f"The recording can't be read: {error}"}
        start = model.history.revision
    old = bwav.read(like).channels[0]
    picked = _picked(window, session, old)
    if isinstance(picked, dict):
        return picked
    audio, loop = picked
    try:
        recording = editing.encode_recording(like, audio, loop=loop, codec=codec)
    except UNREADABLE as error:
        return {"error": f"The audio can't be encoded: {error}"}
    with session.lock:
        if model.history.revision != start:
            return {"error": "The archive changed while the audio was encoded. Try again."}
        try:
            with archive_edit(session, f"Replace the audio of {sound.name}") as edited:
                editing.replace_recording(model, sound.item, recording)
        except (Refused, *UNREADABLE) as error:
            return {"error": str(error)}
    return {"replaced": edited.changed, "editRevision": edited.revision, "dirty": edited.dirty}


def _picked(window: Window, session: Session, old: bwav.Channel) -> tuple[Audio, Loop] | dict[str, Any]:
    """Ask for a WAV or BWAV file and how it loops. A dict is the result to return instead."""
    folder = session.path if session.path.is_dir() else session.path.parent
    chosen = window.open_dialog([AUDIO_FILES, ALL_FILES], directory=folder)
    if not chosen:
        return {"replaced": False}
    path = Path(chosen[0])
    try:
        data = path.read_bytes()
        audio = alto.stream_of(bwav.read(data)).audio if data[:4] == bwav.MAGIC else read_wav(data)
    except UNREADABLE:
        return {"error": f"{path.name} isn't a WAV or BWAV file Pysar can read."}
    loop: Loop = True
    if audio.loop is None and old.loop is not None:
        asked = _ask_loop(window, path.name, old, audio)
        if asked is None:
            return {"replaced": False}
        loop = asked
    return audio, loop


def _ask_loop(window: Window, name: str, old: bwav.Channel, audio: Audio) -> Loop | None:
    """Ask how loopless audio loops when the old recording looped. None if the user cancels."""
    assert old.loop is not None
    start = old.loop[0]
    fits = audio.sample_rate == old.sample_rate and start < audio.sample_count
    answer = window.message_box(f"Loop {name}?", f"The recording loops from {start / old.sample_rate:.2f} s to its end.",
                                ("Keep loop" if fits else "Loop all", "Don't loop", "Cancel"), default=0, cancel=2)
    if answer == 2:
        return None
    if answer == 1:
        return False
    return (start, audio.sample_count) if fits else (0, audio.sample_count)
