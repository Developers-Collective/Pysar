"""Export several sounds of an archive to files at once.

The page's export sheet (web/src/exporting/ExportSheet.tsx) first asks what the selected sounds can export to
(desktop.getSoundExportChoices): the formats of each kind of sound, with the last choices made for the platform. Then
desktop.exportSounds names the files after the sounds and writes them with pysar_core's export_files() on the calling
thread. Progress goes to the calling window as desktop.soundExportProgress, with the share of the files rendering.

WAV files can split a sound into its tracks, the ones the player's track picker and the sound list count. Those files
go in a folder named after the sound. Streams of more than two channels keep all of them in one WAV otherwise.

Rendering runs in low-priority worker processes that open a snapshot of the archive. Playback in the app's process
stays smooth meanwhile. The archive's lock is held only to look up the sounds, take the snapshot and render what
pysar_core can't snapshot (like Switch recordings). desktop.cancelSoundExport and closing the archive's tab stop an
export. Nothing is left behind then.
"""

import logging
import re
import threading
import time
from collections import OrderedDict
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from pysar_core import Family, PysarCoreError
from pysar_core.exporting.audio import ExportOptions
from pysar_core.exporting.dump import Cancelled, ExportTarget, export_files
from pysar_core.exporting.workers import WorkerError
from pysar_core.formats import FileKind
from pysar_core.formats.detection import detect
from pysar_core.handles import SequenceSound, Sound, StreamSound, WaveSound
from pysar_core.quality import Quality

from gui_lib import Window, calling_window
from pysar.ui.app.preferences import Preferences
from pysar.ui.archives import sound_facts
from pysar.ui.archives.archive_files import reveal_path
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.common import UserError, is_int, sound_name, type_of
from pysar.ui.playback.preview_selection import multi_layers, sequence_tracks
from pysar.ui.playback.timing_workers import lower_priority, worker_count

logger = logging.getLogger(__name__)

PREFERENCES_KEY = "soundExport"
# Times the loop of a rendered looping sound plays, and seconds of fade-out after the last time
DEFAULT_LOOPS = 2
MOST_LOOPS = 16
DEFAULT_FADE = 10.0
MOST_FADE = 60.0
# Sound names are cut to this many characters. Paths stay well inside Windows' 260.
LONGEST_STEM = 120
EXISTING = ("number", "replace", "ask")
# The page's order of the kinds of sounds (web/src/pasting/pasteKinds.ts)
KINDS = ("SEQ", "WAVE", "STRM")
QUALITIES = {"console": Quality.CONSOLE, "best": Quality.BEST}
UNSAFE = re.compile(r'[\x00-\x1f<>:"/\\|?*]')
# Windows refuses these as file names with any extension
RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{number}" for number in range(1, 10)),
            *(f"LPT{number}" for number in range(1, 10))}
# Finished exports whose files the page can still reveal
KEPT_RESULTS = 16
# Shares of the sounds rendering go to the page at most this often
SHARE_SECONDS = 0.1


@dataclass(frozen=True)
class _Format:
    value: str
    label: str
    extension: str
    # Loops, fade and quality apply
    renders: bool = False
    # Each track can go to a file of its own
    splits: bool = False

    def page(self) -> dict[str, Any]:
        return {"value": self.value, "label": self.label, "extension": self.extension, "renders": self.renders,
                "splits": self.splits}


WAV = _Format("wav", "WAV", ".wav", renders=True, splits=True)
MIDI = _Format("midi", "MIDI", ".mid")
MML = _Format("mml", "MML", ".mml")
OPUS = _Format("opus", "Opus BWAV", ".bwav", renders=True)


@dataclass(frozen=True)
class _Options:
    formats: dict[str, str]
    loops: int
    fade: float
    quality: str
    existing: str
    split: bool
    token: str


@dataclass
class _Running:
    session_id: str
    cancel: threading.Event = field(default_factory=threading.Event)
    closed: bool = False


@dataclass(frozen=True)
class _Entry:
    sound_id: int
    name: str
    sound: Any
    format: _Format | None


# A track's number for pysar_core's tracks= and its label in the player's track picker
_Track = tuple[int, str]


class SoundExports:
    def __init__(self, sessions: Sessions, preferences: Preferences | None = None) -> None:
        self._sessions = sessions
        self._preferences = preferences
        self._lock = threading.Lock()
        self._running: dict[str, _Running] = {}
        # What each finished export's "Show in Finder" shows, by token
        self._results: OrderedDict[str, Path] = OrderedDict()

    def expose(self, window: Window) -> None:
        expose = window.content.expose
        expose("desktop.getSoundExportChoices", lambda args: self.choices(*args))
        expose("desktop.chooseSoundExportFolder",
               lambda args: self.choose_folder(*args, window=calling_window() or window))
        expose("desktop.exportSounds", lambda args: self.export(*args, window=calling_window() or window))
        expose("desktop.cancelSoundExport", lambda args: self.cancel(*args))
        expose("desktop.revealSoundExport", lambda args: self.reveal(*args))

    def close_session(self, session_id: str) -> None:
        with self._lock:
            running = [each for each in self._running.values() if each.session_id == session_id]
        for each in running:
            each.closed = True
            each.cancel.set()

    def choices(self, session_id: str, sound_ids: Any) -> dict[str, Any]:
        """Describe what the sounds can export to, for the export sheet (SoundExportChoices).

        Sounds the archive no longer has are left out. The defaults are the last choices for the platform.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            entries = self._entries(session, sound_ids, None)
            platform = session.archive.platform.value
            kinds: dict[str, list[_Entry]] = {}
            for entry in entries:
                kinds.setdefault(type_of(entry.sound)[0], []).append(entry)
            formats = {kind: _shared_formats(each) for kind, each in kinds.items()}
            examined = {kind: [_examine_tracks(entry) for entry in each] for kind, each in kinds.items()}
        multitrack = {kind: any(len(_tracks(each)) > 1 for each in found) for kind, found in examined.items()}
        remembered = self._remembered(platform)
        defaults = _defaults(remembered, formats)
        return {
            "platform": platform,
            "count": len(entries),
            # The sound's name when there's one
            "name": entries[0].name if len(entries) == 1 else None,
            "kinds": [{"kind": kind, "count": len(kinds[kind]), "multitrack": multitrack[kind],
                       "formats": [each.page() for each in formats[kind]]} for kind in KINDS if kind in kinds],
            "qualities": [{"value": "console", "label": "Console"}, {"value": "best", "label": "Best"}],
            "defaults": defaults,
            "folder": self._last_folder(),
        }

    def choose_folder(self, session_id: str, window: Window | None = None) -> str | None:
        """Ask for the folder to export to. None if the user cancels."""
        session = self._sessions.get(session_id)
        if window is None:
            return None
        chosen = window.folder_dialog(directory=self._start_folder(session))
        return None if chosen is None else str(chosen)

    def export(self, session_id: str, sound_ids: Any, options: Any, folder: str | None = None,
               window: Window | None = None) -> dict[str, Any] | None:
        """Export sounds as the sheet chose (SoundExportResult). Blocks until done, failed or cancelled.

        Args:
            options: The sheet's SoundExportOptions. Its token comes back with each progress event.
            folder: Where the files go. None asks for a folder first.

        Returns:
            None if the user cancels the folder dialog. With existing "ask" and files already there, the names
            that exist and nothing written.
        """
        chosen = _options(options)
        session = self._sessions.get(session_id)
        if folder is None:
            if window is None:
                return None
            picked = window.folder_dialog(directory=self._start_folder(session))
            if picked is None:
                return None
            destination = picked
        else:
            destination = Path(folder)
        if not destination.is_dir():
            return {"status": "error", "error": f"Couldn't find {destination.name or destination}."}
        with session.lock:
            if session.closed:
                return {"status": "error", "error": "The archive was closed."}
            entries = self._entries(session, sound_ids, chosen.formats)
            platform = session.archive.platform.value
            model = session.archive.model
            directory = session.archive.external_files
            examined = [_examine_tracks(entry) if chosen.split and entry.format is not None and entry.format.splits
                        else [] for entry in entries]
        if not entries:
            return {"status": "error", "error": "None of these sounds are in the archive anymore."}
        unexportable = [entry for entry in entries if entry.format is None]
        exporting: list[tuple[_Entry, _Format, list[_Track]]] = []
        for entry, found in zip(entries, examined, strict=True):
            if entry.format is not None:
                tracks = _tracks(found)
                exporting.append((entry, entry.format, tracks if len(tracks) > 1 else []))
        # A sound split into tracks gets a folder. It's named and numbered like a file.
        names = file_names([(_safe_stem(entry.name), "" if tracks else format.extension)
                            for entry, format, tracks in exporting], destination,
                           keep_existing=chosen.existing == "number")
        if chosen.existing == "ask" and destination.is_dir():
            taken = _names_in(destination)
            conflicts = [name for name in names if name.lower() in taken]
            if conflicts:
                return {"status": "conflicts", "folder": str(destination), "conflicts": conflicts}
        self._remember(platform, chosen, destination)
        targets: list[ExportTarget] = []
        by_path: dict[str, tuple[_Entry, str]] = {}
        for (entry, format, tracks), name in zip(exporting, names, strict=True):
            if not tracks:
                targets.append(ExportTarget(entry.sound.item, Path(name), opus=format is OPUS))
                by_path[name] = (entry, entry.name)
            for number, label in tracks:
                stem = _track_stem(entry.name, label)
                path = Path(name, f"{stem}{format.extension}")
                targets.append(ExportTarget(entry.sound.item, path, tracks=(number,)))
                by_path[path.as_posix()] = (entry, stem)
        result = self._run(session, chosen, model, directory, targets, destination, by_path, window)
        if result["status"] == "done":
            result["failures"] += [{"soundId": entry.sound_id, "name": entry.name,
                                    "error": "This kind of sound can't export to that format."}
                                   for entry in unexportable]
        return result

    def cancel(self, token: str) -> None:
        with self._lock:
            running = self._running.get(token)
        if running is not None:
            running.cancel.set()

    def reveal(self, token: str) -> None:
        """Show what a finished export wrote in the file manager."""
        with self._lock:
            path = self._results.get(token)
        if path is None:
            raise UserError("Nothing to show for this export.")
        if not path.exists():
            raise UserError(f"Couldn't find {path.name}. It may have been moved or deleted.")
        reveal_path(path)

    def _run(self, session: Session, chosen: _Options, model: Any, directory: Any, targets: list[ExportTarget],
             root: Path, by_path: dict[str, tuple[_Entry, str]], window: Window | None) -> dict[str, Any]:
        running = _Running(session.id)
        token = chosen.token
        with self._lock:
            self._running[token] = running

        # Shares of the targets rendering, by path. A new count includes the ones that finished.
        shares: dict[str, float] = {}
        counted = (0, len(targets))
        shared_at = -SHARE_SECONDS

        def send(current: str) -> None:
            if session.closed:
                running.closed = True
                running.cancel.set()
            if window is not None:
                shown = by_path.get(current)
                done, total = counted
                window.content.emit("desktop.soundExportProgress", {
                    "token": token, "done": done, "total": total, "current": shown[1] if shown else None,
                    "share": sum(shares.values())})

        def progress(done: int, total: int, current: str) -> None:
            nonlocal counted
            counted = (done, total)
            shares.clear()
            send(current)

        def rendering(current: str, share: float) -> None:
            nonlocal shared_at
            shares[current] = share
            now = time.monotonic()
            if now - shared_at >= SHARE_SECONDS:
                shared_at = now
                send(current)

        options = ExportOptions(loops=chosen.loops - 1, quality=QUALITIES[chosen.quality], fade=chosen.fade,
                                multichannel=True)
        try:
            report = export_files(model, targets, root, options=options, directory=directory, progress=progress,
                                  cancel=running.cancel, workers=max(1, worker_count()), isolate=True,
                                  worker_setup=lower_priority, lock=session.lock,
                                  replace_existing=chosen.existing == "replace", rendering=rendering)
        except Cancelled:
            if running.closed:
                return {"status": "error", "error": "The archive was closed."}
            return {"status": "cancelled"}
        except PysarCoreError as error:
            logger.info("export stopped: %s", error)
            return {"status": "error", "error": "The sounds changed while the export started. Try again."}
        except WorkerError as error:
            logger.error("export worker failed", exc_info=error)
            return {"status": "error", "error": "The export stopped. Pysar's log has the details."}
        except OSError as error:
            logger.warning("couldn't export to %s", root, exc_info=error)
            return {"status": "error", "error": f"Couldn't write to {root.name or root}."}
        finally:
            with self._lock:
                self._running.pop(token, None)
        kept = [path for path in report.written if path.as_posix() in by_path]
        written = [{"soundId": by_path[path.as_posix()][0].sound_id, "path": str(report.folder / path)}
                   for path in kept]
        # One per sound, though several of its track files can fail
        failures: dict[int, dict[str, Any]] = {}
        for failure in report.failures:
            if failure.item in by_path:
                entry = by_path[failure.item][0]
                failures.setdefault(entry.sound_id, {"soundId": entry.sound_id, "name": entry.name,
                                                     "error": _failure_text(failure.error)})
        if kept:
            # Finder and Explorer select a file. With several the first stands for them, or its sound's folder.
            self._keep_result(token, report.folder / kept[0].parts[0])
        return {"status": "done", "token": token, "folder": str(root), "written": written,
                "failures": list(failures.values())}

    def _entries(self, session: Session, sound_ids: Any, formats: dict[str, str] | None) -> list[_Entry]:
        """Look up the page's sounds under the lock, with the format each exports to.

        Raises:
            ValueError: If sound_ids isn't a list of ids.
        """
        if not isinstance(sound_ids, list) or not all(is_int(each) for each in sound_ids):
            raise ValueError(f"expected a list of sound ids, got {sound_ids!r}")
        entries = []
        for sound_id in dict.fromkeys(sound_ids):
            try:
                sound = session.sound(sound_id)
            except SessionError:
                continue
            if not isinstance(sound, SequenceSound | WaveSound | StreamSound):
                continue
            chosen = None
            if formats is not None:
                wanted = formats.get(type_of(sound)[0])
                chosen = next((each for each in formats_of(sound) if each.value == wanted), None)
            entries.append(_Entry(sound_id, sound_name(sound_id, sound), sound, chosen))
        return entries

    def _remembered(self, platform: str) -> dict[str, Any]:
        if self._preferences is None:
            return {}
        stored = self._preferences.get(PREFERENCES_KEY)
        platforms = stored.get("platforms") if isinstance(stored, dict) else None
        found = platforms.get(platform) if isinstance(platforms, dict) else None
        return found if isinstance(found, dict) else {}

    def _last_folder(self) -> str | None:
        if self._preferences is None:
            return None
        stored = self._preferences.get(PREFERENCES_KEY)
        folder = stored.get("folder") if isinstance(stored, dict) else None
        return folder if isinstance(folder, str) and Path(folder).is_dir() else None

    def _start_folder(self, session: Session) -> Path:
        last = self._last_folder()
        return Path(last) if last else session.path.parent

    def _remember(self, platform: str, chosen: _Options, folder: Path) -> None:
        if self._preferences is None:
            return
        stored = self._preferences.get(PREFERENCES_KEY)
        stored = stored if isinstance(stored, dict) else {}
        platforms = stored.get("platforms") if isinstance(stored.get("platforms"), dict) else {}
        platforms[platform] = {"formats": chosen.formats, "loops": chosen.loops, "fade": chosen.fade,
                               "quality": chosen.quality, "split": chosen.split}
        self._preferences.set(PREFERENCES_KEY, {**stored, "folder": str(folder), "platforms": platforms})

    def _keep_result(self, token: str, path: Path) -> None:
        with self._lock:
            self._results[token] = path
            while len(self._results) > KEPT_RESULTS:
                self._results.popitem(last=False)


def formats_of(sound: Sound[Any]) -> list[_Format]:
    """List the formats a sound exports to, the default first. Call with the archive's lock held."""
    family = sound.archive.family
    if isinstance(sound, StreamSound):
        found = [WAV, *_native(FileKind.STREAM, family)]
        return [*found, OPUS] if family is Family.ALTO else found
    if isinstance(sound, WaveSound):
        return [WAV, *_native(FileKind.WAVE, family)]
    if isinstance(sound, SequenceSound):
        # Only sequence files that stand on their own export as they are. JAudio's raw sequence code doesn't.
        native = _native(FileKind.SEQUENCE, family) if _is_sequence_file(sound) else []
        return [WAV, MIDI, MML, *native]
    return []


def _native(kind: FileKind, family: Family) -> list[_Format]:
    try:
        extension = kind.extension(family)
    except ValueError:
        return []
    return [_Format("native", extension[1:].upper(), extension)]


def _is_sequence_file(sound: SequenceSound) -> bool:
    file = sound.item.file
    if file is None or file.is_external:
        return False
    try:
        return detect(file.data).kind is FileKind.SEQUENCE
    except PysarCoreError:
        return False


def _examine_tracks(entry: _Entry) -> list[_Track] | sound_facts.HeaderJob:
    """Get a sound's tracks the way its list row counts them. Call with the session's lock held.

    A stream in an external file returns a job that reads its header. _tracks() runs it without the lock. Sequences
    whose tracks are a stream's layers (multi BGMs) and wave sounds have none.
    """
    sound = entry.sound
    if isinstance(sound, SequenceSound):
        numbers = sequence_tracks(sound, None)
        if len(numbers) > 1 and multi_layers(sound) is not None:
            return []
        return [(number, f"Track {number}") for number in numbers]
    if not isinstance(sound, StreamSound):
        return []
    facts = sound_facts.examine(entry.sound_id, sound)
    if isinstance(facts, sound_facts.HeaderJob):
        return facts
    return _stream_tracks(facts.tracks)


def _tracks(examined: list[_Track] | sound_facts.HeaderJob) -> list[_Track]:
    if isinstance(examined, sound_facts.HeaderJob):
        return _stream_tracks(sound_facts.run(examined).tracks)
    return examined


def _stream_tracks(count: int) -> list[_Track]:
    return [(number, f"Track {number + 1}") for number in range(count)]


def _track_stem(name: str, label: str) -> str:
    """Name a track's file like "MUS_BOSS - Track 3", within LONGEST_STEM."""
    suffix = f" - {label}"
    return _safe_stem(f"{name[:LONGEST_STEM - len(suffix)]}{suffix}")


def _shared_formats(entries: Sequence[_Entry]) -> list[_Format]:
    """Get the formats every sound of entries exports to, in the first one's order."""
    first, *rest = [formats_of(entry.sound) for entry in entries]
    return [each for each in first if all(each in others for others in rest)]


def _defaults(remembered: dict[str, Any], formats: dict[str, list[_Format]]) -> dict[str, Any]:
    """Merge the remembered choices over the built-in defaults, dropping what no longer applies."""
    stored = remembered.get("formats") if isinstance(remembered.get("formats"), dict) else {}
    chosen = {}
    for kind, offered in formats.items():
        values = [each.value for each in offered]
        chosen[kind] = stored.get(kind) if stored.get(kind) in values else values[0]
    loops = remembered.get("loops")
    fade = remembered.get("fade")
    return {
        "formats": chosen,
        "loops": loops if is_int(loops) and 1 <= loops <= MOST_LOOPS else DEFAULT_LOOPS,
        "fade": fade if isinstance(fade, int | float) and 0 <= fade <= MOST_FADE else DEFAULT_FADE,
        "quality": remembered.get("quality") if remembered.get("quality") in QUALITIES else "console",
        "split": remembered.get("split") is True,
    }


def _options(options: Any) -> _Options:
    """Check the page's SoundExportOptions.

    Raises:
        TypeError: If options isn't an object.
        ValueError: If a value is missing or out of range.
    """
    if not isinstance(options, dict):
        raise TypeError(f"expected export options, got {options!r}")
    formats, loops, fade = options.get("formats"), options.get("loops"), options.get("fade")
    quality, existing, token = options.get("quality"), options.get("existing"), options.get("token")
    split = options.get("split")
    if not isinstance(formats, dict) or not all(isinstance(each, str) for each in formats.values()):
        raise ValueError(f"expected a format per kind of sound, got {formats!r}")
    if not is_int(loops) or not 1 <= loops <= MOST_LOOPS:
        raise ValueError(f"loops must be 1-{MOST_LOOPS}, got {loops!r}")
    if isinstance(fade, bool) or not isinstance(fade, int | float) or not 0 <= fade <= MOST_FADE:
        raise ValueError(f"fade must be 0-{MOST_FADE:g} seconds, got {fade!r}")
    if quality not in QUALITIES or existing not in EXISTING:
        raise ValueError(f"unknown quality or existing-file choice: {quality!r}, {existing!r}")
    if not isinstance(split, bool):
        raise ValueError(f"expected split to be true or false, got {split!r}")
    if not isinstance(token, str) or not token:
        raise ValueError(f"expected a token, got {token!r}")
    return _Options(dict(formats), loops, float(fade), quality, existing, split, token)


def _safe_stem(name: str) -> str:
    """Turn a sound's name into a file name stem every system accepts."""
    cleaned = UNSAFE.sub("_", name).strip().lstrip(".").rstrip(". ")[:LONGEST_STEM].rstrip(". ")
    if not cleaned:
        return "sound"
    if cleaned.split(".", 1)[0].upper() in RESERVED:
        return f"_{cleaned}"
    return cleaned


def file_names(files: Sequence[tuple[str, str]], folder: Path, *, keep_existing: bool) -> list[str]:
    """Name files from (stem, extension) pairs, each name unique ignoring case.

    Repeats get a number, like "SE_JUMP (2).wav". With keep_existing the names of files already in folder are
    taken too.
    """
    taken = _names_in(folder) if keep_existing else set()
    names = []
    for stem, extension in files:
        name = _free_name(stem, extension, taken)
        taken.add(name.lower())
        names.append(name)
    return names


def _free_name(stem: str, extension: str, taken: set[str]) -> str:
    """Find the first of "stem.ext", "stem (2).ext" and so on that isn't taken."""
    name, number = f"{stem}{extension}", 1
    while name.lower() in taken:
        number += 1
        name = f"{stem} ({number}){extension}"
    return name


def _names_in(folder: Path) -> set[str]:
    try:
        return {path.name.lower() for path in folder.iterdir()}
    except OSError:
        return set()


def _failure_text(error: str) -> str:
    """Word a pysar_core failure for the sheet."""
    if error.startswith("file already exists"):
        return "A file with this name already exists."
    return f"{error[:1].upper()}{error[1:]}." if error else "Couldn't export this sound."
