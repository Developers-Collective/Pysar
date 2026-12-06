import logging
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from pysar_core import FileArchive, Platform, PysarCoreError
from pysar_core.exporting.dump import ExportTarget
from pysar_core.quality import Quality

from pysar.ui.common import UserError, write_atomically
from pysar.ui.jobs import CANCELLED, DONE, FAILED, ISSUES
from pysar.ui.sessions.sessions import Session
from pysar.ui.sounds.export_formats import Entry
from pysar.ui.sounds.export_options import SheetOptions
from pysar.ui.wording.errors import message_text
from pysar.ui.wording.words import plural

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class PreparedExport:
    """An export plan with named targets and their source sounds."""

    session: Session
    chosen: SheetOptions
    model: Any
    directory: Any
    targets: list[ExportTarget]
    destination: Path
    by_path: dict[str, tuple[Entry, str]]
    exporting: list[Entry]
    unexportable: list[Entry]
    converting: dict[str, tuple[Entry, Platform | None]] = field(default_factory=dict)
    banks: frozenset[str] = frozenset()

    def result(self, exported: Any, kept: list[Path], unconverted: list[dict[str, Any]]) -> dict[str, Any]:
        """Build SoundExportResult after the export finishes writing files.

        kept holds written paths relative to destination. Bank files count
        toward the first selected sound that uses the bank.

        unconverted holds failures from standalone file conversions.
        """
        written = []
        bank_count = 0
        for path in kept:
            name = path.as_posix()
            entry, _ = self.by_path[name]
            written.append({"soundId": entry.sound_id, "path": str(exported.folder / path)})
            if name in self.banks:
                bank_count += 1

        # Report one failure per sound even if several track files fail. A
        # bank failure uses the bank's name so the user can identify the file.
        failures: dict[int, dict[str, Any]] = {}
        for failure in exported.failures:
            if failure.item not in self.by_path:
                continue

            entry, shown = self.by_path[failure.item]
            name = entry.name
            if failure.item in self.banks:
                name = shown

            error = failure_text(failure.error)
            failures.setdefault(entry.sound_id, {"soundId": entry.sound_id, "name": name, "error": error})

        reported = list(failures.values())
        reported.extend(unconverted)
        for entry in self.unexportable:
            reported.append(
                {
                    "soundId": entry.sound_id,
                    "name": entry.name,
                    "error": "This kind of sound can't export to that format.",
                }
            )

        return {
            "status": "done",
            "token": self.chosen.token,
            "folder": str(self.destination),
            "written": written,
            "banks": bank_count,
            "failures": reported,
        }


def convert_files(
    session: Session, converting: dict[str, tuple[Entry, Platform | None]], root: Path, quality: Quality
) -> tuple[list[Path], list[dict[str, Any]]]:
    """Convert the session's standalone sound file to each requested format.

    converting maps output paths relative to root to the source entry and
    target platform. A platform of None selects the console from the
    extension. Return written relative paths and conversion failures with
    soundId, name and error. Errors while writing files propagate to the caller.
    """
    written = []
    failures = []
    for name, (entry, platform) in converting.items():
        path = Path(name)
        try:
            with session.lock:
                archive = session.archive
                if not isinstance(archive, FileArchive):
                    raise UserError(f"{entry.name} isn't a single sound file.")

                data = archive.converted(path.suffix, quality=quality, platform=platform)
        except (PysarCoreError, UserError) as error:
            logger.info("couldn't convert %s: %s", entry.name, error)
            message = failure_text(str(error))
            failures.append({"soundId": entry.sound_id, "name": entry.name, "error": message})
            continue

        write_atomically(root / path, data)
        written.append(path)

    return written, failures


def job_title(exporting: list[Entry], unexportable: list[Entry]) -> str:
    """Name an export's job, like "Exporting 120 sounds as WAV".

    A single selection uses its sound name, like "Exporting STRM_N_FARM_N as
    WAV". Multiple selections use their count and distinct format labels.
    """
    entries = [*exporting, *unexportable]
    what = plural(len(entries), "sound")
    if len(entries) == 1:
        what = entries[0].name

    labels = []
    for entry in exporting:
        if entry.format is not None and entry.format.label not in labels:
            labels.append(entry.format.label)

    if not labels:
        return f"Exporting {what}"

    listed = labels[0]
    if len(labels) > 1:
        listed = f"{', '.join(labels[:-1])} and {labels[-1]}"

    return f"Exporting {what} as {listed}"


def ending(result: dict[str, Any], archive_title: str, closed: bool) -> tuple[str, str, dict[str, Any]]:
    """Turn an export's result into a job's state, summary and result."""
    if result["status"] == "cancelled" or closed:
        why = f"Cancelled because {archive_title} closed." if closed else "Cancelled."
        return CANCELLED, f"{why} Nothing was written.", {}

    if result["status"] != "done":
        return FAILED, result["error"], {}

    failed = {each["soundId"] for each in result["failures"]}

    # A split sound with a track that failed doesn't count as exported.
    wrote = {each["soundId"] for each in result["written"]} - failed
    total = len(wrote | failed)
    follow = {
        "token": result["token"] if result["written"] else None,
        "folder": result["folder"],
        "written": len(wrote),
        "skipped": result["failures"],
    }
    if not wrote:
        what = "the sound"
        if total != 1:
            what = f"the {total:,} sounds"

        return FAILED, f"Couldn't export {what}.", follow

    where = _shown_folder(result["folder"])
    if failed:
        return (
            ISSUES,
            f"Exported {len(wrote):,} of {plural(total, 'sound')} to {where}. {len(failed):,} failed.",
            follow,
        )

    banks = result.get("banks", 0)
    what = plural(len(wrote), "sound")
    if banks:
        what += f" and {plural(banks, 'bank')}"

    return DONE, f"Exported {what} to {where}.", follow


def _shown_folder(folder: str) -> str:
    """Format the last two components of a folder path, like Desktop\\export.

    The path is written the way the system writes paths.
    """
    path = Path(folder)
    if path.parent.name:
        return f"{path.parent.name}{os.sep}{path.name}"

    return str(path)


def failure_text(error: str) -> str:
    """Convert an export failure into a user-facing message for the sheet."""
    if error.startswith("file already exists"):
        return "A file with this name already exists."

    if not error:
        return "Couldn't export this sound."

    message = message_text(error)
    return f"{message[:1].upper()}{message[1:]}."
