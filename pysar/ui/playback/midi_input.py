import itertools
import logging
import queue
import threading
import time
from collections.abc import Callable, Hashable
from dataclasses import dataclass
from typing import Any, NamedTuple, Protocol

from gui_lib import Window

from pysar.ui.app.settings import Settings
from pysar.ui.common import is_int
from pysar.ui.playback import midi_devices, scheduling
from pysar.ui.playback.midi_devices import Devices

logger = logging.getLogger(__name__)

# Poll every two seconds when device announcements are unavailable, as on winmm.
POLL_SECONDS = 2.0

# Seconds to wait for the initial device scan.
FIRST_SCAN_SECONDS = 2.0

# Release a note after ten minutes if its device never sends a note-off.
HELD_SECONDS = 600.0
SUSTAIN = 64
ALL_SOUND_OFF = 120
ALL_NOTES_OFF = 123


class NoteOn(NamedTuple):
    """A key pressed on a MIDI channel."""

    channel: int
    key: int
    velocity: int


class NoteOff(NamedTuple):
    """A key let go on a MIDI channel, or a note on with velocity 0."""

    channel: int
    key: int


class Pedal(NamedTuple):
    """The sustain pedal (CC 64) pressed or let go on a MIDI channel."""

    channel: int
    down: bool


class AllOff(NamedTuple):
    """A request to release every key on a MIDI channel (CC 120 or CC 123)."""

    channel: int

    # True for CC 120 (all sound off), False for CC 123 (all notes off).
    # The pedal doesn't hold the keys that CC 120 releases.
    sound: bool


Message = NoteOn | NoteOff | Pedal | AllOff


class MidiParser:
    """Parse one port's note, sustain-pedal and all-off MIDI messages.

    Preserve running status across messages. Skip real-time bytes and SysEx
    data. A note on with velocity 0 is a note off. Other messages are ignored.

    >>> MidiParser().feed(bytes((0x91, 60, 100, 62, 0)))
    [NoteOn(channel=1, key=60, velocity=100), NoteOff(channel=1, key=62)]
    """

    def __init__(self) -> None:
        # The running status byte: 0 for none and 0xF0 while inside SysEx.
        self._status = 0
        self._data: list[int] = []

    def feed(self, data: bytes) -> list[Message]:
        """Parse more bytes from the port and return the messages they complete.

        A message split across calls comes out with the call that completes it.
        """
        messages: list[Message] = []
        for byte in data:
            if byte >= 0xF8:
                continue

            if byte >= 0x80:
                # System common messages cancel running status. Drop their data.
                self._status = byte if byte <= 0xF0 else 0
                self._data.clear()
                continue

            status = self._status
            if status == 0 or status == 0xF0:
                continue

            self._data.append(byte)
            kind = status & 0xF0
            needed = 1 if kind in (0xC0, 0xD0) else 2
            if len(self._data) < needed:
                continue

            message = _message(kind, status & 0x0F, self._data)
            self._data.clear()
            if message is not None:
                messages.append(message)
        return messages


def _message(kind: int, channel: int, data: list[int]) -> Message | None:
    if kind == 0x90 and data[1]:
        return NoteOn(channel, data[0], data[1])

    if kind in (0x80, 0x90):
        return NoteOff(channel, data[0])

    if kind == 0xB0 and data[0] == SUSTAIN:
        return Pedal(channel, data[1] >= 64)

    if kind == 0xB0 and data[0] in (ALL_SOUND_OFF, ALL_NOTES_OFF):
        return AllOff(channel, data[0] == ALL_SOUND_OFF)

    return None


class KeyboardVoices(Protocol):
    """The note playback operations used to route MIDI input to instruments."""

    def press(self, session_id: str, sound_id: int, request: Any, held_seconds: float) -> dict[str, Any]: ...

    def press_bank(self, session_id: str, bank_index: Any, request: Any, held_seconds: float) -> dict[str, Any]: ...

    def release(self, voice: str) -> None: ...


@dataclass(frozen=True)
class Target:
    """The instrument selected by a window for incoming MIDI notes.

    With sound_id set, bank identifies a slot in that sequence sound's banks.
    With sound_id set to None, bank identifies a bank directly in the archive.
    """

    window: Window
    session_id: str
    bank: int
    program: int
    sound_id: int | None = None

    @classmethod
    def parse(cls, window: Window, request: Any) -> "Target | None":
        """Return the instrument in a page request, or None if malformed.

        request contains archiveId and program. Use bankIndex for an archive
        bank, or soundId and bank for a slot in a sequence sound's banks.
        """
        if not isinstance(request, dict) or not isinstance(request.get("archiveId"), str):
            return None

        program = request.get("program")
        if not is_int(program):
            return None

        if "soundId" in request:
            sound_id, bank = request.get("soundId"), request.get("bank")
            if not (is_int(sound_id) and is_int(bank)):
                return None

            return cls(window, request["archiveId"], bank, program, sound_id)

        bank = request.get("bankIndex")
        if not is_int(bank):
            return None

        return cls(window, request["archiveId"], bank, program)

    def press(self, keyboard: KeyboardVoices, voice: str, key: int, velocity: int) -> dict[str, Any]:
        note = {"voice": voice, "program": self.program, "key": key, "velocity": velocity}
        if self.sound_id is None:
            return keyboard.press_bank(self.session_id, self.bank, note, HELD_SECONDS)

        note["bank"] = self.bank
        return keyboard.press(self.session_id, self.sound_id, note, HELD_SECONDS)


# Identifies a sounding note as (port key, MIDI channel, MIDI key).
Slot = tuple[Hashable, int, int]
_STOP = object()


class MidiInput:
    """Route connected MIDI devices to the instrument selected in the UI.

    A worker thread owns MIDI parsing, held notes and sustain-pedal state.
    Device callbacks enqueue bytes for that thread. Changing the target releases
    existing notes before subsequent input uses the newly selected instrument.
    """

    def __init__(
        self,
        settings: Settings,
        keyboard: KeyboardVoices,
        open_devices: Callable[..., Devices] = midi_devices.open_devices,
    ) -> None:
        self._settings = settings
        self._keyboard = keyboard
        self._open_devices = open_devices

        # Protect window targets and device-list state with this lock. MIDI
        # parsing and note state belong to the worker thread.
        self._lock = threading.Lock()
        self._windows: list[Window] = []
        self._serials: dict[Window, int] = {}

        # The latest (window, target) set before the MIDI thread started.
        self._early: tuple[Window, Target | None] | None = None
        self._names: list[str] = []
        self._available = False
        self._thread: threading.Thread | None = None
        self._closed = False
        self._scanned = threading.Event()
        self._queue: queue.SimpleQueue[Any] = queue.SimpleQueue()
        self._devices: Devices | None = None
        self._ports: dict[Hashable, str] = {}
        self._connected: set[Hashable] = set()
        self._parsers: dict[Hashable, MidiParser] = {}
        self._target: Target | None = None
        self._held: dict[Slot, str] = {}

        self._sustained: dict[Slot, str] = {}
        self._pedals: set[tuple[Hashable, int]] = set()
        self._voices = itertools.count(1)
        self._shown: tuple[Window | None, tuple[int, ...]] = (None, ())
        self._failed = ""
        self._scan_queued = False
        self._scanned_at = 0.0  # time.monotonic() of the last scan

        settings.changed.connect(self._setting_changed)

    def expose(self, window: Window) -> None:
        """Let a window's page set targets and list the devices.

        The calls are desktop.setPlayingTarget and desktop.getMidiInputs.
        """
        with self._lock:
            self._windows.append(window)
        window.closed.connect(self._forget)
        content = window.content
        content.expose("desktop.setPlayingTarget", lambda args: self.set_target(window, *args))
        content.expose("desktop.getMidiInputs", lambda args: self.inputs())

    def set_target(self, window: Window, request: Any = None, serial: Any = None) -> None:
        """Route MIDI notes to the instrument described by request.

        serial orders a page's calls because they can arrive out of order.
        A None or malformed request clears this window's target. A request
        that clears another window's target is ignored.
        """
        target = Target.parse(window, request)
        with self._lock:
            if self._closed:
                return

            if is_int(serial):
                if serial <= self._serials.get(window, -1):
                    return

                self._serials[window] = serial
            if self._thread is None:
                if target is not None or (self._early is not None and self._early[0] is window):
                    self._early = (window, target)
                start = target is not None and self._settings.get("midiInput") != "off"
            else:
                self._queue.put(("target", window, target))
                start = False
        if start:
            self._start()

    def inputs(self) -> dict[str, Any]:
        """Return MIDI availability and the names of discovered input devices.

        Start the input worker if needed and wait up to FIRST_SCAN_SECONDS for
        its initial scan.

        For example: {"available": True, "devices": ["Keystation 49"]}.
        """
        self._start()
        self._scanned.wait(FIRST_SCAN_SECONDS)
        with self._lock:
            return {"available": self._available, "devices": list(self._names)}

    def close(self) -> None:
        """Stop listening and close the devices.

        Call it before the interpreter shuts down.
        """
        with self._lock:
            self._closed = True
            thread = self._thread
        if thread is None:
            return

        self._queue.put(_STOP)
        thread.join(timeout=2.0)

        # Stop native callbacks even if a note press blocks the MIDI thread.
        devices = self._devices
        if devices is not None:
            devices.close()

    def _start(self) -> None:
        with self._lock:
            if self._thread is not None or self._closed:
                return

            if self._early is not None:
                self._queue.put(("target", *self._early))
                self._early = None
            self._thread = threading.Thread(target=self._run, name="pysar-midi", daemon=True)
            self._thread.start()

    def _forget(self, window: Window) -> None:
        with self._lock:
            if window in self._windows:
                self._windows.remove(window)
            self._serials.pop(window, None)
            if self._early is not None and self._early[0] is window:
                self._early = None
            if self._thread is not None:
                self._queue.put(("closed", window))

    def _setting_changed(self, key: str, value: Any) -> None:
        if key != "midiInput":
            return

        with self._lock:
            started = self._thread is not None
            wanted = self._early is not None and self._early[1] is not None and value != "off"
        if started:
            self._queue.put(("scan",))
        elif wanted:
            self._start()

    def _deliver(self, key: Hashable, data: bytes) -> None:
        self._queue.put(("data", key, data))

    def _changed(self) -> None:
        # Hot-plug notifications come in bursts. One scan covers them.
        if not self._scan_queued:
            self._scan_queued = True
            self._queue.put(("scan",))

    def _run(self) -> None:
        try:
            self._devices = self._open_devices(self._deliver, self._changed)
        except OSError as error:
            logger.info("MIDI input isn't available: %s", error)
        except Exception:
            logger.exception("MIDI input failed to start")
        with self._lock:
            self._available = self._devices is not None
        self._scan()
        self._scanned.set()
        while True:
            # Poll by elapsed time so continuous MIDI input cannot delay scans.
            polls = self._devices is not None and self._devices.polls
            due = self._scanned_at + POLL_SECONDS - time.monotonic()
            item: Any = ("scan",)
            if not polls or due > 0:
                try:
                    timeout = due if polls else None
                    item = self._queue.get(timeout=timeout)
                except queue.Empty:
                    pass
            if item is _STOP:
                break

            try:
                self._handle(item)
            except Exception:
                logger.exception("MIDI input failed")
        self._release(lambda slot: True)
        if self._devices is not None:
            self._devices.close()

    def _handle(self, item: tuple[Any, ...]) -> None:
        kind = item[0]
        if kind == "data":
            key, data = item[1], item[2]
            if key in self._connected:
                parser = self._parsers.setdefault(key, MidiParser())
                for message in parser.feed(data):
                    self._play(key, message)
        elif kind == "target":
            self._retarget(item[1], item[2])
        elif kind == "closed":
            if self._target is not None and self._target.window is item[1]:
                self._retarget(item[1], None)
        elif kind == "scan":
            self._scan_queued = False
            self._scan()

    def _retarget(self, window: Window, target: Target | None) -> None:
        current = self._target
        if target is None and (current is None or current.window is not window):
            return

        if target == current:
            return

        self._release(lambda slot: True)
        self._target = target
        self._show()

    def _play(self, port: Hashable, message: Message) -> None:
        if isinstance(message, NoteOn):
            target = self._target
            if target is None:
                return

            slot = (port, message.channel, message.key)

            # Retriggering a held or sustained key releases its previous voice.
            for notes in (self._held, self._sustained):
                voice = notes.pop(slot, None)
                if voice is not None:
                    self._keyboard.release(voice)
            voice = f"midi-{next(self._voices)}"
            self._held[slot] = voice
            with scheduling.calling():
                result = target.press(self._keyboard, voice, message.key, message.velocity)
            self._report(result)
        elif isinstance(message, NoteOff):
            slot = (port, message.channel, message.key)
            voice = self._held.pop(slot, None)
            if voice is None:
                return

            if (port, message.channel) in self._pedals:
                self._sustained[slot] = voice
            else:
                self._keyboard.release(voice)
        elif isinstance(message, Pedal):
            if message.down:
                self._pedals.add((port, message.channel))
                return

            self._pedals.discard((port, message.channel))
            for slot in [slot for slot in self._sustained if slot[:2] == (port, message.channel)]:
                self._keyboard.release(self._sustained.pop(slot))
        elif message.sound or (port, message.channel) not in self._pedals:
            self._release(lambda slot: slot[:2] == (port, message.channel))
        else:
            for slot in [slot for slot in self._held if slot[:2] == (port, message.channel)]:
                self._sustained[slot] = self._held.pop(slot)
        self._show()

    def _release(self, matches: Callable[[Slot], bool]) -> None:
        for notes in (self._held, self._sustained):
            for slot in [slot for slot in notes if matches(slot)]:
                self._keyboard.release(notes.pop(slot))

    def _report(self, result: Any) -> None:
        error = result.get("error") if isinstance(result, dict) else None
        if error and error != self._failed:
            logger.warning("a MIDI note didn't play: %s", error)
        self._failed = error or ""

    def _show(self) -> None:
        """Notify the target window of the keys held by MIDI input.

        Clear the previous window's key display if the target window changes.
        """
        window = self._target.window if self._target is not None else None
        keys: tuple[int, ...] = ()
        if window is not None:
            held_keys = {slot[2] for slot in (*self._held, *self._sustained)}
            keys = tuple(sorted(held_keys))

        shown_window, shown_keys = self._shown
        if (window, keys) == self._shown:
            return

        if shown_window is not None and shown_window is not window and shown_keys:
            shown_window.content.emit("desktop.midiKeys", {"keys": []})
        if window is not None:
            window.content.emit("desktop.midiKeys", {"keys": list(keys)})
        self._shown = (window, keys)

    def _scan(self) -> None:
        """Connect the ports the setting picks and disconnect the rest."""
        self._scanned_at = time.monotonic()
        devices = self._devices
        try:
            ports = devices.ports() if devices is not None else []
        except OSError as error:
            logger.warning("couldn't list MIDI inputs: %s", error)
            ports = []
        names = midi_devices.unique_names([name for _, name in ports])
        self._ports = {key: name for (key, _), name in zip(ports, names, strict=True)}
        choice = self._settings.get("midiInput")
        if choice == "all":
            wanted = set(self._ports)
        elif isinstance(choice, dict):
            wanted = {key for key, name in self._ports.items() if name == choice.get("device")}
        else:
            wanted = set()
        for key in self._connected - wanted:
            if devices is not None:
                devices.disconnect(key)
            self._connected.discard(key)
            self._parsers.pop(key, None)
            self._pedals = {pedal for pedal in self._pedals if pedal[0] != key}
            self._release(lambda slot, gone=key: slot[0] == gone)
        for key in wanted - self._connected:
            assert devices is not None
            try:
                devices.connect(key)
            except OSError as error:
                logger.warning("couldn't open MIDI input %r: %s", self._ports[key], error)
                continue

            self._connected.add(key)
        self._show()
        with self._lock:
            if names == self._names:
                return

            self._names = names
            windows = list(self._windows)
            payload = {"available": self._available, "devices": list(names)}
        for window in windows:
            window.content.emit("desktop.midiInputs", payload)
