import contextlib
import logging
import os
import shutil
import sys
import weakref
from dataclasses import dataclass
from multiprocessing import resource_tracker, shared_memory
from pathlib import Path
from typing import BinaryIO

from pysar_core import FileKind, FormatError
from pysar_core.containers import kind_of
from pysar_core.handles import Archive
from pysar_core.handles.opening import open_data
from pysar_core.model import SoundArchive

logger = logging.getLogger(__name__)

# Enough of a file to tell an archive from a ROM or a container.
HEADER_BYTES = 0x1000

# Linux's POSIX shared memory. Writing past its free space kills the process
# with SIGBUS instead of raising.
LINUX_SHARED_MEMORY = Path("/dev/shm")


@dataclass(frozen=True)
class SharedFile:
    """Metadata for an archive's original bytes in shared memory.

    The name identifies the block across processes. The size is the number of
    file bytes stored in the block. The state records the archive's history
    state at the time it was opened.
    """

    name: str
    size: int

    # The file as it was read: (path, size, mtime in ns). It has the shape of
    # the first entry of timing_workers.disk_stamp(), so the two compare.
    stamp: tuple[str, int, int]
    state: object


_shared: "weakref.WeakKeyDictionary[SoundArchive, SharedFile]" = weakref.WeakKeyDictionary()


def open_shared(path: Path) -> Archive | None:
    """Open a standalone sound archive through a new shared memory block.

    Return None for ROMs, containers or files that cannot be placed in shared
    memory. The caller must open those files without shared memory.

    Raises:
        PysarCoreError: If the archive can't be read,
            as pysar_core.open() would.
    """
    try:
        with open(path, "rb", buffering=0) as file:
            read = _read(file, path)
    except (OSError, ValueError) as error:
        logger.info("%s isn't shared with the timing processes: %s", path.name, error)
        return None

    if read is None:
        return None

    block, view, stamp = read
    try:
        archive = open_data(view, path)
    except BaseException:
        _release(block)
        raise
    finally:
        _let_go(block)
    if not isinstance(archive, Archive):
        _release(block)
        return None

    model = archive.model
    _shared[model] = SharedFile(block.name, stamp[1], stamp, model.history.state)
    weakref.finalize(model, _release, block)
    return archive


def shared_of(archive: Archive) -> SharedFile | None:
    """Return the archive's shared memory metadata, or None if not shared."""
    return _shared.get(archive.model)


def attach(name: str, size: int, path: Path) -> Archive:
    """Open the archive at path from a block in shared memory.

    The block must have been created by open_shared() in another process.
    Read size bytes from the block. The path identifies the archive and
    resolves its external files.

    Raises:
        OSError: If the block is gone.
        ValueError: If the block is smaller than size.
        PysarCoreError: If the block does not contain a readable sound archive.
            A new block reusing a released name may contain only zeros.
    """
    block = _attached(name)
    try:
        if block.size < size:
            raise ValueError(f"shared memory {name!r} holds {block.size} bytes, expected {size}")

        data = block.buf[:size].toreadonly()
        opened = open_data(data, path)
    finally:
        _let_go(block)
    if not isinstance(opened, Archive):
        raise FormatError(f"expected a sound archive in shared memory {name!r}, got {type(opened).__name__!r}")

    return opened


def _read(file: BinaryIO, path: Path) -> tuple[shared_memory.SharedMemory, memoryview, tuple[str, int, int]] | None:
    """Read a sound archive into a new shared memory block.

    Return the block, a read-only view and its (path, size, mtime_ns) stamp.
    Return None if the file is not a sound archive or shared memory is full.
    """
    if not _is_archive(file.read(HEADER_BYTES)):
        return None

    # Stat the open handle so a concurrent file replacement cannot change the
    # size or timestamp associated with these bytes.
    info = os.fstat(file.fileno())
    size = info.st_size
    if sys.platform.startswith("linux") and LINUX_SHARED_MEMORY.is_dir():
        free = shutil.disk_usage(LINUX_SHARED_MEMORY).free
        if free < size:
            logger.info("%s isn't shared with the timing processes: %d bytes of shared memory left", path.name, free)
            return None

    block = shared_memory.SharedMemory(create=True, size=size)
    try:
        # Read-only for pysar_core, like the bytes a file read gives.
        view = block.buf[:size].toreadonly()
        file.seek(0)
        done = 0
        while done < size:
            count = file.readinto(block.buf[done:size])
            if not count:
                raise OSError(f"{path} got shorter while it was read")

            done += count
    except BaseException:
        _let_go(block)
        _release(block)
        raise

    return block, view, (str(path), size, info.st_mtime_ns)


def _is_archive(header: bytes) -> bool:
    try:
        return kind_of(header) is FileKind.SOUND_ARCHIVE
    except Exception:
        # A truncated header may fail detection. Let the normal file-opening
        # path read the complete file and report the format error.
        return False


def _attached(name: str) -> shared_memory.SharedMemory:
    """Attach to an existing block without registering it for cleanup.

    The main process owns the block and removes it. Before Python 3.13,
    attaching on POSIX also registers the block with the resource tracker.
    Timing processes share that tracker with the main process. Registering an
    already removed block would produce a false leak report during shutdown.
    """
    if sys.version_info >= (3, 13):
        return shared_memory.SharedMemory(name, track=False)

    register = resource_tracker.register

    def unregistered(resource: str, kind: str) -> None:
        if kind != "shared_memory":
            register(resource, kind)

    resource_tracker.register = unregistered
    try:
        return shared_memory.SharedMemory(name)
    finally:
        resource_tracker.register = register


def _let_go(block: shared_memory.SharedMemory) -> None:
    """Close the block while preserving any remaining views into its memory.

    SharedMemory.close() raises BufferError while views into the block exist,
    and so would the block's __del__. CPython's mmap unmaps itself once the last
    view is gone, so drop the block's own references instead.
    """
    try:
        block.close()
    except BufferError:
        # close() released block.buf already. The mapping has its own copy of
        # the POSIX file descriptor.
        block._mmap = None  # type: ignore[attr-defined]
        if block._fd >= 0:  # type: ignore[attr-defined]
            os.close(block._fd)  # type: ignore[attr-defined]
            block._fd = -1  # type: ignore[attr-defined]


def _release(block: shared_memory.SharedMemory) -> None:
    """Unlink the shared memory block to prevent new attachments.

    Existing attachments remain valid. This operation has no effect on Windows.
    """
    with contextlib.suppress(FileNotFoundError):
        block.unlink()
