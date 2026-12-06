import logging
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, cast

from gui_lib import Window
from pysar_core import PysarCoreError, SequenceSound, Variation
from pysar_core.playback.options import OWN_WAY
from pysar_core.playback.sequences import banks_of, sequence_player
from pysar_core.playback.timing import timed_performance
from pysar_core.rendering.engine import file_values
from pysar_core.rendering.instruments import Banks
from pysar_core.sequence.events import Event
from pysar_core.sequence.player import Player
from pysar_core.sequence.playing import DEFAULT_MAX_TICKS, Performance, performance_of
from pysar_core.sounds.timing import Duration

from pysar.ui.common import expose_rpcs, is_int, rpc, sound_name
from pysar.ui.playback import empty_sounds, scheduling, simulations
from pysar.ui.playback.preview_drafts import audition_sound
from pysar.ui.playback.preview_facts import duration as _duration
from pysar.ui.playback.preview_selection import duration_key as _duration_key
from pysar.ui.playback.preview_selection import variation_of as picked_variation
from pysar.ui.playback.previews import Previews
from pysar.ui.sequences import sequence_passes, sequence_score
from pysar.ui.sequences.mml_text import Reading
from pysar.ui.sequences.overview_requests import (
    Cut,
    Key,
    Request,
    RequestQueue,
    Stopped,
    draft_of,
    draft_score_reading,
    draft_way,
    pool_overview,
)
from pysar.ui.sequences.overview_tracks import (
    MAX_PASS_SECONDS,
    MAX_SPANS,
    MAX_TEMPOS,
    _spans,
    _tempo,
    bank_names,
    nothing,
    played_until,
    shaped_overview,
)
from pysar.ui.sequences.score_readings import source_reading
from pysar.ui.sequences.sequence_passes import Voices
from pysar.ui.sequences.sequence_score import ScoreTracer, score_of, tracer_of
from pysar.ui.sequences.sequences import fingerprint
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.wording.errors import failed

logger = logging.getLogger(__name__)

# Re-exported from overview_tracks for tests.
__all__ = ["MAX_PASS_SECONDS", "MAX_SPANS", "MAX_TEMPOS", "_spans", "_tempo"]

# Per-pass work budget, polling cadence and page call timeout, in seconds.
WORK_SECONDS = 2.0
CHECK_SECONDS = 0.002
WAIT_SECONDS = 20.0

# LRU capacities for cached overviews and larger per-line scores.
MAX_OVERVIEWS = 64
KEPT_STATES = 4
MAX_SCORES = 8
KEPT_SCORE_STATES = 2

# Retries before failing when concurrent edits mutate the archive mid-pass.
ATTEMPTS = 3


class SequenceOverviews:
    """A service that simulates sequences for their overviews and scores.

    Requests run on a background worker. Results are cached by sound, draft
    and archive history state. Existing player durations and captured timing
    passes are reused when available to avoid repeating work.
    """

    def __init__(self, sessions: Sessions, previews: Previews | None = None) -> None:
        self._sessions = sessions
        self._previews = previews
        self._queue = RequestQueue("pysar-sequence-overviews", self._work_out)

        # Guard both caches. Each entry holds (state, result) pairs in newest
        # first order. Archive states compare by identity.
        self._lock = threading.Lock()
        self._known: OrderedDict[Key, list[tuple[object, dict[str, Any]]]] = OrderedDict()
        self._scores: OrderedDict[Key, list[tuple[object, dict[str, Any]]]] = OrderedDict()

    def expose(self, window: Window) -> None:
        """Expose desktop.getSequenceOverview and desktop.getSequenceScore."""
        expose_rpcs(self, window)

    def close_session(self, session_id: str) -> None:
        """Cancel work and clear cached results for a closed session."""
        self._queue.stop_session(session_id)
        with self._lock:
            for cache in (self._known, self._scores):
                for key in tuple(cache):
                    if key[0] == session_id:
                        del cache[key]

    @rpc("desktop.getSequenceOverview")
    def overview(
        self, session_id: str, sound_id: int, draft: Any = None, variation: Any = None
    ) -> dict[str, Any] | None:
        """Return the SequenceOverview of a sound or an editor draft.

        Args:
            draft: Optional SequenceApplyRequest payload. Plays from focusLabel
                when set, else entryLabel.
            variation: The ID of one of the sound's playback variations, as
                the player's picker lists them, like "d2=3". The overview
                then shows what that variation plays and how long it is.
                None uses the sound's default playback settings. This argument
                is ignored when a draft is provided.

        Returns:
            The overview payload, an {"error": ...} payload, or None if the
            session closed, a newer request replaced this one or the request
            timed out.
        """
        picked = None
        if isinstance(variation, str) and variation and draft is None:
            picked = variation

        return self._get(session_id, sound_id, draft, scored=False, picked=picked)

    @rpc("desktop.getSequenceScore")
    def score(self, session_id: str, sound_id: int, draft: Any = None) -> dict[str, Any] | None:
        """Return the line-mapped SequenceScore of a sound or an editor draft.

        Line numbers refer to the displayed source or provided draft text.
        draft takes a SequenceApplyRequest and starts at focusLabel when set,
        otherwise entryLabel. Return an {"error": ...} dictionary if the score
        cannot be generated. Return None if the session closes, a newer request
        replaces this one or the request times out.
        """
        return self._get(session_id, sound_id, draft, scored=True)

    def _get(
        self, session_id: str, sound_id: int, draft: Any, scored: bool, picked: str | None = None
    ) -> dict[str, Any] | None:
        if not is_int(sound_id):
            raise ValueError(f"sound_id must be an int, got {sound_id!r}")

        way = draft_of(draft)
        if picked is not None:
            # Invalid variation IDs indicate a malformed page request.
            picked_variation(picked)
        try:
            session = self._sessions.get(session_id)
            with session.lock:
                sound = session.sound(sound_id)
                if not isinstance(sound, SequenceSound):
                    return {"error": f"{sound_name(sound_id, sound)} isn't a sequence sound."}

                if way is not None and fingerprint(sound) != way.fingerprint:
                    return {"error": "The sequence changed. Reopen it to preview the draft."}

                played = None
                if way is not None:
                    played = way.digest()
                elif picked is not None:
                    played = f"variation:{picked}"
                key = (session.id, sound_id, played)
                state = session.archive.history.state
                known = self._known_for(key, state, scored)
                if known is not None:
                    return known

                if way is None and empty_sounds.why_empty(sound_id, sound) is not None:
                    if scored:
                        result = sequence_score.nothing()
                    else:
                        result = nothing()
                    return self._remember(key, state, result, scored)
        except SessionError:
            return None

        prepared = None
        if scored and way is not None:
            # Parse before queuing so syntax errors return even if the worker
            # is busy. Invalid drafts also cancel stale score requests.
            try:
                prepared = draft_score_reading(session, sound_id, way)
            except (PysarCoreError, ValueError) as error:
                self._queue.supersede("score")
                return failed(error)

        request = self._queue.ask(Request(session, sound_id, way, key, state, scored, prepared, picked))
        request.done.wait(WAIT_SECONDS)
        return request.answer

    def _work_out(self, request: Request) -> dict[str, Any] | None:
        session, draft, scored = request.session, request.draft, request.scored
        picked = request.picked

        # The timing pool knows a sound only the way the game starts it.
        if draft is None and not scored and picked is None:
            found = pool_overview(request)
            if found is not None:
                return self._remember(request.key, request.state, found)

        _step_aside(request)
        try:
            variation, reading = draft_way(request)
            chosen = None
            if picked is not None:
                chosen = picked_variation(picked)
        except (PysarCoreError, ValueError) as error:
            return failed(error)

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
                        # Sound ID can change type after an undo or delete.
                        return {"error": f"{sound_name(request.sound_id, sound)} isn't a sequence sound."}

                    if variation is not None:
                        # Audition drafts with the banks of the label's sound.
                        sound_id = audition_sound(session, request.sound_id, variation.start or "")
                        sound = session.sound(sound_id)
                    elif scored:
                        reading = source_reading(sound)
                    banks = bank_names(sound)
            except SessionError:
                return None
            except (PysarCoreError, ValueError) as error:
                return failed(error)

            try:
                if variation is None:
                    with simulations.sliced():
                        duration = self._duration(session, request.sound_id, sound, picked, chosen)
                    _step_aside(request)
                    overview, score = _pass(request, sound, chosen, duration, banks, reading)
                else:
                    overview, score = _draft_pass(request, sound, variation, banks, reading)
            except (PysarCoreError, ValueError) as error:
                # Retry if a concurrent edit invalidated the archive mid-read.
                if session.archive.history.state is not state:
                    continue

                return failed(error)

            with session.lock:
                history = session.archive.history
                if history.state is not state:
                    continue

            if draft is None and picked is None:
                # Share unedited overviews with the timing pool and disk cache.
                sequence_passes.remember_overview(history, state, request.sound_id, overview)
            return self._remember_pass(request.key, state, overview, score)

        return {"error": "The archive changed while loading the overview."}

    def _remember_pass(
        self, key: Key, state: object, overview: dict[str, Any], score: dict[str, Any] | None
    ) -> dict[str, Any]:
        """Cache results and return the score if present, else the overview."""
        if self._known_for(key, state, False) is None:
            self._remember(key, state, overview, False)
        if score is not None:
            return self._remember(key, state, score, True)

        return overview

    def _duration(
        self,
        session: Session,
        sound_id: int,
        sound: SequenceSound,
        picked: str | None = None,
        variation: Variation | None = None,
    ) -> Duration | None:
        """Return the sound's playback duration, reusing player timings.

        Pass picked and variation together for alternate playback. Omitting
        both uses default playback. Time the sound here if its duration is not
        cached. Return None when timing fails.
        """
        if self._previews is not None:
            if picked is None:
                self._previews.duration(session.id, sound_id)

            selection = {}
            if picked is not None:
                selection["variation"] = picked
            key = _duration_key(session, sound_id, selection)
            found = self._previews.known_duration_for(session, key)
            if found is not None:
                return found

        return _timed_alone(sound, variation)

    def _known_for(self, key: Key, state: object, scored: bool = False) -> dict[str, Any] | None:
        known = self._scores if scored else self._known
        with self._lock:
            for each, overview in known.get(key, ()):
                if each is state:
                    known.move_to_end(key)
                    return overview

        return None

    def _remember(self, key: Key, state: object, overview: dict[str, Any], scored: bool = False) -> dict[str, Any]:
        open_ids = {session.id for session in self._sessions.all()}
        if scored:
            known, most, kept = self._scores, MAX_SCORES, KEPT_SCORE_STATES
        else:
            known, most, kept = self._known, MAX_OVERVIEWS, KEPT_STATES
        with self._lock:
            # Prune entries left behind by sessions that closed meanwhile.
            for gone in tuple(known):
                if gone[0] not in open_ids:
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


def own_overview(sound: SequenceSound, sound_id: int) -> tuple[Duration | None, dict[str, Any]]:
    """Time a sound and build its overview for a timing worker.

    Returns:
        A tuple of (duration, overview), where duration is None if untimed and
        overview may be an {"error": ...} payload.
    """
    if empty_sounds.why_empty(sound_id, sound) is not None:
        return None, nothing()

    duration = _timed_alone(sound, None)
    request = cast(Request, _Alone(sound_id))
    try:
        banks = bank_names(sound)
        overview, _ = _pass(request, sound, None, duration, banks)
    except (PysarCoreError, ValueError) as error:
        return duration, failed(error)

    return duration, overview


@dataclass
class _Alone:
    """A request stand-in for timing work that cannot be cancelled."""

    sound_id: int
    stopped: bool = False


def _pass(
    request: Request,
    sound: SequenceSound,
    variation: Variation | None,
    duration: Duration | None,
    banks: dict[int, str | None],
    reading: Reading | None = None,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Return an overview and optional score from sequence playback.

    Reuse a cached timing pass when possible. Pass reading to include a score
    mapped to its source lines.
    """
    # Reuse the cached timing pass unless it exceeded the pass duration cap.
    timed = None
    if variation is None and reading is None:
        timed = sequence_passes.take_pass(sound)
    if timed is not None and timed.played < MAX_PASS_SECONDS:
        overview = shaped_overview(timed.events, timed.voices, duration, banks, timed.played)
        return overview, None

    model, item = sound.archive.model, sound.item
    voices = Voices(banks_of(model, item))

    # Run the same player that timing uses, with recording voices attached.
    player = sequence_player(model, item, variation or OWN_WAY, voices=cast(Any, voices))
    tracer = None if reading is None else tracer_of(player, reading)

    # Damaged banks can hold instrument values the game would normally refuse.
    with file_values():
        events, cut = _play(request, player)
    played = _Played(voices, player, tracer, events, cut)
    return _shown(played, duration, banks)


@dataclass(eq=False, slots=True)
class _Played:
    """Captured output of a single silent sequence pass."""

    voices: Voices
    player: Any
    tracer: ScoreTracer | None
    events: list[Event]
    cut: bool


def _shown(
    played: _Played, duration: Duration | None, banks: dict[int, str | None]
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    voices, events, reached = played.voices, played.events, played.player.time
    overview = shaped_overview(events, voices, duration, banks, reached, played.cut)
    if played.tracer is None:
        return overview, None

    until = played_until(duration, reached)
    score = score_of(events, played.tracer, voices.lengths, overview, until)
    return overview, score


def _draft_pass(
    request: Request, sound: SequenceSound, variation: Variation, banks: dict[int, str | None], reading: Reading | None
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Time a draft and reuse that same pass for its overview and score.

    Simulating a song takes a few tenths of a second, so this avoids running
    the sequence a second time after timing it.

    Raises:
        PysarCoreError: If the draft cannot be simulated.
    """
    model, item = sound.archive.model, sound.item
    passes: list[_Played] = []
    asked: list[Voices] = []

    def voices_of(found: Banks) -> Voices:
        voices = Voices(found)
        asked.append(voices)
        return voices

    def perform(player: Any) -> Performance:
        tracer = None if reading is None else tracer_of(player, reading)

        # _play() yields on its own while audio is playing.
        with simulations.unsliced():
            events, cut = _play(request, player)

        passes.append(_Played(asked[-1], player, tracer, events, cut))
        if cut:
            raise Cut

        return performance_of(player, events)

    duration: Duration | None = None
    try:
        # Slice post-pass timing work while a sound is playing.
        with simulations.sliced():
            duration, _ = timed_performance(
                model,
                item,
                directory=sound.archive.external_files,
                variation=variation,
                voices=voices_of,
                performer=perform,
            )
    except Cut:
        # A partial pass cannot determine duration. Time the draft separately.
        with simulations.sliced():
            duration = _timed_alone(sound, variation)
    except PysarCoreError:
        if not passes:
            raise

    if not passes:
        # Some sequences (such as layered music) time without invoking perform.
        _step_aside(request)
        return _pass(request, sound, variation, duration, banks, reading)

    return _shown(passes[-1], duration, banks)


def _timed_alone(sound: SequenceSound, variation: Variation | None) -> Duration | None:
    try:
        return _duration(sound, variation)
    except PysarCoreError:
        return None


def _play(request: Request, player: Player) -> tuple[list[Event], bool]:
    """Simulate playback through the first loop and collect its events.

    Stop at the sequence end or the first loop end. The returned flag is True
    if the work budget or maximum playback duration interrupted the pass.
    """
    events: list[Event] = []
    worked = 0.0
    since = time.monotonic()
    while not player.ended and player.tick < DEFAULT_MAX_TICKS and player.time < MAX_PASS_SECONDS:
        loop = player.loop
        if loop is not None and player.tick >= loop.end_tick:
            break

        events += player.step()

        # Skip idle ticks at once without crossing the loop end.
        loop = player.loop
        last = DEFAULT_MAX_TICKS
        if loop is not None:
            last = min(last, loop.end_tick)
        ticks = player.idle_ticks(last - player.tick)
        player.skip(ticks)
        now = time.monotonic()
        if now - since >= CHECK_SECONDS:
            worked += now - since
            if worked >= WORK_SECONDS:
                logger.info("overview of sound %s stops %.0f s into the song", request.sound_id, player.time)
                return events, True

            _step_aside(request)

            # Yield between slices while audio is playing.
            simulations.rest()
            since = time.monotonic()
    return events, not player.ended and player.time >= MAX_PASS_SECONDS


def _step_aside(request: Request) -> None:
    """Wait while scheduling.hold() is active, aborting if request stopped.

    Raises:
        Stopped: If the request was cancelled or replaced by a newer request.
    """
    if request.stopped:
        raise Stopped

    scheduling.wait_while_held()
    if request.stopped:
        raise Stopped
