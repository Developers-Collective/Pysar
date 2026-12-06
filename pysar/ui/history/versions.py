import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from gui_lib import Window
from pysar_core.model import SoundArchive
from pysar_core.model.external_files import find_external_file

from pysar.ui.common import UserError
from pysar.ui.history.version_branches import VersionBranches, own_file
from pysar.ui.history.version_store import VersionStore
from pysar.ui.sessions.archives import Archives
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.sounds.state_cache import Hashing
from pysar.ui.wording import questions

logger = logging.getLogger(__name__)

QUIET_SECONDS = 5.0
LONGEST_SECONDS = 30.0


class Versions(VersionBranches):
    """Manage saved versions and recovery snapshots for open archive files.

    Store writes run on a single worker to preserve their order. Unsaved
    changes are snapshotted after a quiet interval and periodically during
    continued editing. Closing the service waits for queued writes to finish.
    """

    def __init__(self, sessions: Sessions, archives: Archives, store: VersionStore) -> None:
        self._sessions = sessions
        self._archives = archives
        self._store = store
        self._jobs = ThreadPoolExecutor(max_workers=1, thread_name_prefix="pysar-versions")
        self._lock = threading.Lock()
        self._closed = False
        self._bases: dict[str, str] = {}
        self._snapshotted: dict[str, int] = {}
        self._writing: dict[str, dict[str, bytes]] = {}

        # Keep the first unsaved edit's time when restarting its timer so
        # continued editing cannot postpone a snapshot beyond LONGEST_SECONDS.
        self._pending: dict[str, tuple[threading.Timer, float]] = {}

        # Include queued snapshots so Undo can cancel recovery before writing
        # finishes and updates _snapshotted.
        self._backed_up: set[str] = set()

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
        """Release a closed archive's recovery state.

        Call after its work was saved or discarded. Delete the stored snapshot
        only when no remaining session shares the archive's base.
        """
        with self._lock:
            base = self._bases.pop(session_id, None)
            pending = self._pending.pop(session_id, None)
            self._snapshotted.pop(session_id, None)
            self._backed_up.discard(session_id)
            shared = base in self._bases.values()
        if pending is not None:
            pending[0].cancel()

        # Archives in a ROM share the file's base and recovery snapshot.
        if base is not None and not shared:
            self._later(self._store.drop_recovery, base)

    def base(self, session_id: str) -> str | None:
        """Return the SHA-256 of an archive's original, or None until known."""
        with self._lock:
            return self._bases.get(session_id)

    def versions(self, session_id: str) -> list[dict[str, Any]] | None:
        """Return an archive's versions, newest first.

        Return None while its file is unattached. An attached file without
        versions returns an empty list.
        """
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return None

        found = self._jobs.submit(self._store.versions, base).result()
        rows = []
        for version in reversed(found):
            rows.append(
                {
                    "id": version.id,
                    "name": version.name,
                    "kind": version.kind,
                    "created": version.created,
                    "size": version.size,
                    "path": version.path,
                    "parent": version.parent,
                    "branch": version.branch,
                }
            )
        return rows

    def read(self, session_id: str, version: str) -> bytes | None:
        """Return a version's file content as bytes.

        Return None while the archive's file is unattached.

        Raises:
            KeyError: If the file has no such version.
        """
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return None

        return self._jobs.submit(self._store.read, base, version).result()

    def read_files(self, session_id: str, version: str) -> dict[str, bytes]:
        """Read the external files Pysar saved over, as of a version.

        The content is keyed by stored path.
        """
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return {}

        def read() -> dict[str, bytes]:
            kept = self._store.files_at(base, version)
            return {path: self._store.read_file(base, sha) for path, sha in kept.items()}

        return self._jobs.submit(read).result()

    def kept_changes(self, session_id: str, key: str) -> Any:
        """Return a cached version comparison by key, or None if unavailable."""
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return None

        return self._jobs.submit(self._store.kept_changes, base, key).result()

    def keep_changes(self, session_id: str, key: str, changes: Any) -> None:
        with self._lock:
            base = self._bases.get(session_id)
        if base is not None:
            self._later(self._store.keep_changes, base, key, changes)

    def restore(self, session_id: str, version: str, window: Window | None = None) -> bool:
        """Open a version in place of the archive's tab, as unsaved work.

        Returns whether it opened.

        This replaces unsaved changes and clears undo history. With window,
        ask for confirmation when the tab has unsaved work. Without window,
        the caller must already have obtained that confirmation.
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
            name = None
            for each in found:
                if each.id == version:
                    name = each.name
                    break

            asked = questions.restore_version(name, session.title)
            if window.message_box(asked.title, asked.detail, asked.buttons, default=0, cancel=1, destructive=0) != 0:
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

        cleaned = ""
        if isinstance(name, str):
            cleaned = " ".join(name.split())
        self._jobs.submit(self._store.rename, base, version, cleaned[:80] or None).result()
        self._tell(session_id)

    def recoveries(self) -> list[dict[str, Any]]:
        """List the unsaved work of a run that ended unexpectedly.

        Exclude bases already open in this run. Return newest snapshots first.
        """
        found = self._jobs.submit(self._store.recoveries).result()
        with self._lock:
            in_use = set(self._bases.values())
        rows = []
        for base, recovery in sorted(found.items(), key=lambda item: -item[1].created):
            if base not in in_use:
                name = Path(recovery.path).name
                rows.append({"id": base, "path": recovery.path, "name": name, "created": recovery.created})
        return rows

    def recover(self, base: str, window: Window | None = None) -> bool:
        """Open a base's unsaved work in a tab. Returns whether it opened."""
        store = self._store

        def read() -> tuple[str, bytes, dict[str, bytes]] | None:
            recovery = store.recovery(base)
            if recovery is None:
                return None

            files = {path: store.read_file(base, sha) for path, sha in recovery.files.items()}
            return recovery.path, store.read_recovery(base), files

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
        """Finish the queued work before Pysar exits.

        That includes a version that's still being written.
        """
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
        base = None
        if sha256 is not None:
            base = self._store.base_of(sha256)
        if base is None:
            base = self._store.start(path.read_bytes(), path)
        with self._lock:
            if self._sessions_has(session_id):
                self._bases[session_id] = base
        self._tell(session_id)

    def _saving(self, session: Session, path: Path) -> None:
        """Read original external files before an archive save overwrites them.

        This method runs on the saving thread with the session lock held.
        Writes are queued without waiting because the version worker may be
        waiting for the same lock.
        """
        with self._lock:
            base = self._bases.get(session.id)
        if base is None or path.is_dir():
            return

        model = session.archive.model

        # A single sound file's stream data is the file itself.
        writing = {}
        if not session.single:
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

            # The queued save replaces the recovery snapshot with a version.
            self._backed_up.discard(session.id)
        if pending is not None:
            pending[0].cancel()
        self._later(self._add, session.id, path, writing)

    def _add(self, session_id: str, path: Path, writing: dict[str, bytes]) -> None:
        data = path.read_bytes()
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            # If attachment has not finished, start history from the saved file.
            base = self._store.start(data, path)
        files = None
        if writing:
            kept = {stored_path: self._store.keep_file(base, content) for stored_path, content in writing.items()}
            files = dict(self._store.head(base).files)
            files.update(kept)
        self._store.add(base, data, path, files=files)
        self._store.drop_recovery(base)
        with self._lock:
            if self._sessions_has(session_id):
                self._bases[session_id] = base
        self._tell(session_id)

    def _edited(self) -> None:
        """Schedule a snapshot of each archive whose unsaved work changed.

        Only work that changed since the archive's last snapshot counts.
        """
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
                    # Undo can return to the saved state before a queued
                    # snapshot finishes. Queue recovery deletion even if the
                    # snapshot has not yet updated _snapshotted.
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

            # After shutdown, _later runs synchronously. Starting a snapshot
            # here would try to acquire the lock we already hold.
            if self._closed:
                return

            self._backed_up.add(session_id)

            # Queue under the lock so a later recovery deletion cannot run
            # before this snapshot.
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
            held = {}
            if not session.single:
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

        After the worker stops, run jobs synchronously. Windows close later
        during shutdown and still need to discard their recovery snapshots.
        """
        try:
            self._jobs.submit(self._run, job, *args)
        except RuntimeError:
            self._run(job, *args)

    def _run(self, job: Any, *args: Any) -> None:
        # Log backup failures without interrupting editing.
        try:
            job(*args)
        except Exception:
            logger.exception("couldn't keep a version")


def _held(archive: SoundArchive) -> dict[str, bytes]:
    """Return retained external file bytes by stored path for saving."""
    held = {}
    for file in [*archive.files, *archive.wave_archives]:
        if file.external_path is not None and not file.is_empty:
            held[file.external_path] = file.data
    return held


def _hold(session: Session, files: dict[str, bytes]) -> None:
    """Restore external file contents into memory as unsaved archive changes.

    Only unloaded files are considered. Content is retained when the file is
    missing on disk or differs from the stored version.
    """
    with session.lock:
        model = session.archive.model
        for file in [*model.files, *model.wave_archives]:
            if file.external_path is None:
                continue

            data = files.get(file.external_path)
            if data is None or not file.is_empty:
                continue

            found = model.external_files.find(file.external_path)
            if found is None or found.read_bytes() != data:
                file.hold_data(data)
