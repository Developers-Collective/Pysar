import hashlib
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from gui_lib import Window
from pysar_core.model.external_files import find_external_file, write_external_file

from pysar.ui.common import UserError, write_atomically
from pysar.ui.history.version_store import VersionStore
from pysar.ui.sessions.archives import Archives
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.wording import questions


class VersionBranches:
    """Branch operations used by the archive version service.

    Versions sets the attributes below and provides _tell().
    """

    _sessions: Sessions
    _archives: Archives
    _store: VersionStore
    _jobs: ThreadPoolExecutor
    _lock: threading.Lock

    # The base of each session's file, once known.
    _bases: dict[str, str]

    def _tell(self, session_id: str) -> None:
        raise NotImplementedError

    def branches(self, session_id: str) -> dict[str, Any] | None:
        """List the archive's branches in the order they were made.

        The result names the current branch too. None while the archive's
        file isn't attached yet.
        """
        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            return None

        found, current = self._jobs.submit(self._store.branches, base).result()
        branches = [{"name": branch.name, "head": branch.head, "start": branch.start} for branch in found]
        return {"current": current, "branches": branches}

    def create_branch(self, session_id: str, name: str, at: str | None, window: Window | None = None) -> bool:
        """Create a branch at the requested version and make it current.

        Pass None for at to branch from the current head. Branching from the
        head preserves unsaved changes. Selecting another version replaces the
        archive and its external files. With window, ask about unsaved changes
        before replacing them.

        Returns:
            Whether the branch was made.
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
        """Switch the file to a branch's newest version.

        With window, ask about unsaved changes first. Without window, unsaved
        changes are discarded.

        Returns:
            Whether the file switched.
        """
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
        """Delete a branch and versions no longer reachable from other branches.

        When a window is provided, ask for confirmation before deleting.
        Return False if the user cancels or True after deletion.
        """
        _, base = self._own(session_id)
        asked = questions.delete_branch(name)
        if (
            window is not None
            and window.message_box(asked.title, asked.detail, asked.buttons, default=1, cancel=1, destructive=0) != 0
        ):
            return False

        try:
            self._jobs.submit(self._store.delete_branch, base, name).result()
        except ValueError as error:
            raise UserError("Switch to another branch to delete this one.") from error

        self._tell(session_id)
        return True

    def _own(self, session_id: str) -> tuple[Session, str]:
        """Get an archive's session and base, for the branch actions.

        Raises:
            UserError: If the archive isn't saved as a file of its own, or
                its file isn't attached yet.
        """
        session = self._sessions.get(session_id)
        if not own_file(session):
            raise UserError("Branches of archives inside a ROM aren't supported yet.")

        with self._lock:
            base = self._bases.get(session_id)
        if base is None:
            raise UserError("Versions aren't ready. Try again shortly.")

        return session, base

    def _may_leave(self, session: Session, window: Window | None) -> bool:
        """Ask to save unsaved changes before the file switches versions.

        Return True without asking if window is None.

        Returns:
            False if the user cancels or saving does not complete.
        """
        if window is None or not self._archives.unsaved(session):
            return True

        asked = questions.save_before_switching(session.title)
        answer = window.message_box(asked.title, asked.detail, asked.buttons, default=0, cancel=2, warning=True)
        if answer == 2:
            return False

        return answer == 1 or self._archives.save(session.id)

    def _keep_outside(self, base: str, path: Path) -> None:
        """Keep the file's content before a switch, if Pysar didn't save it.

        The content becomes a version of the current branch.
        """
        on_disk = path.read_bytes()
        digest = hashlib.sha256(on_disk).hexdigest()
        known = {each.sha256 for each in self._store.versions(base)}
        if digest not in known:
            self._store.add(base, on_disk, path, name="Changed outside Pysar")

    def _check_out(self, session: Session, base: str, version: str, window: Window | None) -> None:
        """Write a version to the archive's file and its external files.

        The version then opens in place of the archive's tab.
        """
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


def _branch_name_problem(name: str, error: ValueError) -> str:
    cleaned = " ".join(name.split())
    if not cleaned:
        return "Name the branch."

    if "exists" in str(error):
        return f"A branch named “{cleaned}” exists. Choose another name."

    return "Branch names can be up to 60 characters."


def own_file(session: Session) -> bool:
    """Whether the archive is saved as a file of its own.

    Recovery snapshots and branches exist only for such a file.
    """
    archive = session.archive
    return archive.opened_from is None and archive.path is not None and archive.path == session.path
