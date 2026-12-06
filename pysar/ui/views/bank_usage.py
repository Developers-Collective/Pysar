import logging
import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any

from gui_lib import Window
from pysar_core.model import bank_usage
from pysar_core.model.bank_usage import BankUsage, CodeStamp, SoundCode
from pysar_core.sequence.key_usage import KeyUsage

from pysar.ui.common import expose_rpcs, is_int, rpc, sound_name
from pysar.ui.playback import scheduling, simulations, timing_workers
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.views.bank_common import EXPECTED

logger = logging.getLogger(__name__)

# Stop waiting after this many seconds. Analysis continues for the next call.
WAIT_SECONDS = 30.0

# Retry analysis when edits invalidate its snapshot.
ATTEMPTS = 3

# Maximum number of cached bank usage results across all archive sessions.
KEPT_RESULTS = 16

# Sounds per job. Workers yield between sounds to higher-priority requests.
KEYS_BATCH = 64

# Maximum wait in seconds for the timing processes. Sounds without a result
# are analyzed in the app's process.
POOL_SECONDS = 60.0


class _Stopped(Exception):
    """Raised when an archive closes during bank usage analysis."""


class _Changed(Exception):
    """Raised when an archive edit invalidates the current usage analysis."""


@dataclass(eq=False)
class _Request:
    session: Session
    bank_index: int
    done: threading.Event = field(default_factory=threading.Event)
    answer: dict[str, Any] | None = None

    @property
    def key(self) -> tuple[str, int]:
        return self.session.id, self.bank_index


class BankUsages:
    """Analyze which bank programs and keys are played by an archive's sounds.

    One background thread processes requests from the page, newest first.
    Results are cached until the archive's history state changes.
    """

    def __init__(self, sessions: Sessions) -> None:
        self._sessions = sessions

        # Protect the queue and cache ownership. Only the worker updates each
        # session's cached sequence results. _wake signals queued work.
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._pending: OrderedDict[tuple[str, int], _Request] = OrderedDict()
        self._running: _Request | None = None

        # Cache key usage by session and code stamp. None means unreadable code.
        self._sounds: dict[str, dict[CodeStamp, KeyUsage | None]] = {}

        # For sounds without a stamp, by session ID and sound index: the code
        # that was read and the keys it plays.
        self._unstamped: dict[str, dict[int, tuple[SoundCode, KeyUsage]]] = {}

        # The history state and the page's BankUsage by (session ID, bank
        # index), oldest first. States compare by identity.
        self._results: OrderedDict[tuple[str, int], tuple[object, dict[str, Any]]] = OrderedDict()
        self._thread: threading.Thread | None = None

    def expose(self, window: Window) -> None:
        """Register desktop.getBankUsage on a window's page."""
        expose_rpcs(self, window)

    def close_session(self, session_id: str) -> None:
        """Cancel pending requests and remove cached results for the session."""
        with self._lock:
            for key in [key for key in self._pending if key[0] == session_id]:
                _answer(self._pending.pop(key), None)
            self._sounds.pop(session_id, None)
            self._unstamped.pop(session_id, None)
            for key in [key for key in self._results if key[0] == session_id]:
                del self._results[key]

    @rpc("desktop.getBankUsage")
    def usage(self, session_id: str, bank_index: Any) -> dict[str, Any] | None:
        """Return program and key usage for the bank at the given index.

        Block the calling thread for up to WAIT_SECONDS while analysis runs.
        Analysis continues after the timeout so a later call can retrieve the
        completed result.

        Returns:
            None if the archive closed or the bank is gone. Also return None
            if analysis fails or takes longer than WAIT_SECONDS.
        """
        if not is_int(bank_index):
            raise ValueError(f"bank_index must be an int, got {bank_index!r}")

        try:
            session = self._sessions.get(session_id)
            with session.lock:
                if not 0 <= bank_index < len(session.archive.model.banks):
                    return None

                known = self._known((session_id, bank_index), session.archive.history.state)
        except SessionError:
            return None

        if known is not None:
            return known

        request = self._ask(_Request(session, bank_index))
        request.done.wait(WAIT_SECONDS)
        return request.answer

    def _known(self, key: tuple[str, int], state: object) -> dict[str, Any] | None:
        with self._lock:
            kept = self._results.get(key)
            if kept is None or kept[0] is not state:
                return None

            self._results.move_to_end(key)
            return kept[1]

    def _ask(self, request: _Request) -> _Request:
        """Queue a request and return the request to wait on.

        Return an existing request for the same session and bank if one is
        queued or running. A queued request moves ahead of older requests.
        """
        with self._lock:
            running = self._running
            if running is not None and running.key == request.key:
                return running

            pending = self._pending.get(request.key)
            if pending is not None:
                self._pending.move_to_end(request.key)
                return pending

            self._pending[request.key] = request
            if self._thread is None:
                self._thread = threading.Thread(target=self._work, name="pysar-bank-usage", daemon=True)
                self._thread.start()
            self._wake.notify()
        return request

    def _work(self) -> None:
        while True:
            with self._lock:
                while not self._pending:
                    self._wake.wait()
                _, request = self._pending.popitem()
                self._running = request
            try:
                answer = self._work_out(request)
            except _Stopped:
                answer = None
            except Exception:
                logger.exception("working out the usage of bank %s failed", request.bank_index)
                answer = None
            with self._lock:
                self._running = None
                _answer(request, answer)
            del request, answer

    def _work_out(self, request: _Request) -> dict[str, Any] | None:
        session = request.session
        for _ in range(ATTEMPTS):
            scheduling.wait_while_held()
            try:
                with session.lock:
                    archive = session.archive
                    state = archive.history.state
                    known = self._known(request.key, state)
                    if known is not None:
                        return known

                    model = archive.model
                    if not 0 <= request.bank_index < len(model.banks):
                        return None

                    users = bank_usage.bank_users(model, model.banks[request.bank_index])
                    stamps = bank_usage.code_stamps(model, [sound for _, sound, _ in users])
            except SessionError:
                return None

            try:
                usage = self._counted(session, state, model, users, stamps)
            except _Changed:
                continue

            with session.lock:
                if archive.history.state is not state:
                    continue

                playing: set[int] = set()
                for program in usage.programs.values():
                    playing.update(program.sounds)
                names = {index: sound_name(index, archive.sounds[index]) for index in {*playing, *usage.uncertain}}

            page = _page(usage, names)
            return self._remember(session, request.key, state, page)

        logger.warning("bank %s kept changing while its usage was worked out", request.bank_index)
        return None

    def _counted(
        self, session: Session, state: object, model: Any, users: list[Any], stamps: list[CodeStamp | None]
    ) -> BankUsage:
        """Collect key usage from the sounds that reference a bank.

        Reuse cached sequence results and request missing results from the
        timing processes. Analyze remaining sounds in the current process.

        Raises:
            _Changed: If an edit changed the archive meanwhile.
            _Stopped: If the archive closed.
        """
        with self._lock:
            if session.closed:
                raise _Stopped

            known = self._sounds.setdefault(session.id, {})
            unstamped = self._unstamped.setdefault(session.id, {})
        missing = {stamp for stamp in stamps if stamp is not None and stamp not in known}
        if missing:
            known.update(_from_pool(session, missing))
        usage = BankUsage()
        for (index, sound, slots), stamp in zip(users, stamps, strict=True):
            if stamp is None or stamp not in known:
                scheduling.wait_while_held()
                if session.closed:
                    raise _Stopped

                if session.archive.history.state is not state:
                    raise _Changed

                with simulations.sliced():
                    keys = _keys_of(unstamped, index, model, sound)
                if stamp is not None:
                    known[stamp] = keys
            else:
                keys = known[stamp]
            if keys is None:
                usage.complete = False
            else:
                usage.add(index, keys, slots)
        return usage

    def _remember(self, session: Session, key: tuple[str, int], state: object, usage: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            # Sessions.close() sets closed before close_session() runs. Don't
            # keep a closed tab's usage.
            if session.closed:
                return usage

            self._results[key] = (state, usage)
            self._results.move_to_end(key)
            while len(self._results) > KEPT_RESULTS:
                self._results.popitem(last=False)
        return usage


def _from_pool(session: Session, stamps: set[CodeStamp]) -> dict[CodeStamp, KeyUsage | None]:
    """Request key usage for the given code stamps from the timing processes.

    Workers can only analyze sounds present in their source archive.

    Returns:
        Key usage by code stamp. Unknown stamps and unanswered requests are
        omitted so the caller can analyze those sounds locally.
    """
    serving = simulations.code_pool(session)
    if serving is None:
        return {}

    pool, codes = serving
    origins = {codes[stamp]: stamp for stamp in stamps if stamp in codes}
    if not origins:
        return {}

    asking = _Asking(pool, origins)
    asking.start()
    if not asking.done.wait(POOL_SECONDS):
        logger.warning("the timing processes didn't read the keys of %d sounds in time", len(asking.left))
    return asking.found()


class _Asking:
    """A batch of key usage requests sent to an archive's timing pool.

    Workers can interrupt analysis to handle higher-priority requests.
    Unfinished sounds are submitted again. The caller can stop waiting and
    read the results collected so far.
    """

    def __init__(self, pool: timing_workers.TimingPool, origins: dict[int, CodeStamp]) -> None:
        self.pool = pool
        self.origins = origins
        self.done = threading.Event()
        self.left = set(origins)
        self._found: dict[CodeStamp, KeyUsage | None] = {}
        self._lock = threading.Lock()

    def start(self) -> None:
        ids = sorted(self.origins)
        for first in range(0, len(ids), KEYS_BATCH):
            self._ask(ids[first : first + KEYS_BATCH])

    def found(self) -> dict[CodeStamp, KeyUsage | None]:
        with self._lock:
            return dict(self._found)

    def _ask(self, ids: list[int]) -> None:
        key = (timing_workers.KEYS, tuple(ids))
        if not self.pool.ask(timing_workers.KEYS, tuple(ids), self._answered, key=key, priority=timing_workers.REST):
            # The pool stopped. The app's process reads what's left.
            self.done.set()

    def _answered(self, answer: timing_workers.Answer) -> None:
        if answer.error is not None or not isinstance(answer.value, tuple):
            # Failed worker requests are analyzed in the app's process.
            self.done.set()
            return

        found, left = answer.value
        with self._lock:
            for sound_id, keys in found.items():
                stamp = self.origins.get(sound_id)
                if stamp is not None and (keys is None or isinstance(keys, KeyUsage)):
                    self._found[stamp] = keys
                self.left.discard(sound_id)
            finished = not self.left
        if left:
            self._ask(list(left))
        elif finished:
            self.done.set()


def _keys_of(kept: dict[int, tuple[SoundCode, KeyUsage]], index: int, model: Any, sound: Any) -> KeyUsage | None:
    """Return cached key usage or analyze the sound if its code has changed.

    Return None if the sequence or one of its required files cannot be read.
    """
    try:
        code = bank_usage.sound_code(model, sound)
        known = kept.get(index)

        # Code parts retain their identity. Newly built port inputs need a
        # value comparison.
        if (
            known is not None
            and all(part is same for part, same in zip(known[0][:3], code[:3], strict=True))
            and known[0][3] == code[3]
        ):
            return known[1]

        # JAudio1 SE analysis takes seconds, so yield to playback requests.
        keys = bank_usage.code_keys(code, scheduling.wait_while_held)
    except EXPECTED:
        # Missing files and damaged sequences leave usage incomplete.
        return None

    kept[index] = (code, keys)
    return keys


def _page(usage: BankUsage, names: dict[int, str]) -> dict[str, Any]:
    """Serialize program usage with sound names and note counts per key."""
    programs = {}
    for number in sorted(usage.programs):
        program = usage.programs[number]
        keys = [
            {"key": key, "velocities": [use.lowest, use.highest], "notes": use.notes}
            for key, use in sorted(program.keys.items())
        ]
        programs[str(number)] = {
            "sounds": [names[index] for index in program.sounds],
            "keys": keys,
            "complete": program.complete,
        }
    return {"programs": programs, "complete": usage.complete, "uncertain": [names[index] for index in usage.uncertain]}


def _answer(request: _Request, answer: dict[str, Any] | None) -> None:
    request.answer = answer
    request.done.set()
