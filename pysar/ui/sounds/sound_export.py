import logging
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from gui_lib import Window, calling_window
from pysar_core import PysarCoreError
from pysar_core.exporting.audio import ExportOptions
from pysar_core.exporting.dump import Cancelled, export_files
from pysar_core.exporting.workers import WorkerError
from pysar_core.handles import SequenceSound, StreamSound, WaveSound

from pysar.ui.app.preferences import Preferences
from pysar.ui.common import UserError, is_int, sound_name, type_of
from pysar.ui.jobs import Job, Jobs
from pysar.ui.playback.timing_workers import lower_priority, worker_count
from pysar.ui.sessions.archive_files import reveal_path
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.sounds.export_formats import Entry, examine_tracks, formats_of, shared_formats, tracks_of
from pysar.ui.sounds.export_names import (
    BANK_FILE,
    LONGEST_STEM,
    bank_targets,
    export_targets,
    exporting_of,
    file_names,
    midi_banks,
    names_in,
    safe_stem,
)
from pysar.ui.sounds.export_options import (
    PREFERENCES_KEY,
    QUALITIES,
    ExportMemory,
    default_choices,
    read_options,
)
from pysar.ui.sounds.export_results import PreparedExport, convert_files, ending, job_title
from pysar.ui.wording.edits import CLOSED

__all__ = ["LONGEST_STEM", "PREFERENCES_KEY", "SoundExports", "file_names", "formats_of"]

_safe_stem = safe_stem

logger = logging.getLogger(__name__)

# The page's order of the kinds of sounds.
KINDS = ("SEQ", "WAVE", "STRM")

# Keep completed results so the page can reveal their files.
KEPT_RESULTS = 16

# Minimum interval between progress updates, in seconds.
SHARE_SECONDS = 0.1


@dataclass
class _Running:
    """The cancellation state of a running export.

    Setting cancel requests termination. The closed flag distinguishes a
    closed source archive from a cancellation requested by the user.
    """

    session_id: str
    cancel: threading.Event = field(default_factory=threading.Event)
    closed: bool = False


# Progress: completed files, total files, current path and rendering fraction.
_Report = Callable[[int, int, str | None, float], None]


class SoundExports:
    """Prepare sound exports and manage their progress and cancellation.

    Export choices are validated before any files are written. Completed
    exports retain their destination so the page can reveal the result in
    the file manager.

    Args:
        jobs: Runs desktop.startSoundExport in the background. Without it
            that call isn't exposed.
    """

    def __init__(self, sessions: Sessions, preferences: Preferences | None = None, jobs: Jobs | None = None) -> None:
        self._sessions = sessions
        self._preferences = preferences
        self._memory = ExportMemory(preferences)
        self._jobs = jobs
        self._lock = threading.Lock()
        self._running: dict[str, _Running] = {}

        # File or folder revealed for each completed export token.
        self._results: OrderedDict[str, Path] = OrderedDict()

    def expose(self, window: Window) -> None:
        expose = window.content.expose
        expose("desktop.getSoundExportChoices", lambda args: self.choices(*args))
        expose(
            "desktop.chooseSoundExportFolder", lambda args: self.choose_folder(*args, window=calling_window() or window)
        )
        expose("desktop.exportSounds", lambda args: self.export(*args, window=calling_window() or window))
        if self._jobs is not None:
            expose("desktop.startSoundExport", lambda args: self.start(*args, window=calling_window() or window))
        expose("desktop.cancelSoundExport", lambda args: self.cancel(*args))
        expose("desktop.revealSoundExport", lambda args: self.reveal(*args))

    def close_session(self, session_id: str) -> None:
        with self._lock:
            running = [each for each in self._running.values() if each.session_id == session_id]
        for each in running:
            each.closed = True
            each.cancel.set()

    def choices(self, session_id: str, sound_ids: Any) -> dict[str, Any]:
        """Describe what the sounds can export to (SoundExportChoices).

        Sounds the archive no longer has are left out. Valid remembered
        choices for the platform override the built-in defaults.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            entries = self._entries(session, sound_ids, None)
            platform = session.archive.platform.value
            kinds: dict[str, list[Entry]] = {}
            for entry in entries:
                kind = type_of(entry.sound)[0]
                kinds.setdefault(kind, []).append(entry)

            formats = {kind: shared_formats(each) for kind, each in kinds.items()}
            examined = {}
            for kind, selected in kinds.items():
                examined[kind] = [examine_tracks(entry) for entry in selected]

        rows = []
        for kind in KINDS:
            if kind not in kinds:
                continue

            multitrack = any(len(tracks_of(each)) > 1 for each in examined[kind])
            offered = [each.page() for each in formats[kind]]
            rows.append({"kind": kind, "count": len(kinds[kind]), "multitrack": multitrack, "formats": offered})

        remembered = self._memory.remembered(platform)
        defaults = default_choices(remembered, formats)

        return {
            "platform": platform,
            "count": len(entries),
            "name": entries[0].name if len(entries) == 1 else None,
            "kinds": rows,
            "qualities": [{"value": "console", "label": "Console"}, {"value": "best", "label": "Best"}],
            "defaults": defaults,
            "folder": self._memory.last_folder(),
        }

    def choose_folder(self, session_id: str, window: Window | None = None) -> str | None:
        """Choose a folder. Return None if cancelled or window is None."""
        session = self._sessions.get(session_id)
        if window is None:
            return None

        chosen = window.folder_dialog(directory=self._start_folder(session))
        if chosen is None:
            return None

        return str(chosen)

    def export(
        self, session_id: str, sound_ids: Any, options: Any, folder: str | None = None, window: Window | None = None
    ) -> dict[str, Any] | None:
        """Export the selected sounds using the provided sheet options.

        This blocks until the export is done, failed or cancelled.

        Args:
            options: The sheet's SoundExportOptions. Its token comes back
                with each progress event.
            folder: Where the files go. None asks for a folder first when
                window is available. Without either, return None.

        Returns:
            A SoundExportResult describing completion or failure. Return None
            if the folder dialog is cancelled. If existing is "ask" and files
            already exist, return conflicting filenames before writing files.
        """
        prepared = self._prepare(session_id, sound_ids, options, folder, window)
        if not isinstance(prepared, PreparedExport):
            return prepared

        token = prepared.chosen.token

        def send(done: int, total: int, current: str | None, share: float) -> None:
            if window is not None:
                window.content.emit(
                    "desktop.soundExportProgress",
                    {"token": token, "done": done, "total": total, "current": current, "share": share},
                )

        running = _Running(prepared.session.id)

        return self._run(prepared, send, running)

    def start(
        self, session_id: str, sound_ids: Any, options: Any, folder: str | None = None, window: Window | None = None
    ) -> dict[str, Any] | None:
        """Prepare an export and start it as a background archive job.

        Resolve the selected sounds and destination filenames before starting
        the worker. Return as soon as the job has started.

        Returns:
            None if the folder dialog is cancelled or both folder and window
            are absent. An error result on failure, or conflicting filenames
            when options.existing is "ask" and files already exist. Otherwise
            return {"status": "started", "jobId": ...}.
        """
        if self._jobs is None:
            raise RuntimeError("background exports need the jobs")

        jobs = self._jobs
        prepared = self._prepare(session_id, sound_ids, options, folder, window)
        if not isinstance(prepared, PreparedExport):
            return prepared

        session = prepared.session
        title = job_title(prepared.exporting, prepared.unexportable)

        def work(job: Job) -> None:
            def report(done: int, total: int, current: str | None, share: float) -> None:
                progress = (done + share) / total if total else 0.0
                jobs.progress(job, done, total, current, progress)

            running = _Running(session.id, cancel=job.cancel)
            result = self._run(prepared, report, running)
            state = ending(result, session.title, running.closed)
            jobs.finish(job, *state)

        job = jobs.start(
            "export",
            session.id,
            session.title,
            title,
            "Exporting",
            work,
            window=window,
            total=len(prepared.targets),
            wait_at_exit=True,
        )

        return {"status": "started", "jobId": job.id}

    def _prepare(
        self, session_id: str, sound_ids: Any, options: Any, folder: str | None, window: Window | None
    ) -> PreparedExport | dict[str, Any] | None:
        """Check the options, find the folder and name the files.

        Without folder this asks the user for one when window is available.

        Returns:
            The export ready to run, an error result or conflicting filenames.
            Return None on folder cancellation or if folder and window are
            both absent. No files are written here.
        """
        chosen = read_options(options)
        session = self._sessions.get(session_id)
        destination = self._destination(session, folder, window)
        if not isinstance(destination, Path):
            return destination

        with session.lock:
            if session.closed:
                return {"status": "error", "error": CLOSED}

            entries = self._entries(session, sound_ids, chosen.formats)
            platform = session.archive.platform.value
            model = session.archive.model
            directory = session.archive.external_files
            examined = []
            for entry in entries:
                tracks = []
                if chosen.split and entry.format is not None and entry.format.splits:
                    tracks = examine_tracks(entry)
                examined.append(tracks)

            banks = midi_banks(entries, model)
        if not entries:
            return {"status": "error", "error": "None of these sounds are in the archive anymore."}

        exporting = exporting_of(entries, examined)

        # Track folders use the same naming and numbering as files. So do the
        # bank files that go out with MIDI files.
        named = []
        for entry, format, tracks in exporting:
            stem = safe_stem(entry.name)
            extension = "" if tracks else format.extension
            named.append((stem, extension))
        named += [(safe_stem(label), BANK_FILE) for _, _, label in banks]
        names = file_names(named, destination, keep_existing=chosen.existing == "number")
        if chosen.existing == "ask" and destination.is_dir():
            taken = names_in(destination)
            conflicts = [name for name in names if name.lower() in taken]
            if conflicts:
                return {"status": "conflicts", "folder": str(destination), "conflicts": conflicts}

        self._memory.remember(platform, chosen, destination)
        targets, by_path, converting = export_targets(exporting, names[: len(exporting)])
        bank_files, by_bank_path = bank_targets(banks, names[len(exporting) :])
        targets.extend(bank_files)
        by_path.update(by_bank_path)
        selected = [entry for entry, _, _ in exporting]
        unexportable = [entry for entry in entries if entry.format is None]

        return PreparedExport(
            session,
            chosen,
            model,
            directory,
            targets,
            destination,
            by_path,
            selected,
            unexportable,
            converting,
            frozenset(by_bank_path),
        )

    def _destination(self, session: Session, folder: str | None, window: Window | None) -> Path | dict[str, Any] | None:
        """Return the folder that an export writes to.

        Without folder this asks the user for one when window is available.

        Returns:
            The folder, or {status, error} if the folder isn't there. Return
            None on cancellation or if folder and window are both absent.
        """
        if folder is not None:
            destination = Path(folder)
        elif window is None:
            return None
        else:
            picked = window.folder_dialog(directory=self._start_folder(session))
            if picked is None:
                return None

            destination = picked

        if not destination.is_dir():
            return {"status": "error", "error": f"Couldn't find {destination.name or destination}."}

        return destination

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

    def _run(self, prepared: PreparedExport, report: _Report, running: _Running) -> dict[str, Any]:
        """Write the files. This blocks until done, failed or cancelled.

        Args:
            report: Receive completed file counts and partial rendering
                progress. Rendering updates are at least SHARE_SECONDS apart.
            running: Its cancel event stops the export. Closing the archive
                sets the event too.
        """
        session, chosen = prepared.session, prepared.chosen
        root = prepared.destination
        token = chosen.token
        with self._lock:
            self._running[token] = running

        progress = _Progress(prepared, report, running)
        quality = QUALITIES[chosen.quality]
        options = ExportOptions(loops=chosen.loops - 1, quality=quality, fade=chosen.fade, multichannel=True)
        try:
            converted, unconverted = convert_files(session, prepared.converting, root, quality)
            exported = export_files(
                prepared.model,
                prepared.targets,
                root,
                options=options,
                directory=prepared.directory,
                progress=progress.counted,
                cancel=running.cancel,
                workers=max(1, worker_count()),
                isolate=True,
                worker_setup=lower_priority,
                lock=session.lock,
                replace_existing=chosen.existing == "replace",
                rendering=progress.rendering,
            )
        except Cancelled:
            if running.closed:
                return {"status": "error", "error": CLOSED}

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

        kept = converted.copy()
        for path in exported.written:
            if path.as_posix() in prepared.by_path:
                kept.append(path)

        if kept:
            # Reveal the first output in the file manager. For a split sound,
            # reveal its folder so all of its tracks are visible.
            self._keep_result(token, exported.folder / kept[0].parts[0])

        return prepared.result(exported, kept, unconverted)

    def _entries(self, session: Session, sound_ids: Any, formats: dict[str, str] | None) -> list[Entry]:
        """Look up the page's sounds, with the format each one exports to.

        Call with the session's lock held. Pass formats=None when no format
        is chosen yet.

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
                for format in formats_of(sound):
                    if format.value == wanted:
                        chosen = format
                        break

            name = sound_name(sound_id, sound)
            entries.append(Entry(sound_id, name, sound, chosen))

        return entries

    def _start_folder(self, session: Session) -> Path:
        last = self._memory.last_folder()
        if last:
            return Path(last)

        return session.path.parent

    def _keep_result(self, token: str, path: Path) -> None:
        with self._lock:
            self._results[token] = path
            while len(self._results) > KEPT_RESULTS:
                self._results.popitem(last=False)


class _Progress:
    """Combine file counts and partial rendering progress for export reports.

    Completed file counts are reported immediately. Partial progress across
    active renders is combined and sent at most once every SHARE_SECONDS.
    """

    def __init__(self, prepared: PreparedExport, report: _Report, running: _Running) -> None:
        self._session = prepared.session
        self._by_path = prepared.by_path
        self._report = report
        self._running = running
        self._count = (0, len(prepared.targets))
        self._sent_at = -SHARE_SECONDS

        # Rendering progress from 0 to 1 for each target path.
        self._shares: dict[str, float] = {}

    def counted(self, done: int, total: int, current: str) -> None:
        """Record completed file counts and the current export path."""
        self._count = (done, total)
        self._shares.clear()
        self._send(current)

    def rendering(self, current: str, share: float) -> None:
        """Record a file's rendering progress as a fraction from 0.0 to 1.0."""
        self._shares[current] = share
        now = time.monotonic()
        if now - self._sent_at >= SHARE_SECONDS:
            self._sent_at = now
            self._send(current)

    def _send(self, current: str) -> None:
        # Check for closed tabs on frequent export callbacks so closing the
        # source cancels its export promptly.
        if self._session.closed:
            self._running.closed = True
            self._running.cancel.set()

        shown = self._by_path.get(current)
        name = shown[1] if shown else None
        share = sum(self._shares.values())
        self._report(*self._count, name, share)
