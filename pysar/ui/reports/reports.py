import threading
from pathlib import Path
from typing import Any

from gui_lib import FileType, Window

from pysar.ui.common import UserError, expose_rpcs, rpc
from pysar.ui.reports.bundle import zipped
from pysar.ui.reports.gathering import Draft, Gathering
from pysar.ui.reports.runs import drop_ended, last_ended
from pysar.ui.reports.trail import Trail
from pysar.ui.sessions.archive_files import reveal_path
from pysar.ui.wording.errors import refused

REPORT_FILES = FileType("Zip archive", ("zip",))

# Maximum number of report drafts retained. Older drafts are removed if a
# closed page has not explicitly discarded them.
DRAFTS = 4

GONE = "This report is closed. Start a new one."


class Reports:
    """Manage problem report drafts and save them as local ZIP files.

    Keep up to DRAFTS reports in memory until the user saves or discards them.
    Reports about a previous crash or freeze read the saved diagnostic record
    from runs. The service does not upload reports.
    """

    def __init__(self, gathering: Gathering, trail: Trail, runs: Path) -> None:
        self._gathering = gathering
        self._trail = trail
        self._runs = runs
        self._lock = threading.Lock()
        self._drafts: dict[str, Draft] = {}
        self._saved: dict[str, Path] = {}

    def follow(self, window: Window) -> None:
        """Record host calls and user actions reported by the window's page."""
        self._trail.watch(window)

        def note_actions(args: list[Any]) -> None:
            entries = args[0] if args else None
            self._trail.note(window, entries)

        window.content.expose("desktop.noteActions", note_actions)

    def expose(self, window: Window) -> None:
        expose_rpcs(self, window)

    @rpc("desktop.prepareReport")
    def prepare(self, context: Any = None) -> dict[str, Any]:
        """Collect a new report for the report sheet.

        Pass context with an error dictionary containing text and details for
        an error shown by the page. Use {"ended": True} for the previous crash
        or freeze, or None for a report from the Help menu.

        Return the report's id and kind, and the name and size in bytes of
        each file in it.
        """
        context = context if isinstance(context, dict) else {}
        ended = None
        if context.get("ended"):
            ended = last_ended(self._runs)
        error = _error_of(context.get("error"))
        draft = self._gathering.draft(error, ended)
        with self._lock:
            self._drafts[draft.id] = draft
            while len(self._drafts) > DRAFTS:
                self._drafts.pop(next(iter(self._drafts)))

        files = []
        for name, text in draft.files.items():
            size = len(text.encode("utf-8"))
            files.append({"name": name, "size": size})

        return {"id": draft.id, "kind": draft.kind, "files": files}

    @rpc("desktop.saveReport", pass_window=True)
    def save(self, report_id: Any, window: Window) -> dict[str, str] | None:
        """Ask for a destination and save the report as a ZIP file.

        Return {"name": filename} after saving or None if the user cancels.
        Saving a crash or freeze report also dismisses the previous run's
        notice. The saved draft is removed from memory.
        """
        draft = self._draft(report_id)
        downloads = Path.home() / "Downloads"
        directory = downloads if downloads.is_dir() else None
        chosen = window.save_dialog([REPORT_FILES], name=f"pysar-report-{draft.id}.zip", directory=directory)
        if chosen is None:
            return None

        try:
            data = zipped(draft.files)
            chosen.write_bytes(data)
        except OSError as error:
            raise refused(error, f"Couldn't save {chosen.name}") from error

        if draft.kind in ("crash", "freeze"):
            drop_ended(self._runs)

        with self._lock:
            self._drafts.pop(draft.id, None)
            self._saved[draft.id] = chosen
        return {"name": chosen.name}

    @rpc("desktop.revealReport")
    def reveal(self, report_id: Any) -> None:
        """Show a saved report in the file manager."""
        path = None
        with self._lock:
            if isinstance(report_id, str):
                path = self._saved.get(report_id)
        if path is None or not path.exists():
            raise UserError("Pysar can't find the saved report. It may have been moved or deleted.")

        reveal_path(path)

    @rpc("desktop.discardReport")
    def discard(self, report_id: Any) -> None:
        with self._lock:
            self._drafts.pop(report_id, None)

    @rpc("desktop.getEndedRun")
    def ended(self) -> dict[str, Any] | None:
        """Return the previous crash or freeze notice, or None.

        kind is "crash" or "freeze", and at counts seconds since the epoch.
        """
        ended = last_ended(self._runs)
        if ended is None:
            return None

        return {"kind": ended.kind, "at": ended.at}

    @rpc("desktop.dismissEndedRun")
    def dismiss(self) -> None:
        drop_ended(self._runs)

    def _draft(self, report_id: Any) -> Draft:
        if not isinstance(report_id, str):
            raise UserError(GONE)

        with self._lock:
            draft = self._drafts.get(report_id)
        if draft is None:
            raise UserError(GONE)

        return draft


def _error_of(value: Any) -> dict[str, str] | None:
    """Extract a page error's text and details, or return None."""
    if not isinstance(value, dict) or not isinstance(value.get("text"), str):
        return None

    details = value.get("details")
    details = details[:20_000] if isinstance(details, str) else ""
    return {"text": value["text"][:2000], "details": details}
