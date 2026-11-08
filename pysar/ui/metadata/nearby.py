"""Looking for a game's own files in the folders around an opened archive.

The readers of a game's metadata look in the archive's folder and those above it up to the
root of the dump it's in. They read only files small enough for what they expect to find.
"""

from collections.abc import Iterator
from pathlib import Path

# How many folders are looked in, the archive's own first
ANCESTOR_LIMIT = 12


def folders_up(path: Path, roots: tuple[str, ...]) -> Iterator[Path]:
    """The folders a game's metadata is looked for in, the nearest first.

    Args:
        path: The opened archive, a file or a folder.
        roots: The names of a dump's filesystem roots. The folder that has one is the last
            given, since it's the dump's own.

    Yields:
        The archive's folder and those above it, ANCESTOR_LIMIT of them at most. The walk
        ends before the user's home folder or the filesystem's root.
    """
    start = path if path.is_dir() else path.parent
    home = Path.home()
    for directory in (start, *start.parents)[:ANCESTOR_LIMIT]:
        if directory == home or directory.parent == directory:
            return
        yield directory
        if any((directory / name).is_dir() for name in roots):
            return


def read_bounded(path: Path, limit: int) -> bytes | None:
    """A file's bytes, None if it can't be read or is larger than limit bytes."""
    try:
        with path.open("rb") as source:
            data = source.read(limit + 1)
    except OSError:
        return None
    return data if len(data) <= limit else None
