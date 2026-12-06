import logging
import math
import threading
import time
from collections import OrderedDict, deque
from collections.abc import Callable
from typing import Any

from gui_lib import Window
from pysar_core import PysarCoreError, SequenceSound, Variation
from pysar_core.codec.resampling import StreamResampler
from pysar_core.errors import NotFoundError
from pysar_core.playback.notes import note_renderer
from pysar_core.rendering import CHANNELS, SequenceRenderer
from pysar_core.rendering.engine import to_pcm16
from pysar_core.sequence.events import NoteOn

from pysar.ui.common import UserError, expose_rpcs, is_int, rpc
from pysar.ui.playback.preview_drafts import audition_sound, start_of
from pysar.ui.playback.previews import Previews
from pysar.ui.sequences.sequences import fingerprint
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.wording.errors import failed

logger = logging.getLogger(__name__)

# Render lead and feed interval. The lead is two callbacks at 48 kHz, and at
# least two of the device's callbacks at other rates.
LEAD_SECONDS = 0.045
FEED_SECONDS = 0.004

# Pressing one more note stops the oldest.
MAX_NOTES = 16

# Releases a key whose release never came, like when the window lost the mouse.
# Ten minutes leave room to hold a key through a long wave, like a voice clip.
MAX_HELD_SECONDS = 600.0

# A longer release gets faded out at this point.
MAX_RELEASE_SECONDS = 3.0

# Fade for stopped notes, to avoid a click.
FADE_SECONDS = 0.015

# Search initial programs across 16 bars of 4/4 at 48 ticks per beat.
FIRST_NOTES_TICKS = 48 * 4 * 16

# Releases remembered for presses that arrive after them.
MAX_EARLY_RELEASES = 64

# Cache initial programs by platform, sequence fingerprint and start label.
MAX_FIRST_PROGRAMS = 32
_FIRST: OrderedDict[tuple[Any, str, str | None], list[dict[str, int]]] = OrderedDict()
_FIRST_LOCK = threading.Lock()


class _Note:
    """A held key, or a note fading out after release.

    Only one thread renders it at a time: the press, then the keyboard thread.
    The engine refuses calls during a render. That's why release() only sets a
    flag and the next render() calls renderer.stop().
    """

    def __init__(self, voice: str, renderer: SequenceRenderer, rate: int, held_seconds: float) -> None:
        self.voice = voice
        self.rate = rate
        self.pressed = time.monotonic()

        self.held_seconds = held_seconds
        self.released: float | None = None
        self._renderer = renderer
        system = renderer.system
        self._frame_samples = system.frame_samples
        self._step = system.output_rate / rate

        self._resampler: StreamResampler | None = None
        if round(system.output_rate) != rate:
            self._resampler = StreamResampler(system.output_rate, rate, CHANNELS)

    def release(self) -> None:
        if self.released is None:
            self.released = time.monotonic()

    def render(self, frames: int) -> tuple[bytes, bool]:
        """Render approximately the requested number of device audio frames.

        Returns:
            Interleaved stereo PCM16 bytes and whether the voice has finished.
        """
        renderer = self._renderer
        if self.released is not None and not renderer.stopped:
            # Same as the game: fades out with the release envelope.
            renderer.stop()

        # The engine renders in sound-system frames of frame_samples each.
        count = max(1, math.ceil(frames * self._step / self._frame_samples))
        rendered = renderer.render(count)
        samples = to_pcm16(rendered).tobytes()
        over = renderer.finished
        if self._resampler is not None:
            samples = self._resampler.process(samples)
            if over:
                samples += self._resampler.flush()

        return samples, over


class Keyboard:
    """Play keyboard notes through the shared audio output.

    Each press owns a renderer until its release tail ends. A background
    thread keeps those voices supplied with audio while page and MIDI calls
    add or release notes.
    """

    def __init__(self, sessions: Sessions, previews: Previews) -> None:
        self._sessions = sessions
        self._previews = previews
        self._output = previews.output

        # Guard note state. The rendering thread waits on _wake between notes.
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._notes: OrderedDict[str, _Note] = OrderedDict()

        # Ignore presses whose release or stop arrived first.
        self._released: OrderedDict[str, None] = OrderedDict()

        # stop_all() count and recent (count, voice prefix) pairs. A None prefix
        # means all voices. Presses still in flight check these.
        self._stops = 0
        self._stopped: deque[tuple[int, str | None]] = deque(maxlen=MAX_EARLY_RELEASES)
        self._thread: threading.Thread | None = None

    def expose(self, window: Window) -> None:
        """Expose the keyboard calls to the window's page as desktop.<name>."""
        expose_rpcs(self, window)

    @rpc("desktop.sequenceKeyboard")
    def banks(self, session_id: str, sound_id: int, request: Any = None) -> dict[str, Any]:
        """Return the banks and initial programs available to the keyboard.

        request.focusLabel selects the sequence entry point. The result's
        soundId may identify another sound that starts there and supplies its
        banks. Use that soundId for note requests. The banks and tracks lists
        give bank slots and program numbers, with bank and defaultProgram
        selecting the initial instrument. Return an error field on failure.
        """
        label = request.get("focusLabel") if isinstance(request, dict) else None
        try:
            session = self._sessions.get(session_id)
            with session.lock:
                played_id = self._played_by(session, sound_id, label)
                sound = session.sound(played_id)
                banks = [
                    {
                        "index": index,
                        "name": bank.name or f"BANK_{index}",
                        "programs": [program.number for program in bank.programs],
                    }
                    for index, bank in enumerate(sound.banks)
                    if bank is not None
                ]
                if not banks:
                    return {"error": f"{sound.name} has no bank to play notes with."}

                tracks = _first_programs(sound, label)
                item_ids = {id(bank.item): index for index, bank in enumerate(session.archive.banks)}
                bank_ids = {}
                for index, bank in enumerate(sound.banks):
                    if bank is not None:
                        bank_ids[index] = item_ids.get(id(bank.item), -1)
        except (PysarCoreError, SessionError, ValueError) as error:
            return failed(error)

        playable: set[tuple[int, int]] = set()
        for bank in banks:
            for number in bank["programs"]:
                playable.add((bank["index"], number))

        bank = banks[0]
        program = (bank["programs"] or [0])[0]
        banks_by_index = {bank["index"]: bank for bank in banks}
        for track in tracks:
            chosen = (track["bank"], track["program"])
            if chosen in playable:
                bank = banks_by_index[track["bank"]]
                program = track["program"]
                break

        return {
            "soundId": played_id,
            "banks": banks,
            "bank": bank["index"],
            "defaultProgram": program,
            "tracks": tracks,
            "programs": bank["programs"],
            "bankId": bank_ids[bank["index"]],
            "bankName": bank["name"],
        }

    @rpc("desktop.pressKeyboardNote")
    def press(self, session_id: str, sound_id: int, request: Any, held_seconds: float | None = None) -> dict[str, Any]:
        """Play a note with one of a sequence sound's banks until release().

        The note is held at most held_seconds, or MAX_HELD_SECONDS without it.

        request holds a unique voice ID for this press plus bank, program, key
        and velocity. The bank field indexes the sequence sound's banks.
        """
        bank_index = request.get("bank") if isinstance(request, dict) else None
        if not is_int(bank_index):
            return {"error": "That isn't a note to play."}

        def bank_of(session: Session) -> Any:
            sound = session.sound(sound_id)
            if not isinstance(sound, SequenceSound):
                return f"{sound.name} isn't a sequence."

            banks = sound.banks
            bank = banks[bank_index] if 0 <= bank_index < len(banks) else None
            if bank is None:
                return f"{sound.name} has no bank {bank_index}."

            return bank.item

        return self._press(session_id, request, bank_of, held_seconds)

    @rpc("desktop.pressBankNote")
    def press_bank(
        self, session_id: str, bank_index: Any, request: Any, held_seconds: float | None = None
    ) -> dict[str, Any]:
        """Play a note directly from an archive bank until its key is released.

        request contains a unique voice ID plus program, key and velocity.
        The note is held for at most held_seconds, or MAX_HELD_SECONDS when
        that argument is None.
        """
        return self._press(session_id, request, lambda session: _archive_bank(session, bank_index), held_seconds)

    def _press(
        self, session_id: str, request: Any, bank_of: Callable[[Session], Any], held_seconds: float | None
    ) -> dict[str, Any]:
        """Play a note using the bank returned by bank_of(session).

        bank_of runs with the session's lock held. A string result is an error
        message to return instead of playing.
        """
        if not isinstance(request, dict) or not isinstance(request.get("voice"), str):
            return {"error": "That isn't a note to play."}

        voice = request["voice"]
        program, key, velocity = (request.get(name) for name in ("program", "key", "velocity"))
        if not (is_int(program) and is_int(key) and 0 <= key < 128 and is_int(velocity) and 1 <= velocity <= 127):
            return {"error": "That isn't a note to play."}

        with self._lock:
            stops = self._stops
        try:
            session = self._sessions.get(session_id)
            with session.lock:
                bank = bank_of(session)
                if isinstance(bank, str):
                    return {"error": bank}

                try:
                    renderer = note_renderer(session.archive.model, bank, program=program, key=key, velocity=velocity)
                except NotFoundError:
                    # Drum kits commonly leave keys without an instrument.
                    return {"silent": True}

                # Load everything now so rendering doesn't need the archive.
                renderer.load()
            rate = self._previews.open_output()
            held = MAX_HELD_SECONDS if held_seconds is None else held_seconds
            note = _Note(voice, renderer, rate, held)
            lead_frames = round(self._lead() * rate)
            first, over = note.render(lead_frames)
        except (PysarCoreError, SessionError, ValueError) as error:
            return failed(error)
        except Exception as error:
            logger.exception("A note of the keyboard failed to play")
            return failed(error)

        with self._lock:
            if voice in self._released:
                # Released or stopped before it sounded.
                del self._released[voice]
                return {"silent": True}

            if any(number > stops and _starts(voice, start) for number, start in self._stopped):
                # A stop_all() matched it while it was in flight.
                return {"silent": True}

            self._silence(voice)
            if not self._output.add_voice(voice, first, rate):
                # The output closed meanwhile after being idle.
                return {"error": "The speakers weren't ready. Press the key again."}

            if over:
                self._output.feed_voice(voice, b"", last=True)
                return {"playing": True}

            self._notes[voice] = note
            while len(self._notes) > MAX_NOTES:
                self._silence(next(iter(self._notes)))
            self._start()
            self._wake.notify()
        return {"playing": True}

    @rpc("desktop.releaseKeyboardNote")
    def release(self, voice: str) -> None:
        """Release a note's key. It fades out with its release envelope."""
        with self._lock:
            note = self._notes.get(voice)
            if note is None:
                self._remember(voice)
                return

            note.release()

    @rpc("desktop.releaseKeyboardNotes")
    def release_all(self) -> None:
        """Release every key."""
        with self._lock:
            for note in self._notes.values():
                note.release()

    @rpc("desktop.stopKeyboardNote")
    def stop(self, voice: str) -> None:
        """Stop a note now, held or releasing, with a short fade."""
        with self._lock:
            if voice in self._notes:
                self._silence(voice)
            else:
                self._remember(voice)

    @rpc("desktop.stopKeyboardNotes")
    def stop_all(self, start: Any = None) -> None:
        """Stop all notes or those whose voice IDs begin with start.

        Stop matching presses still in flight as well. None or an empty start
        matches every voice.
        """
        start = start if isinstance(start, str) and start else None
        with self._lock:
            self._stops += 1
            self._stopped.append((self._stops, start))
            for voice in [voice for voice in self._notes if _starts(voice, start)]:
                self._silence(voice)

    def _played_by(self, session: Session, sound_id: int, label: Any) -> int:
        """Return the sound ID supplying banks for a sequence label.

        Prefer a sound named for label that starts there in the same sequence
        file. Return sound_id if no such sound exists or label is absent. Hold
        the session's lock.
        """
        sound = session.sound(sound_id)
        if not isinstance(sound, SequenceSound):
            raise UserError(f"{sound.name} isn't a sequence.")

        name = label.rpartition("::")[2] if isinstance(label, str) else None
        if name:
            return audition_sound(session, sound_id, name)

        return sound_id

    def _lead(self) -> float:
        """Return the render lead in seconds.

        The lead is at least two of the device's callbacks.
        """
        return max(LEAD_SECONDS, 2 * self._output.callback_seconds)

    def _silence(self, voice: str) -> None:
        """Stop a note with a short fade. Hold the lock."""
        note = self._notes.pop(voice, None)
        if note is not None:
            frames = round(FADE_SECONDS * note.rate)
            self._output.fade_voice(voice, frames)

    def _remember(self, voice: str) -> None:
        """Remember a voice released before its press arrived. Hold the lock."""
        self._released[voice] = None
        while len(self._released) > MAX_EARLY_RELEASES:
            self._released.popitem(last=False)

    def _start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(target=self._feed, name="pysar-keyboard", daemon=True)
            self._thread.start()

    def _feed(self) -> None:
        while True:
            with self._lock:
                while not self._notes:
                    self._wake.wait()
                notes = list(self._notes.values())
            for note in notes:
                try:
                    self._top_up(note)
                except Exception:
                    logger.exception("A note of the keyboard failed to play")
                    with self._lock:
                        if self._notes.get(note.voice) is note:
                            self._silence(note.voice)
            time.sleep(FEED_SECONDS)

    def _top_up(self, note: _Note) -> None:
        """Keep a note's render lead ahead of frames submitted to the device."""
        now = time.monotonic()
        if note.released is None and now - note.pressed > note.held_seconds:
            note.release()
        elif note.released is not None and now - note.released > MAX_RELEASE_SECONDS:
            with self._lock:
                if self._notes.get(note.voice) is note:
                    self._silence(note.voice)
            return

        queued = self._output.voice_queued(note.voice)
        lead = round(self._lead() * note.rate)
        over = False
        if queued is not None and queued < lead:
            samples, over = note.render(lead - queued)
            if not self._output.feed_voice(note.voice, samples, last=over):
                queued = None
        if queued is None or over:
            # Finished, or the output closed. Output drops the voice itself.
            with self._lock:
                if self._notes.get(note.voice) is note:
                    del self._notes[note.voice]


def _archive_bank(session: Session, bank_index: Any) -> Any:
    """Return an archive bank, or an error message for an invalid bank_index.

    Call with the session's lock held.
    """
    banks = session.archive.model.banks
    if not is_int(bank_index) or not 0 <= bank_index < len(banks):
        return f"{session.title} has no bank {bank_index!r}."

    return banks[bank_index]


def _first_programs(sound: SequenceSound, label: Any) -> list[dict[str, int]]:
    """Return the bank and program of each track's first note.

    Each result has track, bank and program fields. Search from label, or from
    the sound's start when label is absent or unknown. Tracks with no notes in
    the search window are omitted. Return an empty list if simulation fails.

    Simulate up to FIRST_NOTES_TICKS without rendering audio. This can take
    a few tenths of a second, so repeated requests share cached results.
    Hold the session's lock.
    """
    name = label.rpartition("::")[2] if isinstance(label, str) else None
    try:
        start = None
        if name and name != start_of(sound) and name in sound.labels:
            start = name

        key = (sound.archive.platform, fingerprint(sound), start)
        with _FIRST_LOCK:
            known = _FIRST.get(key)
            if known is not None:
                _FIRST.move_to_end(key)
                return [dict(track) for track in known]

        way = Variation(start=start) if start is not None else Variation()
        events = sound.performance(variation=way, max_ticks=FIRST_NOTES_TICKS).events
    except PysarCoreError:
        return []

    first: dict[int, dict[str, int]] = {}
    for event in events:
        if isinstance(event, NoteOn) and event.track not in first:
            first[event.track] = {"track": event.track, "bank": event.bank, "program": event.program}
    found = [first[track] for track in sorted(first)]
    with _FIRST_LOCK:
        _FIRST[key] = found
        while len(_FIRST) > MAX_FIRST_PROGRAMS:
            _FIRST.popitem(last=False)
    return [dict(track) for track in found]


def _starts(voice: str, start: str | None) -> bool:
    return start is None or voice.startswith(start)
