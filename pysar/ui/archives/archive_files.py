"""Opening archives into tabs and saving them back to disk.

ArchiveFiles opens paths from the open dialog, Open Recent or the command line. Each
archive of a ROM gets its own tab. Saving writes an archive to its file, back into its ROM,
or with Save As to a file the user picks.

Each archive's file is stamped when opened and saved. Saving over a file another app
changed since then asks the user first.

Switch games open from read-only dumps. Their edits save as a mod into a folder the user
picks once per game folder (mod_folders.py). Save As picks another one.
"""

import logging
import subprocess
import sys
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, Event, FileType, Window
from pysar_core import Archive, PysarCoreError
from pysar_core.containers import save_into_container
from pysar_core.model.jaudio_game.discovery import ROOT_SUFFIXES as JAUDIO_ROOT_SUFFIXES

from pysar_core.game_audio.alto.layers import romfs_of
from pysar_core.game_audio.alto.mods import save_mod
from pysar_core.game_audio.alto.resources import layout_of
from pysar_core.platform import Family

from pysar.ui.app.recents import Recents
from pysar.ui.archives import sound_states
from pysar.ui.archives.mod_folders import ModFolders
from pysar.ui.archives.archive_state import StatePublisher, inner_of, is_read_only, name_key
from pysar.ui.archives.ds_memory import memory_warning
from pysar.ui.archives.sessions import Session, Sessions, Unopened, UnopenedError
from pysar.ui.archives.sound_finder import Finder
from pysar.ui.archives.state_cache import Hashing
from pysar.ui.archives.tab_windows import TabWindows, Tabs

logger = logging.getLogger(__name__)

# The open dialog's default filter. Includes the root files of JAudio folder archives
# (like SMR.szs or JaiInit.aaf). Open Folder… opens the folder itself.
ARCHIVES = FileType("Sound archives and audio files", (
    "brsar", "bcsar", "bfsar", "sdat", "nds", "bwav", "bars", "bars.zs",
    *(suffix.lstrip(".") for suffix in JAUDIO_ROOT_SUFFIXES)))
# Shown when saving an archive pysar_core opens read-only. Formatted with the family name.
READ_ONLY = "{} archives are read-only. Changes can't be saved."
# Errors caused by the file rather than a bug. These aren't logged with a traceback.
EXPECTED = (PysarCoreError, OSError, ValueError)
# (device, inode, size, mtime_ns). Tells whether a file changed on disk.
Stamp = tuple[int, int, int, int]
# How long opening waits for the file hash before restoring cached sound states
HASH_SECONDS = 1.0


class ArchiveFiles:
    """Opens, saves and reveals the archives' files.

    Args:
        tab_windows: The archives' windows. Their lock is shared with this object.
        states: Works out sound states. Results are cached per file.
        recents: The Open Recent list, None to not remember files.
        report: Shows the user an error, like Archives.report().
        found_empty: Called with a session id once cached sound states were restored late.
    """

    def __init__(self, sessions: Sessions, tab_windows: TabWindows, publisher: StatePublisher, states: Finder,
                 recents: Recents | None, report: Callable[..., None], found_empty: Callable[[str], None],
                 mods: ModFolders | None = None) -> None:
        self._sessions = sessions
        self.mods = mods if mods is not None else ModFolders()
        sessions.mod_of = self.mods.get
        self._tab_windows = tab_windows
        self._lock = tab_windows.lock
        self._publisher = publisher
        self._states = states
        self.recents = recents
        self._report = report
        self._found_empty = found_empty
        # Each archive's file stamp when opened or last saved
        self.stamps: dict[str, Stamp | None] = {}
        # (session, hashing) for each newly opened archive, and (session, path, hashing) after a save. hashing
        # hashes the opened or saved file in the background.
        self.opened = Event("archive opened")
        self.saved = Event("archive saved")
        # (session, path) right before an archive file is written, with the lock held. The files beside it are still
        # as they were.
        self.saving = Event("archive saving")

    def forget(self, session_id: str) -> None:
        """Drop a closed archive's stamp. Call with the lock held."""
        self.stamps.pop(session_id, None)

    def open_archive(self, window: Window | None = None) -> None:
        """Show the open dialog for a window and open the chosen archives.

        Defaults to the front window. The page shows it's opening until the dialog closes
        and the archives are open. Does nothing while the dialog is already up.
        """
        self._ask_to_open(window, "open", lambda tabs: tabs.window.open_dialog(
            [ARCHIVES, ALL_FILES], multiple=True, directory=self._start_folder(tabs)))

    def open_folder(self, window: Window | None = None) -> None:
        """Show the folder dialog and open the chosen folder archive, like open_archive()."""

        def ask(tabs: Tabs) -> list[Path] | None:
            folder = tabs.window.folder_dialog(directory=self._start_folder(tabs))
            return [folder] if folder is not None else None

        self._ask_to_open(window, "folder", ask)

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
                    # Report it, or the click would seem to do nothing
                    logger.exception("couldn't show the %s dialog", dialog)
                    self._report(f"Couldn't show the {dialog} dialog", error, window=tabs.window)
                    return
                if paths:
                    self.open_paths(paths, tabs.window)
        finally:
            with self._lock:
                tabs.asking = False

    def open_paths(self, paths: Iterable[str | Path], window: Window | None = None) -> None:
        """Open files in a window's tabs and activate each as it opens.

        Defaults to the front window. A file already open in another window brings that
        window to the front instead. Failures are reported to the user, including single
        archives of a ROM that didn't open.
        """
        tabs = self._tab_windows.tabs_of(window)
        with self._opening_archives(tabs):
            for path in paths:
                self._open_path(path, tabs)

    def _open_path(self, path: str | Path, tabs: Tabs | None) -> None:
        """Open one path of open_paths() in tabs' window."""
        where = tabs.window if tabs is not None else None
        try:
            resolved = Path(path).resolve()
            # Hash the file in the background to restore cached sound states (sound_states.restore())
            hashing = Hashing(resolved) if resolved.is_file() else None
            # A ROM can hold several sound archives
            opened = self._sessions.open_archives(resolved, prepare=lambda session: self._adopt(session, tabs))
        except Exception as error:
            if isinstance(error, UnopenedError):
                _log_unexpected(Path(path), error.unopened)
            elif not isinstance(error, EXPECTED):
                logger.exception("couldn't open %s", path)
            self._report(f"Couldn't open {Path(path).name}", error, window=where)
            return
        sessions = opened.sessions
        for session in sessions[:opened.new]:
            self._restore_states(session, hashing)
            # Read ahead what the first sound plays (Finder.warm())
            self._states.warm(session)
            if hashing is not None:
                self.opened.emit(session, hashing)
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
        for session in sessions[:opened.new]:
            self._report_mod_problems(session, where)

    def open_recovered(self, path: Path, data: bytes, window: Window | None = None, saved: bool = False) -> Session | None:
        """Open recovered unsaved work as the archive at path in a tab of window.

        With saved, the data is what path holds and the archive counts as saved (Sessions.open_recovered()).

        Returns:
            The new session, or None after reporting why it didn't open.
        """
        tabs = self._tab_windows.tabs_of(window)
        try:
            session = self._sessions.open_recovered(path, data, prepare=lambda session: self._adopt(session, tabs),
                                                    saved=saved)
        except Exception as error:
            if not isinstance(error, EXPECTED):
                logger.exception("couldn't recover %s", path)
            self._report(f"Couldn't recover {path.name}", error, window=tabs.window if tabs is not None else None)
            return None
        self._states.warm(session)
        with self._lock:
            owner = self._tab_windows.owner_of(session.id)
            if owner is not None:
                owner.active = session.id
        self._publisher.publish()
        return session

    def _adopt(self, session: Session, tabs: Tabs | None) -> None:
        """Set up a new session before a publish could put its tab in another window."""
        # Safe mode is on until the user turns it off
        with session.lock:
            session.archive.safe_mode = True
            own_file = session.archive.path
        # An archive in a ROM or container is saved back into it. Stamp that file.
        stamp = _stamp(own_file or session.path)
        with self._lock:
            self.stamps[session.id] = stamp
            if tabs is not None:
                self._tab_windows.owners[session.id] = tabs

    def _restore_states(self, session: Session, hashing: Hashing | None) -> None:
        """Restore cached sound states (icons and counts) from the last time the archive was open.

        The cache is keyed by the file's hash. The hash is usually ready before pysar_core
        has opened the archive. This waits up to HASH_SECONDS. After that the states are
        restored when the hash is ready and the page is notified (sound_states.restore()).
        A folder archive is keyed by its root file. Its other files are checked like the
        files next to any archive.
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
                    # Already edited while a slow disk was hashing
                    return False
                key = hashing.key(inner_of(archive))
                return sound_states.restore(archive, key, hashing.where)

        if hashing.wait(HASH_SECONDS):
            restore()
        else:
            hashing.then(lambda: restore() and self._found_empty(session.id))

    def _report_mod_problems(self, session: Session, window: Window | None) -> None:
        """Show a notice naming the mod files a Switch game opened without. It opened with the game's copies."""
        with session.lock:
            collection = layout_of(session.archive.model)
            problems = list(collection.problems) if collection is not None else []
        if not problems:
            return
        logger.warning("%s opened without some mod files: %s", session.title, problems)
        title = (f"Opened {session.title} without a mod file" if len(problems) == 1
                 else f"Opened {session.title} without {len(problems)} mod files")
        self._report(title, "\n".join(problem[:1].upper() + problem[1:] for problem in problems), notice=True,
                     window=window)

    def _report_unopened(self, path: Path, unopened: list[Unopened], window: Window | None = None) -> None:
        """Show a notice listing the archives of a ROM or container that didn't open.

        It's a notice rather than an error because the other archives opened. Saving leaves
        the unopened ones in the file untouched.
        """
        _log_unexpected(path, unopened)
        holder = "the ROM" if path.suffix.lower() == ".nds" else "the file"
        if len(unopened) == 1:
            title = f"Opened {path.name} without {unopened[0].name}"
            message = f"{unopened[0].reason} Saving keeps it in {holder} as it is."
        else:
            title = f"Opened {path.name} without {len(unopened)} of its sound archives"
            reasons = [f"{each.name}: {each.reason}" for each in unopened]
            message = "\n".join([*reasons, f"Saving keeps them in {holder} as they are."])
        self._report(title, message, notice=True, window=window)

    def open_recent(self, path: str, window: Window | None = None) -> None:
        """Open a file or folder from Open Recent. A path that no longer exists is removed."""
        if not Path(path).exists():
            if self.recents is not None:
                self.recents.forget(path)
            self._report(f"Couldn't open {Path(path).name}",
                         "File not found. Open it from its new location.", window=window)
            return
        self.open_paths([path], window)

    def _remember(self, session: Session) -> None:
        """Put an archive first in Open Recent, with its game's name if Pysar found one."""
        if self.recents is not None:
            self.recents.remember(session.path, self._publisher.naming(session)[0].game)

    def clear_recents(self) -> None:
        if self.recents is not None:
            self.recents.clear()

    @contextmanager
    def _opening_archives(self, tabs: Tabs | None) -> Iterator[None]:
        """Make the window's page show that archives are opening while the block runs."""
        if tabs is None:
            yield
            return
        with self._lock:
            tabs.opening += 1
        self._publisher.publish()
        try:
            yield
        finally:
            with self._lock:
                tabs.opening -= 1
            self._publisher.publish()

    def _start_folder(self, tabs: Tabs) -> Path | None:
        """Pick the open dialog's folder: the active archive's, else the last opened one's."""
        active = self._tab_windows.active_session(tabs)
        opened = [active.path] if active is not None else []
        opened += self.recents.paths() if self.recents is not None else []
        return next((path.parent for path in opened if path.parent.is_dir()), None)

    def save(self, session_id: str, save_as: bool = False) -> bool:
        """Save an archive to its file, or with save_as to a file the user picks.

        Asks before replacing a file another app changed since it was opened or saved.

        Returns:
            Whether the archive was saved.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            kind, inside = save_kind(archive), archive.opened_from
            read_only = is_read_only(archive)
            family = archive.family.display_name
            own_file = archive.path
            mod = archive.family is Family.ALTO
        if mod and not read_only:
            return self._save_mod(session, save_as)
        # A folder archive saves its root file and any changed files next to it. Save As into
        # another folder writes only those (pysar_core's model/jaudio1/companion_writing.py).
        folder = session.path.is_dir() and own_file is not None
        shown = own_file if folder and own_file is not None else session.path
        failed = f"Couldn't save {session.title}"
        window = self._tab_windows.window_for(session_id)
        if read_only:
            self._report(failed, READ_ONLY.format(family), notice=True, window=window)
            return False

        # An archive in a ROM or container is saved back into the opened file
        target: Path | None = archive.path if kind == "file" else session.path
        if not save_as and target is not None and self._changed_on_disk(session.id, target):
            choice = self._ask_to_overwrite(target, window)
            if choice is None:
                return False
            save_as = choice == "save as"
        if save_as or target is None:
            target = self._ask_where(session, shown, inside if kind == "container" else None, failed, window)
            if target is None:
                return False

        written = self._write(session, target, failed, window)
        if written is None:
            return False
        self._saved(session, target, folder, *written)
        return True

    def _save_mod(self, session: Session, save_as: bool) -> bool:
        """Save a Switch game's changed files into its mod folder, asking for one the first time or with save_as."""
        window = self._tab_windows.window_for(session.id)
        failed = f"Couldn't save {session.title}"
        folder = None if save_as else self.mods.get(session.path)
        if folder is None:
            if window is None:
                return False
            folder = window.folder_dialog(directory=self._mod_start(session))
            if folder is None:
                return False
        try:
            with session.lock:
                save_mod(session.archive.model, folder)
        except Exception as error:
            if not isinstance(error, EXPECTED):
                logger.exception("couldn't save %s into %s", session.title, folder)
            self._report(failed, error, window=window)
            return False
        self.mods.set(session.path, folder.resolve())
        self._publisher.publish()
        return True

    def _mod_start(self, session: Session) -> Path | None:
        """Start the mod folder dialog at the last mod folder, else next to the game's dump."""
        known = self.mods.get(session.path)
        if known is not None:
            return known.parent
        split = romfs_of(session.path)
        return split[0].parent.parent if split is not None else session.path.parent

    def _ask_where(self, session: Session, shown: Path, inside: Any, failed: str,
                   window: Window | None) -> Path | None:
        """Ask where to save an archive as, None if the user cancels.

        Args:
            inside: The ROM or container the archive is in. If given, a copy of it is one
                of the file types offered.
        """
        if window is None:
            return None
        # The archive on its own (like a .sdat out of a .nds), or a copy of the whole container
        types = _file_types(shown.name)
        if inside is not None:
            types += _file_types(inside.name)
        chosen = window.save_dialog(types, name=shown.name, directory=shown.parent)
        if chosen is None:
            return None
        target = chosen.resolve()
        others = [other for other in self._sessions.find(target) if other is not session]
        if others:
            self._report(failed, f"{target.name} is open in another tab. Choose another name or close that tab.",
                         window=window)
            return None
        return target

    def _write(self, session: Session, target: Path, failed: str,
               window: Window | None) -> tuple[object, str | None] | None:
        """Write an archive to target and report any error to the user.

        Returns:
            The history state and inner path as of the save, or None if it failed.
        """
        try:
            with session.lock:
                if _into_container(session.archive, target):
                    save_into_container(session.archive, target)
                else:
                    self.saving.emit(session, target)
                    session.archive.save(target)
                return session.archive.history.state, inner_of(session.archive)
        except Exception as error:
            if not isinstance(error, EXPECTED):
                logger.exception("couldn't save %s", target)
            self._report(failed, error, window=window)
            return None

    def _saved(self, session: Session, target: Path, folder: bool, state: object, inner: str | None) -> None:
        """Update stamps, tab names and recents after a save to target.

        Args:
            folder: Whether the archive is a folder archive.
        """
        # Cache sound states under the new file's hash for the next open (sound_states.saved())
        hashing = Hashing(target)
        hashing.then(lambda: sound_states.saved(session, hashing.key(inner), state, hashing.where))
        # The tab now belongs to the new file. Carry over a user rename.
        tab_names = self._publisher.tab_names
        named = tab_names.get(*name_key(session, *self._publisher.naming(session)))
        session.path = target.parent if folder else target
        if named is not None:
            tab_names.set(*name_key(session, *self._publisher.naming(session)), named)
        stamp = _stamp(target)
        with self._lock:
            # Other archives of the same ROM are still in their opened file. It didn't change
            # behind their back. Their stamps move too.
            for other in self._sessions.find(target):
                if other.id in self.stamps:
                    self.stamps[other.id] = stamp
            self.stamps[session.id] = stamp
        self._remember(session)
        self._publisher.publish()
        self.saved.emit(session, target, hashing)
        self._warn_of_memory(session)

    def _warn_of_memory(self, session: Session) -> None:
        """Show a warning if a saved archive grew past the game's memory budget (ds_memory.py)."""
        try:
            with session.lock:
                inner = inner_of(session.archive)
                name = Path(inner).name if inner is not None else session.title
                warning = memory_warning(session.archive, name)
        except Exception:
            # The save worked. A failed warning isn't worth an error.
            logger.exception("couldn't tell whether %s grew past the game's memory", session.title)
            return
        window = self._tab_windows.window_for(session.id)
        if warning is not None and window is not None:
            logger.info("%s: %s", warning["title"], warning["message"])
            window.content.emit("desktop.archiveError", warning)

    def _changed_on_disk(self, session_id: str, path: Path) -> bool:
        """Whether an archive's file changed since it was opened or last saved."""
        with self._lock:
            if session_id not in self.stamps:
                return False
            known = self.stamps[session_id]
        return _stamp(path) != known

    def _ask_to_overwrite(self, path: Path, window: Window | None) -> str | None:
        """Ask whether to save over a file another app changed.

        Returns:
            "overwrite", "save as", or None to cancel.
        """
        if window is None:
            return None
        gone = not path.exists()
        answer = window.message_box(
            f"“{path.name}” was {'moved or deleted' if gone else 'changed by another app'} since it was opened.",
            "Saving recreates the file with these changes." if gone else
            "Overwriting discards the external changes. Save as… keeps both versions.",
            ("Save" if gone else "Overwrite", "Save as…", "Cancel"), default=1, cancel=2, warning=True)
        return {0: "overwrite", 1: "save as"}.get(answer)

    def reveal(self, session_id: str) -> None:
        """Show an archive's opened file (ROM or container for inner archives) in the file manager."""
        session = self._sessions.get(session_id)
        path = session.path
        if not path.exists():
            self._report(f"Couldn't show {path.name}", "File not found. Check whether it was moved or deleted.",
                         window=self._tab_windows.window_for(session_id))
            return
        try:
            reveal_path(path)
        except OSError as error:
            self._report(f"Couldn't show {path.name}", error, window=self._tab_windows.window_for(session_id))


def save_kind(archive: Archive) -> str:
    """Tell how an archive saves: "file" for its own file, "container" for back into its ROM or container."""
    return "container" if archive.path is None and archive.opened_from is not None else "file"


def _into_container(archive: Archive, target: Path) -> bool:
    """Whether saving to target writes the whole ROM or container (or a copy).

    False when target is the archive on its own, like a .sdat out of a .nds.
    """
    inside = archive.opened_from
    if archive.path is not None or inside is None:
        return False
    return target.suffix.lower() != Path(inside.name).suffix.lower()


def reveal_path(path: Path) -> None:
    """Show a file in the file manager. Finder and Explorer select it. Elsewhere its folder opens."""
    quiet = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if sys.platform == "darwin":
        subprocess.Popen(["open", "-R", str(path)], **quiet)
    elif sys.platform == "win32":
        # Explorer only parses /select, like this. Don't pass it as a quoted argument list.
        subprocess.Popen(f'explorer /select,"{path}"', **quiet)
    else:
        subprocess.Popen(["xdg-open", str(path.parent)], **quiet)


def _log_unexpected(path: Path, unopened: list[Unopened]) -> None:
    """Log unopened archives that failed because of a bug, not because of the file."""
    for each in unopened:
        if not isinstance(each.error, EXPECTED):
            logger.error("couldn't open %s in %s", each.name, path, exc_info=each.error)


def _stamp(path: Path | None) -> Stamp | None:
    """Stamp a file, None if it doesn't exist."""
    if path is None:
        return None
    try:
        info = path.stat()
    except OSError:
        return None
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


def _file_types(name: str) -> list[FileType]:
    """Build the save dialog's file type for a file name's extension."""
    extension = Path(name).suffix[1:]
    label = "DS game" if extension.lower() == "nds" else "Sound archive"
    # The dialog only accepts alphanumeric extensions
    return [FileType(label, (extension,))] if extension.isalnum() else []
