import hashlib
import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from pysar_core import SequenceSound, Variation
from pysar_core.errors import MmlError

from pysar.ui.common import UserError
from pysar.ui.playback import simulations, timing_workers
from pysar.ui.sequences import listings
from pysar.ui.sequences.mml_text import MAX_SOURCE, Reading
from pysar.ui.sequences.score_readings import draft_reading
from pysar.ui.sequences.sequences import draft_variation
from pysar.ui.sessions.sessions import Session, SessionError
from pysar.ui.wording.errors import failed, mml_mistake

logger = logging.getLogger(__name__)

# Cache key: (session ID, sound ID, draft digest or picked variation or None).
Key = tuple[str, int, str | None]

# Check for cancellation every 50 ms while a timing worker is busy.
POOL_CHECK_SECONDS = 0.05


class Stopped(Exception):
    """Raised when a running request is cancelled or replaced by newer work."""


class Cut(Exception):
    """Raised when simulation stops before the full duration is known."""


@dataclass(frozen=True, slots=True)
class Draft:
    """Editor draft payload with a chosen playback label.

    Payload fields are validated before construction. Syntax is checked when
    compiling. fingerprint identifies the sequence the draft was opened from.
    """

    source: str
    label: str
    fingerprint: str

    def digest(self) -> str:
        text = f"{self.label}\0{self.fingerprint}\0{self.source}"
        return hashlib.sha256(text.encode()).hexdigest()


@dataclass(eq=False)
class Request:
    """A request to simulate a sound for its overview or editor score.

    The request captures the archive's history state and optional draft. Its
    done event releases callers after an answer is available or the request
    has been cancelled or replaced by newer work.
    """

    session: Session
    sound_id: int
    draft: Draft | None
    key: Key

    state: object

    # Score requests may carry a draft parsed before entering the worker queue
    # so syntax errors can be reported without waiting for another pass.
    scored: bool = False
    prepared: tuple[Variation, Reading] | None = None

    # The ID of one of the sound's playback variations, like "d2=3". The
    # overview is then of that variation. None for how the game starts it.
    picked: str | None = None
    asked: float = field(default_factory=time.monotonic)
    done: threading.Event = field(default_factory=threading.Event)
    answer: Any = None
    stopped: bool = False

    @property
    def kind(self) -> str:
        """Return the request lane: "score", "inspector" or "editor".

        A new request replaces any older pending or running request in the same
        lane.
        """
        if self.scored:
            return "score"

        if self.draft is None:
            return "inspector"

        return "editor"


def same_request(request: Request, other: Request) -> bool:
    return same_pass(request, other) and request.scored == other.scored


def same_pass(request: Request, other: Request) -> bool:
    """Return True when requests have the same key and archive history state.

    Score and overview requests can share a pass when these inputs match.
    """
    return request.key == other.key and request.state is other.state


def reply(request: Request, answer: Any) -> None:
    request.answer = answer
    request.done.set()


def draft_way(request: Request) -> tuple[Variation | None, Reading | None]:
    """Build the playback Variation and optional score Reading for a request.

    Return (None, None) when the request has no editor draft. Only a score
    request includes a Reading mapping commands to the draft's source lines.

    Raises:
        PysarCoreError: If the draft cannot be parsed.
        UserError: If the draft has syntax errors or is missing its label.
    """
    draft = request.draft
    if draft is None:
        return None, None

    if request.scored:
        if request.prepared is not None:
            return request.prepared

        return draft_score_reading(request.session, request.sound_id, draft)

    return variation_of(request.session, request.sound_id, draft), None


def draft_of(draft: Any) -> Draft | None:
    """Validate an editor draft payload and return a Draft.

    The payload needs source and fingerprint strings plus a nonempty label.
    Use a nonempty focusLabel before entryLabel, matching preview playback.
    Return None when draft is None. Raise ValueError for malformed fields or
    source longer than MAX_SOURCE. Syntax is checked later when compiling.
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

    return Draft(source, label, stamp)


def variation_of(session: Session, sound_id: int, draft: Draft) -> Variation:
    """Compile an editor draft into a playback Variation.

    Raises:
        UserError: For the first syntax error or a missing start label.
    """
    try:
        with session.lock:
            sound = _jaiseq_sound(session, sound_id)
            return draft_variation(session.archive, draft.source, draft.label, sound)
    except MmlError as error:
        raise UserError(mml_mistake(error.mistakes)) from None


def draft_score_reading(session: Session, sound_id: int, draft: Draft) -> tuple[Variation, Reading]:
    """Compile a draft for playback and map its commands to source lines.

    Raise UserError for a syntax error or a missing start label.
    """
    with session.lock:
        sound = _jaiseq_sound(session, sound_id)
        return draft_reading(session.archive, draft.source, draft.label, sound)


def _jaiseq_sound(session: Session, sound_id: int) -> SequenceSound | None:
    """Return a JaiSeq sound, or None if absent or in another format.

    Call with the session's lock held.
    """
    try:
        sound = session.sound(sound_id)
    except (SessionError, ValueError, IndexError):
        return None

    if isinstance(sound, SequenceSound) and listings.listed(sound):
        return sound

    return None


def pool_overview(request: Request) -> dict[str, Any] | None:
    """Fetch a stored sound's overview from the timing worker pool.

    Pass a request without a draft or picked variation. Return None if the
    pool cannot handle the request or the archive changed. Worker failures
    return an {"error": ...} dict. Raise Stopped if the request is cancelled
    while waiting. The worker still caches its result for future calls.
    """
    session = request.session
    state = session.archive.history.state
    if state is not request.state:
        return None

    known = simulations.overview_of(session, request.sound_id)
    if known is not None:
        return known

    done = threading.Event()
    answers: list[timing_workers.Answer] = []

    def answered(answer: timing_workers.Answer) -> None:
        answers.append(answer)
        done.set()

    if not simulations.time_sound(session, request.sound_id, answered, timing_workers.SELECTED):
        return None

    while not done.wait(POOL_CHECK_SECONDS):
        if request.stopped:
            raise Stopped

    answer = answers[0]
    if answer.lost or session.archive.history.state is not state:
        return None

    if answer.error is None and isinstance(answer.value, tuple):
        overview = answer.value[1]
        if isinstance(overview, dict):
            return overview

    return {"error": answer.error or "Couldn't load the overview."}


class RequestQueue:
    """Run queued requests on a single daemon worker thread, newest first.

    Keep one pending request per lane (kind) and reuse identical requests.
    Enqueuing different work answers older requests in that lane with None.
    Mark a replaced running request stopped so the callback can raise Stopped.
    A score takes priority over an overview of the same simulation pass.
    """

    def __init__(self, thread_name: str, work: Callable[[Request], dict[str, Any] | None]) -> None:
        self._thread_name = thread_name
        self._work_out = work

        # Protect queued requests and worker startup with the same lock. The
        # condition wakes the worker when a request arrives.
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._pending: dict[str, Request] = {}
        self._running: Request | None = None
        self._thread: threading.Thread | None = None

    def stop_session(self, session_id: str) -> None:
        """Cancel all pending and running requests belonging to session_id."""
        with self._lock:
            for kind, request in list(self._pending.items()):
                if request.session.id == session_id:
                    request.stopped = True
                    reply(request, None)
                    del self._pending[kind]
            if self._running is not None and self._running.session.id == session_id:
                self._running.stopped = True
                reply(self._running, None)

    def ask(self, request: Request) -> Request:
        """Queue a request and replace older work of the same kind.

        Returns:
            An identical in-flight or queued request if one already exists,
            otherwise request itself.
        """
        kind = request.kind
        with self._lock:
            running = self._running
            if running is not None and same_request(running, request) and not running.stopped:
                return running

            pending = self._pending.get(kind)
            if pending is not None and same_request(pending, request):
                return pending

            if pending is not None:
                reply(pending, None)
            if running is not None and running.kind == kind:
                # Release the waiter now. The worker stops at its next check.
                running.stopped = True
                reply(running, None)
            self._pending[kind] = request
            if self._thread is None:
                self._thread = threading.Thread(target=self._work, name=self._thread_name, daemon=True)
                self._thread.start()
            self._wake.notify()
        return request

    def supersede(self, kind: str) -> None:
        """Cancel any pending or running request in the given lane."""
        with self._lock:
            pending = self._pending.pop(kind, None)
            if pending is not None:
                reply(pending, None)
            if self._running is not None and self._running.kind == kind:
                self._running.stopped = True
                reply(self._running, None)

    def _work(self) -> None:
        while True:
            with self._lock:
                while not self._pending:
                    self._wake.wait()

                # A score also produces an overview. Prefer the score when
                # both pending requests would run the same simulation.
                kind = max(self._pending, key=lambda each: self._pending[each].asked)
                score = self._pending.get("score")
                if score is not None and same_pass(score, self._pending[kind]):
                    kind = "score"
                request = self._running = self._pending.pop(kind)
            try:
                answer = self._work_out(request)
            except Stopped:
                answer = None
            except Exception as error:
                logger.exception("working out the overview of sound %s failed", request.sound_id)
                answer = failed(error)
            with self._lock:
                self._running = None
                reply(request, None if request.stopped else answer)
            del request, score, answer
