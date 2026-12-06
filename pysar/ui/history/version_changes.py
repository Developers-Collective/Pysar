import dataclasses
import threading
from collections.abc import Callable
from typing import Any

from gui_lib import Window
from pysar_core.model import SoundArchive
from pysar_core.model.items import list_name
from pysar_core.opening import open_data
from pysar_core.patches import Changes, ItemChange, Outcome, apply, compare, make_patch

from pysar.ui.common import UserError, expose_rpcs, rpc
from pysar.ui.history.edit_history import setting_values
from pysar.ui.history.version_branches import own_file
from pysar.ui.history.versions import Versions
from pysar.ui.sessions.sessions import Session, SessionError, Sessions

# Change this key when the comparison format changes to invalidate old results.
FORM = "changes-1"


class VersionChanges:
    """Compare saved archive versions and revert selected changes.

    Saved comparisons are cached. Comparisons with the current archive include
    unsaved changes and are calculated against its current model.
    """

    def __init__(self, sessions: Sessions, versions: Versions, on_edit: Callable[[], None] = lambda: None) -> None:
        self._sessions = sessions
        self._versions = versions
        self._on_edit = on_edit

        # Retain the last decoded version for repeated comparisons with the
        # current archive. The tuple holds its session ID and version ID too.
        self._opened: tuple[str, str, SoundArchive] | None = None

        self._kept: dict[tuple[str, str], list[dict[str, Any]]] = {}
        self._comparing = threading.Lock()

    def expose(self, window: Window) -> None:
        expose_rpcs(self, window)

    def close_session(self, session_id: str) -> None:
        if self._opened is not None and self._opened[0] == session_id:
            self._opened = None
        for key in tuple(self._kept):
            if key[0] == session_id:
                del self._kept[key]

    @rpc("desktop.getVersionChanges")
    def version_changes(self, session_id: str, version: str) -> list[dict[str, Any]] | None:
        """List what a version changed compared with the version before it.

        The result is None for the archive's original version, because no
        version came before it. It's also None for an unknown version.
        """
        versions = self._versions.versions(session_id) or []
        listed = [each["id"] for each in versions]
        if version not in listed or listed.index(version) == len(listed) - 1:
            return None

        return self.compare(session_id, listed[listed.index(version) + 1], version)

    @rpc("desktop.compareVersions")
    def compare(self, session_id: str, earlier: str, later: str | None) -> list[dict[str, Any]]:
        """List what changed from the version earlier to the version later.

        Pass None as later to compare with the archive as it is now,
        including its unsaved edits.
        """
        session = self._session(session_id)
        if later is not None:
            return self._saved_changes(session, earlier, later, {})

        opened = self._opened
        if opened is None or opened[:2] != (session_id, earlier):
            archive = open_version(self._versions, session, earlier)
            opened = (session_id, earlier, archive)
            self._opened = opened
        base = opened[2]
        with session.lock:
            edited = session.archive.model
            changes = compare(base, edited)
            return _rows(changes, base, edited)

    @rpc("desktop.revertChange")
    def revert(self, session_id: str, earlier: str, later: str, change: dict[str, Any]) -> list[dict[str, Any]]:
        """Revert a selected version change in the currently open archive.

        Pass a change row returned by comparing earlier and later. The reverse
        patch is applied as a new edit rather than replacing the archive with
        the earlier version.

        Returns:
            One row per patch operation that says what it did.

        Raises:
            UserError: If nothing of the change can be undone, like a
                change of a group's entries.
        """
        session = self._session(session_id)
        after = open_version(self._versions, session, later)
        before = open_version(self._versions, session, earlier)
        patch, _ = make_patch(after, before, "", game_data=True)

        # A reverse patch uses the names from the later version.
        name = change.get("to") or change.get("name")
        operations = [op for op in patch.operations if op.kind == change.get("list") and op.name == name]
        if not operations:
            raise UserError("This change can't be reverted.")

        selected = dataclasses.replace(patch, operations=operations)
        with session.lock:
            outcomes = apply(selected, session.archive.model, f"Revert {name or 'player limits'}")
        self._on_edit()
        return [outcome_row(outcome) for outcome in outcomes]

    @rpc("desktop.getSoundVersions")
    def sound_versions(self, session_id: str, sound_id: int) -> list[dict[str, Any]]:
        """List the saved versions that changed a sound, each with its change.

        The newest version comes first. The sound is followed back through
        renames to the version that added it.

        Return an empty list for archives without a saved file of their own,
        such as archives inside a ROM.
        """
        session = self._sessions.get(session_id)
        if not own_file(session):
            return []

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
            row = None
            for each in rows:
                if each["list"] == "sounds" and (each["to"] or each["name"]) == name:
                    row = each
                    break

            if row is None:
                continue

            found.append(
                {"version": later["id"], "versionName": later["name"], "created": later["created"], "change": row}
            )
            if row["change"] == "added":
                break

            name = row["name"]
        return found

    def _saved_changes(
        self, session: Session, earlier: str, later: str, opened: dict[str, SoundArchive]
    ) -> list[dict[str, Any]]:
        """Return the cached comparison of two saved versions or calculate it.

        Args:
            opened: Previously decoded versions available for reuse. After a
                new comparison, only earlier remains in this dictionary so it
                can be reused while walking backwards through versions.
        """
        key = f"{FORM}-{earlier}-{later}"
        kept = self._kept.get((session.id, key))
        if kept is not None:
            return kept

        with self._comparing:
            return self._compared(session, earlier, later, key, opened)

    def _compared(
        self, session: Session, earlier: str, later: str, key: str, opened: dict[str, SoundArchive]
    ) -> list[dict[str, Any]]:
        kept = self._kept.get((session.id, key)) or self._versions.kept_changes(session.id, key)
        if kept is not None:
            self._kept[session.id, key] = kept
            return kept

        archives = {}
        for version in (earlier, later):
            known = opened.get(version)
            if known is None:
                known = open_version(self._versions, session, version)
            archives[version] = known
        opened.clear()
        opened[earlier] = archives[earlier]
        base, edited = archives[earlier], archives[later]
        changes = compare(base, edited)
        rows = _rows(changes, base, edited)
        self._versions.keep_changes(session.id, key, rows)
        self._kept[session.id, key] = rows
        return rows

    def _session(self, session_id: str) -> Session:
        session = self._sessions.get(session_id)
        if not own_file(session):
            raise UserError("Versions of archives inside a ROM aren't supported yet.")

        return session


def outcome_row(outcome: Outcome) -> dict[str, Any]:
    """Turn a patch operation's outcome into the page's PatchOutcome row."""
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
    """Decode a saved archive version with its recorded external file contents.

    Stored external data is attached to unloaded file references. The result
    is a separate model and does not replace the session's current archive.
    """
    data = versions.read(session.id, version)
    if data is None:
        raise UserError("The original version isn't ready. Try again shortly.")

    opened = open_data(data, session.path)
    if not isinstance(opened, SoundArchive):
        raise SessionError(f"version {version!r} of {session.title!r} isn't a sound archive")

    files = versions.read_files(session.id, version)
    for file in [*opened.files, *opened.wave_archives]:
        if file.external_path is None:
            continue

        then = files.get(file.external_path)
        if then is not None and file.is_empty:
            file.hold_data(then)
    return opened


def _rows(changes: Changes, base: SoundArchive, edited: SoundArchive) -> list[dict[str, Any]]:
    """Turn the changes into the rows that the page lists.

    The items come first in list order, then the changed file data and then
    the player limits.
    """
    rows = []
    for change in changes.items:
        if change.base is None:
            action = "added"
        elif change.edited is None:
            action = "removed"
        else:
            action = "changed"
        item = change.edited if change.edited is not None else change.base
        rows.append(
            {
                "change": action,
                "list": list_name(type(item)),
                "type": type(item).__name__,
                "name": change.base.name if change.base is not None else item.name,
                "to": change.edited.name if change.renamed else None,
                "settings": list(change.settings),
                "values": _item_values(change),
            }
        )
    for file in changes.files:
        owner = file.owners[0] if file.owners else (None, None, ())
        rows.append(
            {
                "change": "data",
                "list": owner[0],
                "type": None,
                "name": owner[1],
                "to": None,
                "settings": [],
                "values": [],
            }
        )
    if changes.limits:
        rows.append(
            {
                "change": "changed",
                "list": "limits",
                "type": None,
                "name": None,
                "to": None,
                "settings": [],
                "values": setting_values("", base.limits, edited.limits),
            }
        )
    return rows


def _item_values(change: ItemChange) -> list[dict[str, Any]]:
    values = []
    for setting in change.settings:
        if hasattr(change.base, setting) and hasattr(change.edited, setting):
            before = getattr(change.base, setting)
            after = getattr(change.edited, setting)
            values.extend(setting_values(setting, before, after))
    return values
