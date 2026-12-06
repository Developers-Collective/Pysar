import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any
from weakref import WeakKeyDictionary

from gui_lib import Window
from pysar_core.model import items as model_items
from pysar_core.model.history import History
from pysar_core.model.validation import Severity, validate

from pysar.ui.checks.jaudio_memory import memory_problems
from pysar.ui.common import expose_rpcs, rpc
from pysar.ui.playback import empty_sounds, scheduling, simulations
from pysar.ui.playback.empty_sounds import UNKNOWN
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.sounds.missing_files import file_kinds, missing_files
from pysar.ui.sounds.sound_finder import EDIT_QUIET_SECONDS
from pysar.ui.sounds.sound_states import BITS, EMPTY, MISSING, known_all, shown
from pysar.ui.wording.problems import problem_text
from pysar.ui.wording.words import file_kind

logger = logging.getLogger(__name__)

# Problem kinds in display order with their severity.
KINDS = {
    "unsaveable": "error",
    "memory": "warning",
    "missingFile": "warning",
    "unreadable": "warning",
    "empty": "info",
}

# Wait for the same edit-free interval as Finder before validating.
QUIET_SECONDS = EDIT_QUIET_SECONDS

# Retry after 0.25 seconds if validation encounters an edit in progress.
RETRY_SECONDS = 0.25

_MODEL_KINDS = ((model_items.SequenceSound, "SEQ"), (model_items.WaveSound, "WAVE"), (model_items.StreamSound, "STRM"))


@dataclass(eq=False)
class _Checked:
    """Validation results for one archive state, in the page's shape."""

    state: object
    problems: list[dict[str, Any]]


@dataclass(eq=False)
class _Pending:
    session: Session

    # Monotonic timestamp before which the check waits.
    due: float


@dataclass(eq=False)
class _Seen:
    """The latest requested archive state and its first observation time."""

    state: object
    since: float = field(default_factory=time.monotonic)


class Problems:
    """List archive problems and validate open archives in the background.

    Args:
        work_out: Schedule inspection of sounds whose state is unknown. The
            callback receives the session, sound IDs and history state for
            which inspection was requested.
        window_of: Looks up the window hosting a session's tab so validation
            completion can emit desktop.problemsChanged.
    """

    def __init__(
        self,
        sessions: Sessions,
        work_out: Callable[[Session, list[int], object], None] | None = None,
        window_of: Callable[[str], Window | None] | None = None,
    ) -> None:
        self._sessions = sessions
        self._work_out = work_out
        self._window_of = window_of
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._pending: dict[str, _Pending] = {}
        self._checked: WeakKeyDictionary[History, _Checked] = WeakKeyDictionary()
        self._seen: WeakKeyDictionary[History, _Seen] = WeakKeyDictionary()
        self._thread: threading.Thread | None = None

    def expose(self, window: Window) -> None:
        """Expose desktop.getProblems on window."""
        expose_rpcs(self, window)

    def close_session(self, session_id: str) -> None:
        """Drop any queued check for session_id when its archive closes."""
        with self._lock:
            self._pending.pop(session_id, None)

    @rpc("desktop.getProblems")
    def problems(self, session_id: str) -> dict[str, Any] | None:
        """Return known problems for session_id as an ArchiveProblems payload.

        complete is True once every sound state is known and validation has
        finished for the current state. Previous validation results remain
        visible while the current state is checked. Return None when the
        archive is closed.
        """
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return None

        with session.lock:
            archive = session.archive
            history = archive.history
            state, revision = history.state, history.revision
            every = known_all(archive, len(archive.sounds))
            found = self._of_sounds(archive, every.bits)
            with self._lock:
                checked = self._checked.get(history)

        current = checked is not None and checked.state is state
        if not current:
            self._request(session, history, state)
        if every.unknown and self._work_out is not None:
            self._work_out(session, every.unknown, state)

        listed = []
        if checked is not None:
            listed.extend(checked.problems)
        listed.extend(found)
        order = list(KINDS)
        listed.sort(key=lambda each: (order.index(each["kind"]), each.get("soundId") is None, each.get("soundId") or 0))

        return {"problems": listed, "complete": current and not every.unknown, "revision": revision}

    def _of_sounds(self, archive: Any, bits: list[int]) -> list[dict[str, Any]]:
        """List missing files, unreadable sounds and empty sounds.

        The caller must hold the archive's session lock.
        """
        sounds = archive.model.sounds
        found, streams = _missing_problems(archive)
        flagged = BITS[MISSING] | BITS[EMPTY]
        handles = archive.sounds
        for sound_id, each in enumerate(bits):
            if not each & flagged or sound_id in streams or sound_id >= len(sounds):
                continue

            handle = handles[sound_id]
            facts = shown(sound_id, handle).facts
            if facts is None:
                continue

            if facts.missing:
                found.append(_about(sound_id, sounds[sound_id], "unreadable", facts.missing))
                continue

            reason = facts.empty
            if not isinstance(sounds[sound_id], model_items.StreamSound):
                told = empty_sounds.known(sound_id, handle)
                if told is not UNKNOWN:
                    reason = told
            if reason:
                found.append(_about(sound_id, sounds[sound_id], "empty", reason))

        return found

    def _request(self, session: Session, history: History, state: object) -> None:
        """Schedule validation of session's current state.

        The first request runs right away. Subsequent edits wait QUIET_SECONDS.
        """
        now = time.monotonic()
        with self._lock:
            seen = self._seen.get(history)
            if seen is None:
                self._seen[history] = _Seen(state, now - QUIET_SECONDS)
            elif seen.state is not state:
                self._seen[history] = _Seen(state, now)
            due = self._seen[history].since + QUIET_SECONDS
            pending = self._pending.get(session.id)
            if pending is not None:
                due = max(due, pending.due)
            self._pending[session.id] = _Pending(session, due)
            if self._thread is None:
                self._thread = threading.Thread(target=self._work, name="pysar-problems", daemon=True)
                self._thread.start()
            self._wake.notify()

    def _work(self) -> None:
        while True:
            with self._lock:
                while True:
                    now = time.monotonic()
                    pending = min(self._pending.values(), key=lambda each: each.due, default=None)
                    if pending is not None and pending.due <= now:
                        break

                    delay = None
                    if pending is not None:
                        delay = pending.due - now
                    self._wake.wait(delay)
                del self._pending[pending.session.id]
            try:
                self._check(pending.session)
            except Exception:
                logger.exception("checking %s for problems failed", pending.session.title)

    def _check(self, session: Session) -> None:
        """Validate an archive and publish results if its state remains current.

        The session lock protects the state snapshot and result publication.
        Validation itself runs without the lock so it does not block editing.
        If an edit occurs during validation, discard the results and retry.
        """
        try:
            self._sessions.get(session.id)
        except SessionError:
            # The archive closed while the check was pending.
            return

        with session.lock:
            archive = session.archive
            history = archive.history
            state = history.state
            if history.editing:
                self._again(session, RETRY_SECONDS)
                return

            with self._lock:
                checked = self._checked.get(history)
            if checked is not None and checked.state is state:
                return

            model = archive.model

        # Yield to any sound the user just clicked to play (scheduling.hold()).
        scheduling.wait_while_held()

        failure: BaseException | None = None
        simulations.fine_timers(True)
        try:
            found = validate(model)
            grown = memory_problems(model)
        except Exception as error:
            found, grown, failure = [], [], error
        finally:
            simulations.fine_timers(False)

        with session.lock:
            if history.state is not state or history.editing:
                # Edited during validation. Check again once it's quiet.
                self._again(session, QUIET_SECONDS)
                return

            if failure is not None:
                logger.error("couldn't check %s for problems", session.title, exc_info=failure)
            problems = _validated(archive, found, grown, failure)
            with self._lock:
                self._checked[history] = _Checked(state, problems)

        if self._window_of is None:
            return

        window = self._window_of(session.id)
        if window is not None:
            window.content.emit("desktop.problemsChanged", {"id": session.id})

    def _again(self, session: Session, seconds: float) -> None:
        with self._lock:
            pending = self._pending.get(session.id)
            due = time.monotonic() + seconds
            if pending is not None:
                due = max(due, pending.due)
            self._pending[session.id] = _Pending(session, due)
            self._wake.notify()


def _missing_problems(archive: Any) -> tuple[list[dict[str, Any]], set[int]]:
    """Return missing-file rows and the stream sound IDs they already cover.

    The caller must hold the archive's session lock. Shared wave archives and
    other non-stream files get their own rows. Sounds using those files are
    reported separately as unreadable.
    """
    found = []
    streams = set()
    missing = missing_files(archive)
    if not missing:
        return found, streams

    kinds = file_kinds(archive)
    absent = set(missing)
    played = set()
    for sound_id, item in enumerate(archive.model.sounds):
        if not isinstance(item, model_items.StreamSound):
            continue

        file = getattr(item, "file", None)
        if file is None or file.external_path not in absent:
            continue

        path = file.external_path
        streams.add(sound_id)
        played.add(path)
        problem = _about(sound_id, item, "missingFile", f"{path} isn't there.", path=path, fileKind="stream")
        found.append(problem)

    for path in missing:
        if path in played:
            continue

        message = f"Missing {file_kind(kinds[path])} {path}."
        problem = _about(None, None, "missingFile", message, path=path, fileKind=kinds[path])
        found.append(problem)

    return found, streams


def _validated(archive: Any, found: list[Any], grown: list[Any], failure: BaseException | None) -> list[dict[str, Any]]:
    """Return page rows for validation errors and memory warnings.

    Include a failure row if validation raised an exception.
    """
    model = archive.model
    places = _Places(model)
    listed = []
    for problem in found:
        if problem.severity is not Severity.ERROR:
            continue

        sound_id = places.of(problem.item)
        sound = model.sounds[sound_id] if sound_id is not None else None

        # Rows already show their sound. Bank or file problems keep their name.
        name = "The sound" if problem.item is sound else None
        text = problem_text(problem.message, problem.item, name)
        listed.append(_about(sound_id, sound, "unsaveable", text))

    for each in grown:
        sound_id = places.of(each.sound)
        sound = model.sounds[sound_id] if sound_id is not None else None
        listed.append(_about(sound_id, sound, "memory", each.message))

    if failure is not None:
        listed.append(
            _about(
                None,
                None,
                "unsaveable",
                f"Couldn't check whether the archive can be saved: {str(failure) or type(failure).__name__}",
            )
        )

    return listed


class _Places:
    """Map a validation problem's model item to a sound index.

    Files and banks resolve to the first sound that references them.
    """

    def __init__(self, model: Any) -> None:
        self._sounds = model.sounds
        self._by: dict[int, int] | None = None

    def of(self, item: object) -> int | None:
        """Return the first sound index associated with item, or None."""
        if item is None:
            return None

        if self._by is None:
            by: dict[int, int] = {}
            for sound_id, sound in enumerate(self._sounds):
                by.setdefault(id(sound), sound_id)
            for sound_id, sound in enumerate(self._sounds):
                file = getattr(sound, "file", None)
                if file is not None:
                    by.setdefault(id(file), sound_id)
                for bank in getattr(sound, "banks", None) or ():
                    if bank is not None:
                        by.setdefault(id(bank), sound_id)
            self._by = by

        return self._by.get(id(item))


def _about(sound_id: int | None, item: Any, kind: str, message: str, **more: Any) -> dict[str, Any]:
    """Build a problem row with kind, severity and message.

    Include the sound's ID, name and type when sound_id and item are present.
    Extra fields in more are added to the row.
    """
    problem: dict[str, Any] = {"kind": kind, "severity": KINDS[kind], "message": message}
    if sound_id is not None and item is not None:
        problem.update(soundId=sound_id, soundName=item.name or f"SOUND_{sound_id}", soundType=_kind(item))
    problem.update(more)

    return problem


def _kind(item: Any) -> str | None:
    for kind, name in _MODEL_KINDS:
        if isinstance(item, kind):
            return name

    return None
