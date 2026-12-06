import logging
import sys
from collections.abc import Callable, Hashable
from typing import Any, Protocol

logger = logging.getLogger(__name__)


class SystemDefault(Protocol):
    """Query the default audio device and check whether it is available."""

    def current(self) -> Hashable | None:
        """Return the default output device's identifier, or None if unknown."""

    def alive(self, device: Hashable) -> bool:
        """Return whether the identified device is still available."""


def watch_default() -> SystemDefault | None:
    """Return a watcher of the default output device for this platform.

    Use CoreAudio on macOS and the MMDevice API on Windows. Return None on
    other platforms or when the platform's query API cannot be initialized.
    """
    if sys.platform == "win32":
        try:
            return WindowsDefault()
        except (OSError, AttributeError):
            logger.warning(
                "can't query Windows' default output device, sounds play through MME with its latency", exc_info=True
            )
            return None

    if sys.platform != "darwin":
        return None

    try:
        return CoreAudioDefault()
    except (OSError, AttributeError):
        logger.warning(
            "can't query CoreAudio's default output device, sounds stay on the device they started on", exc_info=True
        )
        return None


class WindowsDefault:
    """A Windows audio-device query using COM's IMMDeviceEnumerator.

    WASAPI keeps an open stream attached to its original device. Polling this
    object detects when the system's default endpoint changes. Each query
    creates its own enumerator and initializes COM on the calling thread when
    needed. Any COM initialization performed here is released after the query.
    """

    # eRender and eMultimedia. PortAudio's WASAPI opens the default device of
    # the multimedia role.
    RENDER = 0
    MULTIMEDIA = 1
    DEVICE_STATE_ACTIVE = 1
    COINIT_MULTITHREADED = 0
    CLSCTX_ALL = 0x17

    # HRESULTs as signed 32-bit numbers. Changed mode means the thread is in a
    # single-threaded apartment already.
    S_FALSE = 1
    RPC_E_CHANGED_MODE = -0x7FFEFEFA
    E_NOTFOUND = -0x7FF8FB70

    # Vtable slots. IUnknown's QueryInterface, AddRef and Release take 0-2.
    RELEASE = 2
    GET_DEFAULT_AUDIO_ENDPOINT = 4
    GET_DEVICE = 5
    GET_ID = 5
    GET_STATE = 6

    def __init__(self) -> None:
        import ctypes
        import uuid
        from ctypes import wintypes

        class Guid(ctypes.Structure):
            _fields_ = [("bytes", ctypes.c_ubyte * 16)]

        def guid(text: str) -> Guid:
            found = Guid()
            encoded = uuid.UUID(text).bytes_le
            ctypes.memmove(found.bytes, encoded, 16)
            return found

        ole32 = ctypes.WinDLL("ole32")
        ole32.CoInitializeEx.argtypes = [ctypes.c_void_p, wintypes.DWORD]
        ole32.CoInitializeEx.restype = ctypes.c_long
        ole32.CoUninitialize.argtypes = []
        ole32.CoUninitialize.restype = None
        ole32.CoCreateInstance.argtypes = [
            ctypes.POINTER(Guid),
            ctypes.c_void_p,
            wintypes.DWORD,
            ctypes.POINTER(Guid),
            ctypes.POINTER(ctypes.c_void_p),
        ]
        ole32.CoCreateInstance.restype = ctypes.c_long
        ole32.CoTaskMemFree.argtypes = [ctypes.c_void_p]
        ole32.CoTaskMemFree.restype = None
        self._ctypes, self._ole32 = ctypes, ole32
        self._enumerator_class = guid("BCDE0395-E52F-467C-8E3D-C4579291692E")
        self._enumerator_interface = guid("A95664D2-9614-4F35-A746-DE8DB63617E6")

        # Fail at setup if COM or the audio service is unavailable.
        self.current()

    def _method(self, pointer: Any, slot: int, *argtypes: Any) -> Callable[..., int]:
        ctypes = self._ctypes
        vtable = ctypes.cast(pointer, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        function = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *argtypes)(vtable[slot])
        return lambda *args: function(pointer, *args)

    def _release(self, pointer: Any) -> None:
        self._method(pointer, self.RELEASE)()

    def _query(self, ask: Callable[[Any], Any]) -> Any:
        """Run ask(enumerator) with COM initialized on this thread."""
        ctypes, ole32 = self._ctypes, self._ole32
        started = ole32.CoInitializeEx(None, self.COINIT_MULTITHREADED)
        if started < 0 and started != self.RPC_E_CHANGED_MODE:
            raise OSError(f"CoInitializeEx failed with 0x{started & 0xFFFFFFFF:08X}")

        try:
            enumerator = ctypes.c_void_p()
            created = ole32.CoCreateInstance(
                ctypes.byref(self._enumerator_class),
                None,
                self.CLSCTX_ALL,
                ctypes.byref(self._enumerator_interface),
                ctypes.byref(enumerator),
            )
            if created < 0:
                raise OSError(f"can't create an IMMDeviceEnumerator: 0x{created & 0xFFFFFFFF:08X}")

            try:
                return ask(enumerator)
            finally:
                self._release(enumerator)
        finally:
            if started in (0, self.S_FALSE):
                ole32.CoUninitialize()

    def current(self) -> Hashable | None:
        """Return the default endpoint's id string, None without a default."""
        ctypes = self._ctypes

        def ask(enumerator: Any) -> str | None:
            device = ctypes.c_void_p()
            get = self._method(
                enumerator, self.GET_DEFAULT_AUDIO_ENDPOINT, ctypes.c_int, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p)
            )
            found = get(self.RENDER, self.MULTIMEDIA, ctypes.byref(device))
            if found == self.E_NOTFOUND:
                return None

            if found < 0:
                raise OSError(f"can't get the default output endpoint: 0x{found & 0xFFFFFFFF:08X}")

            try:
                text = ctypes.c_void_p()
                get_id = self._method(device, self.GET_ID, ctypes.POINTER(ctypes.c_void_p))
                named = get_id(ctypes.byref(text))
                if named < 0:
                    raise OSError(f"can't get the output endpoint's id: 0x{named & 0xFFFFFFFF:08X}")

                try:
                    return ctypes.wstring_at(text.value)
                finally:
                    self._ole32.CoTaskMemFree(text)
            finally:
                self._release(device)

        return self._query(ask)

    def alive(self, device: Hashable) -> bool:
        """Return whether the endpoint with this id exists and is active."""
        if not isinstance(device, str):
            return False

        ctypes = self._ctypes

        def ask(enumerator: Any) -> bool:
            found = ctypes.c_void_p()
            get = self._method(enumerator, self.GET_DEVICE, ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_void_p))
            if get(device, ctypes.byref(found)) < 0:
                return False

            try:
                state = ctypes.c_uint32()
                get_state = self._method(found, self.GET_STATE, ctypes.POINTER(ctypes.c_uint32))
                asked = get_state(ctypes.byref(state))
                return asked >= 0 and state.value == self.DEVICE_STATE_ACTIVE
            finally:
                self._release(found)

        return self._query(ask)


class CoreAudioDefault:
    """A macOS audio-device query using CoreAudio's property API.

    Queries run through ctypes on the calling thread. The feeder polls for
    changes instead of registering a property listener that would call Python
    from a CoreAudio thread.
    """

    # kAudioObjectSystemObject, kAudioHardwarePropertyDefaultOutputDevice,
    # kAudioDevicePropertyDeviceIsAlive and kAudioObjectPropertyScopeGlobal.
    SYSTEM = 1
    DEFAULT_OUTPUT = int.from_bytes(b"dOut", "big")
    ALIVE = int.from_bytes(b"livn", "big")
    GLOBAL = int.from_bytes(b"glob", "big")

    def __init__(self) -> None:
        import ctypes
        import ctypes.util

        class Address(ctypes.Structure):
            """CoreAudio's AudioObjectPropertyAddress."""

            _fields_ = [("selector", ctypes.c_uint32), ("scope", ctypes.c_uint32), ("element", ctypes.c_uint32)]

        path = ctypes.util.find_library("CoreAudio")
        if path is None:
            raise OSError("CoreAudio framework not found")

        get = ctypes.CDLL(path).AudioObjectGetPropertyData
        get.argtypes = [
            ctypes.c_uint32,
            ctypes.POINTER(Address),
            ctypes.c_uint32,
            ctypes.c_void_p,
            ctypes.POINTER(ctypes.c_uint32),
            ctypes.c_void_p,
        ]
        get.restype = ctypes.c_int32
        self._ctypes, self._address, self._get = ctypes, Address, get

    def _value(self, owner: int, selector: int) -> int | None:
        """Return a 32-bit property, or None if CoreAudio cannot read it."""
        ctypes = self._ctypes
        address = self._address(selector, self.GLOBAL, 0)
        value = ctypes.c_uint32(0)
        size = ctypes.c_uint32(ctypes.sizeof(value))
        status = self._get(owner, ctypes.byref(address), 0, None, ctypes.byref(size), ctypes.byref(value))
        return value.value if status == 0 else None

    def current(self) -> Hashable | None:
        device = self._value(self.SYSTEM, self.DEFAULT_OUTPUT)

        # 0 is kAudioObjectUnknown: no default device.
        return device or None

    def alive(self, device: Hashable) -> bool:
        return isinstance(device, int) and bool(self._value(device, self.ALIVE))


def restart_portaudio(sounddevice: Any) -> None:
    """Restart PortAudio so it sees devices connected since it started.

    Call only when no stream is open: terminating PortAudio closes every stream.
    Output owns the app's only stream. This uses sounddevice's private
    _terminate() and _initialize() functions.
    """
    terminate = getattr(sounddevice, "_terminate", None)
    initialize = getattr(sounddevice, "_initialize", None)
    if terminate is None or initialize is None:
        return

    # A failed initialize left it stopped already.
    if getattr(sounddevice, "_initialized", 1) > 0:
        try:
            terminate()
        except Exception:
            # Keep the stale device list.
            logger.debug("couldn't terminate PortAudio", exc_info=True)
            return

    initialize()


def wasapi_settings(sounddevice: Any, device: int | None = None) -> Any:
    """Return the stream settings that turn on WASAPI's rate conversion.

    Without rate conversion, WASAPI accepts only the device's rate. Return None
    for other host APIs or if the device query fails.
    """
    try:
        if device is None:
            found = sounddevice.query_devices(kind="output")
        else:
            found = sounddevice.query_devices(device)

        host = sounddevice.query_hostapis(found["hostapi"])
        if "WASAPI" in host["name"]:
            return sounddevice.WasapiSettings(auto_convert=True)
    except Exception:
        pass
    return None


def wasapi_default(sounddevice: Any) -> int | None:
    """Return the PortAudio index of WASAPI's default output, or None."""
    try:
        for host in sounddevice.query_hostapis():
            if "WASAPI" in host["name"] and host["default_output_device"] >= 0:
                return int(host["default_output_device"])
    except Exception:
        logger.debug("couldn't list PortAudio's host APIs", exc_info=True)
    return None
