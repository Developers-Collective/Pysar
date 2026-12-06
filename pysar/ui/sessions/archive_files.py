import inspect
import logging
import subprocess
import sys
from collections.abc import Callable, Iterable, Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pysar_core
from gui_lib import ALL_FILES, Event, Window
from pysar_core import Archive
from pysar_core.game_audio.alto.resources import layout_of

from pysar.ui.app.recents import Recents
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.archive_saving import EXPECTED, ArchiveSaving, Stamp, save_kind, stamp_of
from pysar.ui.sessions.archive_state import StatePublisher, inner_of
from pysar.ui.sessions.file_kinds import ARCHIVES, OPENABLE, SOUND_FILES, only_archive_in, recognized
from pysar.ui.sessions.mod_folders import ModFolders
from pysar.ui.sessions.sessions import Session, Sessions, Unopened, UnopenedError
from pysar.ui.sessions.tab_windows import Tabs, TabWindows
from pysar.ui.sounds import sound_states
from pysar.ui.sounds.sound_finder import Finder
from pysar.ui.sounds.state_cache import Hashing
from pysar.ui.wording.errors import details, explain_open, sentence
from pysar.ui.wording.words import name_of

__all__ = ["ARCHIVES", "OPENABLE", "SOUND_FILES", "ArchiveFiles", "diagnoses_inner", "reveal_path", "save_kind"]

logger = logging.getLogger(__name__)

# How long opening waits for the file hash before it restores cached sound
# states, in seconds.
HASH_SECONDS = 1.0


class ArchiveFiles(ArchiveSaving):
    """Coordinate archive file dialogs, opening and saving.

    New archives are assigned to a window before their state is published.
    Opening waits at most HASH_SECONDS for a file hash. If hashing takes
    longer, cached sound state is restored asynchronously.

    Args:
        tab_windows: The archives' windows and the lock shared with this object.
        states: Resolve sound states and cache the results for each file.
        recents: The Open Recent list, None to not remember files.
        report: Display an error title and its associated details.
        found_empty: Called with the session ID when cached sound states are
            restored after opening has completed.
    """

    def __init__(
        self,
        sessions: Sessions,
        tab_windows: TabWindows,
        publisher: StatePublisher,
        states: Finder,
        recents: Recents | None,
        report: Callable[..., None],
        found_empty: Callable[[str], None],
        mods: ModFolders | None = None,
    ) -> None:
        self._sessions = sessions
        if mods is None:
            mods = ModFolders()
        self.mods = mods
        sessions.mod_of = self.mods.get
        self._tab_windows = tab_windows
        self._lock = tab_windows.lock
        self._publisher = publisher
        self._states = states
        self.recents = recents
        self._report = report
        self._found_empty = found_empty

        self.stamps: dict[str, Stamp | None] = {}

        # Open events carry (session, hashing). Save events also include the
        # destination path. Hashing runs in the background for either event.
        self.opened = Event("archive opened")
        self.saved = Event("archive saved")

        # (session, path) before a direct archive write, under its session lock.
        # External files still hold old data. Container and mod saves skip this.
        self.saving = Event("archive saving")

    def open_archive(self, window: Window | None = None) -> None:
        """Show the open dialog for a window and open the chosen archives.

        Defaults to the front window. The page shows it's opening until
        the dialog closes and the archives are open. Does nothing while
        the dialog is already up.
        """
        self._ask_to_open(
            window,
            "open",
            lambda tabs: tabs.window.open_dialog(
                [OPENABLE, ARCHIVES, SOUND_FILES, ALL_FILES], multiple=True, directory=self._start_folder(tabs)
            ),
        )

    def open_folder(self, window: Window | None = None) -> None:
        """Show the folder dialog and open the chosen folder archive."""
        self._ask_to_open(window, "folder", self._ask_folder)

    def _ask_folder(self, tabs: Tabs) -> list[Path] | None:
        folder = tabs.window.folder_dialog(directory=self._start_folder(tabs))
        return [folder] if folder is not None else None

    def _ask_to_open(self, window: Window | None, dialog: str, ask: Callable[[Tabs], Any]) -> None:
        """Show a window's open or folder dialog and open the result."""
        tabs = self._tab_windows.tabs_of(window)
        with self._lock:
            if tabs is None or tabs.asking:
                return

            tabs.asking = True
        try:
            with self._opening_archives(tabs):
                try:
                    paths = ask(tabs)
                except Exception as error:
                    # Report dialog failures so the click has a visible result.
                    logger.exception("couldn't show the %s dialog", dialog)
                    self._report(f"Couldn't show the {dialog} dialog", error, window=tabs.window)
                    return

                if paths:
                    self.open_paths(paths, tabs.window)
        finally:
            with self._lock:
                tabs.asking = False

    def open_paths(self, paths: Iterable[str | Path], window: Window | None = None) -> None:
        """Open paths in tabs and activate the first archive from each path.

        Defaults to the front window. A file already open in another window
        brings that window to the front instead. Failures are reported to the
        user, including single archives of a ROM that didn't open.
        """
        tabs = self._tab_windows.tabs_of(window)
        paths = list(paths)
        names = [Path(path).name for path in paths]
        with self._opening_archives(tabs, names):
            for path, name in zip(paths, names, strict=True):
                try:
                    self._open_path(path, tabs)
                finally:
                    self._opened(tabs, name)

    def _open_path(self, path: str | Path, tabs: Tabs | None) -> None:
        """Open a path in tabs' window and report any failure there."""
        where = tabs.window if tabs is not None else None
        try:
            resolved = Path(path).resolve()

            hashing = None
            if resolved.is_file():
                hashing = Hashing(resolved)

            opened = self._sessions.open_archives(resolved, prepare=lambda session: self._adopt(session, tabs))
        except Exception as error:
            if isinstance(error, UnopenedError):
                _log_unexpected(Path(path), error.unopened)
            elif not isinstance(error, EXPECTED):
                logger.exception("couldn't open %s", path)
            self._report_unopenable(Path(path), error, where)
            return

        sessions = opened.sessions
        for session in sessions[: opened.new]:
            # A plain folder's archive files each open as their own.
            own = hashing
            if own is None and session.path != resolved:
                own = Hashing(session.path)
            self._restore_states(session, own)
            self._states.warm(session)
            if own is not None:
                self.opened.emit(session, own)
        self._remember(sessions[0])
        with self._lock:
            # Activate the first archive. For a ROM that's the biggest one.
            owner = self._tab_windows.owner_of(sessions[0].id)
            if owner is not None:
                owner.active = sessions[0].id
        self._publisher.publish()
        if owner is not None and tabs is not None and owner is not tabs:
            # Already open in another window. Bring that one to the front.
            owner.window.show()
        if opened.unopened:
            self._report_unopened(resolved, opened.unopened, where)
        for session in sessions[: opened.new]:
            self._report_mod_problems(session, where)

    def open_recovered(
        self, path: Path, data: bytes, window: Window | None = None, saved: bool = False
    ) -> Session | None:
        """Open recovered data in window and return its session, or None.

        Set saved when the data already matches the file at path. Otherwise
        the archive is marked as unsaved. Report opening failures to the page.
        """
        return self._open_in_memory(
            lambda prepare: self._sessions.open_recovered(path, data, prepare=prepare, saved=saved),
            f"Couldn't recover {path.name}",
            window,
        )

    def open_new(self, path: Path, archive: Archive, window: Window | None = None) -> Session | None:
        """Open a new archive or sound file in window and return its session.

        Return None after reporting an opening failure to the page.
        """
        return self._open_in_memory(
            lambda prepare: self._sessions.open_new(archive, path, prepare=prepare),
            f"Couldn't make {path.name}",
            window,
        )

    def open_damaged(self, path: Path, archive: Archive, window: Window | None = None) -> Session | None:
        """Open a recovered archive in an unsaved tab, or report its failure.

        Retain path as its save destination. Return the new session, or None.
        """
        return self._open_in_memory(
            lambda prepare: self._sessions.open_damaged(path, archive, prepare=prepare),
            f"Couldn't open {path.name}",
            window,
        )

    def _open_in_memory(
        self, open_session: Callable[[Callable[[Session], None]], Session], failed: str, window: Window | None
    ) -> Session | None:
        """Open in-memory data in window and activate its new tab."""
        tabs = self._tab_windows.tabs_of(window)
        try:
            session = open_session(lambda session: self._adopt(session, tabs))
        except Exception as error:
            if not isinstance(error, EXPECTED):
                logger.exception("%s", failed)
            self._report(failed, error, window=tabs.window if tabs is not None else None)
            return None

        self._states.warm(session)
        with self._lock:
            owner = self._tab_windows.owner_of(session.id)
            if owner is not None:
                owner.active = session.id
        self._publisher.publish()
        return session

    def _adopt(self, session: Session, tabs: Tabs | None) -> None:
        """Assign a session before publishing can choose another window."""
        with session.lock:
            own_file = session.archive.path

        # Container archives are saved back into their container. Stamp that
        # outer file so a later save detects changes made by other programs.
        stamp = stamp_of(own_file or session.path)
        with self._lock:
            self.stamps[session.id] = stamp
            if tabs is not None:
                self._tab_windows.owners[session.id] = tabs

    def _restore_states(self, session: Session, hashing: Hashing | None) -> None:
        """Restore cached sound icons and counts using the file's hash.

        Wait up to HASH_SECONDS. If hashing takes longer, restore later and
        notify the page through found_empty. Folder archives use their root
        file's hash and check companion files separately.
        """
        with session.lock:
            state = session.archive.history.state
            own_file = session.archive.path
        if hashing is None and own_file is not None and session.path.is_dir() and own_file.is_file():
            hashing = Hashing(own_file)
        if hashing is None:
            return

        def restore() -> bool:
            with session.lock:
                archive = session.archive
                if archive.history.state is not state:
                    # Already edited while a slow disk was hashing.
                    return False

                key = hashing.key(inner_of(archive))
                return sound_states.restore(archive, key, hashing.where)

        if hashing.wait(HASH_SECONDS):
            restore()
        else:
            hashing.then(lambda: restore() and self._found_empty(session.id))

    def restore_states(self, session: Session) -> None:
        """Restore cached states after waking. Hold the session's lock.

        Rehash the current file so changed files cannot reuse old states.
        """
        hashing = None
        if session.path.is_file():
            hashing = Hashing(session.path)
        self._restore_states(session, hashing)

    def _report_mod_problems(self, session: Session, window: Window | None) -> None:
        """Report mod files that could not be loaded for a Switch game.

        The archive uses the corresponding original game files instead.
        """
        with session.lock:
            collection = layout_of(session.archive.model)
            if collection is None:
                return

            problems = list(collection.problems)
        if not problems:
            return

        logger.warning("%s opened without some mod files: %s", session.title, problems)
        if len(problems) == 1:
            title = f"Opened {session.title} without a mod file"
        else:
            title = f"Opened {session.title} without {len(problems)} mod files"
        reasons = [problem[:1].upper() + problem[1:] for problem in problems]
        self._report(title, "\n".join(reasons), notice=True, window=window)

    def _report_unopenable(self, path: Path, error: Exception, window: Window | None) -> None:
        """Report an opening failure and offer Try to repair… if possible."""
        title = f"Couldn't open {path.name}"
        if isinstance(error, UnopenedError):
            self._report(
                title,
                sentence(error),
                window=window,
                details=_details(error.unopened),
                repairs=_repairs(path, error.unopened),
            )
            return

        explained = explain_open(error, path.name, recognized(path))
        inner, repairs = None, None
        if explained.repairable:
            # A single-archive ROM opens directly, so attribute its opening
            # error to the archive inside it.
            inner = only_archive_in(path)
            if inner is not None:
                explained = explain_open(error, name_of(path, inner), True)
        if explained.repairable:
            target = repair_target(path, inner)
            if target is not None:
                repairs = [target]
        self._report(
            title,
            explained.message,
            window=window,
            details=explained.details,
            repairs=repairs,
        )

    def _report_unopened(self, path: Path, unopened: list[Unopened], window: Window | None = None) -> None:
        """Report failed archives while leaving successfully opened tabs usable.

        Saving a container preserves its unopened archives.
        """
        _log_unexpected(path, unopened)
        holder = "the ROM" if path.suffix.lower() == ".nds" else "the file"

        # A plain folder's archive files are files of their own. Saving the
        # others doesn't touch them.
        folder = path.is_dir()
        if len(unopened) == 1:
            title = f"Opened {path.name} without {unopened[0].name}"
            message = unopened[0].reason
            if not folder:
                message += f" Saving keeps it in {holder} as it is."
        else:
            title = f"Opened {path.name} without {len(unopened)} of its sound archives"
            reasons = [f"{each.name}: {each.reason}" for each in unopened]
            if not folder:
                reasons.append(f"Saving keeps them in {holder} as they are.")
            message = "\n".join(reasons)
        self._report(
            title, message, notice=True, window=window, details=_details(unopened), repairs=_repairs(path, unopened)
        )

    def open_recent(self, path: str, window: Window | None = None) -> None:
        """Open a file or folder from Open Recent.

        A path that no longer exists is removed.
        """
        if not Path(path).exists():
            if self.recents is not None:
                self.recents.forget(path)
            self._report(
                f"Couldn't open {Path(path).name}", "File not found. Open it from its new location.", window=window
            )
            return

        self.open_paths([path], window)

    def _remember(self, session: Session) -> None:
        """Put an archive first in Open Recent with its game name, if known."""
        if self.recents is not None:
            with session.lock:
                platform = platform_name(session.archive)
            self.recents.remember(session.path, self._publisher.naming(session)[0].game, platform)

    @contextmanager
    def _opening_archives(self, tabs: Tabs | None, names: Sequence[str] = ()) -> Iterator[None]:
        """Make the window's page show that archives are opening.

        The page shows it while the with block runs. names are the files that
        open in the block, in order. The page names the first one as the file
        that opens now. Call _opened() as each file finishes.
        """
        if tabs is None:
            yield
            return

        with self._lock:
            tabs.opening += 1
            tabs.opening_names.extend(names)
        self._publisher.publish()
        try:
            yield
        finally:
            with self._lock:
                tabs.opening -= 1
            self._publisher.publish()

    def _opened(self, tabs: Tabs | None, name: str) -> None:
        """Remove a filename from the opening list after success or failure."""
        if tabs is None:
            return

        with self._lock:
            if name in tabs.opening_names:
                tabs.opening_names.remove(name)
        self._publisher.publish()

    def _start_folder(self, tabs: Tabs) -> Path | None:
        """Return the first existing parent folder of active or recent files."""
        active = self._tab_windows.active_session(tabs)
        if active is not None and active.path.parent.is_dir():
            return active.path.parent

        if self.recents is not None:
            for path in self.recents.paths():
                if path.parent.is_dir():
                    return path.parent

        return None

    def reveal(self, session_id: str) -> None:
        """Show the opened archive or container in the file manager."""
        session = self._sessions.get(session_id)
        path = session.path
        if not path.exists():
            self._report(
                f"Couldn't show {path.name}",
                "File not found. Check whether it was moved or deleted.",
                window=self._tab_windows.window_for(session_id),
            )
            return

        try:
            reveal_path(path)
        except OSError as error:
            self._report(f"Couldn't show {path.name}", error, window=self._tab_windows.window_for(session_id))


def reveal_path(path: Path) -> None:
    """Show a file in the file manager.

    Finder and Explorer select it. Elsewhere its folder opens.
    """
    quiet = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if sys.platform == "darwin":
        subprocess.Popen(["open", "-R", str(path)], **quiet)
    elif sys.platform == "win32":
        # Explorer requires the comma outside the path's quotes. Passing an
        # argument list would quote /select and the path together.
        subprocess.Popen(f'explorer /select,"{path}"', **quiet)
    else:
        subprocess.Popen(["xdg-open", str(path.parent)], **quiet)


def repair_target(path: Path, inner: str | None = None) -> dict[str, Any] | None:
    """Create a repair target for a file or an archive inside a container.

    Return None if inner identifies a container entry but pysar_core cannot
    diagnose entries inside containers.
    """
    if inner is not None and not diagnoses_inner():
        return None

    return {"path": str(path), "inner": inner, "name": name_of(path, inner)}


def diagnoses_inner() -> bool:
    """Return whether diagnosis supports archives inside ROMs or containers."""
    try:
        return "inner" in inspect.signature(pysar_core.diagnose_file).parameters
    except (TypeError, ValueError):
        return False


def _repairs(path: Path, unopened: list[Unopened]) -> list[dict[str, Any]] | None:
    """List the RepairTargets of the archives that didn't open.

    Each damaged archive of a ROM gets one. So does each damaged archive file
    of a plain folder. None when no archive can be repaired.
    """
    folder = path.is_dir()
    found = []
    for each in unopened:
        if not explain_open(each.error, each.name).repairable:
            continue

        if folder:
            target = repair_target(path / each.name)
        else:
            target = repair_target(path, each.name)
        if target is not None:
            found.append(target)

    return found or None


def _details(unopened: list[Unopened]) -> str | None:
    lines = []
    for each in unopened:
        found = details(each.error)
        if found:
            lines.append(f"{each.name}: {found}")

    return "\n".join(lines) or None


def _log_unexpected(path: Path, unopened: list[Unopened]) -> None:
    """Log unexpected failures, excluding known format and file errors."""
    for each in unopened:
        if not isinstance(each.error, EXPECTED):
            logger.error("couldn't open %s in %s", each.name, path, exc_info=each.error)
