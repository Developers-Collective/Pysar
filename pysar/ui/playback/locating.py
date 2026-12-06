import os
from collections.abc import Callable, Collection
from pathlib import Path, PurePosixPath
from time import monotonic
from typing import Any

from gui_lib import ALL_FILES, FileType, Window
from pysar_core import Family, FileKind, PysarCoreError, StreamSound, detect

from pysar.ui.common import UserError
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.sounds.missing_files import file_kinds, missing_file
from pysar.ui.wording.errors import clause, failed
from pysar.ui.wording.words import capital, file_kind

# The DS keeps its STRM streams inside the archive.
STREAM_EXTENSIONS = {Family.NW4R: "brstm", Family.CTR: "bcstm", Family.CAFE: "bfstm", Family.NITRO: "strm"}

# Expected header kinds for files selected to replace missing external files.
FILE_KINDS = {
    "stream": FileKind.STREAM,
    "waveArchive": FileKind.WAVE_ARCHIVE,
    "bank": FileKind.BANK,
    "sequence": FileKind.SEQUENCE,
    "waveSound": FileKind.WAVE_SOUND,
}

# Search limits. Picking the whole disk mustn't hang.
MAX_ENTRIES = 100_000
MAX_SECONDS = 5.0

# Read enough header bytes for format detection.
HEADER_BYTES = 64


def stream_file_type(family: Family) -> FileType:
    """Return the open dialog's file type for a family's stream files."""
    return FileType("Stream files", (STREAM_EXTENSIONS[family],))


def locate(
    window: Window | None,
    sessions: Sessions,
    session_id: str,
    stored: str | None,
    mode: str,
    found: Callable[[Session, Collection[str]], None],
) -> Any:
    """Let the user locate missing external files with a file or folder dialog.

    Args:
        window: The window that owns the dialogs. None returns an error because
            locating a file requires a dialog.
        stored: The missing file's path within the archive. Pass None when
            searching for all missing files instead of one specific file.
        mode: "file" to pick that file, "folder" to search for all missing ones.
        found: Called with the session and the stored paths that were found.

    Returns:
        True for a file and a FileSearchResult for a folder. None if the
        dialog was cancelled. {"error": ...} if locating failed.
    """
    if window is None or mode not in ("file", "folder") or not (stored is None or isinstance(stored, str)):
        return {"error": "Missing files can't be found here."}

    try:
        session = sessions.get(session_id)
        with session.lock:
            archive = session.archive
            kind = None
            if stored is not None:
                kinds = file_kinds(archive)
                kind = kinds.get(stored)
            if kind is not None and archive.external_files.find(stored) is not None:
                # The file was found since the page asked.
                kind = None
            family, platform, start = archive.family, archive.platform.value, archive.model.directory
    except (PysarCoreError, SessionError) as error:
        return failed(error)

    if mode == "folder":
        return _find_all(window, session, stored, start, found)

    if stored is None or kind is None:
        # The file was found since the page asked, or was never missing.
        return True

    chosen = window.open_dialog([_file_type(kind, stored, family), ALL_FILES], directory=start)
    if not chosen:
        return None

    path = chosen[0]
    refused = _refused(path, kind, stored, family, platform)
    if refused is not None:
        return {"error": refused}

    with session.lock:
        archive.pick(stored, path)
    found(session, {stored})
    return True


def _file_type(kind: str, stored: str, family: Family) -> FileType:
    """Return the open dialog's file type for a missing file.

    A stream offers the family's stream files. Anything else offers files
    with the missing file's extension.
    """
    if kind == "stream" and family in STREAM_EXTENSIONS:
        return stream_file_type(family)

    path = PurePosixPath(stored.replace("\\", "/"))
    suffix = path.suffix.lstrip(".")
    extensions = ()
    if suffix:
        extensions = (suffix,)
    name = capital(file_kind(kind, 2))
    return FileType(name, extensions)


def _refused(path: Path, kind: str, stored: str, family: Family, platform: str) -> str | None:
    """Return the reason a selected file cannot replace the missing file.

    Return None if the file is accepted. When the header cannot identify the
    format, such as a JAudio .aw file, the extension must match the missing
    file's extension. Unidentified files cannot replace streams.
    """
    try:
        with path.open("rb") as file:
            detected = detect(file.read(HEADER_BYTES))
    except OSError as error:
        return f"{path.name} can't be read: {clause(error)}."
    except PysarCoreError:
        detected = None
    wanted = FILE_KINDS.get(kind)
    if detected is not None:
        fits = (wanted is None or detected.kind is wanted) and detected.family is family
    else:
        suffix = PurePosixPath(stored.replace("\\", "/")).suffix.casefold()
        fits = kind != "stream" and path.suffix.casefold() == suffix
    if fits:
        return None

    return f"{path.name} isn't a {file_kind(kind)} of the {platform}."


def _find_all(
    window: Window,
    session: Session,
    stored: str | None,
    start: Path | None,
    found: Callable[[Session, Collection[str]], None],
) -> Any:
    """Search a user-picked folder for all of an archive's missing files."""
    folder = window.folder_dialog(directory=start)
    if folder is None:
        return None

    with session.lock:
        missing = set(session.archive.missing_files())
    try:
        matches, ambiguous = find_in_folder(folder, sorted(missing))
    except OSError as error:
        return failed(error, "The folder can't be searched")
    except ValueError as error:
        return failed(error)

    with session.lock:
        for stored_path, path in matches.items():
            session.archive.pick(stored_path, path)
        still = set(session.archive.missing_files())
    found(session, missing - still)
    return {
        "matched": len(missing - still),
        "total": len(missing),
        "ambiguous": ambiguous,
        "currentResolved": stored is not None and stored not in still,
    }


def missing_stream(sound: Any) -> dict[str, Any] | None:
    """Describe a stream sound's missing external file, if it needs one.

    Return None for other sound types or when the stream data is available.
    The player uses this result to offer file selection before playback.
    """
    if not isinstance(sound, StreamSound):
        return None

    file = sound.item.file
    stored = None if file is None else file.external_path

    # A file with data (like one replaced since) doesn't need its external file.
    if stored is None or not file.is_empty or sound.archive.external_files.find(stored) is not None:
        return None

    return missing_file(sound.archive, stored)


def find_in_folder(folder: Path, stored_paths: list[str]) -> tuple[dict[str, Path], int]:
    """Find files under folder for stored paths. Doesn't follow folder links.

    Match names without case and prefer the longest matching path suffix.
    An exact relative path wins over a partial match. Omit tied candidates.

    Returns:
        (matches by stored path, count of stored paths with tied candidates).

    Raises:
        UserError: The folder exceeds MAX_ENTRIES or MAX_SECONDS.
        OSError: The folder can't be read.
    """
    wanted = {}
    for stored in dict.fromkeys(stored_paths):
        parts = _parts(stored)
        if parts:
            wanted[stored] = parts

    candidates: dict[str, list[tuple[Path, tuple[str, ...]]]] = {parts[-1]: [] for parts in wanted.values()}
    deadline = monotonic() + MAX_SECONDS
    seen = 0

    def failed(error: OSError) -> None:
        raise error

    if candidates:
        for directory, folders, files in os.walk(folder, onerror=failed):
            seen += len(folders) + len(files)
            if seen > MAX_ENTRIES or monotonic() > deadline:
                raise UserError("Folder too large. Choose one closer to the missing files.")

            for name in files:
                found = candidates.get(name.casefold())
                path = Path(directory) / name
                if found is not None and path.is_file():
                    relative = path.relative_to(folder)
                    parts = _parts(str(relative))
                    found.append((path, parts))

    matches: dict[str, Path] = {}
    ambiguous = 0
    for stored, parts in wanted.items():
        # Favor matching suffixes, with a bonus for an exact relative path.
        scored: dict[int, list[Path]] = {}
        for path, relative in candidates[parts[-1]]:
            score = 0
            for one, other in zip(reversed(parts), reversed(relative)):
                if one != other:
                    break

                score += 1
            if relative == parts:
                score += 1
            scored.setdefault(score, []).append(path)
        if not scored:
            continue

        best = scored[max(scored)]
        if len(best) == 1:
            matches[stored] = best[0]
        else:
            ambiguous += 1

    return matches, ambiguous


def _parts(path: str) -> tuple[str, ...]:
    """Split a path with either separator into casefolded parts."""
    parts = PurePosixPath(path.replace("\\", "/")).parts
    return tuple(part.casefold() for part in parts if part not in ("/", ".", ".."))
