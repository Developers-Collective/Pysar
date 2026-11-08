"""Work out the sequence inspector's overview and the editor's score of a pass.

SequenceOverviews answers desktop.getSequenceOverview and desktop.getSequenceScore. An
overview (SequenceOverview in web/shared/sequences.ts) has a pass's length and loop as the
player bar shows them, its tempo, and per track the note count, key range, instruments,
when it sounds and roughly how loud. A score (sequence_score.py) ties every note to its
MML line and comes from the same pass.

A pass is one silent play-through from the start to the loop end or the end, like timing.
The length comes from the player bar's own timing so the two always agree. That timing
already plays the pass, and the overview takes it from sequence_passes.py instead of
playing again. Drafts are timed here the way Previews times them, then played again.

When the archive's timing worker processes cover its current state (simulations.py), they
time the sound and build its overview in one pass (own_overview()) and the thread only
waits. Nothing plays the sequence in the app process then, where it would compete with
playback for the GIL. Drafts, scores and overviews of an edited archive are worked out
here, in slices while a sound plays. A pass is capped at MAX_PASS_SECONDS of song and
WORK_SECONDS of work. Longer songs show tracks up to the cut while seconds and loop still
give the full length.

User-facing work goes first. The thread waits while scheduling.hold() is active (a sound
starting, the player bar timing) and checks again during a pass. It holds the session
lock only to look up the sound. pysar_core only reads the archive meanwhile, and a pass an
edit got in the way of is retried.

There's one request per kind (inspector, editor draft, score). A new one answers the
previous one of its kind with None and stops its work. Results are cached per
History.state. Every edit changes it and undo/redo bring old ones back. Scores are big, so
fewer are cached.
"""

import hashlib
import logging
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any, cast

from gui_lib import Window
from pysar_core import PysarCoreError, SequenceSound, Variation
from pysar_core.errors import MmlError
from pysar_core.formats.nitro.sbnk import INST_NOISE, INST_PSG
from pysar_core.model import sources
from pysar_core.model.capabilities import capabilities_of
from pysar_core.playback.options import OWN_WAY
from pysar_core.playback.sequences import banks_of, sequence_player
from pysar_core.rendering.engine import file_values
from pysar_core.rendering.instruments import Banks
from pysar_core.sequence.commands import FULL_VOLUME
from pysar_core.sequence.events import (Event, NoteOff, NoteOn, PlayerChange, PlayerParameter, TrackChange,
                                     TrackParameter, TrackStart)
from pysar_core.sequence.player import Player
from pysar_core.sequence.playing import DEFAULT_MAX_TICKS, DEFAULT_TEMPO
from pysar_core.sequence.tracks import MAX_VELOCITY
from pysar_core.sounds.timing import Duration

from pysar.ui.playback import empty_sounds, scheduling, simulations, timing_workers
from pysar.ui.sequences import listings, sequence_passes, sequence_score
from pysar.ui.common import UserError, index_of, is_int, sound_name
from pysar.ui.playback.preview_drafts import audition_sound
from pysar.ui.playback.preview_selection import duration_key as _duration_key
from pysar.ui.playback.previews import Previews
from pysar.ui.playback.timing_jobs import duration as _duration
from pysar.ui.sequences.mml_text import MAX_SOURCE, Reading
from pysar.ui.sequences.sequence_passes import Voices
from pysar.ui.sequences.sequence_score import (draft_reading, note_end, round_seconds, score_of, source_reading,
                                               tracer_of)
from pysar.ui.sequences.sequences import draft_variation, fingerprint
from pysar.ui.archives.sessions import Session, SessionError, Sessions

logger = logging.getLogger(__name__)

# Most spans per track and tempo changes per pass sent to the page. Closer ones are merged.
MAX_SPANS = 64
MAX_TEMPOS = 128
# Pass limits: seconds of song, and seconds of work not counting waits for the user's sound
MAX_PASS_SECONDS = 600.0
WORK_SECONDS = 2.0
# How often to check for user work or a newer request, during a pass and while waiting on workers
CHECK_SECONDS = 0.002
POOL_CHECK_SECONDS = 0.05
# The longest the page's call waits for an answer
WAIT_SECONDS = 20.0
# Overview cache: sounds, and archive states per sound (for undo and redo)
MAX_OVERVIEWS = 64
KEPT_STATES = 4
# Score cache. Scores can be a few megabytes each.
MAX_SCORES = 8
KEPT_SCORE_STATES = 2
# Tries before giving up on an archive that keeps changing during the pass
ATTEMPTS = 3

# (session ID, sound ID, draft digest or None)
_Key = tuple[str, int, str | None]


class _Stopped(Exception):
    """A newer request replaced the one being worked out."""


@dataclass(frozen=True, slots=True)
class _Draft:
    """An editor draft to play from a label, with the fingerprint of the sequence it came from."""

    source: str
    label: str
    fingerprint: str

    def digest(self) -> str:
        return hashlib.sha256(f"{self.label}\0{self.fingerprint}\0{self.source}".encode()).hexdigest()


@dataclass(eq=False)
class _Request:
    """A request the page is waiting on."""

    session: Session
    sound_id: int
    draft: _Draft | None
    key: _Key
    # The archive's History.state at the time of asking
    state: object
    # scored asks for the SequenceScore instead of the overview. prepared is a draft score's
    # already-read draft.
    scored: bool = False
    prepared: tuple[Variation, Reading] | None = None
    asked: float = field(default_factory=time.monotonic)
    done: threading.Event = field(default_factory=threading.Event)
    answer: Any = None
    stopped: bool = False

    @property
    def kind(self) -> str:
        """Get the request's kind. A new request replaces the previous one of its kind."""
        return "score" if self.scored else "inspector" if self.draft is None else "editor"


class SequenceOverviews:
    """Serve sequence overviews and scores from one background thread."""

    def __init__(self, sessions: Sessions, previews: Previews | None = None) -> None:
        self._sessions = sessions
        # The player bar's timing. Without it, sounds are timed here.
        self._previews = previews
        # Guards everything below. The thread waits on _wake for work.
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        # The newest unstarted request per kind, and the one in progress
        self._pending: dict[str, _Request] = {}
        self._running: _Request | None = None
        # Per key: [(state, result)], newest first. States compare by identity.
        self._known: OrderedDict[_Key, list[tuple[object, dict[str, Any]]]] = OrderedDict()
        self._scores: OrderedDict[_Key, list[tuple[object, dict[str, Any]]]] = OrderedDict()
        self._thread: threading.Thread | None = None

    def expose(self, window: Window) -> None:
        """Let the window's page get overviews and scores.

        The page calls these as desktop.<name> with its arguments in order as `args`.
        """
        window.content.expose("desktop.getSequenceOverview", lambda args: self.overview(*args))
        window.content.expose("desktop.getSequenceScore", lambda args: self.score(*args))

    def close_session(self, session_id: str) -> None:
        """Cancel work and release scores for an archive whose tab closed."""
        with self._lock:
            for kind, request in list(self._pending.items()):
                if request.session.id == session_id:
                    request.stopped = True
                    _answer(request, None)
                    del self._pending[kind]
            if self._running is not None and self._running.session.id == session_id:
                self._running.stopped = True
                _answer(self._running, None)
            for cache in (self._known, self._scores):
                for key in [key for key in cache if key[0] == session_id]:
                    del cache[key]

    def overview(self, session_id: str, sound_id: int, draft: Any = None) -> dict[str, Any] | None:
        """Get the SequenceOverview of a sound, or of an editor draft.

        Args:
            draft: A SequenceApplyRequest. It plays from its focusLabel, else its entryLabel.

        Returns:
            The overview, an {"error": ...} result for the page, or None if the archive or
            sound is gone or a newer request replaced this one.
        """
        return self._get(session_id, sound_id, draft, scored=False)

    def score(self, session_id: str, sound_id: int, draft: Any = None) -> dict[str, Any] | None:
        """Get the SequenceScore of a sound's pass, or of a draft's, by the text's lines.

        Lines are getSequenceSource's, or the draft's. Returns like overview().
        """
        return self._get(session_id, sound_id, draft, scored=True)

    def _get(self, session_id: str, sound_id: int, draft: Any, scored: bool) -> dict[str, Any] | None:
        if not is_int(sound_id):
            raise ValueError(f"sound_id must be an int, got {sound_id!r}")
        way = _draft_of(draft)
        try:
            session = self._sessions.get(session_id)
            with session.lock:
                sound = session.sound(sound_id)
                if not isinstance(sound, SequenceSound):
                    return {"error": f"{sound_name(sound_id, sound)} isn't a sequence sound."}
                if way is not None and fingerprint(sound) != way.fingerprint:
                    return {"error": "The sequence changed. Reopen it to preview the draft."}
                key = (session.id, sound_id, None if way is None else way.digest())
                state = session.archive.history.state
                known = self._known_for(key, state, scored)
                if known is not None:
                    return known
                # Skip the pass for a sound that plays nothing
                if way is None and empty_sounds.why_empty(sound_id, sound) is not None:
                    return self._remember(key, state, sequence_score.nothing() if scored else _nothing(), scored)
        except SessionError:
            return None
        prepared = None
        if scored and way is not None:
            # Read the draft now so a mistake shows even while the thread is busy.
            # Earlier score requests are dropped.
            try:
                prepared = _draft_reading(session, sound_id, way)
            except (PysarCoreError, ValueError) as error:
                self._supersede("score")
                return {"error": str(error) or type(error).__name__}
        request = self._ask(_Request(session, sound_id, way, key, state, scored, prepared))
        request.done.wait(WAIT_SECONDS)
        return request.answer

    def _ask(self, request: _Request) -> _Request:
        """Queue a request, replacing the previous one of its kind.

        Returns:
            The request to wait on: an identical pending or running one, else this one.
        """
        kind = request.kind
        with self._lock:
            running = self._running
            if running is not None and _same(running, request) and not running.stopped:
                return running
            pending = self._pending.get(kind)
            if pending is not None and _same(pending, request):
                return pending
            if pending is not None:
                _answer(pending, None)
            if running is not None and running.kind == kind:
                # Release its waiter now. The thread stops at its next check.
                running.stopped = True
                _answer(running, None)
            self._pending[kind] = request
            if self._thread is None:
                self._thread = threading.Thread(target=self._work, name="pysar-sequence-overviews", daemon=True)
                self._thread.start()
            self._wake.notify()
        return request

    def _supersede(self, kind: str) -> None:
        """Answer a kind's pending request with None and stop its running one."""
        with self._lock:
            pending = self._pending.pop(kind, None)
            if pending is not None:
                _answer(pending, None)
            if self._running is not None and self._running.kind == kind:
                self._running.stopped = True
                _answer(self._running, None)

    def _work(self) -> None:
        while True:
            with self._lock:
                while not self._pending:
                    self._wake.wait()
                # Newest request first. A score also yields its pass's overview, so it wins
                # over an overview of the same pass.
                kind = max(self._pending, key=lambda each: self._pending[each].asked)
                score = self._pending.get("score")
                if score is not None and _same_pass(score, self._pending[kind]):
                    kind = "score"
                request = self._running = self._pending.pop(kind)
            try:
                answer = self._work_out(request)
            except _Stopped:
                answer = None
            except Exception as error:
                logger.exception("working out the overview of sound %s failed", request.sound_id)
                answer = {"error": str(error) or type(error).__name__}
            with self._lock:
                self._running = None
                _answer(request, None if request.stopped else answer)
            del request, score, answer

    def _work_out(self, request: _Request) -> dict[str, Any] | None:
        session, draft, scored = request.session, request.draft, request.scored
        if draft is None and not scored:
            # The timing workers build the overview while timing the sound
            found = self._from_pool(request)
            if found is not None:
                return found
        _step_aside(request)
        try:
            variation, reading = _draft_way(request)
        except (PysarCoreError, ValueError) as error:
            return {"error": str(error) or type(error).__name__}
        for _ in range(ATTEMPTS):
            _step_aside(request)
            try:
                with session.lock:
                    state = session.archive.history.state
                    known = self._known_for(request.key, state, scored)
                    if known is not None:
                        return known
                    sound = session.sound(request.sound_id)
                    if not isinstance(sound, SequenceSound):
                        # The ID points at another sound by now, after an undo say
                        return {"error": f"{sound_name(request.sound_id, sound)} isn't a sequence sound."}
                    if variation is not None:
                        # A draft plays with the banks of the sound starting at its label, like Previews
                        sound = session.sound(audition_sound(session, request.sound_id, variation.start or ""))
                    elif scored:
                        # A sound's own score uses the lines of the editor's MML
                        reading = source_reading(sound)
                    banks = _bank_names(sound)
            except SessionError:
                return None
            except (PysarCoreError, ValueError) as error:
                return {"error": str(error) or type(error).__name__}
            try:
                # Time it here in one go, sliced while a sound plays
                with simulations.sliced():
                    duration = self._duration(session, request.sound_id, sound, variation)
                _step_aside(request)
                overview, score = _pass(request, sound, variation, duration, banks, reading)
            except (PysarCoreError, ValueError) as error:
                # A concurrent edit can break the read. Retry if the state changed.
                if session.archive.history.state is not state:
                    continue
                return {"error": str(error) or type(error).__name__}
            with session.lock:
                if session.archive.history.state is not state:
                    continue
            return self._remember_pass(request.key, state, overview, score)
        return {"error": "The archive changed while loading the overview."}

    def _remember_pass(self, key: _Key, state: object, overview: dict[str, Any],
                       score: dict[str, Any] | None) -> dict[str, Any]:
        """Cache a pass's overview and its score if any.

        Returns:
            The score if there is one, else the overview.
        """
        if self._known_for(key, state, False) is None:
            self._remember(key, state, overview, False)
        return self._remember(key, state, score, True) if score is not None else overview

    def _from_pool(self, request: _Request) -> dict[str, Any] | None:
        """Get a sound's overview from the timing workers (simulations.time_sound()).

        Returns None when the workers don't cover the archive's current state. The caller
        then works it out here.

        Raises:
            _Stopped: If a newer request came. The workers still finish for next time.
        """
        session = request.session
        state = session.archive.history.state
        if state is not request.state:
            return None
        known = simulations.overview_of(session, request.sound_id)
        if known is not None:
            return self._remember(request.key, state, known)
        done = threading.Event()
        answers: list[timing_workers.Answer] = []

        def answered(answer: timing_workers.Answer) -> None:
            answers.append(answer)
            done.set()

        if not simulations.time_sound(session, request.sound_id, answered, timing_workers.SELECTED):
            return None
        while not done.wait(POOL_CHECK_SECONDS):
            if request.stopped:
                raise _Stopped
        answer = answers[0]
        if answer.lost:
            return None
        overview = answer.value[1] if answer.error is None and isinstance(answer.value, tuple) else None
        if not isinstance(overview, dict):
            overview = {"error": answer.error or "Couldn't load the overview."}
        if session.archive.history.state is not state:
            return None
        return self._remember(request.key, state, overview)

    def _duration(self, session: Session, sound_id: int, sound: SequenceSound,
                  variation: Variation | None) -> Duration | None:
        """Get the duration the player bar shows, None if it can't be timed.

        Previews times the sound's own way and caches it for both. Drafts are timed here
        the way Previews times them.
        """
        if variation is None and self._previews is not None:
            self._previews.duration(session.id, sound_id)
            found = self._previews.known_duration_for(session, _duration_key(session, sound_id, {}))
            if found is not None:
                return found
        try:
            return _duration(sound, variation)
        except PysarCoreError:
            return None

    def _known_for(self, key: _Key, state: object, scored: bool = False) -> dict[str, Any] | None:
        """Look up a cached overview or score for the key and state."""
        known = self._scores if scored else self._known
        with self._lock:
            states = known.get(key)
            found = next((overview for each, overview in states or () if each is state), None)
            if found is not None:
                known.move_to_end(key)
            return found

    def _remember(self, key: _Key, state: object, overview: dict[str, Any], scored: bool = False) -> dict[str, Any]:
        open_ids = {session.id for session in self._sessions.all()}
        known, most, kept = ((self._scores, MAX_SCORES, KEPT_SCORE_STATES) if scored
                             else (self._known, MAX_OVERVIEWS, KEPT_STATES))
        with self._lock:
            # Drop entries of archives closed since
            for gone in [each for each in known if each[0] not in open_ids]:
                del known[gone]
            if key[0] not in open_ids:
                return overview
            states = known.setdefault(key, [])
            states.insert(0, (state, overview))
            del states[kept:]
            known.move_to_end(key)
            while len(known) > most:
                known.popitem(last=False)
        return overview


def _same(request: _Request, other: _Request) -> bool:
    return _same_pass(request, other) and request.scored == other.scored


def _same_pass(request: _Request, other: _Request) -> bool:
    """Whether two requests need the same pass, regardless of overview or score."""
    return request.key == other.key and request.state is other.state


def _answer(request: _Request, answer: Any) -> None:
    request.answer = answer
    request.done.set()


def _draft_way(request: _Request) -> tuple[Variation | None, Reading | None]:
    """Get how a request's draft plays, and the draft's Reading for a score.

    Both are None for the sound's own way.

    Raises:
        PysarCoreError: If the draft can't be read.
        UserError: If the draft has mistakes or lacks the label.
    """
    session, draft = request.session, request.draft
    reading: Reading | None = None
    if draft is None:
        variation = None
    elif request.scored:
        variation, reading = request.prepared or _draft_reading(session, request.sound_id, draft)
    else:
        variation = _variation(session, request.sound_id, draft)
    return variation, reading


def _step_aside(request: _Request) -> None:
    """Wait while scheduling.hold() is active, like a sound starting or the player bar timing.

    Raises:
        _Stopped: If a newer request replaced this one.
    """
    if request.stopped:
        raise _Stopped
    scheduling.wait_while_held()
    if request.stopped:
        raise _Stopped


def own_overview(sound: SequenceSound, sound_id: int) -> tuple[Duration | None, dict[str, Any]]:
    """Time a sound and build its overview from one pass, for a timing worker process.

    Called from playback/timing_workers.py. The worker sends both back.

    Returns:
        The duration (None if it can't be timed) and the overview or an {"error": ...} result.
    """
    if empty_sounds.why_empty(sound_id, sound) is not None:
        return None, _nothing()
    try:
        duration: Duration | None = _duration(sound, None)
    except PysarCoreError:
        duration = None
    request = cast(_Request, _Alone(sound_id))
    try:
        overview, _ = _pass(request, sound, None, duration, _bank_names(sound))
    except (PysarCoreError, ValueError) as error:
        return duration, {"error": str(error) or type(error).__name__}
    return duration, overview


@dataclass
class _Alone:
    """A stand-in request that never stops, for own_overview()."""
    sound_id: int
    stopped: bool = False


@dataclass(slots=True)
class _Track:
    """What a track played in a pass."""

    number: int
    notes: int = 0
    low: int | None = None
    high: int | None = None
    # Current volumes as set by events
    volume: int = FULL_VOLUME
    volume2: int = FULL_VOLUME
    # Sum of loudness times sounding time, and total sounding time
    loudness: float = 0.0
    sounding: float = 0.0
    spans: list[list[float]] = field(default_factory=list)


def _pass(request: _Request, sound: SequenceSound, variation: Variation | None, duration: Duration | None,
          banks: dict[int, str | None], reading: Reading | None = None) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Play a sound's sequence silently once and build its overview.

    Returns:
        The overview, and the score if reading is given, else None.
    """
    # Reuse the timing's pass (sequence_passes.py) unless it ran longer than a pass may
    timed = None if variation is not None or reading is not None else sequence_passes.take_pass(sound)
    if timed is not None and timed.played < MAX_PASS_SECONDS:
        return _overview(timed.events, timed.voices, duration, banks, timed.played), None
    model, item = sound.archive.model, sound.item
    voices = Voices(banks_of(model, item))
    # The same player the duration uses, with voices that record what they're asked
    player = sequence_player(model, item, variation or OWN_WAY, voices=cast(Any, voices))
    tracer = None if reading is None else tracer_of(player, reading)
    # Damaged banks can hold instrument values the game would refuse
    with file_values():
        events, cut = _play(request, player)
    overview = _overview(events, voices, duration, banks, player.time, cut)
    if tracer is None:
        return overview, None
    return overview, score_of(events, tracer, voices.lengths, overview, _until(duration, player.time))


def _play(request: _Request, player: Player) -> tuple[list[Event], bool]:
    """Play a pass like pysar_core's perform() with loops=0.

    Returns:
        The events, and True if MAX_PASS_SECONDS or WORK_SECONDS cut the pass short.
    """
    events: list[Event] = []
    worked = 0.0
    since = time.monotonic()
    while not player.ended and player.tick < DEFAULT_MAX_TICKS and player.time < MAX_PASS_SECONDS:
        loop = player.loop
        if loop is not None and player.tick >= loop.end_tick:
            break
        events += player.step()
        # Skip idle ticks at once, but not past the loop end
        loop = player.loop
        last = DEFAULT_MAX_TICKS if loop is None else min(DEFAULT_MAX_TICKS, loop.end_tick)
        player.skip(player.idle_ticks(last - player.tick))
        now = time.monotonic()
        if now - since >= CHECK_SECONDS:
            worked += now - since
            if worked >= WORK_SECONDS:
                logger.info("overview of sound %s stops %.0f s into the song", request.sound_id, player.time)
                return events, True
            _step_aside(request)
            # Yield after each CHECK_SECONDS slice while a sound plays
            simulations.rest()
            since = time.monotonic()
    return events, not player.ended and player.time >= MAX_PASS_SECONDS


def _overview(events: list[Event], voices: Voices, duration: Duration | None, banks: dict[int, str | None],
              played: float, cut: bool = False) -> dict[str, Any]:
    """Build the page's SequenceOverview of a pass.

    Args:
        played: How far the player got, in seconds. See _until() for where notes still
            sounding end.
        cut: Whether the pass was cut short for taking too long.
    """
    seconds = None if duration is None else duration.seconds
    holds = duration is not None and duration.holds
    until = _until(duration, played)
    tracks, tempo = _tracks(events, voices, until)
    loop = None if duration is None else duration.loop
    return {
        "seconds": None if seconds is None else round_seconds(seconds),
        # Like the player bar, treat a zero-length loop as none
        "loop": ({"start": round_seconds(loop[0]), "end": round_seconds(loop[1])}
                 if loop is not None and loop[1] > loop[0] else None),
        "holds": holds,
        # Where a cut pass stopped. Its tempo and tracks go up to here.
        "cut": round_seconds(played) if cut else None,
        "tempo": _tempo(tempo, until),
        "tracks": [_track(tracks[number], voices, banks, until) for number in sorted(tracks)],
    }


def _tracks(events: list[Event], voices: Voices, until: float) -> tuple[dict[int, _Track], list[tuple[float, int]]]:
    """Collect each track's notes and the pass's tempo changes.

    Notes still sounding end at until.
    """
    tracks: dict[int, _Track] = {}
    tempo: list[tuple[float, int]] = []
    main_volume = FULL_VOLUME
    # By voice: [start, end, track, loudness]
    notes: dict[int, list[Any]] = {}
    for event in events:
        if isinstance(event, NoteOn):
            track = tracks.get(event.track) or tracks.setdefault(event.track, _Track(event.track))
            key = event.key
            track.low = key if track.low is None else min(track.low, key)
            track.high = key if track.high is None else max(track.high, key)
            # A note continued with another key (a tie, say) counts once
            if not event.continues:
                track.notes += 1
                loudness = (event.velocity / MAX_VELOCITY * track.volume / FULL_VOLUME * track.volume2 / FULL_VOLUME
                            * main_volume / FULL_VOLUME)
                notes[event.voice] = [event.time, None, track, loudness]
        elif isinstance(event, NoteOff):
            note = notes.get(event.voice)
            # Release starts, or the note stops at once
            if note is not None and note[1] is None:
                note[1] = event.time
        elif isinstance(event, TrackChange):
            if event.parameter is TrackParameter.VOLUME or event.parameter is TrackParameter.VOLUME2:
                track = tracks.get(event.track) or tracks.setdefault(event.track, _Track(event.track))
                if event.parameter is TrackParameter.VOLUME:
                    track.volume = event.value
                else:
                    track.volume2 = event.value
        elif isinstance(event, PlayerChange):
            if event.parameter is PlayerParameter.TEMPO:
                tempo.append((event.time, event.value))
            elif event.parameter is PlayerParameter.MAIN_VOLUME:
                main_volume = event.value
        elif isinstance(event, TrackStart):
            tracks.setdefault(event.track, _Track(event.track))
    for voice, (start, end, track, loudness) in notes.items():
        # Ends at release, the wave's own end or until
        end = note_end(start, end, voices.lengths.get(voice), until)
        start = min(start, end)
        track.spans.append([start, end])
        track.loudness += loudness * (end - start)
        track.sounding += end - start
    return tracks, tempo


def _until(duration: Duration | None, played: float) -> float:
    """Get where notes still sounding at the end of a pass end.

    Normally where the player stopped. For a sound that holds its notes until the game
    stops it, it's the duration's end once the notes have gone through their loop, unless
    the pass was cut short first. That can be before where the player stopped when the loop
    only re-ties held notes.
    """
    seconds = None if duration is None else duration.seconds
    if duration is not None and duration.holds and seconds is not None:
        if seconds <= played:
            return seconds
        if played < MAX_PASS_SECONDS:
            return max(played, seconds)
    return played


def _track(track: _Track, voices: Voices, banks: dict[int, str | None], until: float) -> dict[str, Any]:
    """Build a track's SequenceTrackOverview."""
    spans, covered = _spans(track.spans)
    # Average loudness while sounding, scaled by the fraction of the pass that sounds
    loudness = track.loudness / track.sounding if track.sounding > 0 else 0.0
    level = loudness * covered / until if until > 0 else 0.0
    labels: dict[tuple[int, int], tuple[str | None, str | None]] = {}
    programs = []
    for bank, program in voices.programs.get(track.number, ()):
        if (bank, program) not in labels:
            labels[bank, program] = (_instrument(voices.banks, bank, program), _stored_as(voices.banks, bank, program))
        label, stored = labels[bank, program]
        programs.append({"program": program, "bank": banks.get(bank), "label": label,
                         **({"stored": stored} if stored else {})})
    return {
        "track": track.number,
        "notes": track.notes,
        "lowKey": track.low,
        "highKey": track.high,
        "programs": programs,
        "spans": [[round_seconds(start), round_seconds(end)] for start, end in spans],
        "level": round(min(max(level, 0.0), 1.0), 3),
    }


def _spans(spans: list[list[float]]) -> tuple[list[list[float]], float]:
    """Merge a track's note spans into at most MAX_SPANS, closing the shortest gaps.

    Returns:
        The spans, and the total sounding time before closing gaps.
    """
    merged: list[list[float]] = []
    for start, end in sorted(spans):
        if merged and start <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    covered = sum(end - start for start, end in merged)
    if len(merged) > MAX_SPANS:
        # Keep the widest gaps
        gaps = sorted(range(1, len(merged)), key=lambda after: merged[after][0] - merged[after - 1][1], reverse=True)
        cuts = sorted(gaps[:MAX_SPANS - 1])
        merged = [[merged[first][0], merged[last - 1][1]]
                  for first, last in zip([0, *cuts], [*cuts, len(merged)], strict=True)]
    return merged, covered


def _tempo(changes: list[tuple[float, int]], until: float) -> list[dict[str, Any]]:
    """Build a pass's tempo map from (seconds, BPM) changes.

    It starts at 0 and has about MAX_TEMPOS entries at most. A change closer than
    until / MAX_TEMPOS to the previous one replaces it. This thins out gradual ramps.
    """
    closest = until / MAX_TEMPOS
    kept: list[list[Any]] = []
    for at, bpm in changes:
        if kept and kept[-1][1] == bpm:
            continue
        # Never move the tempo at 0
        if kept and (at == kept[-1][0] or at - kept[-1][0] < closest and kept[-1][0] > 0):
            kept[-1][1] = bpm
            if len(kept) > 1 and kept[-2][1] == bpm:
                kept.pop()
            continue
        kept.append([at, bpm])
    if not kept or kept[0][0] > 0:
        kept.insert(0, [0.0, DEFAULT_TEMPO])
    return [{"at": round_seconds(at), "bpm": bpm} for at, bpm in kept]


def _nothing() -> dict[str, Any]:
    """Get the overview of a sound that plays nothing."""
    return {"seconds": 0, "loop": None, "holds": False, "cut": None, "tempo": [{"at": 0, "bpm": DEFAULT_TEMPO}],
            "tracks": []}


def _bank_names(sound: SequenceSound) -> dict[int, str | None]:
    """Map the bank numbers a sound's notes use to the inspector's bank names.

    Numbers are slots, with None for an empty slot. In archives whose sequences pick any
    bank of the archive (archive_banks, as in JAudio2) they're the banks' own numbers.
    Call with the session's lock held.
    """
    model = sound.archive.model
    banks = model.banks
    named = (enumerate(sound.item.banks) if not capabilities_of(model).archive_banks
             else sources.numbered_banks(model).items())
    return {number: None if bank is None else bank.name or f"BANK_{index_of(banks, bank)}" for number, bank in named}


# pysar_core ProgramKind values. KIND_LABELS show as is and SINGLE_KINDS play one wave.
# KEY_REGIONS can be a drum set or a key split. The bank doesn't say.
KIND_LABELS = {"psg": "PSG", "noise": "Noise", "drum set": "Drum set", "key split": "Key split",
               "velocity split": "Velocity split"}
SINGLE_KINDS = frozenset({"single", "direct pcm"})
KEY_REGIONS = "key regions"


def _instrument(banks: Banks, slot: int, program: int) -> str | None:
    """Label what a program plays in a word or two, None for an empty bank slot.

    Uses the kind the bank file stores (pysar_core's Bank.kinds). Wii banks from version
    1.0 and newer platforms only say "key regions". There one key per region is a drum
    set, several regions a key split and a single region whatever it plays. Banks without
    kinds, like a SoundFont, are judged by their regions alone. Waves have no names, so a
    wave is labelled by its number as in the bank's wave list.
    """
    instruments = banks.bank(slot)
    if instruments is None:
        return None
    bank = instruments.bank
    regions = bank.programs[program] if 0 <= program < len(bank.programs) else None
    if not regions:
        return "No instrument"
    kind = _kind(bank, program)
    waves = {velocity.instrument.wave for region in regions for velocity in region.velocities}
    # A DS key split with one range over all keys plays like its single wave. Label it by
    # the wave. _stored_as() reports the stored kind.
    if _whole_key_split(kind, regions, waves):
        return _wave(bank.waves, min(waves))
    if kind in KIND_LABELS:
        return KIND_LABELS[kind]
    if kind in SINGLE_KINDS:
        return _wave(bank.waves, min(waves))
    # One key per region, like DS drum sets and Wii key tables
    if all(len(region.keys) == 1 for region in regions):
        return "Drum set"
    if kind == KEY_REGIONS:
        if len(regions) > 1:
            return "Key split"
        return "Velocity split" if len(regions[0].velocities) > 1 else _wave(bank.waves, min(waves))
    if len(waves) == 1:
        return _wave(bank.waves, waves.pop())
    return "Key split" if len(regions) > 1 else "Velocity split"


def _whole_key_split(kind: str | None, regions: Any, waves: set[Any]) -> bool:
    """Whether a program is a key split with one range over all 128 keys and a single wave."""
    return kind == "key split" and len(regions) == 1 and len(regions[0].keys) == 128 and len(waves) == 1


def _stored_as(banks: Banks, slot: int, program: int) -> str | None:
    """Get the stored kind when _instrument()'s label differs from it, for the hover hint.

    Only the whole-range key split case differs ("Key split"). None otherwise.
    """
    instruments = banks.bank(slot)
    if instruments is None:
        return None
    bank = instruments.bank
    regions = bank.programs[program] if 0 <= program < len(bank.programs) else None
    if not regions:
        return None
    waves = {velocity.instrument.wave for region in regions for velocity in region.velocities}
    return KIND_LABELS["key split"] if _whole_key_split(_kind(bank, program), regions, waves) else None


def _kind(bank: Any, program: int) -> str | None:
    """Get the ProgramKind value the bank file stores for a program, None if unknown."""
    kind = bank.kind(program)
    return None if kind is None else kind.value


def _wave(waves: Any, index: int) -> str:
    """Label a bank wave: PSG or Noise for the DS's generated waves, else its number.

    DS banks number PSG squares and noise among their waves (BankWaves.psg_data).
    """
    psg = getattr(waves, "psg_data", None)
    found = psg(index) if psg is not None else None
    if found is not None and found[0] == INST_PSG:
        return "PSG"
    if found is not None and found[0] == INST_NOISE:
        return "Noise"
    return f"Wave {index}"


def _draft_of(draft: Any) -> _Draft | None:
    """Validate the editor's draft (a SequenceApplyRequest).

    It plays from its focusLabel, else its entryLabel, like prepareSequencePreview.
    """
    if draft is None:
        return None
    if not isinstance(draft, dict):
        raise ValueError(f"expected a SequenceApplyRequest draft, got {type(draft).__name__}")
    source, stamp = draft.get("source"), draft.get("fingerprint")
    label = draft.get("focusLabel") or draft.get("entryLabel")
    if not isinstance(source, str) or len(source) > MAX_SOURCE or not isinstance(stamp, str):
        raise ValueError(f"draft needs a string fingerprint and a source of up to {MAX_SOURCE} characters")
    if not isinstance(label, str) or not label:
        raise ValueError(f"draft needs a focusLabel or entryLabel, got {label!r}")
    return _Draft(source, label, stamp)


def _variation(session: Session, sound_id: int, draft: _Draft) -> Variation:
    """Get how a sound plays a draft (sequences.draft_variation()).

    Raises:
        UserError: For the first mistake in the text, or if it lacks the label.
    """
    try:
        with session.lock:
            return draft_variation(session.archive, draft.source, draft.label, _jaiseq_sound(session, sound_id))
    except MmlError as error:
        line, message = error.mistakes[0]
        raise UserError(f"Line {line}: {message}") from None


def _draft_reading(session: Session, sound_id: int, draft: _Draft) -> tuple[Variation, Reading]:
    """Get how a sound plays a draft and the draft's Reading (draft_reading())."""
    with session.lock:
        return draft_reading(session.archive, draft.source, draft.label, _jaiseq_sound(session, sound_id))


def _jaiseq_sound(session: Session, sound_id: int) -> SequenceSound | None:
    """Get the sound if it's JaiSeq, else None.

    JaiSeq drafts play the way their sound does. Call with the session's lock held.
    """
    try:
        sound = session.sound(sound_id)
    except (SessionError, ValueError, IndexError):
        return None
    return sound if isinstance(sound, SequenceSound) and listings.listed(sound) else None
