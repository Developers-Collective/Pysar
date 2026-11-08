"""MIDI input devices through each platform's own API, called with ctypes.

open_devices() returns a Devices for this platform: CoreMIDI on macOS, winmm's midiIn
functions on Windows and the ALSA sequencer (libasound) on Linux. midi_input.MidiInput is
the only user. It lists ports(), connects the ones the settings pick and gets their bytes
through the deliver callback.

Notes:

- deliver and changed run on threads the platform owns (CoreMIDI's, winmm's) or on a
  "pysar-midi-*" thread. They must return quickly and never call back into Devices.
- close() stops every callback before it returns. Python must not be called from a
  native thread once the interpreter shuts down.
- Hot-plug: CoreMIDI and ALSA announce changes through changed. winmm has no
  notification without a window. Its Devices sets polls and the caller polls ports().
"""

import ctypes
import ctypes.util
import logging
import os
import platform
import queue
import select
import sys
import threading
import time
from collections.abc import Callable, Hashable
from typing import Any, Protocol

logger = logging.getLogger(__name__)

# Bytes from a port, by the key ports() gave it
Deliver = Callable[[Hashable, bytes], None]


class Devices(Protocol):
    """The platform's MIDI inputs."""

    # Whether ports() must be polled to notice devices coming and going
    polls: bool

    def ports(self) -> list[tuple[Hashable, str]]:
        """Return each input port as (key, display name). Keys stay the same while a port exists."""
        ...

    def connect(self, key: Hashable) -> None:
        """Start delivering a port's bytes. Raises OSError if the port can't be opened."""
        ...

    def disconnect(self, key: Hashable) -> None: ...

    def close(self) -> None:
        """Stop all callbacks. Safe to call more than once and from any thread."""
        ...


def open_devices(deliver: Deliver, changed: Callable[[], None]) -> Devices:
    """Open this platform's MIDI inputs.

    Raises:
        OSError: The platform has no MIDI API Pysar can use, like Linux without libasound
            or without /dev/snd/seq.
    """
    if sys.platform == "darwin":
        return _CoreMidi(deliver, changed)
    if sys.platform == "win32":
        return _WinMM(deliver)
    if sys.platform.startswith("linux"):
        return _Alsa(deliver, changed)
    raise OSError(f"no MIDI input support on {sys.platform!r}")


def unique_names(names: list[str]) -> list[str]:
    """Number repeated names from the second on, like two of the same keyboard."""
    seen: dict[str, int] = {}
    unique = []
    for name in names:
        count = seen.get(name, 0) + 1
        seen[name] = count
        unique.append(name if count == 1 else f"{name} {count}")
    return unique


class _CoreMidi:
    """CoreMIDI. Setup changes arrive on _RunLoop's thread, notes on CoreMIDI's own thread."""

    polls = False

    # MIDIServices.h
    _SETUP_CHANGED = 1
    _UTF8 = 0x08000100

    def __init__(self, deliver: Deliver, changed: Callable[[], None]) -> None:
        self._deliver = deliver
        self._changed = changed
        try:
            self._midi = ctypes.CDLL("/System/Library/Frameworks/CoreMIDI.framework/CoreMIDI")
            self._cf = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
        except OSError as error:
            raise OSError("CoreMIDI isn't available") from error
        self._declare()
        self._lock = threading.Lock()
        # Connected source endpoints by unique ID
        self._connected: dict[int, int] = {}
        self._client = ctypes.c_uint32(0)
        self._port = ctypes.c_uint32(0)
        self._closed = False
        # The callbacks must outlive the client
        self._notify = self._NotifyProc(self._on_notify)
        self._read = self._ReadProc(self._on_read)
        _RunLoop.shared(self._cf, self._default_mode).call(self._create)

    def _declare(self) -> None:
        midi, cf = self._midi, self._cf
        void_p, u32 = ctypes.c_void_p, ctypes.c_uint32
        self._NotifyProc = ctypes.CFUNCTYPE(None, void_p, void_p)
        self._ReadProc = ctypes.CFUNCTYPE(None, void_p, void_p, void_p)
        cf.CFStringCreateWithCString.restype = void_p
        cf.CFStringCreateWithCString.argtypes = [void_p, ctypes.c_char_p, u32]
        cf.CFStringGetCString.restype = ctypes.c_bool
        cf.CFStringGetCString.argtypes = [void_p, ctypes.c_char_p, ctypes.c_long, u32]
        cf.CFRelease.argtypes = [void_p]
        cf.CFRunLoopGetCurrent.restype = void_p
        cf.CFRunLoopStop.argtypes = [void_p]
        cf.CFRunLoopWakeUp.argtypes = [void_p]
        cf.CFRunLoopRunInMode.restype = ctypes.c_int32
        cf.CFRunLoopRunInMode.argtypes = [void_p, ctypes.c_double, ctypes.c_bool]
        midi.MIDIClientCreate.restype = ctypes.c_int32
        midi.MIDIClientCreate.argtypes = [void_p, self._NotifyProc, void_p, ctypes.POINTER(u32)]
        midi.MIDIClientDispose.argtypes = [u32]
        midi.MIDIInputPortCreate.restype = ctypes.c_int32
        midi.MIDIInputPortCreate.argtypes = [u32, void_p, self._ReadProc, void_p, ctypes.POINTER(u32)]
        midi.MIDIPortConnectSource.restype = ctypes.c_int32
        midi.MIDIPortConnectSource.argtypes = [u32, u32, void_p]
        midi.MIDIPortDisconnectSource.restype = ctypes.c_int32
        midi.MIDIPortDisconnectSource.argtypes = [u32, u32]
        midi.MIDIGetNumberOfSources.restype = ctypes.c_ulong
        midi.MIDIGetSource.restype = u32
        midi.MIDIGetSource.argtypes = [ctypes.c_ulong]
        midi.MIDIObjectGetStringProperty.restype = ctypes.c_int32
        midi.MIDIObjectGetStringProperty.argtypes = [u32, void_p, ctypes.POINTER(void_p)]
        midi.MIDIObjectGetIntegerProperty.restype = ctypes.c_int32
        midi.MIDIObjectGetIntegerProperty.argtypes = [u32, void_p, ctypes.POINTER(ctypes.c_int32)]
        # The values of kMIDIPropertyDisplayName and kMIDIPropertyUniqueID. CoreMIDI fills
        # those constants in only once a client exists.
        self._display_name = self._cfstring("displayName")
        self._unique_id = self._cfstring("uniqueID")
        self._default_mode = void_p.in_dll(cf, "kCFRunLoopDefaultMode").value

    def _cfstring(self, text: str) -> int:
        return self._cf.CFStringCreateWithCString(None, text.encode(), self._UTF8)

    def _create(self) -> None:
        name = self._cfstring("Pysar")
        try:
            status = self._midi.MIDIClientCreate(name, self._notify, None, ctypes.byref(self._client))
            if status:
                raise OSError(f"MIDIClientCreate failed with {status}")
            status = self._midi.MIDIInputPortCreate(self._client, name, self._read, None, ctypes.byref(self._port))
            if status:
                self._midi.MIDIClientDispose(self._client)
                raise OSError(f"MIDIInputPortCreate failed with {status}")
        finally:
            self._cf.CFRelease(name)

    def ports(self) -> list[tuple[Hashable, str]]:
        found = []
        for index in range(self._midi.MIDIGetNumberOfSources()):
            source = self._midi.MIDIGetSource(index)
            unique = ctypes.c_int32(0)
            if not source or self._midi.MIDIObjectGetIntegerProperty(source, self._unique_id, ctypes.byref(unique)):
                continue
            found.append((unique.value, self._name(source) or f"MIDI input {index + 1}"))
        return found

    def _name(self, source: int) -> str:
        text = ctypes.c_void_p(None)
        if self._midi.MIDIObjectGetStringProperty(source, self._display_name, ctypes.byref(text)) or not text.value:
            return ""
        try:
            buffer = ctypes.create_string_buffer(1024)
            return buffer.value.decode(errors="replace") if self._cf.CFStringGetCString(
                text.value, buffer, len(buffer), self._UTF8) else ""
        finally:
            self._cf.CFRelease(text.value)

    def _source(self, unique: int) -> int:
        for index in range(self._midi.MIDIGetNumberOfSources()):
            source = self._midi.MIDIGetSource(index)
            found = ctypes.c_int32(0)
            if source and not self._midi.MIDIObjectGetIntegerProperty(source, self._unique_id, ctypes.byref(found)) \
                    and found.value == unique:
                return source
        raise OSError(f"no MIDI source with unique ID {unique}")

    def connect(self, key: Hashable) -> None:
        assert isinstance(key, int)
        with self._lock:
            if self._closed or key in self._connected:
                return
            source = self._source(key)
            # The connection's refCon carries the unique ID to _on_read
            status = self._midi.MIDIPortConnectSource(self._port, source, ctypes.c_void_p(key & 0xFFFFFFFF))
            if status:
                raise OSError(f"MIDIPortConnectSource failed with {status}")
            self._connected[key] = source

    def disconnect(self, key: Hashable) -> None:
        with self._lock:
            source = self._connected.pop(key, None)  # type: ignore[call-overload]
            if source is not None and not self._closed:
                self._midi.MIDIPortDisconnectSource(self._port, source)

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return
            self._closed = True
            self._connected.clear()
            # Disposing the client stops both callbacks
            if self._client.value:
                self._midi.MIDIClientDispose(self._client)

    def _on_notify(self, message: int | None, refcon: int | None) -> None:
        if message and ctypes.c_int32.from_address(message).value == self._SETUP_CHANGED and not self._closed:
            self._changed()

    def _on_read(self, packets: int | None, refcon: int | None, connection: int | None) -> None:
        if not packets or self._closed:
            return
        key = ctypes.c_int32(connection or 0).value
        data = bytearray()
        # MIDIPacketList: UInt32 numPackets, then MIDIPackets packed to 4 bytes. Each is a
        # UInt64 timeStamp, UInt16 length and length bytes. On ARM the next one starts at a
        # multiple of 4 (MIDIPacketNext).
        count = ctypes.c_uint32.from_address(packets).value
        address = packets + 4
        for _ in range(count):
            length = ctypes.c_uint16.from_address(address + 8).value
            data += ctypes.string_at(address + 10, length)
            address += 10 + length
            if _ARM:
                address = (address + 3) & ~3
        if data:
            self._deliver(key, bytes(data))


class _RunLoop:
    """A thread running a CoreFoundation run loop for the whole process.

    CoreMIDI sends every client's setup changes to the run loop of the thread that first
    created a client in the process. That thread must keep running for later clients too.
    """

    _instance: "_RunLoop | None" = None
    _lock = threading.Lock()
    # CFRunLoopRunInMode() without sources to run
    _FINISHED = 1

    @classmethod
    def shared(cls, cf: Any, mode: int) -> "_RunLoop":
        with cls._lock:
            if cls._instance is None:
                cls._instance = cls(cf, mode)
            return cls._instance

    def __init__(self, cf: Any, mode: int) -> None:
        self._cf = cf
        self._mode = mode
        self._tasks: queue.SimpleQueue[tuple[Callable[[], None], threading.Event, list[Exception]]] = queue.SimpleQueue()
        ready = threading.Event()
        self._loop: Any = None
        threading.Thread(target=self._run, args=(ready,), name="pysar-midi-coremidi", daemon=True).start()
        ready.wait()

    def call(self, function: Callable[[], None]) -> None:
        """Run function on the run loop's thread and wait for it. Raises what it raised."""
        done, failure = threading.Event(), []
        self._tasks.put((function, done, failure))
        # Stopping a loop that isn't running makes its next run return at once
        self._cf.CFRunLoopStop(self._loop)
        done.wait()
        if failure:
            raise failure[0]

    def _run(self, ready: threading.Event) -> None:
        self._loop = self._cf.CFRunLoopGetCurrent()
        ready.set()
        while True:
            while True:
                try:
                    function, done, failure = self._tasks.get_nowait()
                except queue.Empty:
                    break
                try:
                    function()
                except (OSError, ctypes.ArgumentError) as error:
                    failure.append(error)
                finally:
                    done.set()
            if self._cf.CFRunLoopRunInMode(self._mode, 1.0, False) == self._FINISHED:
                time.sleep(0.05)


_ARM = platform.machine().lower() in ("arm64", "aarch64") or platform.machine().lower().startswith("arm")


class _WinMM:
    """winmm's midiIn functions. winmm calls the callback on a thread of its own."""

    polls = True

    _CALLBACK_FUNCTION = 0x30000
    _MIM_DATA = 0x3C3
    _NAME_CHARS = 32

    class _Caps(ctypes.Structure):
        _fields_ = [("wMid", ctypes.c_uint16), ("wPid", ctypes.c_uint16), ("vDriverVersion", ctypes.c_uint32),
                    ("szPname", ctypes.c_wchar * 32), ("dwSupport", ctypes.c_uint32)]

    def __init__(self, deliver: Deliver) -> None:
        self._deliver = deliver
        try:
            self._winmm = ctypes.WinDLL("winmm")  # type: ignore[attr-defined]
        except (AttributeError, OSError) as error:
            raise OSError("winmm isn't available") from error
        handle_p = ctypes.c_void_p
        # MidiInProc(hMidiIn, wMsg, dwInstance, dwParam1, dwParam2), stdcall
        self._Proc = ctypes.WINFUNCTYPE(None, handle_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_size_t,  # type: ignore[attr-defined]
                                        ctypes.c_size_t)
        winmm = self._winmm
        winmm.midiInGetNumDevs.restype = ctypes.c_uint
        winmm.midiInGetDevCapsW.restype = ctypes.c_uint
        winmm.midiInGetDevCapsW.argtypes = [ctypes.c_size_t, ctypes.POINTER(self._Caps), ctypes.c_uint]
        winmm.midiInOpen.restype = ctypes.c_uint
        winmm.midiInOpen.argtypes = [ctypes.POINTER(handle_p), ctypes.c_uint, self._Proc, ctypes.c_size_t,
                                     ctypes.c_uint32]
        for name in ("midiInStart", "midiInStop", "midiInReset", "midiInClose"):
            function = getattr(winmm, name)
            function.restype = ctypes.c_uint
            function.argtypes = [handle_p]
        self._lock = threading.Lock()
        self._closed = False
        # Open handle by key (device index, name). The index is what midiInOpen takes.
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
        assert isinstance(key, tuple)
        with self._lock:
            if self._closed or key in self._open:
                return
            instance = self._next_instance
            self._next_instance += 1
            handle = ctypes.c_void_p()
            status = self._winmm.midiInOpen(ctypes.byref(handle), key[0], self._proc, instance,
                                            self._CALLBACK_FUNCTION)
            if status:
                # 4 (MMSYSERR_ALLOCATED) when another app has the device open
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
        # winmm allows only a few system calls in here. Handing the bytes over is all it does.
        if message != self._MIM_DATA or self._closed:
            return
        key = self._instances.get(instance)
        if key is not None:
            self._deliver(key, bytes((first & 0xFF, first >> 8 & 0xFF, first >> 16 & 0xFF))[:_length(first & 0xFF)])


def _length(status: int) -> int:
    """Return how many bytes a short message with this status has, data included."""
    if status < 0x80:
        return 0
    if status < 0xF0:
        return 2 if status & 0xF0 in (0xC0, 0xD0) else 3
    return {0xF1: 2, 0xF2: 3, 0xF3: 2}.get(status, 1)


class _Alsa:
    """The ALSA sequencer through libasound. A "pysar-midi-alsa" thread reads its events.

    It subscribes to the system announce port to notice ports coming and going.
    """

    polls = False

    # alsa/seq.h and alsa/seq_event.h
    _OPEN_INPUT = 2
    _NONBLOCK = 1
    _CAP_READ = 1 << 0
    _CAP_WRITE = 1 << 1
    _CAP_SUBS_READ = 1 << 5
    _CAP_SUBS_WRITE = 1 << 6
    _CAP_NO_EXPORT = 1 << 7
    _TYPE_MIDI_GENERIC = 1 << 1
    _TYPE_APPLICATION = 1 << 20
    _NOTE_ON, _NOTE_OFF, _CONTROLLER = 6, 7, 10
    # Clients and ports starting, exiting and changing. Subscriptions don't count: connect() causes them.
    _ANNOUNCEMENTS = range(60, 66)
    _EAGAIN = -11
    # snd_seq_event_t is 28 bytes. type is byte 0 and source is bytes 12-13 (client and port). data starts at 16.
    _EVENT_SIZE = 28
    # The kernel's echo client. It isn't a device.
    _THROUGH = "Midi Through"

    def __init__(self, deliver: Deliver, changed: Callable[[], None]) -> None:
        self._deliver = deliver
        self._changed = changed
        try:
            self._asound = ctypes.CDLL("libasound.so.2")
        except OSError:
            # find_library() runs ldconfig. Only use it when the usual name fails.
            name = ctypes.util.find_library("asound")
            if name is None:
                raise OSError("libasound isn't installed") from None
            self._asound = ctypes.CDLL(name)
        self._declare()
        self._handle = ctypes.c_void_p()
        status = self._asound.snd_seq_open(ctypes.byref(self._handle), b"default", self._OPEN_INPUT, self._NONBLOCK)
        if status < 0:
            raise OSError(f"couldn't open the ALSA sequencer: {self._error(status)}")
        self._asound.snd_seq_set_client_name(self._handle, b"Pysar")
        self._client = self._asound.snd_seq_client_id(self._handle)
        self._port = self._asound.snd_seq_create_simple_port(
            self._handle, b"Pysar", self._CAP_WRITE | self._CAP_SUBS_WRITE, self._TYPE_MIDI_GENERIC | self._TYPE_APPLICATION)
        if self._port < 0:
            self._asound.snd_seq_close(self._handle)
            raise OSError(f"couldn't create an ALSA sequencer port: {self._error(self._port)}")
        # The system client's announce port
        self._asound.snd_seq_connect_from(self._handle, self._port, 0, 1)
        self._lock = threading.Lock()
        self._closed = False
        self._connected: set[Hashable] = set()
        self._wake_read, self._wake_write = os.pipe()
        self._thread = threading.Thread(target=self._run, name="pysar-midi-alsa", daemon=True)
        self._thread.start()

    def _declare(self) -> None:
        asound, void_p, int_ = self._asound, ctypes.c_void_p, ctypes.c_int
        signatures: dict[str, tuple[Any, list[Any]]] = {
            "snd_seq_open": (int_, [ctypes.POINTER(void_p), ctypes.c_char_p, int_, int_]),
            "snd_seq_close": (int_, [void_p]),
            "snd_seq_set_client_name": (int_, [void_p, ctypes.c_char_p]),
            "snd_seq_client_id": (int_, [void_p]),
            "snd_seq_create_simple_port": (int_, [void_p, ctypes.c_char_p, ctypes.c_uint, ctypes.c_uint]),
            "snd_seq_connect_from": (int_, [void_p, int_, int_, int_]),
            "snd_seq_disconnect_from": (int_, [void_p, int_, int_, int_]),
            "snd_seq_event_input": (int_, [void_p, ctypes.POINTER(void_p)]),
            "snd_seq_poll_descriptors_count": (int_, [void_p, ctypes.c_short]),
            "snd_seq_poll_descriptors": (int_, [void_p, void_p, ctypes.c_uint, ctypes.c_short]),
            "snd_seq_client_info_malloc": (int_, [ctypes.POINTER(void_p)]),
            "snd_seq_client_info_free": (None, [void_p]),
            "snd_seq_client_info_set_client": (None, [void_p, int_]),
            "snd_seq_client_info_get_client": (int_, [void_p]),
            "snd_seq_client_info_get_name": (ctypes.c_char_p, [void_p]),
            "snd_seq_query_next_client": (int_, [void_p, void_p]),
            "snd_seq_port_info_malloc": (int_, [ctypes.POINTER(void_p)]),
            "snd_seq_port_info_free": (None, [void_p]),
            "snd_seq_port_info_set_client": (None, [void_p, int_]),
            "snd_seq_port_info_set_port": (None, [void_p, int_]),
            "snd_seq_port_info_get_port": (int_, [void_p]),
            "snd_seq_port_info_get_name": (ctypes.c_char_p, [void_p]),
            "snd_seq_port_info_get_capability": (ctypes.c_uint, [void_p]),
            "snd_seq_query_next_port": (int_, [void_p, void_p]),
            "snd_strerror": (ctypes.c_char_p, [int_]),
        }
        for name, (result, arguments) in signatures.items():
            function = getattr(asound, name)
            function.restype = result
            function.argtypes = arguments

    def _error(self, status: int) -> str:
        message = self._asound.snd_strerror(status)
        return message.decode(errors="replace") if message else str(status)

    def ports(self) -> list[tuple[Hashable, str]]:
        found: list[tuple[Hashable, str]] = []
        client_info, port_info = ctypes.c_void_p(), ctypes.c_void_p()
        asound = self._asound
        with self._lock:
            if self._closed:
                return []
            asound.snd_seq_client_info_malloc(ctypes.byref(client_info))
            asound.snd_seq_port_info_malloc(ctypes.byref(port_info))
            try:
                asound.snd_seq_client_info_set_client(client_info, -1)
                while asound.snd_seq_query_next_client(self._handle, client_info) >= 0:
                    client = asound.snd_seq_client_info_get_client(client_info)
                    client_name = (asound.snd_seq_client_info_get_name(client_info) or b"").decode(errors="replace")
                    if client in (0, self._client) or client_name == self._THROUGH:
                        continue
                    asound.snd_seq_port_info_set_client(port_info, client)
                    asound.snd_seq_port_info_set_port(port_info, -1)
                    while asound.snd_seq_query_next_port(self._handle, port_info) >= 0:
                        caps = asound.snd_seq_port_info_get_capability(port_info)
                        wanted = self._CAP_READ | self._CAP_SUBS_READ
                        if caps & wanted != wanted or caps & self._CAP_NO_EXPORT:
                            continue
                        port = asound.snd_seq_port_info_get_port(port_info)
                        name = (asound.snd_seq_port_info_get_name(port_info) or b"").decode(errors="replace")
                        found.append(((client, port), name or client_name or f"MIDI input {client}:{port}"))
            finally:
                asound.snd_seq_port_info_free(port_info)
                asound.snd_seq_client_info_free(client_info)
        return found

    def connect(self, key: Hashable) -> None:
        assert isinstance(key, tuple)
        with self._lock:
            if self._closed or key in self._connected:
                return
            status = self._asound.snd_seq_connect_from(self._handle, self._port, *key)
            if status < 0:
                raise OSError(f"couldn't connect ALSA port {key[0]}:{key[1]}: {self._error(status)}")
            self._connected.add(key)

    def disconnect(self, key: Hashable) -> None:
        with self._lock:
            if key in self._connected:
                self._connected.discard(key)
                if not self._closed:
                    assert isinstance(key, tuple)
                    self._asound.snd_seq_disconnect_from(self._handle, self._port, *key)

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return
            self._closed = True
        os.write(self._wake_write, b"x")
        self._thread.join(timeout=2.0)
        with self._lock:
            self._asound.snd_seq_close(self._handle)
            os.close(self._wake_read)
            os.close(self._wake_write)

    def _run(self) -> None:
        asound = self._asound
        count = asound.snd_seq_poll_descriptors_count(self._handle, select.POLLIN)
        # struct pollfd: int fd, short events, short revents
        descriptors = (ctypes.c_int32 * (2 * count))()
        count = asound.snd_seq_poll_descriptors(self._handle, descriptors, count, select.POLLIN)
        poller = select.poll()
        for index in range(count):
            poller.register(descriptors[2 * index], select.POLLIN)
        poller.register(self._wake_read, select.POLLIN)
        event = ctypes.c_void_p()
        while not self._closed:
            poller.poll()
            while not self._closed:
                status = asound.snd_seq_event_input(self._handle, ctypes.byref(event))
                if status < 0:
                    # -EAGAIN once read out. -ENOSPC after an overrun. The next read works again then.
                    if status == self._EAGAIN:
                        break
                    continue
                if event.value:
                    self._handle_event(ctypes.string_at(event.value, self._EVENT_SIZE))

    def _handle_event(self, raw: bytes) -> None:
        kind, source = raw[0], (raw[12], raw[13])
        if kind in self._ANNOUNCEMENTS:
            self._changed()
        elif kind in (self._NOTE_ON, self._NOTE_OFF):
            channel, key, velocity = raw[16] & 0x0F, raw[17] & 0x7F, raw[18] & 0x7F
            self._deliver(source, bytes(((0x90 if kind == self._NOTE_ON else 0x80) | channel, key, velocity)))
        elif kind == self._CONTROLLER:
            channel = raw[16] & 0x0F
            param = int.from_bytes(raw[20:24], "little")
            value = int.from_bytes(raw[24:28], "little", signed=True)
            if 0 <= param < 128:
                self._deliver(source, bytes((0xB0 | channel, param, max(0, min(127, value)))))
