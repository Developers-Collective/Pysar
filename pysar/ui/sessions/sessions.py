import logging
import threading
import time
import traceback
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any

import pysar_core
from pysar_core import FileKind, Platform, UnsupportedError
from pysar_core.formats import bars
from pysar_core.handles import Archive, Container, File, FileArchive, file_archive
from pysar_core.handles.wave_packs import is_wave_pack, wave_pack
from pysar_core.model import SoundArchive
from pysar_core.model.families import root_in
from pysar_core.opening import open_data

from pysar.ui.common import UserError
from pysar.ui.sessions import shared_files
from pysar.ui.sessions.file_kinds import archive_files_in, is_collection
from pysar.ui.sessions.wav_files import is_wav, is_wav_file, open_wav
from pysar.ui.wording.errors import explain_open

logger = logging.getLogger(__name__)

__all__ = [
    "Asleep",
    "Opened",
    "Session",
    "SessionError",
    "Sessions",
    "Unopened",
    "UnopenedError",
    "archive_files_in",
    "is_collection",
]


class SessionError(LookupError):
    """Raised for missing sessions or sounds, without a bug-report traceback."""

    expected = True


@dataclass(frozen=True)
class Unopened:
    """An archive in a container or folder that could not be opened.

    name is its container path or plain filename. error retains the failure.
    """

    name: str
    error: Exception

    @property
    def reason(self) -> str:
        return explain_open(self.error, PurePosixPath(self.name).name).message


class UnopenedError(UserError):
    """Raised when no archive opens, with one failure message per archive."""

    def __init__(self, unopened: list[Unopened]) -> None:
        self.unopened = unopened
        lines = [f"{each.name}: {each.reason}" for each in unopened]
        if len(lines) > 1:
            lines.insert(0, "None of its sound archives opened.")
        super().__init__("\n".join(lines))


@dataclass(frozen=True)
class Asleep:
    """State kept while an idle tab's archive is unloaded from memory."""

    path: Path | None
    inside: str | None

    # Stream files the user located by hand, by stored path.
    picked: dict[str, Path]


class Session:
    """An archive and the state associated with its open tab.

    An inactive session may unload its archive while retaining the tab.
    Accessing archive then reloads its files. Hold the session lock while
    reading or editing. path names the opened archive or its outer container.

    Args:
        reload: Reopen the archive from its path and optional container entry.
            Leave unset for archives that exist only in memory, such as
            recovered unsaved work. Those archives remain loaded.
    """

    def __init__(
        self, id: str, archive: Archive, path: Path, reload: Callable[[Path, str | None], Archive] | None = None
    ) -> None:
        self.id = id
        self._archive: Archive | None = archive
        self.path = path
        self.lock = threading.RLock()
        self.reload = reload
        self.asleep: Asleep | None = None
        self.single = isinstance(archive, FileArchive)

        # Set once the tab closes. Work that released the lock for a while (a
        # dialog, an encode) checks it before touching the archive again.
        self.closed = False

        # Called with the lock held immediately after reloading an idle archive.
        self.woke: Callable[[Session], None] | None = None

        # Recovery read past file damage. Saving must account for lost data.
        self.damaged = False

    @property
    def archive(self) -> Archive:
        """Return the archive, reloading it if it was unloaded.

        Raise SessionError if a sleeping archive cannot be opened again.
        """
        archive = self._archive
        if archive is not None:
            return archive

        with self.lock:
            if self._archive is None:
                self._wake()
            assert self._archive is not None
            return self._archive

    @property
    def sleeping(self) -> bool:
        return self._archive is None

    @property
    def archive_path(self) -> Path | None:
        """Return the archive's own path, or None, without waking it.

        None means it has not been saved or is stored inside a container.
        """
        asleep = self.asleep
        if asleep is not None and self._archive is None:
            return asleep.path

        return self.archive.path

    @property
    def inside(self) -> str | None:
        """Return the container entry name, or None for a directly opened file.

        Reading this property doesn't wake a sleeping archive.
        """
        asleep = self.asleep
        if asleep is not None and self._archive is None:
            return asleep.inside

        opened_from = self.archive.opened_from
        return opened_from.name if opened_from is not None else None

    def sleep(self) -> None:
        """Unload a reloadable archive and retain its paths and located files.

        Hold the session lock and check that no unsaved state would be lost.
        """
        archive = self._archive
        if archive is None or self.reload is None:
            return

        inside = None
        if archive.opened_from is not None:
            inside = archive.opened_from.name
        picked = dict(archive.external_files.picked)
        self.asleep = Asleep(archive.path, inside, picked)
        self._archive = None

    def _wake(self) -> None:
        asleep, reload = self.asleep, self.reload
        if asleep is None or reload is None:
            raise SessionError(f"{self.title} isn't open.")

        started = time.monotonic()
        try:
            archive = reload(self.path, asleep.inside)
        except Exception as error:
            why = explain_open(error, self.title).message
            raise SessionError(f"{self.title} couldn't be opened again. {why}") from error

        for stored, path in asleep.picked.items():
            archive.pick(stored, path)
        self._archive, self.asleep = archive, None
        logger.info("woke %s in %.2f s", self.title, time.monotonic() - started)
        if logger.isEnabledFor(logging.DEBUG):
            logger.debug("woken by:\n%s", "".join(traceback.format_stack(limit=12)))
        if self.woke is not None:
            self.woke(self)

    @property
    def title(self) -> str:
        return self.path.name

    def sound(self, sound_id: int) -> Any:
        """Get a sound handle by index, or raise SessionError if it is absent.

        Call with the session lock held.
        """
        sounds = self.archive.sounds
        if not isinstance(sound_id, int) or not 0 <= sound_id < len(sounds):
            raise SessionError(f"{self.title} has no sound {sound_id!r}.")

        return sounds[sound_id]


@dataclass(frozen=True)
class Opened:
    """The sessions and failures produced by opening an archive or container.

    new counts the newly created sessions at the start of sessions. The rest
    were already open. Failed archives are listed in unopened.
    """

    sessions: list[Session]
    unopened: list[Unopened] = field(default_factory=list)

    new: int = 0


@dataclass
class _Opening:
    """A file being opened and the callers sharing its opening lock."""

    lock: threading.Lock = field(default_factory=threading.Lock)
    waiting: int = 0


class Sessions:
    """Manage archive sessions and serialize concurrent opens of the same file.

    IDs remain valid until closing. Reopening an archive reuses its session.
    """

    def __init__(self) -> None:
        self._sessions: dict[str, Session] = {}
        self._lock = threading.Lock()
        self._openings: dict[Path, _Opening] = {}
        self._scratch: Session | None = None

        # Return the game's mod folder, or None when none is set. Files in the
        # mod folder override the game's original files when opening.
        self.mod_of: Callable[[Path], Path | None] = lambda path: None

    def open(self, path: str | Path) -> list[Session]:
        """Open a file's archives and return new and existing sessions."""
        return self.open_archives(path).sessions

    def open_archives(self, path: str | Path, prepare: Callable[[Session], None] | None = None) -> Opened:
        """Open a file or folder's archives, reusing already open sessions.

        Containers open their largest archive first. Individual failures go in
        unopened while the remaining archives open. Raise UnopenedError if none
        open, or UserError if the path contains no archive.

        Args:
            prepare: Called with each new session before it's registered.
        """
        resolved = Path(path).resolve()

        # Treat a folder archive and its root file as the same open archive.
        root = None
        if resolved.is_dir():
            root = root_in(resolved)
            if root is None:
                files = archive_files_in(resolved)
                if files:
                    return self._open_files(files, prepare)

                if not is_collection(resolved):
                    raise UserError(f"No sound archive in {resolved.name}.")

        # Concurrent opens must share a lock or they can make duplicate tabs.
        key = resolved
        if root is not None:
            key = root.resolve()
        with self._opening(key):
            return self._open_archives(resolved, root, prepare)

    def _open_files(self, files: list[Path], prepare: Callable[[Session], None] | None) -> Opened:
        """Open each archive file in a folder, retaining already open tabs.

        Raise UnopenedError if none of the archives open.
        """
        new: list[Session] = []
        existing: list[Session] = []
        unopened: list[Unopened] = []
        for file in files:
            try:
                opened = self.open_archives(file, prepare)
            except Exception as error:
                unopened.append(Unopened(file.name, error))
                continue

            new += opened.sessions[: opened.new]
            existing += opened.sessions[opened.new :]
            unopened += opened.unopened
        if not new and not existing:
            raise UnopenedError(unopened)

        count = len(new)
        new.extend(existing)
        return Opened(new, unopened, count)

    def _open_archives(self, resolved: Path, root: Path | None, prepare: Callable[[Session], None] | None) -> Opened:
        existing = self.find(resolved)
        if not existing and root is not None:
            existing = self.find(root.resolve())
        if existing and existing[0].inside is None:
            return Opened(existing)

        opened = self._open_file(resolved, root)
        unopened: list[Unopened] = []
        if isinstance(opened, Archive):
            archives = []
            if not existing:
                archives.append(opened)
        elif isinstance(opened, Container):
            sizes = {file.name: file.size for file in opened.files}
            names = sorted(opened.sound_archives, key=lambda name: -sizes.get(name, 0))
            if not names:
                raise UserError(f"{resolved.name} holds no sound archive.")

            open_already = {session.inside for session in existing if session.inside is not None}
            archives = []
            for name in names:
                if name in open_already:
                    continue

                try:
                    archives.append(opened.sound_archive(name))
                except Exception as error:
                    unopened.append(Unopened(name, error))
            if unopened and not archives and not existing:
                raise UnopenedError(unopened)
        else:
            raise UserError(f"{resolved.name} isn't a sound file Pysar can read.")

        sessions = [Session(uuid.uuid4().hex, archive, resolved, self.reopen) for archive in archives]
        if prepare is not None:
            for session in sessions:
                prepare(session)
        with self._lock:
            for session in sessions:
                self._sessions[session.id] = session
        count = len(sessions)
        sessions.extend(existing)
        return Opened(sessions, unopened, count)

    def _open_file(self, resolved: Path, root: Path | None) -> Archive | Container:
        """Open a file or folder as an archive or container of archives.

        Share standalone archive bytes with timing processes when possible.
        """
        if resolved.is_file() and resolved.suffix.lower() == ".bwav":
            archive = pysar_core.open_audio_collection(resolved, mod=self.mod_of(resolved))

            # Keep a lone BWAV as a single file when reopening it. Preserve its
            # mod layout and hold its bytes because FileArchive saves held data.
            for file in archive.model.files:
                archive.model.hold_external_data(file)

            return FileArchive(archive.model, FileKind.STREAM)

        audio_collection = resolved.name.lower().endswith(".bars.zs")
        opened: Archive | Container | None = None
        if audio_collection or (resolved.is_dir() and root is None):
            opened = pysar_core.open_audio_collection(resolved, mod=self.mod_of(resolved))
        elif resolved.is_file() and is_wav_file(resolved):
            return open_wav(resolved)
        elif resolved.is_file():
            opened = shared_files.open_shared(resolved)
        if opened is None:
            opened = pysar_core.open(resolved)
        if isinstance(opened, File):
            try:
                return file_archive(opened)
            except UnsupportedError as error:
                # A Wii wave archive is such a file. Its bank plays its waves.
                raise UserError(
                    f"{resolved.name} doesn't open on its own. Open the archive or bank it belongs to."
                ) from error
        if (
            isinstance(opened, Container)
            and isinstance(opened.contents, bars.Bars)
            and opened.contents.version == bars.SWITCH_VERSION
        ):
            opened = pysar_core.open_audio_collection(resolved, mod=self.mod_of(resolved))
        if isinstance(opened, Container) and not opened.sound_archives and resolved.is_file():
            # Like Mario Kart 8's SNDG_*.bars: a SARC of waves, not an archive.
            # Its waves are its sounds.
            data = resolved.read_bytes()
            if is_wave_pack(data):
                return wave_pack(resolved, data=data)

        return opened

    def reopen(self, path: Path, inside: str | None) -> Archive:
        """Reload an archive from its current path after any Save as operation.

        Pass inside for an archive's entry name in a ROM or container.
        """
        root = None
        if path.is_dir():
            root = root_in(path)
        opened = self._open_file(path, root)
        if isinstance(opened, Container) and inside is not None:
            opened = opened.sound_archive(inside)
        if not isinstance(opened, Archive):
            raise UserError(f"{path.name} isn't a sound archive anymore.")

        return opened

    def open_recovered(
        self, path: Path, data: bytes, prepare: Callable[[Session], None] | None = None, saved: bool = False
    ) -> Session:
        """Open recovered data as the archive at path.

        Set saved when data already matches path. Otherwise the archive stays
        unsaved until written there. Call prepare before registering the new
        session. Raise UserError if path is already open.
        """
        resolved = path.resolve()
        with self._opening(resolved):
            if self.find(resolved):
                raise UserError(f"{resolved.name} is already open. Close it to recover its changes.")

            archive: Archive
            if is_wav(data):
                archive = open_wav(resolved, data)
            else:
                model = open_data(data, resolved)
                if isinstance(model, SoundArchive):
                    archive = Archive(model)
                else:
                    archive = file_archive(model)
            if not saved:
                archive.history.mark_unsaved()

            session = Session(uuid.uuid4().hex, archive, resolved)
            return self._add(session, prepare)

    def open_new(self, archive: Archive, path: Path, prepare: Callable[[Session], None] | None = None) -> Session:
        """Open a new archive or sound file with path as its provisional name.

        Pass an unsaved archive. Call prepare before registering its session.
        """
        session = Session(uuid.uuid4().hex, archive, path.resolve())
        return self._add(session, prepare)

    def open_damaged(self, path: Path, archive: Archive, prepare: Callable[[Session], None] | None = None) -> Session:
        """Open a recovered archive as unsaved work associated with path.

        Pass the original archive or container path as its save destination.
        The recovered contents cannot be reopened from the damaged file, so
        they remain loaded. Call prepare before registering the new session.
        Raise UserError if the archive is already open.
        """
        resolved = path.resolve()
        inside = archive.opened_from.name if archive.opened_from is not None else None
        with self._opening(resolved):
            if any(session.inside == inside for session in self.find(resolved)):
                raise UserError(f"{inside or resolved.name} is already open.")

            archive.history.mark_unsaved()
            session = Session(uuid.uuid4().hex, archive, resolved)
            session.damaged = True
            return self._add(session, prepare)

    def _add(self, session: Session, prepare: Callable[[Session], None] | None) -> Session:
        if prepare is not None:
            prepare(session)
        with self._lock:
            self._sessions[session.id] = session
        return session

    @contextmanager
    def _opening(self, path: Path) -> Iterator[None]:
        """Hold a per-file opening lock without holding the registry's lock."""
        with self._lock:
            opening = self._openings.setdefault(path, _Opening())
            opening.waiting += 1
        try:
            with opening.lock:
                yield
        finally:
            with self._lock:
                opening.waiting -= 1
                if not opening.waiting:
                    del self._openings[path]

    def find(self, path: Path) -> list[Session]:
        """List the sessions opened from a file, in the order they opened.

        Also matches a folder archive whose root file is path.
        """
        with self._lock:
            found = []
            for session in self._sessions.values():
                if session.path == path or (session.path.is_dir() and session.archive_path == path):
                    found.append(session)
            return found

    def get(self, session_id: str) -> Session:
        """Return the session with this ID, including the preview session.

        Raise SessionError if no session has this ID.
        """
        with self._lock:
            session = self._sessions.get(session_id)
            scratch = self._scratch
        if session is None and scratch is not None and scratch.id == session_id:
            return scratch

        if session is None:
            raise SessionError(f"No archive is open as {session_id!r}.")

        return session

    def scratch(self) -> Session:
        """Return the shared preview session for audio outside an archive.

        Playback needs a session before audio is added to an archive. This
        session owns an empty archive for the app's lifetime. It has no tab
        and is excluded from all().
        """
        with self._lock:
            if self._scratch is None:
                archive = Archive(SoundArchive(Platform.WII_U))
                self._scratch = Session(uuid.uuid4().hex, archive, Path("scratch"))

            return self._scratch

    def close(self, session_id: str) -> Session:
        """Remove and return a session, marking it as closed."""
        with self._lock:
            session = self._sessions.pop(session_id, None)
        if session is None:
            raise SessionError(f"No archive is open as {session_id!r}.")

        session.closed = True
        return session

    def all(self) -> list[Session]:
        """List the open sessions in the order they were opened."""
        with self._lock:
            return list(self._sessions.values())
