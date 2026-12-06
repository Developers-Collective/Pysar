import ctypes
import logging
import time
import uuid
from collections.abc import Callable
from ctypes import POINTER, WINFUNCTYPE, byref, c_int, c_int64, c_uint32, c_void_p, wintypes
from typing import TYPE_CHECKING, Any

from ...windowing.media import MediaAction, NowPlaying, Pressed, saved_artwork
from .com import GUID, HRESULT, ComObject, guid
from .thumb_bar import ThumbBars

if TYPE_CHECKING:
    from ...windowing.window import Window

logger = logging.getLogger(__name__)

S_OK = 0
E_NOINTERFACE = -2147467262  # 0x80004002
RO_INIT_MULTITHREADED = 1

# A TimeSpan counts 100 ns ticks.
TICKS_PER_SECOND = 10_000_000

# Values of MediaPlaybackStatus, MediaPlaybackType and
# SystemMediaTransportControlsButton.
STATUS_STOPPED = 2
STATUS_PLAYING = 3
STATUS_PAUSED = 4
TYPE_MUSIC = 1
BUTTONS = {
    0: MediaAction.PLAY,
    1: MediaAction.PAUSE,
    2: MediaAction.STOP,
    6: MediaAction.NEXT,
    7: MediaAction.PREVIOUS,
}

# Method indexes. IInspectable takes the first six.
SMTC_PUT_PLAYBACK_STATUS = 7
SMTC_GET_DISPLAY_UPDATER = 8
SMTC_PUT_IS_ENABLED = 11
SMTC_PUT_IS_PLAY_ENABLED = 13
SMTC_PUT_IS_STOP_ENABLED = 15
SMTC_PUT_IS_PAUSE_ENABLED = 17
SMTC_PUT_IS_PREVIOUS_ENABLED = 25
SMTC_PUT_IS_NEXT_ENABLED = 27
SMTC_ADD_BUTTON_PRESSED = 32
SMTC_REMOVE_BUTTON_PRESSED = 33
SMTC2_UPDATE_TIMELINE = 12
SMTC2_ADD_POSITION_REQUESTED = 13
SMTC2_REMOVE_POSITION_REQUESTED = 14
UPDATER_PUT_TYPE = 7
UPDATER_PUT_THUMBNAIL = 11
UPDATER_GET_MUSIC = 12
UPDATER_CLEAR_ALL = 16
UPDATER_UPDATE = 17
MUSIC_PUT_TITLE = 7
MUSIC_PUT_ARTIST = 11
MUSIC2_PUT_ALBUM_TITLE = 7
TIMELINE_PUT_START = 7
TIMELINE_PUT_END = 9
TIMELINE_PUT_MIN_SEEK = 11
TIMELINE_PUT_MAX_SEEK = 13
TIMELINE_PUT_POSITION = 15
BUTTON_ARGS_GET_BUTTON = 6
POSITION_ARGS_GET_POSITION = 6
INTEROP_GET_FOR_WINDOW = 6
STREAM_REFERENCE_FROM_FILE = 6
FILE_FROM_PATH = 6
ASYNC_GET_STATUS = 7
ASYNC_GET_RESULTS = 8

SMTC = "{99fa3ff4-1742-42a6-902e-087d41f965ec}"
BUTTON_ARGS = "{b7f47116-a56f-4dc8-9e11-92031f4a87c2}"
POSITION_ARGS = "{b4493f88-eb28-4961-9c14-335e44f3e125}"
SMTC2 = "{ea98d2f6-7f3c-4af2-a586-72889808efb1}"
INTEROP = "{ddb0472d-c911-4a1f-86d9-dc3d71a95f5a}"
MUSIC2 = "{00368462-97d3-44b9-b00f-008afcefaf18}"
TIMELINE = "{5125316a-c3a2-475b-8507-93534dc88f15}"
FILES = "{5984c710-daf2-43c8-8bb4-a4d3eacfd03f}"
ASYNC_INFO = "{00000036-0000-0000-c000-000000000046}"
STREAM_REFERENCES = "{857309dc-3fbf-4e7d-986f-ef3b1a07a964}"

# AsyncStatus values, and how long to wait for an operation in seconds.
STARTED = 0
COMPLETED = 1
ASYNC_SECONDS = 5.0

UNKNOWN = "{00000000-0000-0000-c000-000000000046}"
AGILE = "{94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90}"

# The artwork of controls that haven't shown any yet. None is no artwork.
UNSET = object()

# WinRT names a generic interface's IID by hashing its signature with this
# namespace (UUID v5). TypedEventHandler is the generic here.
PINTERFACE_NAMESPACE = uuid.UUID("11f47ad5-7b73-42c0-abae-878b1e16adee")
TYPED_EVENT_HANDLER = "{9de1c534-6ae1-11e0-84e1-18a905bcc53f}"


def handler_iid(sender: tuple[str, str], args: tuple[str, str]) -> str:
    """Return the IID of TypedEventHandler<sender, args>.

    Pass each class as its name and the IID of its default interface.
    """
    signature = f"pinterface({TYPED_EVENT_HANDLER};rc({sender[0]};{sender[1]});rc({args[0]};{args[1]}))"
    return "{" + str(uuid.uuid5(PINTERFACE_NAMESPACE, signature)) + "}"


BUTTON_HANDLER = handler_iid(
    ("Windows.Media.SystemMediaTransportControls", SMTC),
    ("Windows.Media.SystemMediaTransportControlsButtonPressedEventArgs", BUTTON_ARGS),
)
POSITION_HANDLER = handler_iid(
    ("Windows.Media.SystemMediaTransportControls", SMTC),
    ("Windows.Media.PlaybackPositionChangeRequestedEventArgs", POSITION_ARGS),
)

HSTRING = c_void_p
_combase = ctypes.WinDLL("combase")
_combase.RoInitialize.argtypes = [c_int]
_combase.RoInitialize.restype = HRESULT
_combase.RoGetActivationFactory.argtypes = [HSTRING, POINTER(GUID), POINTER(c_void_p)]
_combase.RoGetActivationFactory.restype = HRESULT
_combase.RoActivateInstance.argtypes = [HSTRING, POINTER(c_void_p)]
_combase.RoActivateInstance.restype = HRESULT
_combase.WindowsCreateString.argtypes = [wintypes.LPCWSTR, c_uint32, POINTER(HSTRING)]
_combase.WindowsCreateString.restype = HRESULT
_combase.WindowsDeleteString.argtypes = [HSTRING]
_combase.WindowsDeleteString.restype = HRESULT


class _String:
    """An HSTRING for one call, deleted after it."""

    def __init__(self, text: str) -> None:
        self.handle = HSTRING()
        _combase.WindowsCreateString(text, len(text), byref(self.handle))

    def __enter__(self) -> HSTRING:
        return self.handle

    def __exit__(self, *_: Any) -> None:
        _combase.WindowsDeleteString(self.handle)


class _Object(ComObject):
    """A WinRT interface pointer, with setters for WinRT's property types."""

    def set_bool(self, index: int, value: bool) -> None:
        self.call(index, (ctypes.c_bool, value))

    def set_int(self, index: int, value: int) -> None:
        self.call(index, (c_int, value))

    def set_time(self, index: int, seconds: float) -> None:
        self.call(index, (c_int64, round(seconds * TICKS_PER_SECOND)))

    def set_text(self, index: int, text: str) -> None:
        with _String(text) as handle:
            self.call(index, (HSTRING, handle))


_QueryInterface = WINFUNCTYPE(HRESULT, c_void_p, POINTER(GUID), POINTER(c_void_p))
_Count = WINFUNCTYPE(ctypes.c_ulong, c_void_p)
_Invoke = WINFUNCTYPE(HRESULT, c_void_p, c_void_p, c_void_p)


class _HandlerTable(ctypes.Structure):
    _fields_ = [("query", _QueryInterface), ("add", _Count), ("release", _Count), ("invoke", _Invoke)]


class _HandlerObject(ctypes.Structure):
    _fields_ = [("table", POINTER(_HandlerTable))]


class _Handler:
    """A TypedEventHandler that Windows calls, written as a COM object by hand.

    The object lives as long as this Python object. MediaControls removes the
    handler from Windows before it lets go of it, so the counts can stay fixed.
    """

    def __init__(self, iid: str, invoke: Callable[[c_void_p], None]) -> None:
        accepted = {uuid.UUID(each).bytes_le for each in (iid, UNKNOWN, AGILE)}

        def query(this: int, asked: Any, out: Any) -> int:
            if bytes(asked.contents) not in accepted:
                out[0] = None
                return E_NOINTERFACE

            out[0] = this
            return S_OK

        def called(this: int, sender: int, args: int) -> int:
            try:
                invoke(c_void_p(args))
            except Exception:
                logger.exception("a media button handler failed")
            return S_OK

        self._table = _HandlerTable(
            _QueryInterface(query), _Count(lambda this: 1), _Count(lambda this: 1), _Invoke(called)
        )
        self._object = _HandlerObject(ctypes.pointer(self._table))

    @property
    def pointer(self) -> c_void_p:
        return c_void_p(ctypes.addressof(self._object))


class MediaControls:
    """The System Media Transport Controls of one of the app's windows.

    The same window gets media buttons in its taskbar preview. Both move to
    another window when that window plays.
    """

    def __init__(self, pressed: Pressed) -> None:
        self._pressed = pressed
        self._thumb_bars = ThumbBars(pressed)
        self._hwnd = 0
        self._controls: _Object | None = None

        # The artwork the card shows, kept so an unchanged picture isn't
        # loaded again.
        self._artwork: object = UNSET
        self._tokens: list[tuple[_Object, int, c_int64]] = []
        self._handlers = [
            _Handler(BUTTON_HANDLER, self._button),
            _Handler(POSITION_HANDLER, self._position),
        ]

        # MediaSession's own thread joins the multithreaded apartment. Windows
        # then calls the handlers on threads of its own.
        _combase.RoInitialize(RO_INIT_MULTITHREADED)

    def show(self, now: NowPlaying, window: "Window") -> None:
        """Show now on window's card. The card moves along with the window."""
        controls = self._controls_for(_hwnd_of(window))
        controls.set_int(SMTC_PUT_PLAYBACK_STATUS, STATUS_PLAYING if now.playing else STATUS_PAUSED)
        controls.set_bool(SMTC_PUT_IS_PREVIOUS_ENABLED, now.can_previous)
        controls.set_bool(SMTC_PUT_IS_NEXT_ENABLED, now.can_next)

        updater = controls.get(SMTC_GET_DISPLAY_UPDATER)
        try:
            updater.set_int(UPDATER_PUT_TYPE, TYPE_MUSIC)
            music = updater.get(UPDATER_GET_MUSIC)
            try:
                music.set_text(MUSIC_PUT_TITLE, now.title)
                music.set_text(MUSIC_PUT_ARTIST, now.artist)
                _set_album(music, now.album)
            finally:
                music.release()
            if now.artwork != self._artwork:
                _set_thumbnail(updater, now.artwork)
                self._artwork = now.artwork
            updater.call(UPDATER_UPDATE)
        finally:
            updater.release()

        _set_timeline(controls, now)
        self._thumb_bars.show(now, window)

    def clear(self) -> None:
        self._thumb_bars.clear()
        if self._controls is None:
            return

        self._controls.set_int(SMTC_PUT_PLAYBACK_STATUS, STATUS_STOPPED)
        updater = self._controls.get(SMTC_GET_DISPLAY_UPDATER)
        try:
            updater.call(UPDATER_CLEAR_ALL)
            self._artwork = UNSET
        finally:
            updater.release()
        self._controls.set_bool(SMTC_PUT_IS_ENABLED, False)

    def close(self) -> None:
        self._let_go()

    def _controls_for(self, hwnd: int) -> _Object:
        if self._controls is not None and hwnd == self._hwnd:
            self._controls.set_bool(SMTC_PUT_IS_ENABLED, True)
            return self._controls

        self._let_go()
        with _String("Windows.Media.SystemMediaTransportControls") as name:
            factory = c_void_p()
            _combase.RoGetActivationFactory(name, byref(guid(INTEROP)), byref(factory))
        interop = _Object(factory)
        try:
            out = c_void_p()
            interop.call(
                INTEROP_GET_FOR_WINDOW,
                (wintypes.HWND, hwnd),
                (POINTER(GUID), byref(guid(SMTC))),
                (POINTER(c_void_p), byref(out)),
            )
        finally:
            interop.release()

        controls = _Object(out)
        self._controls, self._hwnd, self._artwork = controls, hwnd, UNSET
        controls.set_bool(SMTC_PUT_IS_ENABLED, True)
        for index in (SMTC_PUT_IS_PLAY_ENABLED, SMTC_PUT_IS_PAUSE_ENABLED, SMTC_PUT_IS_STOP_ENABLED):
            controls.set_bool(index, True)

        self._listen(controls, SMTC_ADD_BUTTON_PRESSED, SMTC_REMOVE_BUTTON_PRESSED, self._handlers[0])
        newer = controls.cast(SMTC2)
        self._listen(newer, SMTC2_ADD_POSITION_REQUESTED, SMTC2_REMOVE_POSITION_REQUESTED, self._handlers[1])
        return controls

    def _listen(self, source: _Object, add: int, remove: int, handler: _Handler) -> None:
        token = c_int64()
        source.call(add, (c_void_p, handler.pointer), (POINTER(c_int64), byref(token)))
        self._tokens.append((source, remove, token))

    def _let_go(self) -> None:
        for source, remove, token in self._tokens:
            try:
                source.call(remove, (c_int64, token))
            except OSError:
                logger.debug("couldn't remove a media button handler", exc_info=True)
            if source is not self._controls:
                source.release()
        self._tokens.clear()

        if self._controls is not None:
            self._controls.release()
            self._controls = None

    def _button(self, args: c_void_p) -> None:
        button = c_int()
        _Object(args).call(BUTTON_ARGS_GET_BUTTON, (POINTER(c_int), byref(button)))
        action = BUTTONS.get(button.value)
        if action is not None:
            self._pressed(action, None)

    def _position(self, args: c_void_p) -> None:
        ticks = c_int64()
        _Object(args).call(POSITION_ARGS_GET_POSITION, (POINTER(c_int64), byref(ticks)))
        self._pressed(MediaAction.SEEK, ticks.value / TICKS_PER_SECOND)


def _hwnd_of(window: "Window") -> int:
    # native_window is pywebview's WinForms form.
    return int(window.native_window.Handle.ToInt64())


def _factory(name: str, iid: str) -> _Object:
    """Return the activation factory or statics interface of a WinRT class."""
    out = c_void_p()
    with _String(name) as text:
        _combase.RoGetActivationFactory(text, byref(guid(iid)), byref(out))
    return _Object(out)


def _set_thumbnail(updater: _Object, artwork: bytes | None) -> None:
    """Show artwork as the card's picture, or no picture for None.

    Windows ignores a file:// URI from a desktop app. A StorageFile works.
    """
    if artwork is None:
        updater.call(UPDATER_PUT_THUMBNAIL, (c_void_p, None))
        return

    files = _factory("Windows.Storage.StorageFile", FILES)
    references = _factory("Windows.Storage.Streams.RandomAccessStreamReference", STREAM_REFERENCES)
    opening, reference = c_void_p(), c_void_p()
    file: _Object | None = None
    try:
        with _String(str(saved_artwork(artwork))) as path:
            files.call(FILE_FROM_PATH, (HSTRING, path), (POINTER(c_void_p), byref(opening)))
        file = _result(_Object(opening))
        references.call(STREAM_REFERENCE_FROM_FILE, (c_void_p, file.pointer), (POINTER(c_void_p), byref(reference)))
        updater.call(UPDATER_PUT_THUMBNAIL, (c_void_p, reference))
    finally:
        for each in (_Object(reference), file, _Object(opening), references, files):
            if each is not None:
                each.release()


def _result(operation: _Object) -> _Object:
    """Wait for an IAsyncOperation and return its result.

    Raises:
        OSError: If the operation fails or takes longer than ASYNC_SECONDS.
    """
    info = operation.cast(ASYNC_INFO)
    try:
        status = c_int(STARTED)
        deadline = time.monotonic() + ASYNC_SECONDS
        while True:
            info.call(ASYNC_GET_STATUS, (POINTER(c_int), byref(status)))
            if status.value != STARTED or time.monotonic() > deadline:
                break

            time.sleep(0.005)
    finally:
        info.release()

    if status.value != COMPLETED:
        raise OSError(f"a WinRT operation ended with status {status.value}")

    return operation.get(ASYNC_GET_RESULTS)


def _set_album(music: _Object, album: str) -> None:
    newer = music.cast(MUSIC2)
    try:
        newer.set_text(MUSIC2_PUT_ALBUM_TITLE, album)
    finally:
        newer.release()


def _set_timeline(controls: _Object, now: NowPlaying) -> None:
    """Show the position and the length.

    The timeline stays empty while the length isn't known.
    """
    with _String("Windows.Media.SystemMediaTransportControlsTimelineProperties") as name:
        instance = c_void_p()
        _combase.RoActivateInstance(name, byref(instance))
    inspectable = _Object(instance)
    try:
        timeline = inspectable.cast(TIMELINE)
    finally:
        inspectable.release()

    try:
        end = now.duration or 0.0
        timeline.set_time(TIMELINE_PUT_START, 0)
        timeline.set_time(TIMELINE_PUT_END, end)
        timeline.set_time(TIMELINE_PUT_MIN_SEEK, 0)
        timeline.set_time(TIMELINE_PUT_MAX_SEEK, end)
        timeline.set_time(TIMELINE_PUT_POSITION, min(now.position, end) if end else 0)
        newer = controls.cast(SMTC2)
        try:
            newer.call(SMTC2_UPDATE_TIMELINE, (c_void_p, timeline.pointer))
        finally:
            newer.release()
    finally:
        timeline.release()
