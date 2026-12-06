import hashlib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pysar_core.model import items as model_items


def disk_stamp(archive: Any, opened: Path | None = None) -> tuple[Any, ...] | None:
    """Return file metadata used to detect changes to an archive on disk.

    The stamp records file sizes and modification times for the archive and
    its external resources. Stream files are excluded. For an archive inside
    a container, the stamp identifies the outer file and the archive's name
    within it.

    Hold the session's lock, or capture stamp_sources() under the lock and call
    stamp_of() afterwards to perform file lookups outside the lock.

    Args:
        opened: The outer container path for an archive opened from a container.

    Returns:
        The file stamp, or None if no standalone or container path is available.
    """
    sources = stamp_sources(archive, opened)
    return stamp_of(sources)


@dataclass(frozen=True)
class StampSources:
    """Archive paths and resource lookups captured for a disk change check."""

    path: Path
    inside: str | None
    stored: tuple[str, ...]
    where: Any
    archive: Any


def stamp_sources(archive: Any, opened: Path | None = None) -> StampSources | None:
    """Capture the archive paths required to calculate its disk stamp.

    Call with the session's lock held. This function reads archive metadata
    without accessing the files. Pass the result to stamp_of() outside the
    lock to perform the file lookups. For an archive inside a container, pass
    the outer file's path as opened. Return None if no usable path is known.
    """
    path = archive.path
    inside = archive.opened_from
    if path is None and inside is not None and opened is not None:
        return StampSources(Path(opened), inside.name, (), None, archive)

    if path is None or inside is not None:
        return None

    model = archive.model
    streams = {id(item.file) for item in model.sounds if isinstance(item, model_items.StreamSound)}
    stored = tuple(
        each.external_path
        for each in [*model.files, *model.wave_archives]
        if each.is_external and not each.is_empty and id(each) not in streams
    )

    return StampSources(Path(path), None, stored, archive.external_files, archive)


def stamp_of(sources: StampSources | None) -> tuple[Any, ...] | None:
    """Read file metadata for the captured archive paths and return a stamp.

    File lookups may block. The session's lock is not required. Return None if
    sources is None.
    """
    if sources is None:
        return None

    if sources.inside is not None:
        return _file_stamp(sources.path), ("inside", sources.inside)

    found: list[Any] = [_file_stamp(sources.path)]
    holders: dict[str, Path | None] = {}
    for stored in sources.stored:
        where = sources.where.find(stored) or holder(sources.archive, stored, holders)
        stamp = None
        if where is not None:
            stamp = _file_stamp(Path(where))

        found.append((stored, stamp))

    return tuple(found)


def holder(archive: Any, stored: str, holders: dict[str, Path | None]) -> Path | None:
    """Return the container file that holds a stored path, or None.

    For example, Super Mario Galaxy's Seqs/JaiSeq.arc/smg_jingle01.szs is
    held in Seqs/JaiSeq.arc.

    Args:
        holders: Lookup cache by folder path. Updated in place.
    """
    parts = stored.replace("\\", "/").split("/")[:-1]
    while parts:
        inside = "/".join(parts)
        if inside not in holders:
            holders[inside] = archive.external_files.find(inside)

        if holders[inside] is not None:
            return holders[inside]

        parts.pop()

    return None


def stamp_digest(stamp: tuple[Any, ...] | None) -> str:
    """Return a SHA-256 digest identifying the given disk stamp.

    Every process gets the same digest for the same stamp.
    """
    encoded = repr(stamp).encode()
    return hashlib.sha256(encoded).hexdigest()


def _file_stamp(path: Path) -> tuple[str, int, int] | None:
    try:
        info = path.stat()
    except OSError:
        return None

    return str(path), info.st_size, info.st_mtime_ns
