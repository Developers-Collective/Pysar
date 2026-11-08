"""Compare an archive's versions for the History view and the sound inspector (pysar_core.patches.compare()).

desktop.getVersionChanges lists what a version changed compared with the one before it. desktop.compareVersions
compares any two versions, or a version with the archive as it is now. desktop.getSoundVersions lists the versions
that changed one sound and how. desktop.revertChange undoes one change of a version in the archive as it is, as a new
edit. It applies the patch from the version back to the one before it, only what concerns that item.

Each change has the changed settings with their values before and after. Comparisons of two saved versions are kept
by the version store and in memory, so each is worked out once, one at a time. The inspector asks on every sound it
shows. Opening an archive from a version is the slow part. The last one compared with the archive as it is stays open
for the next comparison.
"""

import dataclasses
import threading
from collections.abc import Callable
from typing import Any

from gui_lib import Window
from pysar_core.model import SoundArchive
from pysar_core.model.items import list_name
from pysar_core.opening import open_data
from pysar_core.patches import Changes, ItemChange, Outcome, apply, compare, make_patch

from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.archives.shown_values import setting_values
from pysar.ui.archives.versions import Versions, own_file
from pysar.ui.common import UserError

# Names the form of the kept comparisons. A new form compares the versions again.
FORM = "changes-1"


class VersionChanges:
    def __init__(self, sessions: Sessions, versions: Versions, on_edit: Callable[[], None] = lambda: None) -> None:
        self._sessions = sessions
        self._versions = versions
        self._on_edit = on_edit
        # (session id, version, archive) of the version last compared with the archive as it is
        self._opened: tuple[str, str, SoundArchive] | None = None
        # Comparisons of saved versions by session and key
        self._kept: dict[tuple[str, str], list[dict[str, Any]]] = {}
        self._comparing = threading.Lock()

    def expose(self, window: Window) -> None:
        expose = window.content.expose
        expose("desktop.getVersionChanges", lambda args: self.version_changes(args[0], args[1]))
        expose("desktop.compareVersions", lambda args: self.compare(args[0], args[1], args[2]))
        expose("desktop.getSoundVersions", lambda args: self.sound_versions(args[0], args[1]))
        expose("desktop.revertChange", lambda args: self.revert(*args))

    def close_session(self, session_id: str) -> None:
        if self._opened is not None and self._opened[0] == session_id:
            self._opened = None
        for key in [key for key in self._kept if key[0] == session_id]:
            del self._kept[key]

    def version_changes(self, session_id: str, version: str) -> list[dict[str, Any]] | None:
        """List what a version changed compared with the version before it. None for the original."""
        listed = self._listed(session_id)
        if version not in listed or listed.index(version) == len(listed) - 1:
            return None
        return self.compare(session_id, listed[listed.index(version) + 1], version)

    def compare(self, session_id: str, earlier: str, later: str | None) -> list[dict[str, Any]]:
        """List what changed from one version to another. A later of None is the archive as it is, unsaved work too."""
        session = self._session(session_id)
        if later is not None:
            return self._saved_changes(session, earlier, later, {})
        opened = self._opened
        if opened is None or opened[:2] != (session_id, earlier):
            opened = (session_id, earlier, open_version(self._versions, session, earlier))
            self._opened = opened
        base = opened[2]
        with session.lock:
            edited = session.archive.model
            return _rows(compare(base, edited), base, edited)

    def revert(self, session_id: str, earlier: str, later: str, change: dict[str, Any]) -> list[dict[str, Any]]:
        """Undo one change that a saved version made, in the archive as it is. Returns what each operation did.

        change is one of compare()'s rows for earlier to later.

        Raises:
            UserError: If nothing of the change can be undone, like a change of a group's entries.
        """
        session = self._session(session_id)
        after = open_version(self._versions, session, later)
        before = open_version(self._versions, session, earlier)
        patch, _ = make_patch(after, before, "", game_data=True)
        # The patch goes from later back to earlier, so it names items as later has them
        name = change.get("to") or change.get("name")
        operations = [op for op in patch.operations if op.kind == change.get("list") and op.name == name]
        if not operations:
            raise UserError("This change can't be reverted.")
        with session.lock:
            outcomes = apply(dataclasses.replace(patch, operations=operations), session.archive.model,
                             f"Revert {name or 'player limits'}")
        self._on_edit()
        return [outcome_row(outcome) for outcome in outcomes]

    def sound_versions(self, session_id: str, sound_id: int) -> list[dict[str, Any]]:
        """List the saved versions that changed a sound, the newest first, each with its change.

        Follows the sound back through renames to the version that added it.
        """
        session = self._session(session_id)
        with session.lock:
            sounds = session.archive.model.sounds
            name = sounds[sound_id].name if 0 <= sound_id < len(sounds) else None
        listed = self._versions.versions(session_id) or []
        found: list[dict[str, Any]] = []
        opened: dict[str, SoundArchive] = {}
        for later, earlier in zip(listed, listed[1:], strict=False):
            if name is None:
                break
            rows = self._saved_changes(session, earlier["id"], later["id"], opened)
            row = next((row for row in rows if row["list"] == "sounds" and (row["to"] or row["name"]) == name), None)
            if row is None:
                continue
            found.append({"version": later["id"], "versionName": later["name"], "created": later["created"],
                          "change": row})
            if row["change"] == "added":
                break
            name = row["name"]
        return found

    def _saved_changes(self, session: Session, earlier: str, later: str,
                       opened: dict[str, SoundArchive]) -> list[dict[str, Any]]:
        """Compare two saved versions, or take the kept comparison.

        Args:
            opened: Versions opened before, reused and added to. Only the latest one is kept, which suits walking
                through consecutive versions.
        """
        key = f"{FORM}-{earlier}-{later}"
        kept = self._kept.get((session.id, key))
        if kept is not None:
            return kept
        with self._comparing:
            return self._compared(session, earlier, later, key, opened)

    def _compared(self, session: Session, earlier: str, later: str, key: str,
                  opened: dict[str, SoundArchive]) -> list[dict[str, Any]]:
        kept = self._kept.get((session.id, key)) or self._versions.kept_changes(session.id, key)
        if kept is not None:
            self._kept[session.id, key] = kept
            return kept
        archives = {}
        for version in (earlier, later):
            known = opened.get(version)
            archives[version] = known if known is not None else open_version(self._versions, session, version)
        opened.clear()
        opened[earlier] = archives[earlier]
        rows = _rows(compare(archives[earlier], archives[later]), archives[earlier], archives[later])
        self._versions.keep_changes(session.id, key, rows)
        self._kept[session.id, key] = rows
        return rows

    def _listed(self, session_id: str) -> list[str]:
        """The archive's versions, the newest first"""
        return [each["id"] for each in self._versions.versions(session_id) or []]

    def _session(self, session_id: str) -> Session:
        session = self._sessions.get(session_id)
        if not own_file(session):
            raise UserError("Versions of archives inside a ROM aren't supported yet.")
        return session


def outcome_row(outcome: Outcome) -> dict[str, Any]:
    """A patch operation's outcome as the page shows it (PatchOutcome in web/shared/sidebar.ts)"""
    operation = outcome.operation
    return {
        "action": operation.action.value,
        "kind": operation.kind,
        "name": operation.name,
        "to": operation.details.get("to"),
        "settings": list(operation.details.get("settings", {})),
        "skip": outcome.skip.value if outcome.skip is not None else None,
        "detail": outcome.detail,
        "notes": list(outcome.notes),
    }


def open_version(versions: Versions, session: Session, version: str) -> SoundArchive:
    """Open an archive from one of its versions, with its external files as they were then."""
    data = versions.read(session.id, version)
    if data is None:
        raise UserError("The original version isn't ready. Try again shortly.")
    opened = open_data(data, session.path)
    if not isinstance(opened, SoundArchive):
        raise SessionError(f"version {version!r} of {session.title!r} isn't a sound archive")
    files = versions.read_files(session.id, version)
    for file in [*opened.files, *opened.wave_archives]:
        then = files.get(file.external_path) if file.external_path is not None else None
        if then is not None and file.is_empty:
            file.hold_data(then)
    return opened


def _rows(changes: Changes, base: SoundArchive, edited: SoundArchive) -> list[dict[str, Any]]:
    """The changes as the page lists them: by item in list order, then changed file data and the player limits."""
    rows = []
    for change in changes.items:
        item = change.edited if change.edited is not None else change.base
        rows.append({
            "change": "added" if change.base is None else "removed" if change.edited is None else "changed",
            "list": list_name(type(item)),
            "type": type(item).__name__,
            "name": change.base.name if change.base is not None else item.name,
            "to": change.edited.name if change.renamed else None,
            "settings": list(change.settings),
            "values": _item_values(change),
        })
    for file in changes.files:
        owner = file.owners[0] if file.owners else (None, None, ())
        rows.append({"change": "data", "list": owner[0], "type": None, "name": owner[1], "to": None, "settings": [],
                     "values": []})
    if changes.limits:
        rows.append({"change": "changed", "list": "limits", "type": None, "name": None, "to": None, "settings": [],
                     "values": setting_values("", base.limits, edited.limits)})
    return rows


def _item_values(change: ItemChange) -> list[dict[str, Any]]:
    values = []
    for setting in change.settings:
        if hasattr(change.base, setting) and hasattr(change.edited, setting):
            values += setting_values(setting, getattr(change.base, setting), getattr(change.edited, setting))
    return values
