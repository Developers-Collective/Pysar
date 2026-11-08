"""Keep each archive file's versions and back up unsaved work (version_store.py).

Versions connects the store to the archives. Opening a file attaches it to its base, a new one for a file the store
doesn't know. Saving adds a version. Unsaved work is snapshotted once the editing pauses for QUIET_SECONDS, and at
least every LONGEST_SECONDS while it goes on. Saving, closing a tab or undoing back to the saved state drops the
snapshot. One left over at the next start is offered back (desktop.getRecoveries).

External files, like streams, are kept as the store describes. Saving keeps a file's original right before writing
over it, and its new content with the version. Snapshots keep the unsaved content an archive holds. Restoring a
version or recovering unsaved work gives the archive back the content that differs from the file on disk.

Branches work like git's, with the archive's file as the working copy. Saving adds to the current branch. Switching
to another branch writes its newest version to the file, external files too, and opens it again in the tab. Content
on disk that Pysar didn't save is kept as a version of the current branch first, so a switch never loses it.

Only archives saved as a file of their own get recovery snapshots and branches. A folder archive has no versions yet.

All store work runs on one background thread, in the order it was asked for.
"""

import hashlib
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from gui_lib import Window
from pysar_core.model import SoundArchive
from pysar_core.model.external_files import find_external_file, write_external_file

from pysar.ui.archives.archives import Archives
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.archives.state_cache import Hashing
from pysar.ui.archives.version_store import VersionStore
from pysar.ui.common import UserError, write_atomically

logger = logging.getLogger(__name__)

QUIET_SECONDS = 5.0
LONGEST_SECONDS = 30.0


class Versions:
    def __init__(self, sessions: Sessions, archives: Archives, store: VersionStore) -> None:
        self._sessions = sessions
        self._archives = archives
        self._store = store
        self._jobs = ThreadPoolExecutor(max_workers=1, thread_name_prefix="pysar-versions")
        self._lock = threading.Lock()
        # close() stopped the worker
        self._closed = False
        # The base of each session's file, once known
        self._bases: dict[str, str] = {}
        # Pending snapshots by session: the timer and when the unsaved work started waiting for one
        self._pending: dict[str, tuple[threading.Timer, float]] = {}
        # The history revision of each session's last snapshot
        self._snapshotted: dict[str, int] = {}
        # Sessions that may have a snapshot, from when one is due until it's dropped
        self._backed_up: set[str] = set()
        # The external files a save in progress writes, by session
        self._writing: dict[str, dict[str, bytes]] = {}
        archives.opened.connect(self._opened)
        archives.saving.connect(self._saving)
        archives.saved.connect(self._saved)
        archives.changed.connect(lambda archives: self._edited())

    def expose(self, window: Window) -> None:
        expose = window.content.expose
        expose("desktop.getVersions", lambda args: self.versions(args[0]))
        expose("desktop.restoreVersion", lambda args: self.restore(args[0], args[1], window))
        expose("desktop.renameVersion", lambda args: self.rename(*args))
        expose("desktop.getRecoveries", lambda args: self.recoveries())
        expose("desktop.recover", lambda args: self.recover(args[0], window))
        expose("desktop.discardRecovery", lambda args: self.discard_recovery(args[0]))
        expose("desktop.getBranches", lambda args: self.branches(args[0]))
        expose("desktop.createBranch", lambda args: self.create_branch(args[0], args[1], args[2], window))
        expose("desktop.switchBranch", lambda args: self.switch_branch(args[0], args[1], window))
        expose("desktop.renameBranch", lambda args: self.rename_branch(*args))
        expose("desktop.deleteBranch", lambda args: self.delete_branch(args[0], args[1], window))

    def close_session(self, session_id: str) -> None:
        """Drop a closed archive's snapshot. Its work was saved or the user discarded it."""
        with self._lock:
            base = self._bases.pop(session_id, None)
            pending = self._pending.pop(session_id, None)
            self._snapshotted.pop(session_id, None)
            self._backed_up.discard(session_id)
            shared = base in self._bases.values()
        if pending is not None:
            pending[0].cancel()
        # The archives of a ROM share their file's base and snapshot
        if base is not None and not shared:
            self._later(self._store.drop_recovery, base)

    def versions(self, session_id: str) -> list[dict[str, Any]] | None:
        """An archive's versions, the newest first. None while its file isn't attached yet, or has no versions."""
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return None
        found = self._jobs.submit(self._store.versions, base).result()
        return [{"id": version.id, "name": version.name, "kind": version.kind, "created": version.created,
                 "size": version.size, "path": version.path, "parent": version.parent, "branch": version.branch}
                for version in reversed(found)]

    def branches(self, session_id: str) -> dict[str, Any] | None:
        """The archive's branches in the order they were made and the current one. None like versions()."""
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return None
        found, current = self._jobs.submit(self._store.branches, base).result()
        return {"current": current,
                "branches": [{"name": branch.name, "head": branch.head, "start": branch.start} for branch in found]}

    def create_branch(self, session_id: str, name: str, at: str | None, window: Window | None = None) -> bool:
        """Make a branch at a version and switch to it. Returns whether it was made.

        At the current branch's newest version, or with at None, unsaved changes stay and go to the new branch on the
        next save. At an older version the file switches to it like switch_branch(), asking about unsaved changes.
        """
        session, base = self._own(session_id)
        head = self._jobs.submit(self._store.head, base).result()
        older = at is not None and at != head.id
        if older and not self._may_leave(session, window):
            return False
        if older:
            self._jobs.submit(self._keep_outside, base, session.path).result()
        try:
            self._jobs.submit(self._store.create_branch, base, name, at or head.id).result()
        except ValueError as error:
            raise UserError(_branch_name_problem(name, error)) from error
        if older:
            self._check_out(session, base, at, window)  # type: ignore[arg-type]
        self._tell(session_id)
        return True

    def switch_branch(self, session_id: str, name: str, window: Window | None = None) -> bool:
        """Switch the file to a branch's newest version, asking about unsaved changes first. Returns whether it did."""
        session, base = self._own(session_id)
        if not self._may_leave(session, window):
            return False
        self._jobs.submit(self._keep_outside, base, session.path).result()
        branch = self._jobs.submit(self._store.switch_branch, base, name).result()
        self._check_out(session, base, branch.head, window)
        self._tell(session_id)
        return True

    def rename_branch(self, session_id: str, name: str, new_name: str) -> None:
        _, base = self._own(session_id)
        try:
            self._jobs.submit(self._store.rename_branch, base, name, new_name).result()
        except ValueError as error:
            raise UserError(_branch_name_problem(new_name, error)) from error
        self._tell(session_id)

    def delete_branch(self, session_id: str, name: str, window: Window | None = None) -> bool:
        """Delete a branch after asking. Its versions no other branch leads to go too. Returns whether it did."""
        _, base = self._own(session_id)
        if window is not None and window.message_box(
                f"Delete \u201c{name}\u201d?", "Versions unique to this branch will also be deleted.",
                ("Delete", "Cancel"), default=1, cancel=1, destructive=0) != 0:
            return False
        try:
            self._jobs.submit(self._store.delete_branch, base, name).result()
        except ValueError as error:
            raise UserError("Switch to another branch to delete this one.") from error
        self._tell(session_id)
        return True

    def read(self, session_id: str, version: str) -> bytes | None:
        """A version's file content. None while the archive's file isn't attached yet, or has no versions.

        Raises:
            KeyError: If the file has no such version.
        """
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return None
        return self._jobs.submit(self._store.read, base, version).result()

    def read_files(self, session_id: str, version: str) -> dict[str, bytes]:
        """The content of the external files Pysar saved over, as of a version, by stored path."""
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return {}

        def read() -> dict[str, bytes]:
            return {path: self._store.read_file(base, sha) for path, sha in self._store.files_at(base, version).items()}

        return self._jobs.submit(read).result()

    def kept_changes(self, session_id: str, key: str) -> Any:
        """A comparison of two of the archive's versions kept before (VersionStore.kept_changes()), or None."""
        with self._lock:
            base = self._bases.get(session_id)
        return self._jobs.submit(self._store.kept_changes, base, key).result() if base is not None else None

    def keep_changes(self, session_id: str, key: str, changes: Any) -> None:
        with self._lock:
            base = self._bases.get(session_id)
        if base is not None:
            self._later(self._store.keep_changes, base, key, changes)

    def _own(self, session_id: str) -> tuple[Session, str]:
        """An archive saved as a file of its own and its base, for the branch actions."""
        session = self._sessions.get(session_id)
        if not own_file(session):
            raise UserError("Branches of archives inside a ROM aren't supported yet.")
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            raise UserError("Versions aren't ready. Try again shortly.")
        return session, base

    def _may_leave(self, session: Session, window: Window | None) -> bool:
        """Ask to save unsaved changes before the file switches to another version. False if the user cancels."""
        if window is None or not self._archives.unsaved(session):
            return True
        answer = window.message_box(f"Save changes to {session.title} before switching?",
                                    "Unsaved changes will be lost.", ("Save", "Don't save", "Cancel"),
                                    default=0, cancel=2, warning=True)
        if answer == 2:
            return False
        return answer == 1 or self._archives.save(session.id)

    def _keep_outside(self, base: str, path: Path) -> None:
        """Keep the file as a version of the current branch if Pysar didn't save what it holds, before a switch."""
        on_disk = path.read_bytes()
        if hashlib.sha256(on_disk).hexdigest() not in {each.sha256 for each in self._store.versions(base)}:
            self._store.add(base, on_disk, path, name="Changed outside Pysar")

    def _check_out(self, session: Session, base: str, version: str, window: Window | None) -> None:
        """Write a version to the archive's file and external files, and open it in place of the tab."""
        path = session.path

        def read() -> tuple[bytes, dict[str, bytes]]:
            kept = self._store.files_at(base, version)
            files = {stored: self._store.read_file(base, sha) for stored, sha in kept.items()}
            return self._store.read(base, version), files

        data, files = self._jobs.submit(read).result()
        write_atomically(path, data)
        for stored_path, content in files.items():
            found = find_external_file(path.parent, stored_path)
            if found is None or found.read_bytes() != content:
                write_external_file(path.parent, stored_path, content)
        place = self._archives.tab_index(session.id)
        self._archives.discard(session.id)
        opened = self._archives.open_recovered(path, data, window, saved=True)
        if opened is None:
            return
        with self._lock:
            self._bases[opened.id] = base
        if place is not None:
            self._archives.move(opened.id, place)

    def restore(self, session_id: str, version: str, window: Window | None = None) -> bool:
        """Open a version in place of the archive's tab, as unsaved work. Returns whether it opened.

        The tab's unsaved changes and undo steps go. The page asks the user first.
        """
        session = self._sessions.get(session_id)
        if not own_file(session):
            raise UserError("Restoring versions of archives inside a ROM isn't supported yet.")
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return False
        if window is not None and self._archives.unsaved(session):
            found = self._jobs.submit(self._store.versions, base).result()
            name = next((each.name for each in found if each.id == version), None)
            asked = f"Restore \u201c{name}\u201d?" if name else "Restore this version?"
            if window.message_box(asked, f"Unsaved changes to {session.title} will be lost.", ("Restore", "Cancel"),
                                  default=0, cancel=1, destructive=0) != 0:
                return False
        data = self._jobs.submit(self._store.read, base, version).result()
        files = self.read_files(session_id, version)
        place = self._archives.tab_index(session_id)
        self._archives.discard(session_id)
        restored = self._archives.open_recovered(session.path, data, window)
        if restored is None:
            return False
        _hold(restored, files)
        with self._lock:
            self._bases[restored.id] = base
        if place is not None:
            self._archives.move(restored.id, place)
        return True

    def rename(self, session_id: str, version: str, name: str | None) -> None:
        """Name a version. A blank name or None takes the name away."""
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            raise SessionError(f"No versions are kept for {session_id!r}.")
        cleaned = " ".join(name.split()) if isinstance(name, str) else ""
        self._jobs.submit(self._store.rename, base, version, cleaned[:80] or None).result()
        self._tell(session_id)

    def recoveries(self) -> list[dict[str, Any]]:
        """Unsaved work left by a run that ended unexpectedly, the newest first."""
        found = self._jobs.submit(self._store.recoveries).result()
        with self._lock:
            in_use = set(self._bases.values())
        return [{"id": base, "path": recovery.path, "name": Path(recovery.path).name, "created": recovery.created}
                for base, recovery in sorted(found.items(), key=lambda item: -item[1].created) if base not in in_use]

    def recover(self, base: str, window: Window | None = None) -> bool:
        """Open a base's unsaved work in a tab. Returns whether it opened."""
        def read() -> tuple[str, bytes, dict[str, bytes]] | None:
            recovery = self._store.recovery(base)
            if recovery is None:
                return None
            files = {path: self._store.read_file(base, sha) for path, sha in recovery.files.items()}
            return recovery.path, self._store.read_recovery(base), files

        found = self._jobs.submit(read).result()
        if found is None:
            return False
        path, data, files = found
        session = self._archives.open_recovered(Path(path), data, window)
        if session is None:
            return False
        _hold(session, files)
        with self._lock:
            self._bases[session.id] = base
        return True

    def discard_recovery(self, base: str) -> None:
        self._jobs.submit(self._run, self._store.drop_recovery, base).result()

    def close(self) -> None:
        """Finish the queued work, like a version still being written, before Pysar exits."""
        with self._lock:
            self._closed = True
            pending = list(self._pending.values())
            self._pending.clear()
        for timer, _ in pending:
            timer.cancel()
        self._jobs.shutdown(wait=True)

    def _opened(self, session: Session, hashing: Hashing) -> None:
        if session.path.is_dir():
            return
        hashing.then(lambda: self._later(self._attach, session.id, session.path, hashing.key(None)))

    def _attach(self, session_id: str, path: Path, sha256: str | None) -> None:
        base = self._store.base_of(sha256) if sha256 is not None else None
        if base is None:
            base = self._store.start(path.read_bytes(), path)
        with self._lock:
            if self._sessions_has(session_id):
                self._bases[session_id] = base
        self._tell(session_id)

    def _saving(self, session: Session, path: Path) -> None:
        """Read the originals of the external files the save writes over, while they're still on disk.

        The store keeps them in the background. This runs on the saving thread with the archive locked, so it mustn't
        wait for the background work, which can wait for the lock.
        """
        with self._lock:
            base = self._bases.get(session.id)
        if base is None or path.is_dir():
            return
        model = session.archive.model
        writing = _held(model)
        with self._lock:
            self._writing[session.id] = writing
        originals = {}
        for stored_path, data in writing.items():
            found = find_external_file(path.parent, stored_path)
            if found is not None and not self._store.has_original(base, stored_path):
                original = found.read_bytes()
                if original != data:
                    originals[stored_path] = original
        for stored_path, original in originals.items():
            self._later(self._store.keep_original, base, stored_path, original)

    def _saved(self, session: Session, path: Path, hashing: Hashing) -> None:
        if path.is_dir():
            return
        with self._lock:
            pending = self._pending.pop(session.id, None)
            writing = self._writing.pop(session.id, {})
            # _add() drops the snapshot
            self._backed_up.discard(session.id)
        if pending is not None:
            pending[0].cancel()
        self._later(self._add, session.id, path, writing)

    def _add(self, session_id: str, path: Path, writing: dict[str, bytes]) -> None:
        data = path.read_bytes()
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            # Saved before its opened file was attached. The saved file starts the history.
            base = self._store.start(data, path)
        files = None
        if writing:
            kept = {stored_path: self._store.keep_file(base, content) for stored_path, content in writing.items()}
            files = {**self._store.head(base).files, **kept}
        self._store.add(base, data, path, files=files)
        self._store.drop_recovery(base)
        with self._lock:
            if self._sessions_has(session_id):
                self._bases[session_id] = base
        self._tell(session_id)

    def _edited(self) -> None:
        """Schedule a snapshot of each archive whose unsaved work changed since its last one."""
        now = time.monotonic()
        for session in self._sessions.all():
            with self._lock:
                known = session.id in self._bases
            if not known or not own_file(session):
                continue
            with session.lock:
                history = session.archive.history
                revision, modified = history.revision, history.is_modified
            with self._lock:
                if not modified:
                    # Undone back to the saved state. Undo brings back earlier revisions, so a snapshot being written
                    # meanwhile can have the revision of a state without one.
                    pending = self._pending.pop(session.id, None)
                    if pending is not None:
                        pending[0].cancel()
                    if session.id in self._backed_up:
                        self._backed_up.discard(session.id)
                        self._later(self._store.drop_recovery, self._bases[session.id])
                    self._snapshotted[session.id] = revision
                    continue
                if revision == self._snapshotted.get(session.id):
                    continue
                old = self._pending.get(session.id)
                since = old[1] if old is not None else now
                if old is not None:
                    old[0].cancel()
                wait = max(0.0, min(QUIET_SECONDS, since + LONGEST_SECONDS - now))
                timer = threading.Timer(wait, self._due, args=(session.id,))
                timer.daemon = True
                self._pending[session.id] = (timer, since)
            timer.start()

    def _due(self, session_id: str) -> None:
        with self._lock:
            self._pending.pop(session_id, None)
            # A timer that fired as Pysar exits. The snapshot would run in place, inside the lock.
            if self._closed:
                return
            self._backed_up.add(session_id)
            # Inside the lock, so a drop _edited() submits after this queues behind the snapshot
            self._later(self._snapshot, session_id)

    def _snapshot(self, session_id: str) -> None:
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return
        with session.lock:
            history = session.archive.history
            if not history.is_modified:
                return
            revision = history.revision
            data = session.archive.to_bytes()
            held = _held(session.archive.model)
        files = {stored_path: self._store.keep_file(base, content) for stored_path, content in held.items()}
        self._store.keep_recovery(base, data, session.path, files)
        with self._lock:
            self._snapshotted[session_id] = revision

    def _tell(self, session_id: str) -> None:
        for window in self._archives.windows():
            window.content.emit("desktop.versionsChanged", {"id": session_id})

    def _sessions_has(self, session_id: str) -> bool:
        return any(session.id == session_id for session in self._sessions.all())

    def _later(self, job: Any, *args: Any) -> None:
        """Queue a job behind the others.

        Once close() stopped the worker, the job runs right away. Windows close after it as Pysar exits, and closing
        their archives still drops their snapshots.
        """
        try:
            self._jobs.submit(self._run, job, *args)
        except RuntimeError:
            self._run(job, *args)

    def _run(self, job: Any, *args: Any) -> None:
        # A failed backup must never get in the way of editing. It's logged for bug reports.
        try:
            job(*args)
        except Exception:
            logger.exception("couldn't keep a version")


def _held(archive: SoundArchive) -> dict[str, bytes]:
    """The data of the external files an archive holds, the ones saving writes, by stored path."""
    return {file.external_path: file.data for file in [*archive.files, *archive.wave_archives]
            if file.external_path is not None and not file.is_empty}


def _hold(session: Session, files: dict[str, bytes]) -> None:
    """Give an archive the external files' content that differs from its files on disk, as unsaved work."""
    with session.lock:
        model = session.archive.model
        for file in [*model.files, *model.wave_archives]:
            data = files.get(file.external_path) if file.external_path is not None else None
            if data is None or not file.is_empty:
                continue
            found = model.external_files.find(file.external_path)
            if found is None or found.read_bytes() != data:
                file.hold_data(data)


def _branch_name_problem(name: str, error: ValueError) -> str:
    cleaned = " ".join(name.split())
    if not cleaned:
        return "Name the branch."
    if "exists" in str(error):
        return f"A branch named “{cleaned}” exists. Choose another name."
    return "Branch names can be up to 60 characters."


def own_file(session: Session) -> bool:
    """Whether the archive is saved as a file of its own, the one recovery snapshots are of."""
    archive = session.archive
    return archive.opened_from is None and archive.path is not None and archive.path == session.path
