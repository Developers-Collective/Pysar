import logging
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from gui_lib import Event, FileType, Window
from pysar_core import Archive, FileArchive, PysarCoreError
from pysar_core.containers import save_into_container
from pysar_core.game_audio.alto.layers import romfs_of
from pysar_core.game_audio.alto.mods import save_mod
from pysar_core.game_audio.alto.resources import layout_of
from pysar_core.game_audio.alto.standalone import is_standalone

from pysar.ui.checks.jaudio_memory import memory_warning
from pysar.ui.sessions.archive_state import StatePublisher, inner_of, is_read_only, name_key
from pysar.ui.sessions.mod_folders import ModFolders
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.sessions.tab_windows import TabWindows
from pysar.ui.sounds import sound_states
from pysar.ui.sounds.state_cache import Hashing

logger = logging.getLogger(__name__)

# Format with the archive family when saving is unsupported.
READ_ONLY = "{} archives are read-only. Changes can't be saved."

# Expected file errors do not need a bug-report traceback.
EXPECTED = (PysarCoreError, OSError, ValueError)

# (device, inode, size, mtime_ns). Tells whether a file changed on disk.
Stamp = tuple[int, int, int, int]


class ArchiveSaving:
    """Save archives and coordinate overwrite checks with file dialogs.

    ArchiveFiles supplies the session registry, window state and callbacks
    declared below. Direct archive writes emit saving and saved events.
    Container writes emit only saved. Mod-folder writes emit neither event.
    """

    _sessions: Sessions
    _tab_windows: TabWindows
    _publisher: StatePublisher
    _lock: threading.Lock

    _report: Callable[..., None]
    mods: ModFolders

    # Each archive's file stamp when opened or last saved.
    stamps: dict[str, "Stamp | None"]

    # saved carries (session, path, hashing). saving carries (session, path)
    # while holding the session lock, before external files are overwritten.
    saved: Event
    saving: Event

    def _remember(self, session: Session) -> None:
        raise NotImplementedError

    def save(self, session_id: str, save_as: bool = False) -> bool:
        """Save the archive and update its tab and cached file state.

        With save_as, ask the user for a destination. Confirm before replacing
        a file changed by another app since it was opened or last saved.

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

            # A Switch game saves into a mod folder. A BWAV or BARS outside a
            # game saves to its own file.
            mod = layout_of(archive.model) is not None and not is_standalone(archive.model)

            single = archive.extension if isinstance(archive, FileArchive) else None
        if mod and not read_only:
            return self._save_mod(session, save_as)

        # A folder archive saves its root file and changed companion files.
        # Save As writes those files to the destination without copying every
        # unchanged file from the original folder.
        folder = session.path.is_dir() and own_file is not None
        shown = session.path
        if folder and own_file is not None:
            shown = own_file
        failed = f"Couldn't save {session.title}"
        if single is not None and shown.suffix.lower() != single:
            # A format change needs a new extension. Use Save As to preserve
            # the original file and let the user choose the destination.
            shown, save_as = shown.with_suffix(single), True
        window = self._tab_windows.window_for(session_id)
        if read_only:
            self._report(failed, READ_ONLY.format(family), notice=True, window=window)
            return False

        # An archive in a ROM or container is saved back into the opened file.
        target = archive.path
        if kind == "container":
            target = session.path
        if not save_as and target is not None and self._changed_on_disk(session.id, target):
            choice = self._ask_to_overwrite(target, window)
            if choice is None:
                return False

            save_as = choice == "save as"
        if save_as or target is None:
            container = inside if kind == "container" else None
            target = self._ask_where(session, shown, container, failed, window)
            if target is None:
                return False

        written = self._write(session, target, failed, window)
        if written is None:
            return False

        self._saved(session, target, folder, *written)
        return True

    def _save_mod(self, session: Session, save_as: bool) -> bool:
        """Save a Switch game's changed files into its mod folder.

        The folder dialog asks for the mod folder the first time, and every
        time with save_as.
        """
        window = self._tab_windows.window_for(session.id)
        failed = f"Couldn't save {session.title}"
        folder = None
        if not save_as:
            folder = self.mods.get(session.path)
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
        """Start beside the previous mod folder, or beside the game's dump."""
        known = self.mods.get(session.path)
        if known is not None:
            return known.parent

        split = romfs_of(session.path)
        if split is None:
            return session.path.parent

        return split[0].parent.parent

    def _ask_where(self, session: Session, shown: Path, inside: Any, failed: str, window: Window | None) -> Path | None:
        """Return a chosen save path, or None if no destination is accepted.

        Args:
            inside: The archive's location inside a ROM or container. When set,
                offer saving the archive alone or copying the whole container.
        """
        if window is None:
            return None

        # Offer either the standalone archive or a copy of its whole container.
        types = _file_types(shown.name, single=session.single)
        if inside is not None:
            types += _file_types(inside.name)
        chosen = window.save_dialog(types, name=shown.name, directory=shown.parent)
        if chosen is None:
            return None

        target = chosen.resolve()
        others = [other for other in self._sessions.find(target) if other is not session]
        if others:
            self._report(
                failed, f"{target.name} is open in another tab. Choose another name or close that tab.", window=window
            )
            return None

        return target

    def _write(
        self, session: Session, target: Path, failed: str, window: Window | None
    ) -> tuple[object, str | None] | None:
        """Write an archive to target and report any error to the user.

        Returns:
            The saved history state and inner archive path, or None on failure.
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
        # The next open must restore states using the newly written file's hash.
        hashing = Hashing(target)
        hashing.then(lambda: sound_states.saved(session, hashing.key(inner), state, hashing.where))

        # The tab now belongs to the new file. Carry over a user rename.
        tab_names = self._publisher.tab_names
        named = tab_names.get(*name_key(session, *self._publisher.naming(session)))
        session.path = target
        if folder:
            session.path = target.parent
        if named is not None:
            tab_names.set(*name_key(session, *self._publisher.naming(session)), named)
        stamp = stamp_of(target)
        with self._lock:
            # Saving one archive also changes its container's file stamp.
            # Update sibling sessions so they do not report an external edit.
            for other in self._sessions.find(target):
                if other.id in self.stamps:
                    self.stamps[other.id] = stamp
            self.stamps[session.id] = stamp
        self._remember(session)
        self._publisher.publish()
        self.saved.emit(session, target, hashing)
        self._warn_of_memory(session)

    def _warn_of_memory(self, session: Session) -> None:
        """Report JAudio2 audio growth and banks tied to specific scenes."""
        try:
            with session.lock:
                inner = inner_of(session.archive)
                name = session.title
                if inner is not None:
                    name = Path(inner).name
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
        """Return whether the file differs from its stored stamp, if known."""
        with self._lock:
            if session_id not in self.stamps:
                return False

            known = self.stamps[session_id]
        return stamp_of(path) != known

    def _ask_to_overwrite(self, path: Path, window: Window | None) -> str | None:
        """Ask whether to save over a file another app changed.

        Returns:
            "overwrite", "save as", or None to cancel.
        """
        if window is None:
            return None

        gone = not path.exists()
        if gone:
            change, action = "moved or deleted", "Save"
            message = "Saving recreates the file with these changes."
        else:
            change, action = "changed by another app", "Overwrite"
            message = "Overwriting discards the external changes. Save as… keeps both versions."

        answer = window.message_box(
            f"“{path.name}” was {change} since it was opened.",
            message,
            (action, "Save as…", "Cancel"),
            default=1,
            cancel=2,
            warning=True,
        )
        return {0: "overwrite", 1: "save as"}.get(answer)


def save_kind(archive: Archive) -> str:
    """Return the archive's save destination kind: "file" or "container".

    "file" saves to the archive's own file. "container" saves back into its
    ROM or container.
    """
    if archive.path is None and archive.opened_from is not None:
        return "container"

    return "file"


def _into_container(archive: Archive, target: Path) -> bool:
    """Whether saving to target writes the whole ROM or container (or a copy).

    False when target is the archive on its own, like a .sdat out of a .nds.
    """
    inside = archive.opened_from
    if archive.path is not None or inside is None:
        return False

    return target.suffix.lower() != Path(inside.name).suffix.lower()


def stamp_of(path: Path | None) -> Stamp | None:
    """Return the file's device, inode, size and nanosecond modification time.

    Return None if the path is absent or its file information cannot be read.
    """
    if path is None:
        return None

    try:
        info = path.stat()
    except OSError:
        return None

    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


def _file_types(name: str, single: bool = False) -> list[FileType]:
    """Build the save dialog's file type for a file name's extension.

    Args:
        single: The file is a single sound file, like a BFSTM file,
            rather than an archive.
    """
    extension = Path(name).suffix[1:]
    if single:
        label = f"{extension.upper()} file"
    else:
        label = "DS game" if extension.lower() == "nds" else "Sound archive"

    # The dialog only accepts alphanumeric extensions.
    if not extension.isalnum():
        return []

    return [FileType(label, (extension,))]
