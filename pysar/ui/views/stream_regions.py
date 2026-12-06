from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

from gui_lib import FileType, Window
from pysar_core import Family, PysarCoreError, StreamSound
from pysar_core.formats import markers
from pysar_core.model import stream_regions as model_regions
from pysar_core.model.families import sound_system
from pysar_core.model.items import StreamFileType
from pysar_core.playback.renderers import renderer_for
from pysar_core.rendering import Renderer
from pysar_core.sounds import stream_regions
from pysar_core.sounds.timing import Duration

from pysar.ui.common import expose_rpcs, is_int, rpc, sound_name, write_atomically
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.sessions.wav_files import WavFile
from pysar.ui.views.view_edits import Refused, editing
from pysar.ui.wording.edits import CHANGED, NO_PICKER
from pysar.ui.wording.errors import failed

if TYPE_CHECKING:
    # Previews imports sequence views that depend on details and stream_regions.
    from pysar.ui.playback.previews import Previews

REGION_FAMILIES = (Family.CTR, Family.CAFE)
MARKER_FILES = FileType("WAV markers or Audacity labels", ("wav", "txt"))
LABEL_FILES = FileType("Audacity labels", ("txt",))

# Errors from unreadable files or rejected edits, as opposed to bugs.
UNREADABLE = (PysarCoreError, OSError, ValueError)


def region_facts(sound: StreamSound, data: bytes | None) -> dict[str, Any] | None:
    """Return the stream's region boundaries and editing capabilities.

    data holds the stream file's bytes. Return None if data is missing or
    unreadable, or if the format has no regions and cannot store them. Region
    boundaries use sample positions. The caller must hold the session lock.
    """
    model = sound.archive.model
    if model.family not in REGION_FAMILIES or sound.item.file_type is not StreamFileType.STREAM or data is None:
        return None

    # A WAV file can't store regions.
    if isinstance(sound.archive, WavFile):
        return None

    try:
        found = stream_regions.stream_regions(data)
        supported = stream_regions.regions_supported(data)
    except UNREADABLE:
        return None

    if not found and not supported:
        return None

    spans = [(region.start, region.end) for region in found]
    return {
        "items": [{"start": region.start, "end": region.end, "name": region.name} for region in found],
        "named": model_regions.names_regions(model),
        "supported": supported,
        "touchGap": stream_regions.touch_gap(spans),
        "limit": stream_regions.REGION_LIMIT,
    }


class StreamRegions:
    """Manage stream region boundaries, marker files and audio previews.

    Region changes are recorded in archive history. Preview requests register
    a looping sample range for playback without changing the stream file.
    """

    def __init__(
        self,
        sessions: Sessions,
        previews: "Previews",
        details: Callable[[str, int], dict[str, Any]],
        on_edit: Callable[[], None],
    ) -> None:
        self._sessions = sessions
        self._previews = previews
        self._details = details
        self._on_edit = on_edit

    def expose(self, window: Window) -> None:
        """Register stream region endpoints on window."""
        expose_rpcs(self, window)

    @rpc("desktop.editStreamRegions")
    def edit(self, session_id: str, sound_id: int, change: Any, revision: Any = None) -> dict[str, Any]:
        """Apply a StreamRegionEdit as one undoable archive edit."""
        if not isinstance(change, dict):
            return {"error": "No changes to apply."}

        session = self._sessions.get(session_id)
        try:
            with session.lock:
                if is_int(revision) and session.archive.history.revision != revision:
                    return {"error": CHANGED}

                sound = _stream_of(session, sound_id)
                label, apply = _change(sound, change)
                with editing(session, f"{label} of {sound_name(sound_id, sound)}") as edited:
                    apply()
        except UNREADABLE as error:
            return failed(error)

        return self._edited(session_id, sound_id, edited.page())

    @rpc("desktop.addStreamRegionsFromFile", pass_window=True)
    def from_file(
        self,
        session_id: str,
        sound_id: int,
        path: Any = None,
        window: Window | None = None,
    ) -> dict[str, Any]:
        """Replace regions from WAV markers or an Audacity label file.

        Opens a file picker when path is omitted. A WAV file without embedded
        markers falls back to a sibling label file of the same stem.
        """
        session = self._sessions.get(session_id)
        if not isinstance(path, str):
            if window is None:
                return {"error": NO_PICKER}

            folder = session.path.parent
            if session.path.is_dir():
                folder = session.path
            chosen = window.open_dialog([MARKER_FILES], directory=folder)
            if not chosen:
                return {"cancelled": True}

            path = str(chosen[0])

        source = Path(path)
        try:
            with session.lock:
                sound = _stream_of(session, sound_id)
                with editing(session, f"Set the regions of {sound_name(sound_id, sound)} from {source.name}") as edited:
                    sound.regions_from_file(source)
        except UNREADABLE as error:
            return failed(error)

        return self._edited(session_id, sound_id, edited.page())

    @rpc("desktop.exportStreamRegions", pass_window=True)
    def export(self, session_id: str, sound_id: int, window: Window | None = None) -> dict[str, Any]:
        """Export the stream's regions to an Audacity label file."""
        session = self._sessions.get(session_id)
        if window is None:
            return {"saved": False, "error": NO_PICKER}

        with session.lock:
            sound = _stream_of(session, sound_id)
            name = sound_name(sound_id, sound)

        chosen = window.save_dialog([LABEL_FILES], name=f"{name}.txt", directory=session.path.parent)
        if chosen is None:
            return {"saved": False, "error": None}

        path = chosen
        if path.suffix.lower() != ".txt":
            path = chosen.with_name(f"{chosen.name}.txt")
        try:
            with session.lock:
                regions = _stream_of(session, sound_id).regions()
            spans = [(region.start_seconds, region.end_seconds) for region in regions]
            labels = stream_regions.region_labels(regions)
            text = markers.label_text(spans, labels)
            write_atomically(path, text.encode("utf-8"))
        except UNREADABLE as error:
            result = {"saved": False}
            result.update(failed(error, f"Couldn't export {path.name}"))
            return result

        return {"saved": True, "error": None, "path": str(path)}

    @rpc("desktop.prepareRegionPreview")
    def preview(self, session_id: str, sound_id: int, start: Any, end: Any) -> dict[str, Any]:
        """Register a looping preview of the stream's selected sample range.

        start is inclusive and end is exclusive. Registration returns a token
        without starting playback.

        Returns:
            {"token": ...} for the page to play, or {"error": ...}.
        """
        if not is_int(start) or not is_int(end) or not 0 <= start < end:
            return {"error": "That isn't a part of the stream."}

        session = self._sessions.get(session_id)
        try:
            with session.lock:
                sound = _stream_of(session, sound_id)
                rate = sound.timing().sample_rate
                system = sound_system(sound.archive.model)
        except UNREADABLE as error:
            return failed(error)

        length = (end - start) / rate
        renderer = _part_renderer(session, sound, (start, end), system)
        duration = Duration(length, (0.0, length))
        token = self._previews.register_event(session.id, renderer, duration)
        return {"token": token}

    def _edited(self, session_id: str, sound_id: int, page: dict[str, Any]) -> dict[str, Any]:
        if page["changed"]:
            self._on_edit()

        page["details"] = self._details(session_id, sound_id)
        return page


def _stream_of(session: Session, sound_id: int) -> StreamSound:
    sound = session.sound(sound_id)
    if not isinstance(sound, StreamSound):
        raise Refused(f"{sound_name(sound_id, sound)} isn't a stream sound.")

    if session.archive.model.family not in REGION_FAMILIES:
        raise Refused(f"{session.archive.model.platform.value} streams have no regions.")

    return sound


def _change(sound: StreamSound, change: dict[str, Any]) -> tuple[str, Callable[[], Any]]:
    """Validate a region edit and return its description and mutation function.

    Raises:
        Refused: If change isn't a StreamRegionEdit, or renames a region in
            a game that doesn't find regions by name.
    """
    kind = change.get("kind")
    index, sample = change.get("index"), change.get("sample")
    if kind == "split" and is_int(sample):
        label = "Split a region"
        for region in sound.regions():
            if region.start <= sample < region.end:
                label = f"Split region {region.index}"
                break

        return label, lambda: sound.split_region(sample)

    if kind == "merge" and is_int(index):
        return f"Merge regions {index} and {index + 1}", lambda: sound.merge_regions(index)

    if kind == "delete" and is_int(index):
        return f"Delete region {index}", lambda: sound.delete_region(index)

    if kind == "rename" and is_int(index) and isinstance(change.get("name"), str):
        if not sound.names_regions:
            raise Refused(f"{sound.archive.model.platform.value} games don't find regions by name.")

        name = change["name"].strip()
        label = f"Take the name of region {index}"
        if name:
            label = f"Rename region {index}"

        return label, lambda: sound.rename_region(index, name)

    if kind == "move" and is_int(index) and is_int(sample) and change.get("edge") in ("start", "end"):
        edge = change["edge"]
        return f"Move the {edge} of region {index}", lambda: sound.move_region_boundary(index, edge, sample)

    if kind == "set" and isinstance(change.get("regions"), list):
        ranges = [
            (each[0], each[1])
            for each in change["regions"]
            if isinstance(each, list) and len(each) == 2 and is_int(each[0]) and is_int(each[1])
        ]
        if len(ranges) == len(change["regions"]):
            return "Set the regions", lambda: sound.set_regions(ranges)

    raise Refused("That isn't a region edit.")


def _part_renderer(
    session: Session,
    sound: StreamSound,
    part: tuple[int, int],
    system: Any,
) -> Callable[[], Renderer]:
    # Defer loading the selected sample range until playback starts.
    def renderer() -> Renderer:
        with session.lock:
            archive = sound.archive
            made = renderer_for(archive.model, sound.item, directory=archive.external_files, system=system, part=part)
            made.load()

        return made

    return renderer
