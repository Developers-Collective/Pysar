import ctypes
import logging
import os
import threading
import time
import uuid
import weakref
from ctypes import wintypes
from pathlib import Path
from typing import TYPE_CHECKING, Any

from ..drag_out import DragOutSession, DropFolderError, PendingDrop, Point, RenderedFolders, Rendering, drop_folder
from . import native

if TYPE_CHECKING:
    from ...windowing.drag_out import DragOut
    from .backend import Win32WindowBackend

logger = logging.getLogger(__name__)

VK_LBUTTON = 0x01
VK_RBUTTON = 0x02
SM_SWAPBUTTON = 23
GA_ROOT = 2
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
FILE_ATTRIBUTE_HIDDEN = 0x2

# Allow 10 seconds to locate Explorer's copy and 3 seconds to delete it.
# Slow drives and Explorer's open file handles can delay either operation.
FIND_SECONDS = 10.0
REMOVE_SECONDS = 3.0
PLACEHOLDER_SUFFIX = ".drop"

_rendered = RenderedFolders()
_backends: "weakref.WeakSet[Win32WindowBackend]" = weakref.WeakSet()
_files_type: Any = None


def watch(backend: "Win32WindowBackend") -> None:
    _backends.add(backend)


def button_down() -> bool:
    user32 = ctypes.windll.user32
    key = VK_RBUTTON if user32.GetSystemMetrics(SM_SWAPBUTTON) else VK_LBUTTON
    return bool(user32.GetAsyncKeyState(key) & 0x8000)


class WinDragOut(DragOutSession):
    """One drag of sounds out of a window, to Explorer or another app."""

    def __init__(self, backend: "Win32WindowBackend", drag: "DragOut") -> None:
        super().__init__(backend._owner, drag)
        self.backend = backend
        self._lock = threading.Lock()
        self._folder = _rendered.new()
        self.placeholder = self._folder / f"{self.name}.{uuid.uuid4().hex[:12]}{PLACEHOLDER_SUFFIX}"
        self._watch = DropWatch(self.placeholder.name)
        self._rendering: Rendering | None = None

        # Whether the last target that asked for the files was Explorer.
        self._explorer = False

    def start(self) -> bool:
        """Make the placeholder and start the drag on the GUI thread.

        Returns:
            False when the mouse button is up already or the placeholder
            can't be made. Nothing is dragged then.
        """
        if not button_down():
            return False

        try:
            self.placeholder.write_bytes(b"")

            # Explorer preserves the hidden attribute, so its temporary copy
            # stays out of sight until we delete it.
            native.SetFileAttributesW(str(self.placeholder), FILE_ATTRIBUTE_HIDDEN)
        except OSError:
            logger.exception("couldn't make the drag's placeholder")
            return False

        self._watch.start()
        self.backend._on_gui_thread(self._drag)
        return True

    def moved(self, point: Point | None) -> None:
        with self._lock:
            super().moved(point)

    def ended(self, point: Point | None, taken: bool) -> None:
        with self._lock:
            super().ended(point, taken)

    def files(self) -> list[str] | None:
        """Return the files for the target under the pointer.

        The drag asks for them on the GUI thread, while it goes on.
        """
        self._explorer = explorer_at_cursor()
        if self._explorer:
            return [str(self.placeholder)]

        if self.drag.render is None:
            return None

        if self._rendering is None:
            self._rendering = Rendering(self.drag.render, _rendered.new()).start()

        # The target waits for its answer. Rendered once per drag.
        paths = self._rendering.wait()
        return [str(path) for path in paths] if paths else None

    def _drag(self) -> None:
        if not button_down() or self.backend._closed:
            self._done(False)
            return

        from System.Windows.Forms import DataObject, DragDropEffects

        files = files_type()()
        files.session = self
        form = self.backend.native_window
        form.GiveFeedback += self._feedback
        refused = refuse_drops()
        effect = 0
        try:
            # DoDragDrop() runs the drag's own message loop until the drop.
            effect = int(form.DoDragDrop(DataObject(files), DragDropEffects.Copy))
        except Exception:
            logger.exception("couldn't drag the files")
        finally:
            form.GiveFeedback -= self._feedback
            restore_drops(refused)
        self._done(effect != 0)

    def _done(self, taken: bool) -> None:
        self.ended(self.page_point(), taken)
        if taken and self._explorer:
            threading.Thread(target=self._find_drop, name="gui-drag-drop", daemon=True).start()
            return

        self._watch.stop()
        remove(self.placeholder)

    def _find_drop(self) -> None:
        try:
            copy = self._watch.wait(FIND_SECONDS)
        finally:
            self._watch.stop()
            remove(self.placeholder)
        if copy is None:
            # The target wasn't a folder on a drive. A ZIP file opened in
            # Explorer is one such target.
            logger.warning("couldn't find where Explorer put %s", self.placeholder.name)
            return

        remove(copy)
        try:
            folder = drop_folder(copy.parent)
        except DropFolderError as error:
            logger.warning("refused a drop: %s", error)
            return

        # Windows doesn't wait for an answer, unlike the Finder.
        drop = PendingDrop(folder, lambda ok: None, self.backend._on_gui_thread)

        def take() -> None:
            self.backend._come_forward()
            self.folder_dropped(folder, drop)

        self.backend._on_gui_thread(take)

    def _feedback(self, sender: Any, args: Any) -> None:
        self.moved(self.page_point())

    def page_point(self) -> Point | None:
        hwnd = self.backend._hwnd
        if not hwnd:
            return None

        user32 = ctypes.windll.user32
        point = wintypes.POINT()
        if not user32.GetCursorPos(ctypes.byref(point)) or not user32.ScreenToClient(hwnd, ctypes.byref(point)):
            return None

        scale = (native.GetDpiForWindow(hwnd) or 96) / 96
        return point.x / scale, (point.y - self.backend.page_top) / scale


def files_type() -> Any:
    """Return a WinForms IDataObject type that asks its drag for the files.

    The data object asks only when a target wants the files.
    """
    global _files_type
    if _files_type is not None:
        return _files_type

    from System import Array, String
    from System.Windows.Forms import DataFormats, IDataObject

    class GuiLibDragFiles(IDataObject):
        __namespace__ = "GuiLib"

        def GetData(self, format: Any, auto_convert: Any = True) -> Any:
            if str(format) != DataFormats.FileDrop:
                return None

            try:
                paths = self.session.files()
            except Exception:
                logger.exception("couldn't give the dragged files")
                return None

            return Array[String](paths) if paths else None

        def GetDataPresent(self, format: Any, auto_convert: Any = True) -> bool:
            return str(format) == DataFormats.FileDrop

        def GetFormats(self, auto_convert: Any = True) -> Any:
            return Array[String]([DataFormats.FileDrop])

        def SetData(self, *args: Any) -> None:
            pass

    _files_type = GuiLibDragFiles
    return _files_type


class DropWatch:
    """Watch drives for a newly created file with the placeholder's name."""

    def __init__(self, name: str) -> None:
        self.name = name
        self._found = threading.Event()
        self._path: Path | None = None
        self._lock = threading.Lock()
        self._watchers: list[Any] = []
        self._stopped = False

    def start(self) -> None:
        # Network drives may respond slowly. Start watching off the GUI thread
        # so discovering drives does not delay the drag.
        threading.Thread(target=self._watch_drives, name="gui-drag-watch", daemon=True).start()

    def _watch_drives(self) -> None:
        from System.IO import DriveInfo, DriveType, FileSystemWatcher, NotifyFilters

        try:
            drives = list(DriveInfo.GetDrives())
        except Exception:
            logger.exception("couldn't list the drives")
            return

        # Search local drives first. Network drives can keep a thread waiting.
        drives.sort(key=lambda drive: drive.DriveType == DriveType.Network)
        for drive in drives:
            if drive.DriveType not in (DriveType.Fixed, DriveType.Removable, DriveType.Network):
                continue

            try:
                if not drive.IsReady:
                    continue

                watcher = FileSystemWatcher(drive.RootDirectory.FullName, self.name)
                watcher.IncludeSubdirectories = True
                watcher.NotifyFilter = NotifyFilters.FileName
                watcher.InternalBufferSize = 64 * 1024
                watcher.Created += self._seen
                watcher.Renamed += self._seen
                watcher.EnableRaisingEvents = True
            except Exception:
                logger.debug("couldn't watch %s", drive.Name, exc_info=True)
                continue

            with self._lock:
                if not self._stopped:
                    self._watchers.append(watcher)
                    continue

            close_watcher(watcher)
            return

    def _seen(self, sender: Any, event: Any) -> None:
        path = Path(str(event.FullPath))
        if path.name != self.name or self._found.is_set():
            return

        self._path = path
        self._found.set()

    def wait(self, timeout: float) -> Path | None:
        self._found.wait(timeout)
        return self._path

    def stop(self) -> None:
        with self._lock:
            self._stopped = True
            watchers, self._watchers = self._watchers, []
        for watcher in watchers:
            close_watcher(watcher)


def close_watcher(watcher: Any) -> None:
    try:
        watcher.EnableRaisingEvents = False
        watcher.Dispose()
    except Exception:
        logger.debug("couldn't stop a watcher", exc_info=True)


def remove(path: Path) -> None:
    """Delete a placeholder, retrying while Explorer holds the file open."""
    deadline = time.monotonic() + REMOVE_SECONDS
    while True:
        try:
            path.unlink(missing_ok=True)
            return
        except PermissionError:
            if time.monotonic() > deadline:
                logger.warning("couldn't remove %s", path)
                return

            time.sleep(0.1)
        except OSError:
            logger.warning("couldn't remove %s", path, exc_info=True)
            return


def explorer_at_cursor() -> bool:
    """Return whether the window under the pointer is Explorer's.

    Explorer's windows are its folder windows and the desktop.
    """
    point = wintypes.POINT()
    if not ctypes.windll.user32.GetCursorPos(ctypes.byref(point)):
        return False

    hwnd = native.WindowFromPoint(point)
    root = native.GetAncestor(hwnd, GA_ROOT) if hwnd else None
    if not root:
        return False

    pid = wintypes.DWORD()
    native.GetWindowThreadProcessId(root, ctypes.byref(pid))
    process = native.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
    if not process:
        return False

    try:
        size = wintypes.DWORD(1024)
        name = ctypes.create_unicode_buffer(size.value)
        if not native.QueryFullProcessImageNameW(process, 0, name, ctypes.byref(size)):
            return False

        return os.path.basename(name.value).lower() == "explorer.exe"
    finally:
        native.CloseHandle(process)


def refuse_drops() -> list[tuple[Any, bool]]:
    refused = []
    for backend in list(_backends):
        try:
            webview = backend.native_window.webview
            refused.append((webview, bool(webview.AllowExternalDrop)))
            webview.AllowExternalDrop = False
        except Exception:
            logger.debug("couldn't keep a window from taking the drag", exc_info=True)
    return refused


def restore_drops(refused: list[tuple[Any, bool]]) -> None:
    for webview, allowed in refused:
        try:
            webview.AllowExternalDrop = allowed
        except Exception:
            logger.debug("couldn't let a window take drops again", exc_info=True)
