import ctypes
import threading
from collections.abc import Hashable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pysar.ui.playback.midi_devices import Deliver


class WinMM:
    """A Windows MIDI input client using the winmm midiIn functions.

    Incoming bytes are delivered on winmm's callback thread. The caller must
    poll ports() to detect devices being connected or removed.
    """

    polls = True

    _CALLBACK_FUNCTION = 0x30000
    _MIM_DATA = 0x3C3
    _NAME_CHARS = 32

    class _Caps(ctypes.Structure):
        _fields_ = [
            ("wMid", ctypes.c_uint16),
            ("wPid", ctypes.c_uint16),
            ("vDriverVersion", ctypes.c_uint32),
            ("szPname", ctypes.c_wchar * 32),
            ("dwSupport", ctypes.c_uint32),
        ]

    def __init__(self, deliver: "Deliver") -> None:
        self._deliver = deliver
        try:
            self._winmm = ctypes.WinDLL("winmm")  # type: ignore[attr-defined]
        except (AttributeError, OSError) as error:
            raise OSError("winmm isn't available") from error

        handle_p = ctypes.c_void_p

        # The stdcall MidiInProc(hMidiIn, wMsg, dwInstance, dwParam1, dwParam2).
        self._Proc = ctypes.WINFUNCTYPE(  # type: ignore[attr-defined]
            None,
            handle_p,
            ctypes.c_uint,
            ctypes.c_size_t,
            ctypes.c_size_t,
            ctypes.c_size_t,
        )
        winmm = self._winmm
        winmm.midiInGetNumDevs.restype = ctypes.c_uint
        winmm.midiInGetDevCapsW.restype = ctypes.c_uint
        winmm.midiInGetDevCapsW.argtypes = [ctypes.c_size_t, ctypes.POINTER(self._Caps), ctypes.c_uint]
        winmm.midiInOpen.restype = ctypes.c_uint
        winmm.midiInOpen.argtypes = [
            ctypes.POINTER(handle_p),
            ctypes.c_uint,
            self._Proc,
            ctypes.c_size_t,
            ctypes.c_uint32,
        ]
        for name in ("midiInStart", "midiInStop", "midiInReset", "midiInClose"):
            function = getattr(winmm, name)
            function.restype = ctypes.c_uint
            function.argtypes = [handle_p]
        self._lock = threading.Lock()
        self._closed = False

        # Port keys contain the device index and name. midiInOpen() needs only
        # the index, but the name distinguishes a replacement at that index.
        self._open: dict[Hashable, ctypes.c_void_p] = {}

        # dwInstance carries a number. This maps it back to the key.
        self._instances: dict[int, Hashable] = {}
        self._next_instance = 1
        self._proc = self._Proc(self._on_message)

    def ports(self) -> list[tuple[Hashable, str]]:
        found = []
        for index in range(self._winmm.midiInGetNumDevs()):
            caps = self._Caps()
            if self._winmm.midiInGetDevCapsW(index, ctypes.byref(caps), ctypes.sizeof(caps)) == 0:
                found.append(((index, caps.szPname), caps.szPname or f"MIDI input {index + 1}"))
        return found

    def connect(self, key: Hashable) -> None:
        """Open a device and start delivering its bytes.

        Raises:
            OSError: The device can't be opened, like when another app has it.
        """
        assert isinstance(key, tuple)
        with self._lock:
            if self._closed or key in self._open:
                return

            instance = self._next_instance
            self._next_instance += 1
            handle = ctypes.c_void_p()
            status = self._winmm.midiInOpen(ctypes.byref(handle), key[0], self._proc, instance, self._CALLBACK_FUNCTION)
            if status:
                # The status is 4 (MMSYSERR_ALLOCATED) when another app has the
                # device open.
                raise OSError(f"midiInOpen failed with {status} for {key[1]!r}")

            self._instances[instance] = key
            self._open[key] = handle
            self._winmm.midiInStart(handle)

    def disconnect(self, key: Hashable) -> None:
        with self._lock:
            handle = self._open.pop(key, None)
            if handle is not None:
                self._shut(handle)
            for instance in [instance for instance, each in self._instances.items() if each == key]:
                del self._instances[instance]

    def _shut(self, handle: ctypes.c_void_p) -> None:
        self._winmm.midiInStop(handle)
        self._winmm.midiInReset(handle)
        self._winmm.midiInClose(handle)

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return

            self._closed = True
            for handle in self._open.values():
                self._shut(handle)
            self._open.clear()
            self._instances.clear()

    def _on_message(self, handle: int | None, message: int, instance: int, first: int, second: int) -> None:
        # winmm restricts calls from this callback, so only queue the bytes.
        if message != self._MIM_DATA or self._closed:
            return

        key = self._instances.get(instance)
        if key is not None:
            status = first & 0xFF
            message = bytes((status, first >> 8 & 0xFF, first >> 16 & 0xFF))
            self._deliver(key, message[: _length(status)])


def _length(status: int) -> int:
    """Return the length in bytes of a short message with this status byte.

    The length counts the status byte and the data bytes.
    """
    if status < 0x80:
        return 0

    if status < 0xF0:
        return 2 if status & 0xF0 in (0xC0, 0xD0) else 3

    return {0xF1: 2, 0xF2: 3, 0xF3: 2}.get(status, 1)
