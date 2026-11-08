"""The registry of open archives, one session per archive.

A session holds a sound archive pysar_core opened, either on its own or from inside a ROM
or other container. The page names an archive by its session id and a sound by its index
in the archive's sound list (its sound_id). Sessions.open_archives() is the main entry
point. Sessions.get() looks a session up for each page call.

Thread safety: the host calls page methods on their own threads, and pysar_core handles
aren't thread-safe. Anything that touches an archive holds its session's lock.

An archive of a ROM that fails to open leaves the others open (Unopened). It stays in the
ROM untouched. Saving another archive rereads the ROM from disk and replaces only that one.
"""

import threading
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pysar_core
from pysar_core.errors import FormatError, PysarCoreError, UnsupportedError
from pysar_core.formats import bars
from pysar_core.handles import Archive, Container
from pysar_core.model import SoundArchive
from pysar_core.model.families import root_in
from pysar_core.opening import open_data

from pysar.ui.common import UserError
from pysar.ui.metadata.switch_games import open_collection


class SessionError(LookupError):
    """A session or sound the page asked for that doesn't exist or was closed."""


@dataclass(frozen=True)
class Unopened:
    """A sound archive of a ROM or container that didn't open."""
    # Path inside the container, like sound/en.sdat
    name: str
    error: Exception

    @property
    def reason(self) -> str:
        """Why it didn't open, as a sentence for the user."""
        return _reason(self.error)


class UnopenedError(UserError):
    """None of the sound archives of a ROM or container opened.

    The message has one line per archive with the reason it failed.
    """

    def __init__(self, unopened: list[Unopened]) -> None:
        self.unopened = unopened
        lines = [f"{each.name}: {each.reason}" for each in unopened]
        if len(lines) > 1:
            lines.insert(0, "None of its sound archives opened.")
        super().__init__("\n".join(lines))


@dataclass(eq=False)
class Session:
    id: str
    archive: Archive
    # The file that was opened: the archive's own file, or the ROM or container holding it
    path: Path
    lock: threading.RLock = field(default_factory=threading.RLock)
    # Set once the tab closes. Work that released the lock for a while (a dialog, an
    # encode) checks it before touching the archive again.
    closed: bool = False

    @property
    def title(self) -> str:
        """The opened file's name, used for the archive in questions and messages.

        The tab label can differ, for example the game's name (archive_names.py).
        """
        return self.path.name

    def sound(self, sound_id: int) -> Any:
        """Get a sound's handle by its index. Call with the lock held.

        Raises:
            SessionError: If the archive has no sound at that index.
        """
        sounds = self.archive.sounds
        if not isinstance(sound_id, int) or not 0 <= sound_id < len(sounds):
            raise SessionError(f"{self.title} has no sound {sound_id!r}.")
        return sounds[sound_id]


@dataclass(frozen=True)
class Opened:
    """The result of opening a file.

    sessions lists the file's archives with the newly opened ones first. unopened lists
    the archives of a ROM or container that failed to open.
    """
    sessions: list[Session]
    unopened: list[Unopened] = field(default_factory=list)
    # How many entries of sessions were opened by this call
    new: int = 0


@dataclass
class _Opening:
    """A file being opened and how many callers are waiting on it."""
    lock: threading.Lock = field(default_factory=threading.Lock)
    waiting: int = 0


class Sessions:
    def __init__(self) -> None:
        self._sessions: dict[str, Session] = {}
        self._lock = threading.Lock()
        self._openings: dict[Path, _Opening] = {}
        # The mod folder a Switch game's folder saves into (mod_folders.py). Its files open over the game's.
        self.mod_of: Callable[[Path], Path | None] = lambda path: None

    def open(self, path: str | Path) -> list[Session]:
        """Open a file's archives like open_archives() and return only the sessions."""
        return self.open_archives(path).sessions

    def open_archives(self, path: str | Path, prepare: Callable[[Session], None] | None = None) -> Opened:
        """Open the sound archives of a file, one session each.

        A container (DS ROM and the like) opens every sound archive in it, the biggest
        first. Archives that are already open keep their sessions. Ones whose tab was
        closed open again. An archive that fails to open is listed in unopened and the
        others still open.

        Args:
            prepare: Called with each new session before it's registered.

        Raises:
            UnopenedError: If the file is a container and none of its archives opened.
            UserError: If the file holds no sound archive.
        """
        resolved = Path(path).resolve()
        # A folder archive (like an AudioRes folder) is already open if its root file is
        root = root_in(resolved) if resolved.is_dir() else None
        # Without this, two opens of the same file at once (two clicks in Open Recent) make two tabs
        with self._opening(root.resolve() if root is not None else resolved):
            return self._open_archives(resolved, root, prepare)

    def _open_archives(self, resolved: Path, root: Path | None, prepare: Callable[[Session], None] | None) -> Opened:
        existing = self.find(resolved)
        if not existing and root is not None:
            existing = self.find(root.resolve())
        if existing and existing[0].archive.opened_from is None:
            return Opened(existing)
        audio_collection = resolved.name.lower().endswith((".bwav", ".bars.zs"))
        opened = (open_collection(resolved, self.mod_of(resolved))
                  if audio_collection or (resolved.is_dir() and root is None)
                  else pysar_core.open(resolved))
        if (isinstance(opened, Container) and isinstance(opened.contents, bars.Bars)
                and opened.contents.version == bars.SWITCH_VERSION):
            opened = open_collection(resolved, self.mod_of(resolved))
        unopened: list[Unopened] = []
        if isinstance(opened, Archive):
            archives = [opened] if not existing else []
        elif isinstance(opened, Container):
            sizes = {file.name: file.size for file in opened.files}
            names = sorted(opened.sound_archives, key=lambda name: -sizes.get(name, 0))
            if not names:
                raise UserError(f"{resolved.name} holds no sound archive.")
            open_already = {session.archive.opened_from.name for session in existing if session.archive.opened_from}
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
            raise UserError(f"{resolved.name} isn't a sound archive.")
        sessions = [Session(uuid.uuid4().hex, archive, resolved) for archive in archives]
        if prepare is not None:
            for session in sessions:
                prepare(session)
        with self._lock:
            for session in sessions:
                self._sessions[session.id] = session
        return Opened([*sessions, *existing] if sessions else existing, unopened, len(sessions))

    def open_recovered(self, path: Path, data: bytes, prepare: Callable[[Session], None] | None = None,
                       saved: bool = False) -> Session:
        """Open recovered unsaved work as the archive file at path.

        Saving writes to path. The archive counts as unsaved until then.

        Args:
            prepare: Called with the new session before it's registered.
            saved: The data is what path holds, like after switching branches. The archive counts as saved.

        Raises:
            UserError: If path is open already.
        """
        resolved = path.resolve()
        with self._opening(resolved):
            if self.find(resolved):
                raise UserError(f"{resolved.name} is already open. Close it to recover its changes.")
            model = open_data(data, resolved)
            if not isinstance(model, SoundArchive):
                raise UserError(f"The recovered changes to {resolved.name} aren't a sound archive.")
            if not saved:
                model.history.mark_unsaved()
            session = Session(uuid.uuid4().hex, Archive(model), resolved)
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
            return [session for session in self._sessions.values()
                    if session.path == path or (session.path.is_dir() and session.archive.path == path)]

    def get(self, session_id: str) -> Session:
        with self._lock:
            session = self._sessions.get(session_id)
        if session is None:
            raise SessionError(f"No archive is open as {session_id!r}.")
        return session

    def close(self, session_id: str) -> Session:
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


def error_message(error: BaseException) -> str:
    """Get an error's message, an OSError's without its errno and path."""
    if isinstance(error, OSError) and error.strerror:
        # The title or the tab already names the file
        return error.strerror
    return str(error)


def _reason(error: Exception) -> str:
    """Explain why an archive didn't open, as a sentence for the user.

    pysar_core's message goes in parentheses after a plain meaning, for example
    "Pysar can't read this archive yet (SDATs laid out otherwise ... aren't supported, at 0x9)."
    """
    message = error_message(error).strip()
    if isinstance(error, UnsupportedError | FormatError):
        if error.offset is not None:
            at = f"at 0x{error.offset:X}"
            message = f"{message.removesuffix(f' ({at})')}, {at}"
        meaning = ("This archive format isn't supported" if isinstance(error, UnsupportedError)
                   else "This archive seems to be damaged")
        return f"{meaning} ({message.rstrip('.')})."
    if not isinstance(error, PysarCoreError | OSError):
        # A bug in Pysar or pysar_core. The log has the traceback.
        named = f"{type(error).__name__}: {message}" if message else type(error).__name__
        return f"Couldn't read the archive ({named})."
    message = message[:1].upper() + message[1:] or "Couldn't open the archive"
    return message if message.endswith((".", "!", "?")) else f"{message}."
