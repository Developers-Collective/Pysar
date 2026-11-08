"""Live notes for the page's keyboards, played as voices on Previews' Output.

Three keyboards use this: the sequence editor's (web/src/sequences/SequenceKeyboard.tsx),
the score's note auditions (web/src/sequences/score/useAudition.ts) and the Banks view's
keys (web/src/views/BankKeys.tsx). The first two play with a sequence sound's banks,
the Banks view with one of the archive's banks by index. Keyboard.expose() is the entry
point.

pysar_core holds a note until its key is released and then fades it out with its
release envelope. Each note is an Output voice mixed over whatever plays. A
"pysar-keyboard" thread renders every note LEAD_SECONDS ahead of what's heard. That
lead is also the worst-case delay between a key release and hearing it.

Notes render with the renderer's own render() in small steps rather than through a
Playback. Playback renders a sequence one step at a time, and a step of a long-held note
is pysar_core's STEP_SECONDS (10 s), rendered all at once. A released looping note would
keep sounding for up to that long.

The page names each press with a voice id and releases or stops it by that id. Stops
use a short fade to avoid a click. Regardless of the page, a key is released after
MAX_HELD_SECONDS and a release is cut after MAX_RELEASE_SECONDS. MIDI input always sends
its releases, so it holds keys longer (midi_input.HELD_SECONDS).
"""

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

from pysar.ui.common import UserError, is_int
from pysar.ui.playback.preview_drafts import audition_sound, start_of
from pysar.ui.playback.previews import Previews
from pysar.ui.sequences.sequences import fingerprint
from pysar.ui.archives.sessions import Session, SessionError, Sessions

logger = logging.getLogger(__name__)

# Render lead and feed interval. The lead is two callbacks at 48 kHz, and at least two
# of the device's callbacks at other rates (_lead()).
LEAD_SECONDS = 0.045
FEED_SECONDS = 0.004
# Pressing one more note stops the oldest.
MAX_NOTES = 16
# Releases a key whose release never came, like when the window lost the mouse.
MAX_HELD_SECONDS = 8.0
# A longer release gets faded out at this point.
MAX_RELEASE_SECONDS = 3.0
# Fade for stopped notes, to avoid a click.
FADE_SECONDS = 0.015
# How far _first_programs() plays silently: 16 bars of 4/4 at pysar_core's 48 ticks per beat.
FIRST_NOTES_TICKS = 48 * 4 * 16
# Releases remembered for presses that arrive after them.
MAX_EARLY_RELEASES = 64
# _first_programs() cache, keyed by (platform, sequences.fingerprint(), label).
MAX_FIRST_PROGRAMS = 32
_FIRST: OrderedDict[tuple[Any, str, str | None], list[dict[str, int]]] = OrderedDict()
_FIRST_LOCK = threading.Lock()


class _Note:
    """A held key, or a note fading out after release.

    Only one thread renders it at a time: the press, then the keyboard thread. The engine
    refuses calls during a render. That's why release() only sets a flag and the next
    render() calls renderer.stop().
    """

    def __init__(self, voice: str, renderer: SequenceRenderer, rate: int, held_seconds: float) -> None:
        self.voice = voice
        self.rate = rate
        self.pressed = time.monotonic()
        # Released after this long held
        self.held_seconds = held_seconds
        # None while held.
        self.released: float | None = None
        self._renderer = renderer
        system = renderer.system
        self._frame_samples = system.frame_samples
        self._step = system.output_rate / rate
        # Resample to the device's rate, like preview_rendering.Converter does for sounds.
        self._resampler = None if round(system.output_rate) == rate else StreamResampler(system.output_rate, rate, CHANNELS)

    def release(self) -> None:
        if self.released is None:
            self.released = time.monotonic()

    def render(self, frames: int) -> tuple[bytes, bool]:
        """Render about frames more at the device's rate. Returns (samples, finished)."""
        renderer = self._renderer
        if self.released is not None and not renderer.stopped:
            # Same as the game: fades out with the release envelope.
            renderer.stop()
        # The engine renders in sound-system frames of frame_samples each.
        count = max(1, math.ceil(frames * self._step / self._frame_samples))
        samples = to_pcm16(renderer.render(count)).tobytes()
        over = renderer.finished
        if self._resampler is not None:
            samples = self._resampler.process(samples) + (self._resampler.flush() if over else b"")
        return samples, over


class Keyboard:
    """Plays the page's keyboard notes on Previews' Output."""

    def __init__(self, sessions: Sessions, previews: Previews) -> None:
        self._sessions = sessions
        self._previews = previews
        self._output = previews.output
        # Guards the note state below. The thread waits on _wake while there are no notes.
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._notes: OrderedDict[str, _Note] = OrderedDict()
        # Voices released or stopped before their press arrived. That press then plays nothing.
        self._released: OrderedDict[str, None] = OrderedDict()
        # stop_all() count and recent (count, voice prefix) pairs. A None prefix means all
        # voices. Presses still in flight check these.
        self._stops = 0
        self._stopped: deque[tuple[int, str | None]] = deque(maxlen=MAX_EARLY_RELEASES)
        self._thread: threading.Thread | None = None

    def expose(self, window: Window) -> None:
        """Expose the keyboard calls to the window's page as desktop.<name>."""
        content = window.content
        content.expose("desktop.sequenceKeyboard", lambda args: self.banks(*args))
        content.expose("desktop.pressKeyboardNote", lambda args: self.press(*args))
        content.expose("desktop.pressBankNote", lambda args: self.press_bank(*args))
        content.expose("desktop.releaseKeyboardNote", lambda args: self.release(*args))
        content.expose("desktop.releaseKeyboardNotes", lambda args: self.release_all())
        content.expose("desktop.stopKeyboardNote", lambda args: self.stop(*args))
        content.expose("desktop.stopKeyboardNotes", lambda args: self.stop_all(*args))

    def banks(self, session_id: str, sound_id: int, request: Any = None) -> dict[str, Any]:
        """Return the page's KeyboardBank for a sequence.

        Lists the banks of the sound that plays the editor's label (request.focusLabel),
        their programs, and the program each track starts with there.
        """
        label = request.get("focusLabel") if isinstance(request, dict) else None
        try:
            session = self._sessions.get(session_id)
            with session.lock:
                played_id = self._played_by(session, sound_id, label)
                sound = session.sound(played_id)
                banks = [{"index": index, "name": bank.name or f"BANK_{index}",
                          "programs": [program.number for program in bank.programs]}
                         for index, bank in enumerate(sound.banks) if bank is not None]
                if not banks:
                    return {"error": f"{sound.name} has no bank to play notes with."}
                tracks = _first_programs(sound, label)
                archive_banks = [bank.item for bank in session.archive.banks]
                bank_ids = {index: next((number for number, item in enumerate(archive_banks) if item is bank.item), -1)
                            for index, bank in enumerate(sound.banks) if bank is not None}
        except (PysarCoreError, SessionError, ValueError) as error:
            return {"error": str(error) or type(error).__name__}
        # Default to the first track's program, else the bank's first program.
        playable = {(bank["index"], number) for bank in banks for number in bank["programs"]}
        first = next(((track["bank"], track["program"]) for track in tracks
                      if (track["bank"], track["program"]) in playable), None)
        bank = next((bank for bank in banks if first is not None and bank["index"] == first[0]), banks[0])
        program = first[1] if first is not None else (bank["programs"] or [0])[0]
        return {"soundId": played_id, "banks": banks, "bank": bank["index"], "defaultProgram": program,
                "tracks": tracks, "programs": bank["programs"], "bankId": bank_ids[bank["index"]],
                "bankName": bank["name"]}

    def press(self, session_id: str, sound_id: int, request: Any, held_seconds: float | None = None) -> dict[str, Any]:
        """Play a note with one of a sequence sound's banks until release(), at most held_seconds or MAX_HELD_SECONDS.

        request holds voice (the page's id for this press), bank (index into the sound's
        banks), program, key and velocity.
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
            return bank.item if bank is not None else f"{sound.name} has no bank {bank_index}."

        return self._press(session_id, request, bank_of, held_seconds)

    def press_bank(self, session_id: str, bank_index: Any, request: Any,
                   held_seconds: float | None = None) -> dict[str, Any]:
        """Play a note with the archive's bank at bank_index, for the Banks view.

        Like press(), but request has no bank.
        """
        def bank_of(session: Session) -> Any:
            banks = session.archive.model.banks
            if not is_int(bank_index) or not 0 <= bank_index < len(banks):
                return f"{session.title} has no bank {bank_index!r}."
            return banks[bank_index]

        return self._press(session_id, request, bank_of, held_seconds)

    def _press(self, session_id: str, request: Any, bank_of: Callable[[Session], Any],
               held_seconds: float | None) -> dict[str, Any]:
        """Play a note with the bank bank_of(session) returns.

        bank_of runs with the session's lock held. It returns a str to refuse with that
        message.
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
                    renderer = note_renderer(session.archive.model, bank, program=program, key=key,
                                             velocity=velocity)
                except NotFoundError:
                    # No instrument covers the key, like most keys of a drum kit.
                    return {"silent": True}
                # Load everything now so rendering doesn't need the archive.
                renderer.load()
            rate = self._previews.open_output()
            note = _Note(voice, renderer, rate, MAX_HELD_SECONDS if held_seconds is None else held_seconds)
            first, over = note.render(round(self._lead() * rate))
        except (PysarCoreError, SessionError, ValueError) as error:
            return {"error": str(error) or type(error).__name__}
        except Exception as error:
            logger.exception("A note of the keyboard failed to play")
            return {"error": str(error) or type(error).__name__}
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

    def release(self, voice: str) -> None:
        """Release a note's key. It fades out with its release envelope."""
        with self._lock:
            note = self._notes.get(voice)
            if note is None:
                self._remember(voice)
                return
            note.release()

    def release_all(self) -> None:
        """Release every key."""
        with self._lock:
            for note in self._notes.values():
                note.release()

    def stop(self, voice: str) -> None:
        """Stop a note now, held or releasing, with a short fade."""
        with self._lock:
            if voice in self._notes:
                self._silence(voice)
            else:
                self._remember(voice)

    def stop_all(self, start: Any = None) -> None:
        """Stop every note like stop(), or only voices starting with start.

        Also silences matching presses still in flight.
        """
        start = start if isinstance(start, str) and start else None
        with self._lock:
            self._stops += 1
            self._stopped.append((self._stops, start))
            for voice in [voice for voice in self._notes if _starts(voice, start)]:
                self._silence(voice)

    def _played_by(self, session: Session, sound_id: int, label: Any) -> int:
        """Return the sound whose banks play a label of this sequence's file. Hold the session's lock."""
        sound = session.sound(sound_id)
        if not isinstance(sound, SequenceSound):
            raise UserError(f"{sound.name} isn't a sequence.")
        name = label.rpartition("::")[2] if isinstance(label, str) else None
        return audition_sound(session, sound_id, name) if name else sound_id

    def _lead(self) -> float:
        """Return the render lead in seconds, at least two of the device's callbacks."""
        return max(LEAD_SECONDS, 2 * self._output.callback_seconds)

    def _silence(self, voice: str) -> None:
        """Stop a note with a short fade. Hold the lock."""
        note = self._notes.pop(voice, None)
        if note is not None:
            self._output.fade_voice(voice, round(FADE_SECONDS * note.rate))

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
        """Render a note up to the lead ahead of what's heard."""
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


def _first_programs(sound: SequenceSound, label: Any) -> list[dict[str, int]]:
    """Return the bank and program of each track's first note from label or the sound's start.

    Plays the first FIRST_NOTES_TICKS silently. That takes up to a few tenths of a second
    and the page asks after every edit. Results are cached in _FIRST for that reason. Hold
    the session's lock.
    """
    name = label.rpartition("::")[2] if isinstance(label, str) else None
    try:
        start = name if name and name != start_of(sound) and name in sound.labels else None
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
