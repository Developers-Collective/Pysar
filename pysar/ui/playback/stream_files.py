"""Locate an archive's external stream files that aren't where it says.

locate_stream() is the entry point, behind Previews.locate_stream(). pysar_core looks for
stream files at their stored paths, relative to the archive's folder and any extra
folders, ignoring case. Files copied off a disc are often laid out differently. The user
can pick the file or a folder to search instead. find_in_folder() matches by file name and
prefers the candidate sharing the longest path suffix with the stored path. Ties are
counted as ambiguous and left for the user to pick.

Found files are registered with archive.pick(). The archive itself isn't changed.
"""

import os
from collections.abc import Callable, Collection
from pathlib import Path, PurePosixPath
from time import monotonic
from typing import Any

from gui_lib import ALL_FILES, FileType, Window
from pysar_core import Family, FileKind, PysarCoreError, StreamSound, detect
from pysar_core.model.external_files import path_parts

from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.common import UserError

# The DS keeps its STRM streams inside the archive.
STREAM_EXTENSIONS = {Family.NW4R: "brstm", Family.CTR: "bcstm", Family.CAFE: "bfstm", Family.NITRO: "strm"}
# Search limits. Picking the whole disk mustn't hang.
MAX_ENTRIES = 100_000
MAX_SECONDS = 5.0
# Enough for pysar_core.detect() to recognize a stream file.
STREAM_HEADER_BYTES = 64


def stream_file_type(family: Family) -> FileType:
    """Return the open dialog's file type for a family's stream files."""
    return FileType("Stream files", (STREAM_EXTENSIONS[family],))


def locate_stream(window: Window | None, sessions: Sessions, session_id: str, sound_id: int | None,
                  mode: str, found: Callable[[Session, Collection[str]], None]) -> Any:
    """Let the user locate missing stream files with a file or folder dialog.

    Args:
        window: The window that owns the dialogs, None where there's none.
        sound_id: The sound whose file is missing, None for none.
        mode: "file" to pick the sound's file, "folder" to search for all missing ones.
        found: Called with the session and the stored paths that were found.

    Returns:
        True for a file, a StreamFolderResult for a folder, None if the dialog was
        cancelled, or a PreviewError.
    """
    if window is None or mode not in ("file", "folder"):
        return {"error": "Stream files can't be located here."}
    try:
        session = sessions.get(session_id)
        with session.lock:
            archive = session.archive
            missing = None if sound_id is None else missing_stream(session.sound(sound_id))
            stored = None if missing is None else missing["missingStream"]["storedPath"]
            family, platform, start = archive.family, archive.platform.value, archive.model.directory
    except (PysarCoreError, SessionError) as error:
        return {"error": str(error)}
    if mode == "folder":
        return _find_streams(window, session, stored, start, found)
    if stored is None:
        # Found meanwhile, or never missing.
        return True
    chosen = window.open_dialog([stream_file_type(family), ALL_FILES], directory=start)
    if not chosen:
        return None
    path = chosen[0]
    try:
        with path.open("rb") as file:
            detected = detect(file.read(STREAM_HEADER_BYTES))
    except (OSError, PysarCoreError):
        detected = None
    if detected is None or detected.kind is not FileKind.STREAM or detected.family is not family:
        return {"error": f"{path.name} isn't a stream file of the {platform}."}
    with session.lock:
        archive.pick(stored, path)
    found(session, {stored})
    return True


def _find_streams(window: Window, session: Session, stored: str | None, start: Path | None,
                  found: Callable[[Session, Collection[str]], None]) -> Any:
    """Search a user-picked folder for all of an archive's missing files."""
    folder = window.folder_dialog(directory=start)
    if folder is None:
        return None
    with session.lock:
        missing = set(session.archive.missing_files())
    try:
        matches, ambiguous = find_in_folder(folder, sorted(missing))
    except OSError as error:
        return {"error": f"The folder can't be searched: {error.strerror or error}"}
    except ValueError as error:
        return {"error": str(error)}
    with session.lock:
        for stored_path, path in matches.items():
            session.archive.pick(stored_path, path)
        still = set(session.archive.missing_files())
    found(session, missing - still)
    return {"matched": len(missing - still), "total": len(missing), "ambiguous": ambiguous,
            "currentResolved": stored is not None and stored not in still}


def missing_stream(sound: Any) -> dict[str, Any] | None:
    """Return a PreviewError for a stream sound whose external file is missing, else None."""
    if not isinstance(sound, StreamSound):
        return None
    file = sound.item.file
    stored = None if file is None else file.external_path
    # A file with data (like one replaced since) doesn't need its external file.
    if stored is None or not file.is_empty or sound.archive.external_files.find(stored) is not None:
        return None
    directory = sound.archive.model.directory
    resolved = None if directory is None else str(directory.joinpath(*path_parts(stored)))
    return {"error": f"{sound.name} plays {stored}, which is missing.",
            "missingStream": {"storedPath": stored, "resolvedPath": resolved}}


def find_in_folder(folder: Path, stored_paths: list[str]) -> tuple[dict[str, Path], int]:
    """Find files under folder for stored paths. Doesn't follow folder links.

    Returns:
        (matches by stored path, count of stored paths with tied candidates).

    Raises:
        UserError: The folder exceeds MAX_ENTRIES or MAX_SECONDS.
        OSError: The folder can't be read.
    """
    wanted = {path: _parts(path) for path in dict.fromkeys(stored_paths)}
    wanted = {path: parts for path, parts in wanted.items() if parts}
    candidates: dict[str, list[tuple[Path, tuple[str, ...]]]] = {parts[-1]: [] for parts in wanted.values()}
    deadline = monotonic() + MAX_SECONDS
    seen = 0

    def failed(error: OSError) -> None:
        raise error

    if candidates:
        for directory, folders, files in os.walk(folder, onerror=failed):
            seen += len(folders) + len(files)
            if seen > MAX_ENTRIES or monotonic() > deadline:
                raise UserError("Folder too large. Choose one closer to the stream files.")
            for name in files:
                found = candidates.get(name.casefold())
                path = Path(directory) / name
                if found is not None and path.is_file():
                    found.append((path, _parts(str(path.relative_to(folder)))))

    matches: dict[str, Path] = {}
    ambiguous = 0
    for stored, parts in wanted.items():
        # Score by matching trailing path parts. An exact relative path gets one extra point.
        scored: dict[int, list[Path]] = {}
        for path, relative in candidates[parts[-1]]:
            common = next((count for count, (one, other) in enumerate(zip(reversed(parts), reversed(relative)))
                           if one != other), min(len(parts), len(relative)))
            scored.setdefault(common + (relative == parts), []).append(path)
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
    return tuple(part.casefold() for part in PurePosixPath(path.replace("\\", "/")).parts
                 if part not in ("/", ".", ".."))
