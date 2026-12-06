import json
import locale
import logging
import platform
import secrets
import sys
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pysar_core

from pysar.ui.app.settings import Settings
from pysar.ui.history.edit_history import Steps, steps_of
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.reports.bundle import log_tail, scrubber
from pysar.ui.reports.runs import Ended
from pysar.ui.reports.trail import Trail, trail_text
from pysar.ui.sessions.archive_state import is_read_only
from pysar.ui.sessions.sessions import Session, Sessions

logger = logging.getLogger(__name__)

# Maximum wait for an archive's lock, in seconds. A stalled operation may
# hold the lock, so the report must still be generated without its edits.
LOCK_SECONDS = 2.0

# The settings a report leaves out. A MIDI device can carry its owner's name.
PRIVATE_SETTINGS = frozenset({"midiInput"})


@dataclass(frozen=True)
class Draft:
    """A report ready to save as a zip: its text files by name.

    kind is "problem" for a report from the Help menu, "error" for one about
    an error the page showed, and "crash" or "freeze" for one about the last
    run. Paths and open archive filenames are anonymized before saving.
    """

    id: str
    kind: str
    files: dict[str, str]


@dataclass(frozen=True)
class _Archive:
    """Diagnostic text describing one archive's state and edit history."""

    about: list[str]
    edits: str


class Gathering:
    """Collect diagnostic text from the app, its archives and activity history.

    Reports describe archive state without loading idle archives. Personal
    paths and known archive filenames are anonymized before a draft is returned.
    """

    def __init__(self, sessions: Sessions, settings: Settings, trail: Trail, log_file: Path, version: str) -> None:
        self._sessions = sessions
        self._settings = settings
        self._trail = trail
        self._log_file = log_file
        self._version = version

    def draft(self, error: dict[str, str] | None, ended: Ended | None) -> Draft:
        """Collect anonymized diagnostic text as a report draft.

        Pass error with text and details keys for an error shown by the page.
        Pass ended to include a previous run's steps and stacks. Pass None for
        both to report on the current run without a specific error.
        """
        made = time.time()
        report_id = secrets.token_hex(3).upper()
        if ended is not None:
            kind = ended.kind
        elif error is not None:
            kind = "error"
        else:
            kind = "problem"

        sessions = self._sessions.all()
        archives = []
        for index, session in enumerate(sessions, 1):
            archives.append(self._described(session, f"Archive {index}"))
        filenames = [session.title for session in sessions]
        filenames += [Path(session.inside).name for session in sessions if session.inside]
        scrub = scrubber(filenames=filenames)

        # Keep user actions and host calls in separate files with the same time
        # reference. Frequent calls must not bury the user's actions.
        if ended is not None:
            steps, until = ended.steps, ended.at
        else:
            steps, until = self._trail.steps(), made
        actions = [step for step in steps if step.kind != "call"]
        calls = [step for step in steps if step.kind == "call"]
        edits = [archive.edits for archive in archives if archive.edits]
        files = {
            "about.txt": self._about(report_id, made, archives, error, ended),
            "actions.txt": trail_text(actions, until),
            "edits.txt": "\n".join(edits),
            "calls.txt": trail_text(calls, until),
            "ui.log": log_tail(self._log_file),
        }
        if ended is not None:
            files["crash.txt"] = ended.stacks

        scrubbed = {name: scrub(text) for name, text in files.items() if text.strip()}
        return Draft(report_id, kind, scrubbed)

    def _about(
        self,
        report_id: str,
        made: float,
        archives: list[_Archive],
        error: dict[str, str] | None,
        ended: Ended | None,
    ) -> str:
        """Format the report, system and archive summary for about.txt."""
        build = "packaged" if getattr(sys, "frozen", False) else "source"
        lines = [
            f"Pysar problem report {report_id}, made {_time(made)}",
            "",
            f"Pysar {self._version} ({build})",
            f"pysar_core {getattr(pysar_core, '__version__', 'unknown')}",
            f"Python {platform.python_version()}",
            f"{platform.platform()}, locale {_locale()}",
        ]
        if ended is not None:
            what = "crashed" if ended.kind == "crash" else "stopped responding"
            lines += ["", f"About the last run: Pysar {ended.version} {what} at {_time(ended.at)}."]

        if error is not None:
            lines.extend(("", "About this error:"))
            for text in (error["text"], error["details"]):
                if text.strip():
                    lines.extend(f"  {line}" for line in text.splitlines())

        lines.extend(("", "Settings:"))
        for key, value in self._settings.all().items():
            if key not in PRIVATE_SETTINGS:
                lines.append(f"  {key}: {json.dumps(value)}")
        lines.extend(("", "Open archives:" if archives else "No archives open."))
        for archive in archives:
            lines.extend(archive.about)

        return "\n".join(lines) + "\n"

    def _described(self, session: Session, label: str) -> _Archive:
        """Collect diagnostic state or record why the archive could not be read.

        Failure to inspect one archive must not prevent the rest of the report
        from being generated.
        """
        try:
            return self._archive(session, label)
        except Exception as error:  # The report is how this bug gets found.
            logger.warning("couldn't describe %s for a report", label, exc_info=True)
            return _Archive([f"  {label}", f"    couldn't be described: {type(error).__name__}"], "")

    def _archive(self, session: Session, label: str) -> _Archive:
        """Describe archive state without loading an idle archive.

        Wait at most LOCK_SECONDS for the session lock. If the archive stays
        busy, omit its state and edit history.
        """
        about = [f"  {label}"]

        if session.sleeping:
            return _Archive([*about, "    unloaded while idle, without edits"], "")

        if not session.lock.acquire(timeout=LOCK_SECONDS):
            return _Archive([*about, "    busy with other work, so its edits aren't listed"], "")

        try:
            archive = session.archive
            history = archive.history
            steps = steps_of(history)
            facts = [f"{archive.family.display_name}, {platform_name(archive)}, version {archive.version}"]
            if is_read_only(archive):
                facts.append("read-only")
            if history.is_modified:
                facts.append("unsaved changes")
            if session.damaged:
                facts.append("read past damage")
        finally:
            session.lock.release()

        about.append("    " + ", ".join(facts))
        edits = ""
        if steps and steps.descriptions:
            edits = edits_text(label, steps)

        return _Archive(about, edits)


def edits_text(name: str, steps: Steps) -> str:
    """Format an archive's edit history for the report's edits.txt.

    Each edit gets its number and description, with the settings it changed
    below. Undone edits say so, and a line marks where the archive was
    saved.
    """
    lines = [name]
    if steps.trimmed:
        lines.append("The history dropped its oldest edits.")

    for index, description in enumerate(steps.descriptions):
        if steps.saved == index:
            lines.append("      -- saved")

        undone = "  (undone)" if index >= steps.current else ""
        lines.append(f"{index + 1:>4}  {description}{undone}")
        for row in steps.settings[index]:
            before, after = _shown(row["before"]), _shown(row["after"])
            lines.append(f"        {row['setting']}: {before} -> {after}")

    if steps.saved == len(steps.descriptions):
        lines.append("      -- saved")

    return "\n".join(lines) + "\n"


def _shown(value: Any) -> str:
    if isinstance(value, str):
        return value

    return json.dumps(value)


def _time(seconds: float) -> str:
    return datetime.fromtimestamp(seconds, UTC).strftime("%Y-%m-%d %H:%M UTC")


def _locale() -> str:
    # Python can't name some locales the system reports, like a bare UTF-8.
    try:
        return locale.getlocale()[0] or "unknown"
    except ValueError:
        return "unknown"
