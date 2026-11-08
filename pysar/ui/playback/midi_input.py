"""Play notes from MIDI input devices with the page's keyboards.

While the Banks view's keys or the sequence editor's keyboard is shown, its page sets a
target with desktop.setPlayingTarget: a program of one of the archive's banks, or of a
sequence sound's bank. MIDI notes then play that program as Keyboard voices straight from
the host, with no round trip through the page. desktop.midiKeys tells the target's page
which keys MIDI holds. The midiInput setting picks the devices: all, one by name, or none.
MidiInput is the entry point.

The devices come from midi_devices.open_devices(). They open with the first target, or
when the settings list them (desktop.getMidiInputs), and close in close(). A
"pysar-midi" thread does everything else in order: parsing, routing, connecting ports and
rescanning them after hot-plug. Native callbacks only queue their bytes for it.

The sustain pedal (CC 64) holds released keys until it's let go. CC 123 releases a channel's
keys like their note offs, so the pedal still holds them. CC 120 releases them all.
"""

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

# How often to look for new devices where the platform doesn't announce them (winmm)
POLL_SECONDS = 2.0
# How long desktop.getMidiInputs waits for the first scan
FIRST_SCAN_SECONDS = 2.0
# Longest a key stays held. Devices send their releases, unlike the page after losing the mouse.
HELD_SECONDS = 600.0
SUSTAIN = 64
ALL_SOUND_OFF = 120
ALL_NOTES_OFF = 123


class NoteOn(NamedTuple):
    channel: int
    key: int
    velocity: int


class NoteOff(NamedTuple):
    channel: int
    key: int


class Pedal(NamedTuple):
    channel: int
    down: bool


class AllOff(NamedTuple):
    channel: int
    # CC 120 (all sound off), which the pedal doesn't hold, rather than CC 123 (all notes off)
    sound: bool


Message = NoteOn | NoteOff | Pedal | AllOff


class MidiParser:
    """Turn one port's MIDI bytes into the messages MidiInput plays.

    Handles running status, real-time bytes between data bytes and SysEx. A note on with
    velocity 0 is a note off. Everything else is skipped.

    >>> MidiParser().feed(bytes((0x91, 60, 100, 62, 0)))
    [NoteOn(channel=1, key=60, velocity=100), NoteOff(channel=1, key=62)]
    """

    def __init__(self) -> None:
        # The running status, 0 for none and 0xF0 inside SysEx
        self._status = 0
        self._data: list[int] = []

    def feed(self, data: bytes) -> list[Message]:
        messages: list[Message] = []
        for byte in data:
            if byte >= 0xF8:
                continue
            if byte >= 0x80:
                # System common messages cancel running status. Their data bytes get dropped.
                self._status = byte if byte < 0xF0 or byte == 0xF0 else 0
                self._data.clear()
                continue
            status = self._status
            if status == 0 or status == 0xF0:
                continue
            self._data.append(byte)
            kind = status & 0xF0
            if len(self._data) < (1 if kind in (0xC0, 0xD0) else 2):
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
    """What MidiInput needs of playback.keyboard.Keyboard."""

    def press(self, session_id: str, sound_id: int, request: Any, held_seconds: float) -> dict[str, Any]: ...

    def press_bank(self, session_id: str, bank_index: Any, request: Any, held_seconds: float) -> dict[str, Any]: ...

    def release(self, voice: str) -> None: ...


@dataclass(frozen=True)
class Target:
    """A program MIDI notes play, set by a window's page.

    sound_id is None for a bank of the archive at bank. Otherwise bank indexes the sequence
    sound's banks.
    """

    window: Window
    session_id: str
    bank: int
    program: int
    sound_id: int | None = None

    @classmethod
    def parse(cls, window: Window, request: Any) -> "Target | None":
        """Read the page's PlayingTargetRequest. Returns None for anything else."""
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
        return cls(window, request["archiveId"], bank, program) if is_int(bank) else None

    def press(self, keyboard: KeyboardVoices, voice: str, key: int, velocity: int) -> dict[str, Any]:
        note = {"voice": voice, "program": self.program, "key": key, "velocity": velocity}
        if self.sound_id is None:
            return keyboard.press_bank(self.session_id, self.bank, note, HELD_SECONDS)
        return keyboard.press(self.session_id, self.sound_id, {**note, "bank": self.bank}, HELD_SECONDS)


# A note's place: (port key, channel, key)
Slot = tuple[Hashable, int, int]
_STOP = object()


class MidiInput:
    """Route MIDI input to the page's keyboard target."""

    def __init__(self, settings: Settings, keyboard: KeyboardVoices,
                 open_devices: Callable[..., Devices] = midi_devices.open_devices) -> None:
        self._settings = settings
        self._keyboard = keyboard
        self._open_devices = open_devices
        # Guards everything up to _queue. The rest belongs to the pysar-midi thread.
        self._lock = threading.Lock()
        self._windows: list[Window] = []
        self._serials: dict[Window, int] = {}
        # The latest target from before the thread started, as (window, target)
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
        # Released keys the pedal keeps sounding
        self._sustained: dict[Slot, str] = {}
        self._pedals: set[tuple[Hashable, int]] = set()
        self._voices = itertools.count(1)
        self._shown: tuple[Window | None, tuple[int, ...]] = (None, ())
        self._failed = ""
        self._scan_queued = False
        # time.monotonic() of the last scan
        self._scanned_at = 0.0
        settings.changed.connect(self._setting_changed)

    def expose(self, window: Window) -> None:
        """Let a window's page set targets and list the devices as desktop.<name>."""
        with self._lock:
            self._windows.append(window)
        window.closed.connect(self._forget)
        content = window.content
        content.expose("desktop.setPlayingTarget", lambda args: self.set_target(window, *args))
        content.expose("desktop.getMidiInputs", lambda args: self.inputs())

    def set_target(self, window: Window, request: Any = None, serial: Any = None) -> None:
        """Play MIDI notes with request's program, or stop for a None request.

        serial orders a page's calls. They can arrive out of order. A None request from a
        window other than the target's changes nothing.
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
        """Return the page's MidiInputs: whether MIDI works here and the devices' names."""
        self._start()
        self._scanned.wait(FIRST_SCAN_SECONDS)
        with self._lock:
            return {"available": self._available, "devices": list(self._names)}

    def close(self) -> None:
        """Stop listening and close the devices. Call before the interpreter shuts down."""
        with self._lock:
            self._closed = True
            thread = self._thread
        if thread is None:
            return
        self._queue.put(_STOP)
        thread.join(timeout=2.0)
        # The thread may be stuck in a press. The devices still must not call into Python.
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
            # Polls go by the clock. Constant input like active sensing mustn't hold them off.
            polls = self._devices is not None and self._devices.polls
            due = self._scanned_at + POLL_SECONDS - time.monotonic()
            item: Any = ("scan",)
            if not polls or due > 0:
                try:
                    item = self._queue.get(timeout=due if polls else None)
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
                for message in self._parsers.setdefault(key, MidiParser()).feed(data):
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
            # The same key again before its note off, or while the pedal holds it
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
        """Tell the target's page which keys MIDI holds, and the previous page that none are."""
        window = self._target.window if self._target is not None else None
        keys = tuple(sorted({slot[2] for slot in (*self._held, *self._sustained)})) if window is not None else ()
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
