"""The sidebar's Problems list for an archive.

Problems backs web/src/views/ProblemsView.tsx (ArchiveProblems in web/shared/sidebar.ts).
Each problem names its sound where there is one. The kinds are:

- unsaveable: errors from pysar_core's validation (pysar_core/model/validation/). Saving
  refuses these or they break the game, like a setting the platform can't store.
- memory: DS files and groups that now need more game memory than when the archive opened
  (ds_memory.py). Saving only warns about these.
- missingStream: a stream sound whose file isn't where the archive says. The page offers
  to locate it (desktop.locatePreviewStream, like MissingStreamNotice).
- unreadable: a sound whose data is missing or unreadable, like a bank in a group file
  that isn't next to the archive. The sound list shows these as Missing (sound_states.py).
- empty: a sound that plays nothing, with the reason (SoundRow.empty). Games keep many of
  these on purpose. They're only "info".

Sound problems come from the states sound_finder.Finder has worked out so far. Asking for
the problems has Finder work out the rest, and the page hears of them as
desktop.soundRowsChanged. Missing stream files are checked right away.

Validation is slower. It runs on its own thread once per archive state (History.state).
After an edit it waits until the archive has been quiet for QUIET_SECONDS. It only reads the
archive and runs without the session's lock. A result for a state the archive has since
left is discarded and the check runs again. The page hears of new results as
desktop.problemsChanged. Until then it gets the previous state's results with complete
set to false.
"""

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

from pysar.ui.playback import empty_sounds, scheduling
from pysar.ui.archives.ds_memory import memory_problems
from pysar.ui.archives.missing_files import missing_files
from pysar.ui.playback.empty_sounds import UNKNOWN
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.archives.sound_finder import EDIT_QUIET_SECONDS
from pysar.ui.archives.sound_states import BITS, EMPTY, MISSING, known_all, shown

logger = logging.getLogger(__name__)

# Problem kinds in display order, with their severity
KINDS = {"unsaveable": "error", "memory": "warning", "missingStream": "warning", "unreadable": "warning", "empty": "info"}
# How long the archive must be unchanged after an edit before it's validated. Same as Finder.
QUIET_SECONDS = EDIT_QUIET_SECONDS
# Retry delay when a check finds an edit in progress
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
    # time.monotonic() before which the check doesn't run
    due: float


@dataclass(eq=False)
class _Seen:
    """The archive state last asked about, and when it was first seen."""
    state: object
    since: float = field(default_factory=time.monotonic)


class Problems:
    """Lists archives' problems and validates them in the background.

    Args:
        work_out: Has sound states worked out (Archives.work_out).
        window_of: Gets the window a session's tab is in (Archives.window_of). That page is
            told when validation finishes.
    """

    def __init__(self, sessions: Sessions, work_out: Callable[[Session, list[int], object], None] | None = None,
                 window_of: Callable[[str], Window | None] | None = None) -> None:
        self._sessions = sessions
        self._work_out = work_out
        self._window_of = window_of
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._pending: dict[str, _Pending] = {}
        self._checked: "WeakKeyDictionary[History, _Checked]" = WeakKeyDictionary()
        self._seen: "WeakKeyDictionary[History, _Seen]" = WeakKeyDictionary()
        self._thread: threading.Thread | None = None

    def expose(self, window: Window) -> None:
        """Expose desktop.getProblems to a window's page. Arguments arrive in order as `args`."""
        window.content.expose("desktop.getProblems", lambda args: self.problems(*args))

    def close_session(self, session_id: str) -> None:
        """Drop a closed archive's pending check so it doesn't keep the archive alive."""
        with self._lock:
            self._pending.pop(session_id, None)

    def problems(self, session_id: str) -> dict[str, Any] | None:
        """List an archive's known problems as an ArchiveProblems.

        complete is true once every sound's state is known and validation has run for the
        current state. Whatever is missing gets worked out in the background and the page
        hears of it.

        Returns:
            None if the archive closed, like while the page still asked about a closing tab.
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
        listed = (checked.problems if checked is not None else []) + found
        order = list(KINDS)
        listed.sort(key=lambda each: (order.index(each["kind"]), each.get("soundId") is None, each.get("soundId") or 0))
        return {"problems": listed, "complete": current and not every.unknown, "revision": revision}

    def _of_sounds(self, archive: Any, bits: list[int]) -> list[dict[str, Any]]:
        """List missing stream files, unreadable sounds and empty sounds. Call with the session's lock held."""
        model = archive.model
        sounds = model.sounds
        missing = set(missing_files(archive))
        found: list[dict[str, Any]] = []
        streams: set[int] = set()
        if missing:
            for sound_id, item in enumerate(sounds):
                file = getattr(item, "file", None) if isinstance(item, model_items.StreamSound) else None
                if file is not None and file.external_path in missing:
                    streams.add(sound_id)
                    found.append(_about(sound_id, item, "missingStream", f"{file.external_path} isn't there.",
                                        path=file.external_path))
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
                reason = reason if told is UNKNOWN else told
            if reason:
                found.append(_about(sound_id, sounds[sound_id], "empty", reason))
        return found

    def _request(self, session: Session, history: History, state: object) -> None:
        """Schedule validation of an archive's current state.

        The first request runs at once. Later ones wait until the state is QUIET_SECONDS old.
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
            self._pending[session.id] = _Pending(session, max(due, pending.due) if pending else due)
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
                    self._wake.wait(None if pending is None else pending.due - now)
                del self._pending[pending.session.id]
            try:
                self._check(pending.session)
            except Exception:
                logger.exception("checking %s for problems failed", pending.session.title)

    def _check(self, session: Session) -> None:
        """Validate an archive's current state unless it already is.

        The session's lock is only held before and after validation, not during it.
        """
        try:
            self._sessions.get(session.id)
        except SessionError:
            # The archive closed while the check was pending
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
        # Don't compete with a sound the user is waiting to hear (scheduling.hold())
        scheduling.wait_while_held()
        # Read-only. If an edit lands meanwhile the result is thrown away below.
        failure: BaseException | None = None
        try:
            found = validate(model)
            grown = memory_problems(model)
        except Exception as error:
            found, grown, failure = [], [], error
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
        window = self._window_of(session.id) if self._window_of is not None else None
        if window is not None:
            window.content.emit("desktop.problemsChanged", {"id": session.id})

    def _again(self, session: Session, seconds: float) -> None:
        with self._lock:
            pending = self._pending.get(session.id)
            due = time.monotonic() + seconds
            self._pending[session.id] = _Pending(session, max(due, pending.due) if pending else due)
            self._wake.notify()


def _validated(archive: Any, found: list[Any], grown: list[Any], failure: BaseException | None) -> list[dict[str, Any]]:
    """Turn validation errors and memory growth into page problems. Call with the session's lock held."""
    model = archive.model
    places = _Places(model)
    listed = []
    for problem in found:
        if problem.severity is not Severity.ERROR:
            continue
        sound_id = places.of(problem.item)
        listed.append(_about(sound_id, model.sounds[sound_id] if sound_id is not None else None, "unsaveable",
                             problem.message))
    for each in grown:
        sound_id = places.of(each.sound) if each.sound is not None else None
        listed.append(_about(sound_id, model.sounds[sound_id] if sound_id is not None else None, "memory", each.message))
    if failure is not None:
        listed.append(_about(None, None, "unsaveable", f"Couldn't check whether the archive can be saved: {str(failure) or type(failure).__name__}"))
    return listed


class _Places:
    """Maps a validation problem's item to a sound id.

    The item is a sound, or a file or bank. For those the first sound that uses it is picked.
    """

    def __init__(self, model: Any) -> None:
        self._sounds = model.sounds
        self._by: dict[int, int] | None = None

    def of(self, item: object) -> int | None:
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
    """Build an ArchiveProblem for the page."""
    problem: dict[str, Any] = {"kind": kind, "severity": KINDS[kind], "message": message}
    if sound_id is not None and item is not None:
        problem.update(soundId=sound_id, soundName=item.name or f"SOUND_{sound_id}", soundType=_kind(item))
    problem.update(more)
    return problem


def _kind(item: Any) -> str | None:
    return next((name for kind, name in _MODEL_KINDS if isinstance(item, kind)), None)
