"""Sound playback for the page's player (web/src/sounds/SoundPlayer.ts).

Previews is the host side of the player. The page asks to play, pause, resume, seek,
stop and loop a sound, and Python plays it on the speakers through Output (output.py).
The host's state is authoritative. The page learns position, duration and held keys
from desktop.playbackState events, sent on every change and a few dozen times a second
while playing. Previews.expose() is the entry point.

Loop off plays a sound once like the game does, stopping a looping sound the way the
game stops it after its loop. Loop on repeats the loop forever, or restarts a sound
without one. Loop can change while playing.

Threads:

- The feeder ("pysar-sound-feeder") renders a little ahead of what's heard (Preview,
  preview_rendering.py) and is the only thread that opens or closes the device. Prefill
  works in PREFILL_WORK_SECONDS slices so a renderer that simulates ahead never starves
  the device.
- Durations and variations come from the archive's timing processes (simulations.py),
  or from Facts threads (preview_facts.py) where none serve the archive. The page gets
  them later in events. In-process simulation competed with the feeder and the audio
  callback for the GIL and made the sound crack. It runs sliced while a sound plays.
- A reader thread pre-decodes the selected sound outside the archive lock (_read_later()).
- An asker thread sends timing requests. Sending one can spawn the timing processes.

A renderer made before its sound is timed has to simulate the sequence ahead
(pysar_core's Duration.ahead). That costs up to 70% of real time. Once the sound is
timed, Preview switches to a renderer that knows the timing (Preview.retime()).

Notes:

- The feeder never blocks on the archive lock while a sound plays. A save or paste
  holds it for seconds and the queue would run dry. What Loop on needs to restart is
  prepared ahead (Preview._spare_up()) and read-ahead waits for another time.
- Playback follows the default output device and resumes there from the heard
  position (_follow_device(), output.py).
- Sequence editor drafts play by a token from prepare_sequence_preview(). Missing
  stream files can be located for playback without changing the archive (stream_files.py).
"""

import json
import logging
import math
import threading
import time
import uuid
from collections import OrderedDict, deque
from collections.abc import Callable, Collection, Hashable
from dataclasses import dataclass
from typing import Any

from gui_lib import Window
from pysar_core import PysarCoreError, SequenceSound, StreamSound, Variation
from pysar_core.errors import UnsupportedError
from pysar_core.model.families import sound_system
from pysar_core.playback.renderers import renderer_for
from pysar_core.rendering import Renderer, SequenceRenderer
from pysar_core.rendering.systems import SOUND_SYSTEMS, SoundSystem
from pysar_core.sounds.timing import Duration

from pysar.ui.playback import scheduling, simulations, stream_files, timing_workers
from pysar.ui.sequences import sequence_passes
from pysar.ui.common import UserError, is_int
from pysar.ui.playback.output import Output
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.playback.preview_drafts import Draft, draft_of, draft_searcher
from pysar.ui.playback.preview_facts import MAX_FACTS, QUIET_SECONDS, Facts, timer
from pysar.ui.playback.preview_rendering import (PREFILL_PAUSE_SECONDS, PREFILL_STEP_SECONDS, Block, Busy, Cancelled,
                                                 Converter, LivePreview, Preview)
from pysar.ui.playback.preview_selection import (duration_key, forget_other_tracks, loop_info, sequence_options,
                                                 sequence_track_options, stream_track_options, way)
from pysar.ui.playback.stream_files import missing_stream
from pysar.ui.playback.timing_jobs import searcher

logger = logging.getLogger(__name__)

# Block size and render-ahead, in seconds. Blocks render in well under a millisecond, so
# keep them small. A Loop change then takes effect within the queued audio.
BLOCK_SECONDS = 0.05
AHEAD_SECONDS = 0.3
LIVE_AHEAD_SECONDS = 0.08
# Smaller blocks while less than LOW_SECONDS is queued, like right after a start.
FIRST_BLOCK_SECONDS = 0.015
LOW_SECONDS = 0.1
# Audio rendered before a sound starts, a bit over two callbacks. With 1.5 callbacks the
# second one ran dry whenever a page call held the GIL at that moment.
START_SECONDS = 0.05
# Feeder loop interval, and the minimum interval between position events.
FEED_SECONDS = 0.01
REPORT_SECONDS = 0.04
# Keep the device open this long when idle so the next sound starts at once.
IDLE_SECONDS = 15.0
# duration() gives up after this.
DURATION_WAIT_SECONDS = 10.0
# The variations search waits up to this long for the playing sound's timing to finish first.
TIMING_QUIET_SECONDS = 2.0
# Rendered audio kept for recent sounds so replaying or seeking them is instant.
KEPT_BYTES = 64_000_000
# Each kept Preview also holds a renderer with its native mixer and instrument sources.
# Short sounds would keep hundreds of those before reaching KEPT_BYTES.
MAX_KEPT = 4
# Playable sequence editor drafts. Each Play in the editor makes one.
MAX_DRAFTS = 16
# A failing feeder fails every few ms. Log at most this often.
FAILED_LOG_SECONDS = 10.0
# _follow_device() retries a device that won't open yet, like headphones still connecting.
MOVE_SECONDS = 3.0
MOVE_RETRY_SECONDS = 0.25


@dataclass
class _LiveEvent:
    session_id: str
    renderer: Any
    preview: LivePreview | None = None
    cancelled: bool = False


@dataclass(frozen=True, slots=True)
class _Request:
    """A play request from the page."""

    revision: int
    session_id: str
    sound_id: int
    position: float
    selection: dict[str, Any]

    def same_sound(self, other: "_Request | None") -> bool:
        return (other is not None and other.session_id == self.session_id and other.sound_id == self.sound_id
                and other.selection == self.selection)


class Previews:
    """The host side of the page's sound player."""

    def __init__(self, sessions: Sessions) -> None:
        self._sessions = sessions
        self._output = Output()
        # Separate threads so a long variations search doesn't delay the playing sound's
        # duration. The player bar waits for that. The search also pauses while that
        # sound is timed.
        self._timings = Facts("pysar-sound-timings")
        self._searches = Facts("pysar-sound-variations")
        self._window: Window | None = None
        # Called after missing stream files are found, to republish the archive (Archives.publish()).
        self.on_streams_found: Callable[[], None] | None = None
        # Guards everything below. The feeder waits on _wake for work.
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._feeder: threading.Thread | None = None
        # Bumped by every play, seek and stop so the page can ignore stale states.
        self._revision = 0
        # Recently played Previews by _kept_key(), newest last. Each has the archive state
        # it was rendered for. An edit invalidates them.
        self._kept: OrderedDict[str, tuple[Preview, object]] = OrderedDict()
        # Sequence editor drafts by token.
        self._drafts: OrderedDict[str, Draft] = OrderedDict()
        self._event_previews: OrderedDict[str, tuple[str, Callable[[], Renderer], Duration]] = OrderedDict()
        self._live_events: OrderedDict[str, _LiveEvent] = OrderedDict()
        # Resamples the playing sound to the device rate. _prefilling: more to prefill.
        self._converter: Converter | None = None
        self._prefilling = False
        # The playing request, and the one the feeder hasn't picked up yet.
        self._current: _Request | None = None
        self._request: _Request | None = None
        # Loop changed since the feeder last looked. _loop_waiting: Loop off needs the
        # archive lock and the feeder retries every FEED_SECONDS.
        self._loop_changed = False
        self._loop_waiting = False
        self._warm_rate: int | None = None
        self._warm_sound: tuple[Session, int] | None = None
        self._preview: Preview | None = None
        # The sound's last block is queued.
        self._complete = False
        # Published to the page in _state().
        self._status = "idle"
        self._looping = False
        self._paused = False
        self._position = 0.0
        self._duration: float | None = None
        self._loop_info: dict[str, Any] | None = None
        # The History.state the duration is for. Edits, undo and redo can change it.
        self._timed_for: object | None = None
        # The duration is still being worked out.
        self._timing = False
        # (session, duration key, state) of the playing sound.
        self._timing_key: tuple[Session, tuple[str, str, int, Hashable], object] | None = None
        # Durations found by rendering sounds pysar_core can't time (Preview.found). Keyed
        # by duration key with the archive state.
        self._found: OrderedDict[tuple[str, str, int, Hashable], tuple[object, Duration]] = OrderedDict()
        self._error = ""
        # The error is pysar_core's UnsupportedError (_fail()).
        self._unsupported = False
        self._missing: dict[str, Any] | None = None
        self._notes = ""
        self._note_tracks: list[dict[str, Any]] = []
        self._reported = 0.0
        self._idle_since = time.monotonic()
        # Device move in progress and its next retry (_follow_device()).
        self._moving_since: float | None = None
        self._move_at = 0.0
        # The last selected sound, pre-decoded by the reader thread (_read_later()).
        self._to_read: tuple[Session, int] | None = None
        self._reading = threading.Condition(threading.Lock())
        self._reader: threading.Thread | None = None
        # Timing requests queued by the feeder. Asking can start the timing processes
        # (simulations.pool_of()). That's too slow for the feeder.
        self._to_ask: deque[Callable[[], None]] = deque()
        self._asking = threading.Condition(threading.Lock())
        self._asker: threading.Thread | None = None

    def play(self, session_id: str, sound_id: int, position: float = 0, loop: bool = False,
             selection: dict[str, Any] | None = None, paused: bool = False) -> dict[str, Any]:
        """Play a sound from position seconds, or prepare it there paused.

        Returns {"revision": n}. States with this revision or later describe this request.
        """
        if not _is_number(position) or not math.isfinite(position) or position < 0:
            position = 0.0
        with self._lock:
            self._looping = loop is True
            return self._play(session_id, sound_id, float(position), selection if isinstance(selection, dict) else {},
                              paused is True)

    def seek(self, position: float) -> dict[str, Any] | None:
        """Seek the current sound. It stays paused if it was paused or had ended."""
        with self._lock:
            current = self._current
            if current is None or self._status in ("idle", "error") or not _is_number(position) or not math.isfinite(position):
                return None
            if "eventLive" in current.selection:
                return None
            position = max(0.0, float(position))
            if self._duration is not None:
                position = min(position, self._duration)
            return self._play(current.session_id, current.sound_id, position, current.selection,
                              self._status in ("paused", "ended"))

    def pause(self) -> None:
        with self._lock:
            if self._status not in ("playing", "loading"):
                return
            self._paused = True
            self._status = "paused"
            # Audio already handed to the device plays out and the position follows it.
            self._output.set_paused(True)
            self._emit()

    def resume(self) -> None:
        with self._lock:
            if self._status != "paused" or self._current is None:
                return
            self._paused = False
            if self._preview is not None:
                self._status = "playing"
                self._output.set_paused(False)
            elif self._request is None:
                # Dropped after a long pause. Prepare it again where it was.
                current = self._current
                self._play(current.session_id, current.sound_id, self._position, current.selection, False)
                return
            else:
                self._status = "loading"
            self._wake.notify()
            self._emit()

    def stop(self) -> None:
        with self._lock:
            self._stop()

    def set_loop(self, enabled: bool) -> None:
        with self._lock:
            if self._current is not None and "eventLive" in self._current.selection:
                return
            enabled = enabled is True
            if enabled == self._looping:
                return
            self._looping = enabled
            self._loop_changed = True
            self._wake.notify()
            self._emit()

    def state(self) -> dict[str, Any]:
        with self._lock:
            return self._state()

    def warm(self, session_id: str | None = None, sound_id: int | None = None) -> None:
        """Open the device early and pre-decode the selected sound.

        session_id defaults to the newest archive. sound_id, if given, is read ahead and
        queued for timing. The first decode takes pysar_core a few dozen ms.
        """
        try:
            session = self._sessions.get(session_id) if session_id else (self._sessions.all() or [None])[-1]
        except SessionError:
            return
        if session is None:
            return
        rate = SOUND_SYSTEMS[session.archive.family].output_rate
        with self._lock:
            self._warm_rate = rate
            self._warm_sound = None if not is_int(sound_id) else (session, sound_id)
            self._idle_since = time.monotonic()
            self._start_feeder()
            self._wake.notify()
        if is_int(sound_id) and self.known_duration_for(session, duration_key(session, sound_id, {})) is None:
            # Start timing on selection, before it's played.
            simulations.time_sound(session, sound_id, lambda answer: None, timing_workers.SELECTED)

    @property
    def output(self) -> Output:
        """The shared Output. Other players, like the keyboard, add voices to it."""
        return self._output

    def open_output(self) -> int:
        """Open the device for another player, like the keyboard, and return its rate.

        The device then stays open IDLE_SECONDS after that player goes quiet.
        """
        rate = self._output.open()
        with self._lock:
            self._idle_since = time.monotonic()
            self._start_feeder()
            self._wake.notify()
        return rate

    def close_session(self, session_id: str) -> None:
        """Stop a closed archive's sound and drop everything cached for it."""
        with self._lock:
            if self._current is not None and self._current.session_id == session_id:
                self._stop()
            if self._current is None:
                # Only needed while a sound plays. It would keep the closed archive's history alive.
                self._timed_for = None
            for key in [key for key in self._found if key[1] == session_id]:
                del self._found[key]
            if self._timing_key is not None and self._timing_key[0].id == session_id:
                self._timing_key = None
            if self._warm_sound is not None and self._warm_sound[0].id == session_id:
                self._warm_sound = None
            for key in [key for key in self._kept if key.startswith(f"{session_id}/")]:
                del self._kept[key]
            for token in [token for token, draft in self._drafts.items() if draft.session_id == session_id]:
                del self._drafts[token]
            for token in [token for token, entry in self._event_previews.items() if entry[0] == session_id]:
                del self._event_previews[token]
            for token in [token for token, entry in self._live_events.items() if entry.session_id == session_id]:
                self._live_events.pop(token).renderer.stop()
        self._timings.forget(session_id)
        self._searches.forget(session_id)
        with self._reading:
            if self._to_read is not None and self._to_read[0].id == session_id:
                self._to_read = None
        # The closed archive is already gone from the sessions at this point.
        histories = {id(session.archive.history) for session in self._sessions.all() if session.id != session_id}
        forget_other_tracks(histories)

    def register_event(self, session_id: str, renderer: Callable[[], Renderer], duration: Duration) -> str:
        """Register a prepared game-event preview and return its token.

        The page plays it with sound id -1 and the token as selection.eventPreview.
        """
        self._sessions.get(session_id)
        token = str(uuid.uuid4())
        with self._lock:
            self._event_previews[token] = (session_id, renderer, duration)
            self._drop_oldest(self._event_previews, "eventPreview", 16, lambda entry: entry[0])
        return token

    def register_live_event(self, session_id: str, renderer: Any) -> str:
        """Register a live game event and return its token (selection.eventLive)."""
        self._sessions.get(session_id)
        token = str(uuid.uuid4())
        with self._lock:
            self._live_events[token] = _LiveEvent(session_id, renderer)
            for dropped in self._drop_oldest(self._live_events, "eventLive", 4, lambda entry: entry.session_id):
                dropped.renderer.stop()
        return token

    def _drop_oldest(self, entries: OrderedDict[str, Any], kind: str, most: int,
                     session_of: Callable[[Any], str]) -> list[Any]:
        """Drop the oldest entries beyond most, except the one playing. Hold the lock.

        kind is the selection key holding the playing entry's token. Returns the dropped entries.
        """
        request = self._current
        current = request.selection.get(kind) if request and self._status != "error" else None
        entry = entries.get(current) if isinstance(current, str) else None
        if entry is None or request is None or session_of(entry) != request.session_id:
            current = None
        dropped = []
        for old in list(entries):
            if len(entries) <= most:
                break
            if old != current:
                dropped.append(entries.pop(old))
        return dropped

    def live_event(self, session_id: str, token: str, *, updating: bool = False) -> Any:
        self._sessions.get(session_id)
        with self._lock:
            entry = self._live_events.get(token) if isinstance(token, str) else None
            if entry is None or entry.session_id != session_id:
                raise UserError("This live event has expired. Trigger it again.")
            if updating and entry.cancelled:
                raise UserError("This live event has stopped. Trigger it again.")
            return entry.renderer

    def live_event_state(self, session_id: str, token: str) -> dict[str, Any]:
        renderer = self.live_event(session_id, token)
        state = renderer.snapshot()
        with self._lock:
            entry = self._live_events.get(token)
            if entry is None or entry.cancelled:
                state["ended"] = True
                state["active"] = []
                state["waiting"] = []
            current = self._current
            if current is not None and current.session_id == session_id and current.selection.get("eventLive") == token:
                state["elapsed"] = self._position
        return state

    def _cancel_live(self) -> None:
        current = self._current
        token = current.selection.get("eventLive") if current else None
        entry = self._live_events.get(token) if isinstance(token, str) else None
        if entry is not None and current is not None and entry.session_id == current.session_id:
            entry.cancelled = True
            entry.renderer.stop()

    def duration(self, session_id: str, sound_id: int) -> float | None:
        """Return a sound's duration in seconds up to its loop end, None if unknown.

        Blocks up to DURATION_WAIT_SECONDS while it's worked out.
        """
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return None
        key = duration_key(session, sound_id, {})
        found = self.known_duration_for(session, key)
        if found is None:
            # Hold off the Finder (scheduling.hold()) so this goes first.
            done = threading.Event()
            answer: list[Any] = []
            scheduling.hold("duration", TIMING_QUIET_SECONDS)
            try:
                self._time_later(session, key, sound_id, None, None, lambda value: (answer.append(value), done.set()),
                                 timing_workers.SELECTED)
                done.wait(DURATION_WAIT_SECONDS)
            finally:
                scheduling.release("duration")
            found = answer[0] if answer else None
        return found.seconds if isinstance(found, Duration) else None

    def known_duration(self, session_id: str, sound_id: int) -> float | None:
        """Return a sound's duration if it's already known, without timing it.

        The page calls this on selection and calls duration() once the selection settles.
        """
        if not is_int(sound_id):
            return None
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return None
        found = self.known_duration_for(session, duration_key(session, sound_id, {}))
        return None if found is None else found.seconds

    def known_duration_for(self, session: Session, key: tuple[str, str, int, Hashable]) -> Duration | None:
        """Return a known Duration for key, None if nothing knows it yet.

        Checks Facts, then sequence_passes for a sequence's own way (shared with the Finder
        and the overview), then durations found by rendering (_found).
        """
        timed = self._timings.known(session, key)
        if timed is None and key[3] == (None, None):
            timed = _shared_duration(session, key[2])
        if timed is None or timed.seconds is None:
            with self._lock:
                found = self._found.get(key)
            if found is not None and found[0] is session.archive.history.state:
                return found[1]
        return timed

    def _time_later(self, session: Session, key: tuple[str, str, int, Hashable], sound_id: int,
                    variation: Variation | None, draft: Draft | None, then: Callable[[Any], None],
                    priority: int) -> None:
        """Time a sound and call then(duration), or then(None) if it can't be timed.

        Uses the archive's timing processes when they serve its current state. For a
        sequence's own way they also build its overview. Otherwise, and always for drafts,
        uses the Facts thread. then runs on whichever thread did the work.
        """
        if draft is None:
            state = session.archive.history.state

            def answered(answer: timing_workers.Answer) -> None:
                if _state_of(self._sessions, session.id) is None:
                    then(None)
                    return
                if answer.lost or session.archive.history.state is not state:
                    # Redo it in-process for the current state, like after an edit meanwhile.
                    self._timings.later(session, key, timer(variation), then, first=True)
                    return
                value = answer.value
                found = value[0] if variation is None and isinstance(value, tuple) else value
                found = found if answer.error is None and isinstance(found, Duration) else None
                if variation is not None:
                    self._timings.remember(key, state, found)
                then(found)

            if variation is None:
                asked = simulations.time_sound(session, sound_id, answered, priority)
            else:
                asked = simulations.ask(session, timing_workers.DURATION, (sound_id, variation), answered, priority,
                                        key)
            if asked:
                return
        self._timings.later(session, key, timer(variation), then, first=True)

    def _ask_later(self, ask: Callable[[], None]) -> None:
        """Run ask() on the asker thread, in FIFO order."""
        with self._asking:
            self._to_ask.append(ask)
            if self._asker is None:
                self._asker = threading.Thread(target=self._ask, name="pysar-sound-asker", daemon=True)
                self._asker.start()
            self._asking.notify()

    def _ask(self) -> None:
        while True:
            with self._asking:
                while not self._to_ask:
                    self._asking.wait()
                ask = self._to_ask.popleft()
            try:
                ask()
            except Exception:
                logger.exception("asking for a sound's timing failed")
            del ask

    def _read_later(self, session: Session, sound_id: int) -> None:
        """Pre-decode a sound on the reader thread. Only the latest request is kept."""
        with self._reading:
            self._to_read = (session, sound_id)
            if self._reader is None:
                self._reader = threading.Thread(target=self._read, name="pysar-sound-reader", daemon=True)
                self._reader.start()
            self._reading.notify()

    def _read(self) -> None:
        while True:
            with self._reading:
                while self._to_read is None:
                    self._reading.wait()
                session, sound_id = self._to_read
                self._to_read = None
            try:
                # Bank decoding is Python. Slice it while another sound plays.
                with simulations.sliced():
                    _read_ahead(session, sound_id)
            except Exception:
                logger.exception("reading ahead sound %s failed", sound_id)
            del session

    def options(self, session_id: str, sound_id: int, draft_token: str | None = None) -> dict[str, Any]:
        """Return the page's PreviewOptions: pickable tracks and sequence variations.

        With draft_token, the options of that editor draft. The variations search is slow,
        so the first answer may have complete=False. A desktop.previewOptions event then
        brings the full options.
        """
        options: dict[str, Any] = {"kind": "none", "tracks": [], "variations": [], "complete": True}
        try:
            session = self._sessions.get(session_id)
            draft = self._draft(session_id, {"sequenceDraft": draft_token}) if draft_token is not None else None
            played = sound_id if draft is None else draft.sound_id
            with session.lock:
                sound = session.sound(played)
                if isinstance(sound, StreamSound):
                    return {**options, "kind": "tracks", "tracks": stream_track_options(sound)}
                if not isinstance(sound, SequenceSound):
                    return options
                tracks = sequence_track_options(sound, draft)
        except (PysarCoreError, SessionError, ValueError):
            return options
        key = ("variations", session.id, played, draft_token)
        found = self._searches.known(session, key)
        if found is not None:
            return sequence_options(tracks, found, complete=True)

        def tell(variations: Any) -> None:
            update = {"documentId": session_id, "soundId": sound_id,
                      "options": sequence_options(tracks, variations or [], complete=True)}
            if draft_token is not None:
                update["sequenceDraft"] = draft_token
            self._send("desktop.previewOptions", update)
        self._search_later(session, key, played, draft, tell)
        return sequence_options(tracks, [], complete=False)

    def _search_later(self, session: Session, key: tuple[str, str, int, Hashable], played: int,
                      draft: Draft | None, tell: Callable[[Any], None]) -> None:
        """Search a sequence's variations, or a draft's, and call tell(variations).

        Args:
            key: The Facts cache key.
            played: The sound, or for a draft the sound whose banks play it.
            draft: None for the sound's own sequence.
        """
        if draft is None:
            state = session.archive.history.state

            def searched(answer: timing_workers.Answer) -> None:
                if answer.lost:
                    self._searches.later(session, key, searcher, tell)
                    return
                found = answer.value if answer.error is None and isinstance(answer.value, list) else []
                self._searches.remember(key, state, found)
                tell(found)

            # Queued in the timing processes at OPTIONS priority, after the playing sound's timing.
            if simulations.ask(session, timing_workers.VARIATIONS, (played,), searched, timing_workers.OPTIONS, key):
                return
        self._searches.later(session, key, searcher if draft is None else draft_searcher(draft), tell)

    def prepare_sequence_preview(self, session_id: str, sound_id: int, request: Any) -> dict[str, Any]:
        """Register a sequence editor draft and return {"token": ...} or a PreviewError.

        request has the MML (source), the label to play from (focusLabel, else
        entryLabel) and the sequence fingerprint (sequences.fingerprint()). The page plays
        the draft with the token as selection.sequenceDraft.
        """
        draft = draft_of(self._sessions, session_id, sound_id, request)
        if not isinstance(draft, Draft):
            return draft
        token = str(uuid.uuid4())
        with self._lock:
            self._drafts[token] = draft
            while len(self._drafts) > MAX_DRAFTS:
                self._drafts.popitem(last=False)
        return {"token": token}

    def _draft(self, session_id: str, selection: Any) -> Draft | None:
        """Return the draft a selection plays, None for the archive's own sequence."""
        token = selection.get("sequenceDraft") if isinstance(selection, dict) else None
        if token is None:
            return None
        with self._lock:
            draft = self._drafts.get(token) if isinstance(token, str) else None
        if draft is None or draft.session_id != session_id:
            raise UserError("The draft is no longer available. Select Play in the editor again.")
        return draft

    def locate_stream(self, session_id: str, sound_id: int | None, mode: str = "file") -> Any:
        """Locate missing stream files for MissingStreamNotice and ArchiveStreamFolder.

        mode "file" picks the sound's file in an open dialog. "folder" searches a folder for
        all of them (stream_files.py). Found files play while the archive is open. The
        archive itself isn't changed.

        Returns:
            True for a file, a StreamFolderResult for a folder, None if the dialog was
            cancelled, or a PreviewError.
        """
        return stream_files.locate_stream(self._window, self._sessions, session_id, sound_id, mode,
                                          self._streams_found)

    def _streams_found(self, session: Session, stored_paths: Collection[str]) -> None:
        """Invalidate cached audio and durations of sounds whose stream files were found."""
        if not stored_paths:
            return
        with session.lock:
            found = {index for index, sound in enumerate(session.archive.sounds)
                     if isinstance(sound, StreamSound) and sound.item.file is not None
                     and sound.item.file.external_path in stored_paths}
        with self._lock:
            for key in list(self._kept):
                owner, sound_id, _ = key.split("/", 2)
                if owner == session.id and int(sound_id) in found:
                    del self._kept[key]
        self._timings.forget(session.id, found)
        if self.on_streams_found is not None:
            self.on_streams_found()

    def expose(self, window: Window) -> None:
        """Expose the player calls to the window's page as desktop.<name>."""
        self._window = window
        content = window.content
        content.expose("desktop.playSound", lambda args: self.play(*args))
        content.expose("desktop.pausePlayback", lambda args: self.pause())
        content.expose("desktop.resumePlayback", lambda args: self.resume())
        content.expose("desktop.seekPlayback", lambda args: self.seek(*args))
        content.expose("desktop.stopPlayback", lambda args: self.stop())
        content.expose("desktop.setPlaybackLoop", lambda args: self.set_loop(*args))
        content.expose("desktop.getPlaybackState", lambda args: self.state())
        content.expose("desktop.preparePlayback", lambda args: self.warm(*args))
        content.expose("desktop.getSoundDuration", lambda args: self.duration(*args))
        content.expose("desktop.getKnownSoundDuration", lambda args: self.known_duration(*args))
        content.expose("desktop.getPreviewOptions", lambda args: self.options(*args))
        content.expose("desktop.locatePreviewStream", lambda args: self.locate_stream(*args))
        content.expose("desktop.prepareSequencePreview", lambda args: self.prepare_sequence_preview(*args))

    # The methods below up to the feeder expect self._lock held.

    def _play(self, session_id: str, sound_id: int, position: float, selection: dict[str, Any],
              paused: bool, *, moving: bool = False) -> dict[str, Any]:
        """Queue a request for the feeder and publish the new state.

        Args:
            moving: The playing sound continues on a new device (_follow_device()). The
                page keeps its status instead of seeing it load again.
        """
        if not moving:
            self._cancel_live()
        if "eventLive" in selection:
            self._looping = False
        self._revision += 1
        request = _Request(self._revision, session_id, sound_id, position, selection)
        if not request.same_sound(self._current) or self._timed_for is not _state_of(self._sessions, session_id):
            # Another sound, or the same one after an edit. Don't show the old duration meanwhile.
            self._duration = None
            self._loop_info = None
        self._current = self._request = request
        self._output.starting()
        self._timings.keep_quiet()
        self._searches.keep_quiet()
        scheduling.hold("start", QUIET_SECONDS)
        # The new request already uses the current Loop setting.
        self._loop_changed = self._loop_waiting = False
        self._paused = paused
        self._drop()
        self._position = position
        if not moving:
            self._status = "paused" if paused else "loading"
            self._timing = False
            self._clear_keys()
        self._error = ""
        self._missing = None
        self._start_feeder()
        self._wake.notify()
        self._emit()
        return {"revision": self._revision}

    def _stop(self) -> None:
        self._cancel_live()
        self._revision += 1
        self._current = self._request = None
        self._drop()
        self._status = "idle"
        self._position = 0.0
        self._duration = None
        self._loop_info = None
        self._timing = False
        self._error = ""
        self._unsupported = False
        self._missing = None
        self._clear_keys()
        self._emit()
        scheduling.release("timing")

    def _fail(self, error: str, missing: dict[str, Any] | None = None, *, unsupported: bool = False) -> None:
        """Stop with an error.

        Args:
            unsupported: pysar_core raised UnsupportedError. The player bar shows that quietly.
        """
        self._cancel_live()
        self._drop()
        self._status = "error"
        self._timing = False
        self._error = error
        self._unsupported = unsupported
        self._missing = missing
        self._clear_keys()
        self._emit()
        scheduling.release("timing")

    def _drop(self) -> None:
        """Drop the playing sound. Audio already handed to the device plays out."""
        self._preview = None
        self._timing_key = None
        self._complete = False
        self._output.stop()

    def _clear_keys(self) -> None:
        self._notes = ""
        self._note_tracks = []

    def _timed(self, duration: Duration, sequence: bool) -> None:
        self._duration = duration.seconds
        loop = duration.loop
        self._loop_info = loop_info(duration.seconds, loop if loop is not None and loop[1] > loop[0] else None, sequence,
                                     holds=getattr(duration, "holds", False) is True)

    def _state(self) -> dict[str, Any]:
        current = self._current
        return {
            "revision": self._revision,
            "documentId": None if current is None else current.session_id,
            "soundId": None if current is None else current.sound_id,
            "status": self._status,
            # Audio after the end (like notes fading out after a stop) shows as the end.
            "position": self._position if self._duration is None else min(self._position, self._duration),
            "duration": self._duration,
            "timing": self._timing,
            "loop": self._loop_info,
            "looping": self._looping,
            "error": self._error,
            "unsupported": bool(self._error) and self._unsupported,
            "missingStream": self._missing,
            "notes": self._notes,
            "noteTracks": self._note_tracks,
        }

    def _emit(self) -> None:
        # In-process simulation slices itself while this is set.
        simulations.playing(self._status in ("loading", "playing"))
        # Sent under the lock so the page gets states in order.
        self._reported = time.monotonic()
        self._send("desktop.playbackState", self._state())

    def _send(self, event: str, payload: Any) -> None:
        if self._window is not None:
            self._window.content.emit(event, payload)

    def _start_feeder(self) -> None:
        if self._feeder is None:
            simulations.switch_quickly()
            self._feeder = threading.Thread(target=self._feed, name="pysar-sound-feeder", daemon=True)
            self._feeder.start()

    def _feed(self) -> None:
        logged, unlogged = -FAILED_LOG_SECONDS, 0
        while True:
            with self._lock:
                # Sleep while nothing plays and the device is closed.
                while (self._request is None and not self._loop_changed and self._warm_rate is None
                       and self._preview is None and not self._output.is_open):
                    self._wake.wait()
                if self._request is None and not self._loop_changed and self._warm_rate is None:
                    # Shorter wait while there's more to prefill.
                    self._wake.wait(PREFILL_PAUSE_SECONDS if self._prefilling else FEED_SECONDS)
                request, self._request = self._request, None
                loop_changed, self._loop_changed = self._loop_changed or self._loop_waiting, False
                warm_rate, self._warm_rate = self._warm_rate, None
                warm_sound, self._warm_sound = self._warm_sound, None
                # Warming is pointless while a sound plays, is paused or starts.
                if self._preview is not None or self._status == "loading":
                    warm_rate = None
                if self._status == "loading":
                    warm_sound = None
            try:
                # First: the next render must be for the right device.
                self._follow_device()
                if warm_rate is not None:
                    try:
                        self._output.open()
                    except Exception as error:
                        # The next play reports it.
                        logger.debug("output device didn't open: %s", error)
                if warm_sound is not None:
                    self._read_later(*warm_sound)
                if request is not None:
                    self._prepare(request)
                if loop_changed:
                    self._change_loop()
                self._fill()
                # The sound started and has audio queued. Background work can resume unless
                # another request is pending. Variations wait for the timing
                # (_duration_known()).
                if request is not None and self._request is None:
                    self._timings.go_on()
                    if not self._timing:
                        self._searches.go_on()
                    scheduling.release("start")
                self._report()
                self._prefill()
                self._output.tick()
            except Exception:
                now = time.monotonic()
                if now - logged < FAILED_LOG_SECONDS:
                    unlogged += 1
                else:
                    logger.exception("playing the sound failed%s",
                                     f" ({unlogged} more times since the last report)" if unlogged else "")
                    logged, unlogged = now, 0
            finally:
                # Don't keep the archive alive while the feeder sleeps.
                warm_sound = None

    def _prepare(self, request: _Request) -> None:
        """Prepare a request and start playing it. Runs on the feeder."""
        if "eventLive" in request.selection:
            self._prepare_live(request)
            return
        if "eventPreview" in request.selection:
            self._prepare_event(request)
            return
        def cancelled() -> bool:
            return request.revision != self._revision

        try:
            session = self._sessions.get(request.session_id)
            # A draft plays with another sound's banks (preview_drafts.audition_sound()).
            draft = self._draft(request.session_id, request.selection)
            played = request.sound_id if draft is None else draft.sound_id
            with session.lock:
                sound = session.sound(played)
                missing = missing_stream(sound)
                if missing is None:
                    tracks, variation = way(sound, request.selection, draft)
                    system = sound_system(sound.archive.model)
            if missing is not None:
                with self._lock:
                    if not cancelled():
                        self._fail(missing["error"], missing["missingStream"])
                return
            # The device runs at its native rate (Output.open()). Converter resamples from the console's.
            rate = self._output.open()
            key = duration_key(session, played, request.selection)
            duration = self.known_duration_for(session, key)
            sequence = isinstance(sound, SequenceSound)
            if duration is None and isinstance(sound, StreamSound) and draft is None:
                # A stream's header has its duration and reading it is quick.
                duration = self._timings.now(session, key, timer(variation))
            # Replaying the same sound (like after a seek) reuses what's rendered.
            state = session.archive.history.state
            kept_key = _kept_key(request)
            preview = self._kept_or_new(kept_key, state, lambda: Preview(
                _renderer_of(session, sound, tracks, variation, system), duration, sequence=sequence,
                looping=self._looping))
            converter = Converter(preview.sample_rate, rate)
            if duration is not None and duration.seconds is None and preview.found is not None:
                duration = preview.found
            position = request.position
            if duration is not None and duration.seconds is not None:
                position = min(position, duration.seconds)
            position = preview.seek(position, cancelled)
            blocks = [converter.convert(preview.read(round(START_SECONDS * preview.sample_rate)))]
        except Cancelled:
            return
        except Exception as error:
            self._failed(error, cancelled)
            return
        with self._lock:
            if cancelled():
                return
            self._commit(preview, converter, blocks, position)
            self._keep(kept_key, preview, state)
            if duration is not None:
                self._timed(duration, sequence)
            elif self._timed_for is not state:
                # The old duration predates an edit or undo. It's timed again below.
                self._duration = None
                self._loop_info = None
            self._timed_for = state
            self._timing_key = (session, key, state)
            self._timing = duration is None and self._duration is None
            if duration is not None:
                scheduling.release("timing")
            if blocks[-1].length is not None:
                self._duration = blocks[-1].length
            self._emit()
        if duration is None:
            self._time_started(request, session, key, played, variation, draft, sequence)

    def _time_started(self, request: _Request, session: Session, key: tuple[str, str, int, Hashable], played: int,
                      variation: Variation | None, draft: Draft | None, sequence: bool) -> None:
        """Request the duration of a sound that started before it was timed."""
        # Timing goes first, ahead of the sound's own variations search.
        self._searches.keep_quiet(TIMING_QUIET_SECONDS)
        scheduling.hold("timing", TIMING_QUIET_SECONDS)
        def timed(found: Any) -> None:
            self._duration_known(request, found if isinstance(found, Duration) else None, sequence)
        # Asking can start the timing processes, and the feeder only has the first blocks queued.
        self._ask_later(lambda: self._time_later(session, key, played, variation, draft, timed,
                                                 timing_workers.CLICK))

    def _kept_or_new(self, kept_key: str, state: object, new: Callable[[], Preview]) -> Preview:
        """Return the kept Preview for kept_key if it matches state, else new().

        A kept Preview gets the current Loop setting.
        """
        with self._lock:
            kept = self._kept.get(kept_key)
        if kept is not None and kept[1] is state:
            preview = kept[0]
            if preview.looping != self._looping:
                preview.set_loop(self._looping, None, seeking=True)
        else:
            preview = new()
        return preview

    def _failed(self, error: Exception, cancelled: Callable[[], bool]) -> None:
        """Fail with error unless the request was superseded."""
        with self._lock:
            if not cancelled():
                self._fail(_message(error), unsupported=isinstance(error, UnsupportedError))

    def _prepare_live(self, request: _Request) -> None:
        def cancelled() -> bool:
            return request.revision != self._revision

        try:
            token = request.selection.get("eventLive")
            if request.sound_id != -1 or not isinstance(token, str) or set(request.selection) != {"eventLive"}:
                raise ValueError(f"invalid live event selection {request.selection!r} for sound id {request.sound_id}")
            renderer = self.live_event(request.session_id, token, updating=True)
            with self._lock:
                entry = self._live_events.get(token)
            if entry is None:
                raise UserError("This live event has expired. Trigger it again.")
            preview = entry.preview
            if preview is None:
                if request.position != 0:
                    raise ValueError(f"live event must start at 0, got position {request.position}")
                renderer.load()
                preview = LivePreview(lambda **kwargs: renderer, Duration(None), sequence=False, looping=False)
            rate = self._output.open()
            converter = Converter(preview.sample_rate, rate)
            position = preview.seek(request.position, cancelled)
            block = converter.convert(preview.read(round(0.02 * preview.sample_rate)))
        except Cancelled:
            return
        except Exception as error:
            self._failed(error, cancelled)
            return
        with self._lock:
            if cancelled():
                return
            entry.preview = preview
            self._commit(preview, converter, [block], position)
            self._duration = None
            self._loop_info = None
            self._timing_key = None
            self._timing = False
            self._emit()
            scheduling.release("timing")

    def _prepare_event(self, request: _Request) -> None:
        def cancelled() -> bool:
            return request.revision != self._revision

        try:
            session = self._sessions.get(request.session_id)
            token = request.selection.get("eventPreview")
            if request.sound_id != -1 or not isinstance(token, str) or set(request.selection) != {"eventPreview"}:
                raise ValueError(f"invalid game event selection {request.selection!r} for sound id {request.sound_id}")
            with self._lock:
                entry = self._event_previews.get(token)
            if entry is None or entry[0] != session.id:
                raise UserError("This game-event preview has expired. Prepare it again.")
            _, make_renderer, duration = entry
            rate = self._output.open()
            state = session.archive.history.state
            kept_key = _kept_key(request)
            preview = self._kept_or_new(kept_key, state, lambda: Preview(
                lambda **kwargs: make_renderer(), duration, sequence=False, looping=self._looping))
            converter = Converter(preview.sample_rate, rate)
            position = min(request.position, duration.seconds) if duration.seconds is not None else request.position
            position = preview.seek(position, cancelled)
            blocks = [converter.convert(preview.read(round(START_SECONDS * preview.sample_rate)))]
        except Cancelled:
            return
        except Exception as error:
            self._failed(error, cancelled)
            return
        with self._lock:
            if cancelled():
                return
            self._commit(preview, converter, blocks, position)
            self._keep(kept_key, preview, state)
            self._timed(duration, False)
            self._timed_for = state
            self._timing_key = None
            self._timing = False
            self._emit()
            scheduling.release("timing")

    def _commit(self, preview: Preview, converter: Converter, blocks: list[Block], position: float) -> None:
        """Make a prepared sound the playing one, starting with blocks. Hold the lock."""
        self._preview = preview
        self._converter = converter
        self._complete = blocks[-1].ended
        self._output.replace(blocks, complete=self._complete, paused=self._paused)
        self._position = position
        self._status = "paused" if self._paused else "playing"

    def _duration_known(self, request: _Request, duration: Duration | None, sequence: bool) -> None:
        """Apply a duration that finished timing, None if it couldn't be timed."""
        with self._lock:
            if not request.same_sound(self._current):
                return
            self._timing = False
            preview = self._preview
            if duration is not None and duration.seconds is None and preview is not None and preview.found is not None:
                # pysar_core can't tell, but rendering already found it.
                duration = preview.found
            if duration is not None and (duration.seconds is not None or self._duration is None):
                self._timed(duration, sequence)
                if preview is not None:
                    preview.set_duration(duration)
            self._emit()
            # Let the variations search and the Finder resume.
            self._searches.go_on()
            scheduling.release("timing")

    def _change_loop(self) -> None:
        with self._lock:
            self._loop_waiting = False
            preview = self._preview
            if preview is None:
                return
            enabled = self._looping
            heard = self._output.heard()
            frame = None
            if heard is not None and heard[0].rendering == preview.rendering:
                frame = heard[0].rendering_frame(heard[1])
            rendering = preview.rendering
            try:
                # Don't wait for the archive lock here. A save holds it for seconds and page calls would stall.
                stopped = preview.set_loop(enabled, frame, wait=False)
            except Busy:
                self._loop_waiting = True
                return
            if stopped is not None:
                # Queued audio after the stop isn't the loop. Cut it and render the loop instead.
                self._output.cut(lambda block: round((stopped - block.first) / block.step) if block.rendering == rendering
                                 and block.rendering_frame(block.frames) > stopped else None)
                if self._converter is not None:
                    self._converter.reset()
            if enabled:
                self._complete = False

    def _fill(self) -> None:
        """Top up the device queue to the render-ahead target."""
        preview, converter = self._preview, self._converter
        if preview is None or converter is None or self._complete:
            return
        live = isinstance(preview, LivePreview)
        if live and self._paused:
            return
        ahead = LIVE_AHEAD_SECONDS if live else AHEAD_SECONDS
        while (queued := self._output.queued()) < ahead * converter.to_rate:
            # Small blocks until LOW_SECONDS is queued. Otherwise a renderer that simulates
            # ahead can miss the second callback.
            seconds = BLOCK_SECONDS if queued >= LOW_SECONDS * converter.to_rate else FIRST_BLOCK_SECONDS
            if live:
                seconds = min(seconds, 0.02)
            try:
                block = converter.convert(preview.read(round(seconds * preview.sample_rate)))
            except Exception as error:
                with self._lock:
                    if self._preview is preview:
                        self._fail(_message(error))
                return
            with self._lock:
                # Superseded meanwhile.
                if self._preview is not preview:
                    return
                self._complete = block.ended
                self._output.add(block, complete=block.ended)
                if block.length is not None:
                    self._duration = block.length
            self._take_found(preview)
            if block.ended:
                return

    def _follow_device(self) -> None:
        """Move playback to the default output device when Output.moved() says so.

        The sound continues from the heard position, playing or paused as before. At the
        same rate the queue plays on as is. At a different rate the sound is prepared
        again from that position. The kept rendering makes that quick. A device that
        won't open yet is retried every MOVE_RETRY_SECONDS for MOVE_SECONDS, then playback
        fails. Keyboard voices are dropped by Output.reopen().
        """
        output = self._output
        now = time.monotonic()
        if self._moving_since is None:
            if not output.moved():
                return
            self._moving_since = now
        elif output.is_open:
            # Opened meanwhile by a new sound, on the current default device.
            self._moving_since = None
            return
        elif now < self._move_at:
            return
        try:
            rate = output.reopen()
        except Exception as error:
            with self._lock:
                waiting = self._current is not None and self._status in ("playing", "paused", "loading")
                if waiting and now - self._moving_since < MOVE_SECONDS:
                    self._move_at = now + MOVE_RETRY_SECONDS
                    return
                self._moving_since = None
                if waiting:
                    self._fail(_message(error))
                    return
            # Nothing plays. The next sound opens whatever device is the default then.
            logger.warning("sound output didn't open on the new device: %s", error)
            return
        self._moving_since = None
        with self._lock:
            current, preview, converter = self._current, self._preview, self._converter
            if current is None or preview is None or converter is None or converter.to_rate == rate:
                return
            # The queue is at the old rate. Restart from the heard position (reopen() rewound the cursor).
            heard = output.heard()
            position = self._position if heard is None else heard[0].position(heard[1])
            self._play(current.session_id, current.sound_id, position, current.selection, self._paused, moving=True)

    def _keep(self, key: str, preview: "Preview", state: object) -> None:
        """Keep the playing Preview for reuse and trim the oldest ones. Hold the lock."""
        self._kept[key] = (preview, state)
        self._kept.move_to_end(key)
        self._trim_kept()

    def _trim_kept(self) -> None:
        """Trim kept Previews to MAX_KEPT and KEPT_BYTES, counting audio rendered since. Hold the lock."""
        total = sum(kept.kept_bytes for kept, _ in self._kept.values())
        while len(self._kept) > 1 and (len(self._kept) > MAX_KEPT or total > KEPT_BYTES):
            dropped, _ = self._kept.popitem(last=False)[1]
            total -= dropped.kept_bytes

    def _prefill(self) -> None:
        """Render ahead in small slices while the queue is comfortable, so seeks are instant."""
        preview, converter = self._preview, self._converter
        self._prefilling = False
        # Not while the sound is being timed. That competes for the GIL and the player bar waits for it.
        if (preview is None or isinstance(preview, LivePreview) or converter is None or self._request is not None or self._timing
                or self._output.queued() < AHEAD_SECONDS * converter.to_rate / 2):
            return
        # Timed since it started: switch to a renderer that doesn't simulate ahead.
        try:
            if preview.retiming and not preview.retime():
                self._prefilling = True
                return
            self._prefilling = preview.prefill(round(PREFILL_STEP_SECONDS * preview.sample_rate))
        except Exception as error:
            with self._lock:
                if self._preview is preview:
                    self._fail(_message(error))
            return
        self._take_found(preview)

    def _take_found(self, preview: Preview) -> None:
        """Apply and cache a duration that rendering found (Preview.found)."""
        found = preview.found
        if found is None or self._duration is not None:
            return
        with self._lock:
            # Only after timing finished. Before that, _duration_known() picks it up.
            if self._preview is not preview or self._duration is not None or self._timing or self._timing_key is None:
                return
            self._timed(found, preview.sequence)
            session, key, state = self._timing_key
            self._found[key] = (state, found)
            self._found.move_to_end(key)
            while len(self._found) > MAX_FACTS:
                self._found.popitem(last=False)
            self._emit()

    def _report(self) -> None:
        """Publish position, keys and the end of the sound. Closes the device when idle."""
        now = time.monotonic()
        idle = False
        with self._lock:
            self._trim_kept()
            if self._status in ("playing", "loading") or self._output.sounding():
                self._idle_since = now
            elif now - self._idle_since > IDLE_SECONDS:
                idle = self._output.is_open or self._preview is not None
            preview = self._preview
            if isinstance(preview, LivePreview) and self._status == "paused":
                idle = False
            heard = None if preview is None else self._output.heard()
            if preview is not None and self._status == "playing" and self._complete and self._output.finished():
                if heard is not None:
                    self._position = heard[0].position(heard[1])
                self._status = "ended"
                self._preview = None
                self._clear_keys()
                self._emit()
            elif preview is not None and heard is not None:
                block, frame = heard
                position = block.position(frame)
                notes, tracks = block.keys(frame) if preview.sequence else ("", [])
                if ((position != self._position or notes != self._notes or tracks != self._note_tracks)
                        and now - self._reported >= REPORT_SECONDS):
                    self._position = position
                    self._notes, self._note_tracks = notes, tracks
                    self._emit()
            if idle:
                # A paused sound is prepared again on resume. Drop the kept audio too, it
                # can be dozens of MB.
                self._preview = None
                self._kept.clear()
                self._complete = False
                self._output.stop()
        if idle:
            # Not if a keyboard note started meanwhile.
            self._output.close(unless_sounding=True)


def _renderer_of(session: Session, sound: Any, tracks: list[int] | None, variation: Variation | None,
                 system: SoundSystem) -> Callable[..., Renderer | None]:
    """Return a renderer factory for Preview.

    The factory takes wait and timed. With wait=False it returns None instead of blocking
    on the archive lock. timed is the sound's Duration if known. The renderer then skips
    simulating ahead (pysar_core's renderer_for()).
    """
    def made(timed: Duration | None) -> Renderer:
        archive = sound.archive
        renderer = renderer_for(archive.model, sound.item, directory=archive.external_files,
                                tracks=tracks, variation=variation, system=system, timed=timed)
        # Load everything now. Rendering then doesn't touch the archive while it changes.
        renderer.load()
        return renderer

    def new_renderer(wait: bool = True, timed: Duration | None = None) -> Renderer | None:
        if not session.lock.acquire(blocking=wait):
            return None
        try:
            state = sound.archive.history.state
        finally:
            session.lock.release()
        # Build outside the lock: the first sound of a bank or sequence file decodes a lot,
        # and page calls wait for the lock. pysar_core only reads the archive. If an edit
        # landed meanwhile, build again under the lock.
        try:
            renderer: Renderer | None = made(timed)
        except Exception:
            renderer = None
        if not session.lock.acquire(blocking=wait):
            return None
        try:
            if renderer is None or sound.archive.history.state is not state:
                renderer = made(timed)
        finally:
            session.lock.release()
        if isinstance(renderer, SequenceRenderer):
            renderer.follow_keys()
        return renderer
    return new_renderer


def _read_ahead(session: Session, sound_id: int) -> None:
    """Pre-decode what a sound plays into pysar_core's caches.

    Skips streams, since they're decoded on every play anyway. Gives up if the archive
    lock is taken. Decoding runs outside the lock. pysar_core only reads the archive, and
    a sound started meanwhile waits for this decode instead of repeating it.
    """
    if not session.lock.acquire(blocking=False):
        return
    try:
        sound = session.sound(sound_id)
        if isinstance(sound, StreamSound):
            return
        model, item, where = sound.archive.model, sound.item, sound.archive.external_files
    except (PysarCoreError, SessionError, ValueError):
        return
    finally:
        session.lock.release()
    try:
        renderer_for(model, item, directory=where).load()
    except (PysarCoreError, ValueError, LookupError):
        pass


def _state_of(sessions: Sessions, session_id: str) -> object | None:
    """Return an archive's History.state, None if it's closed. Read without the lock."""
    try:
        return sessions.get(session_id).archive.history.state
    except SessionError:
        return None


def _kept_key(request: "_Request") -> str:
    """Return the _kept key: session, sound and selection."""
    return f"{request.session_id}/{request.sound_id}/{json.dumps(request.selection, sort_keys=True)}"


def _shared_duration(session: Session, sound_id: int) -> Duration | None:
    """Return a sequence's own-way duration from sequence_passes, None if unknown."""
    try:
        with session.lock:
            sound = session.sound(sound_id)
            if not isinstance(sound, SequenceSound):
                return None
            history, item = sound.archive.history, sound.item
            state = history.state
    except SessionError:
        return None
    return sequence_passes.known(history, state, item)


def _message(error: Exception) -> str:
    """Return the player's error text for error. Logs unexpected exceptions."""
    # pysar_core's errors explain themselves. Anything else is a bug worth a traceback.
    if not isinstance(error, (PysarCoreError, SessionError, ValueError)):
        logger.exception("sound failed to play", exc_info=error)
    return str(error) or type(error).__name__


def _is_number(value: Any) -> bool:
    return is_int(value) or isinstance(value, float)
