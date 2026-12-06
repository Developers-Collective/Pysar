from pathlib import Path
from typing import Any

from pysar_core import Family, PysarCoreError, StreamSound, WaveSound
from pysar_core.exporting.files import AAC_EXTENSION, OPUS_EXTENSION
from pysar_core.formats import FileKind
from pysar_core.formats.nw import wsd
from pysar_core.formats.nw.notes import AdshrCurve
from pysar_core.formats.nw4r import rwsd
from pysar_core.handles import Waves
from pysar_core.model.external_files import path_parts
from pysar_core.model.items import StreamFileType
from pysar_core.model.wave_sound_entries import ENVELOPE, WII_INFO

from pysar.ui.common import UNREADABLE, index_of
from pysar.ui.sessions.wav_files import WAV_EXTENSION, WavFile
from pysar.ui.sounds.missing_files import missing_file_in
from pysar.ui.views.details_edits import ENTRY, shown_setting
from pysar.ui.wording.errors import user_sentence


def stream_file(sound: StreamSound) -> tuple[dict[str, Any], bytes | None, str | None]:
    """Return a stream sound's file metadata, raw bytes and error sentence.

    Call with the session's lock held. Missing or unreadable files return
    metadata with None for the bytes and a user-facing error sentence.
    """
    archive = sound.archive
    model = archive.model
    item = sound.item
    file = item.file

    # Standalone WAV files use a console stream internally but keep .wav here.
    if isinstance(archive, WavFile):
        extension = WAV_EXTENSION
    else:
        extension = FileKind.STREAM.extension(archive.family)

    info: dict[str, Any] = {
        "extension": extension,
        "external": False,
        "storedPath": None,
        "path": None,
        "status": "stored",
        "size": None,
    }
    if shown_setting(model, type(item), "prefetch"):
        info["prefetch"] = item.prefetch is not None
    if shown_setting(model, type(item), "file_type"):
        info["fileType"] = item.file_type.name
    if item.file_type is StreamFileType.AAC:
        # AAC streams store plain ADTS instead of the console stream container.
        info["extension"] = AAC_EXTENSION
    elif item.file_type is StreamFileType.OPUS:
        # Switch archives can point directly at a Nintendo Opus file.
        info["extension"] = OPUS_EXTENSION

    if file is None:
        info["status"] = "none"
        return info, None, "The sound has no stream file."

    stored = file.external_path
    if stored is not None:
        found = archive.external_files.find(stored)
        expected = None
        if model.directory is not None:
            expected = model.directory.joinpath(*path_parts(stored))
        if not file.is_empty:
            status = "replaced"
        elif found is not None:
            status = "found"
        else:
            status = "missing"
        where = found if found is not None else expected
        path = None
        if where is not None:
            path = str(where)
        info.update(
            external=True,
            storedPath=stored,
            path=path,
            status=status,
            sharedWith=sum(1 for each in model.sounds if each.file is file and each is not item),
        )
        if status == "missing":
            return info, None, f"{stored} isn't there."

    if item.file_type not in (StreamFileType.STREAM, StreamFileType.AAC, StreamFileType.OPUS):
        return info, None, f"It plays an {item.file_type.name} file, which Pysar can't read."

    try:
        data = sound.file.data
    except UNREADABLE as error:
        return info, None, user_sentence(error)

    info["size"] = len(data)
    return info, data, None


def found_on_disk(info: dict[str, Any]) -> tuple[str, int, int] | None:
    """Return (path, size, mtime_ns) for an unmodified external stream file.

    Return None when the file was replaced in memory or cannot be found or
    inspected on disk.
    """
    if info["status"] != "found" or not info["path"]:
        return None

    try:
        found = Path(info["path"]).stat()
    except OSError:
        return None

    return info["path"], found.st_size, found.st_mtime_ns


def wave_entry(sound: WaveSound) -> dict[str, Any]:
    """Return the settings and supported fields of a wave sound data entry.

    The caller must hold the session lock. An unreadable entry returns an
    error message and its default settings instead of stored values.
    """
    index = sound.item.index
    defaults = _entry_defaults(sound.archive.family)
    try:
        entry = sound.entry
        values = entry.settings()
        stored = set(entry.stored())
    except (PysarCoreError, IndexError) as error:
        return {
            "index": index,
            "settings": None,
            "defaults": defaults,
            "stored": [],
            "unstored": None,
            "error": user_sentence(error),
        }

    return {
        "index": index,
        "settings": {setting.page: values[setting.name] for setting in ENTRY},
        "defaults": defaults,
        "stored": [setting.page for setting in ENTRY if setting.name in stored],
        "unstored": _unstored(sound, stored),
        "error": None,
    }


def _unstored(sound: WaveSound, stored: set[str]) -> str | None:
    """Return a notice when the wave sound data omits entry settings.

    The game plays omitted settings at their defaults and the page locks them.
    Only older Wii files omit entry fields.
    """
    if len(stored) == len(ENTRY):
        return None

    file = sound.item.file
    contents = None
    if file is not None:
        contents = file.peek_contents()
    version = getattr(contents, "version", None)
    of = "This wave sound data"
    if version is not None:
        of = f"Wave sound data of version {version}"
    if not stored:
        return f"{of} stores only the wave each entry plays, so the game plays the rest at their defaults."

    return f"{of} has pitches and pans that the game ignores: it plays them at their defaults."


def _entry_defaults(family: Family) -> dict[str, Any]:
    """Return default entry values played when the file leaves them unset."""
    if family is Family.NW4R:
        info, note = rwsd.WsdInfo(), rwsd.NoteInfo()
        defaults = {}
        for setting in ENTRY:
            holder = note
            if setting.name in WII_INFO:
                holder = info
            defaults[setting.page] = getattr(holder, setting.name)

        return defaults

    info, note, envelope = wsd.WaveSoundInfo(), wsd.NoteInfo(), AdshrCurve()
    holders = {"volume": note, "original_key": note}
    holders.update(dict.fromkeys(ENVELOPE, envelope))
    return {setting.page: getattr(holders.get(setting.name, info), setting.name) for setting in ENTRY}


def wave_info(sound: WaveSound) -> tuple[dict[str, Any] | None, bytes | None, str | None]:
    """Return a wave sound's wave archive info, wave bytes and error sentence.

    Call with the session's lock held. Missing or unreadable waves return
    None for both the metadata and bytes, followed by an error sentence.
    """
    archive = sound.archive
    try:
        wave = sound.wave
        data = wave.data
        count = len(Waves(archive, wave.wave_archive))
    except UNREADABLE as error:
        missing = None
        if isinstance(error, PysarCoreError):
            missing = missing_file_in(archive, error)
        return None, None, user_sentence(error, missing)

    wave_archive = wave.wave_archive
    info = {
        # None on the Wii, where wave archives sit unnamed inside the WSD.
        "archive": wave_archive.name,
        "archiveId": index_of(archive.model.wave_archives, wave_archive),
        "index": wave.index,
        "count": count,
        "extension": FileKind.WAVE.extension(archive.family),
    }
    return info, data, None
