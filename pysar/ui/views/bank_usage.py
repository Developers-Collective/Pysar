"""Host side of the bank editor's usage (web/shared/banks.ts: BankUsage).

desktop.getBankUsage says which keys of which programs a bank's sequences play, how often and at which velocities.
pysar_core's model/bank_usage.py reads each sequence sound's code without playing it. It follows calls, loops,
conditions and opened tracks. SEQ sounds play the banks of their bank slots. Any JAudio sequence can pick any bank
of its archive by IBNK ID, so a JAudio bank's usage reads every sequence once. Sounds whose code doesn't tell the
bank of some notes are uncertain, not a reason to call every bank incomplete.

Reading the code is Python that would compete with playback for the GIL, so the archive's timing processes do it
(simulations.code_pool(), timing_workers.KEYS) at REST priority. They serve the archive as its files hold it. Each
sound's code stamp (pysar_core's code_stamp()) tells whether it still plays the code of a sound there, also after
edits. The app's process reads only the other sounds, like new or edited ones, or all of them without a pool. It does
that in slices (simulations.sliced()) and waits while scheduling.hold() is active.

One background thread works the requests out, newest first. It holds the session lock only to look up the bank, its
sounds and their stamps. pysar_core only reads the archive meanwhile. A pass an edit got in the way of is retried.
The keys each sound plays are kept by code stamp, so other banks and edits of anything else reuse them. Each bank's
result is kept with the history state it was worked out at.
"""

import logging
import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any

from pysar_core.model import bank_usage
from pysar_core.model.bank_usage import BankUsage, CodeStamp, SoundCode
from pysar_core.sequence.key_usage import KeyUsage

from gui_lib import Window
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.common import is_int, sound_name
from pysar.ui.playback import scheduling, simulations, timing_workers
from pysar.ui.views.banks_view import EXPECTED

logger = logging.getLogger(__name__)

# How long a page call waits for its usage. The work goes on and is kept for the next call.
WAIT_SECONDS = 30.0
# Passes before giving up on an archive that keeps changing
ATTEMPTS = 3
# Results kept, most recent last
KEPT_RESULTS = 16
# Sounds per timing process job. A job yields between sounds to a more urgent one.
KEYS_BATCH = 64
# The longest wait for the timing processes. Sounds they didn't answer are read in the app's process.
POOL_SECONDS = 60.0


class _Stopped(Exception):
    """The archive closed while its usage was worked out."""


class _Changed(Exception):
    """The archive changed while its usage was worked out."""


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
    def __init__(self, sessions: Sessions) -> None:
        self._sessions = sessions
        # Guards everything below. The thread waits on _wake for work.
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._pending: OrderedDict[tuple[str, int], _Request] = OrderedDict()
        self._running: _Request | None = None
        # By session id and code stamp: the keys the code plays, None if it can't be read
        self._sounds: dict[str, dict[CodeStamp, KeyUsage | None]] = {}
        # By session id and sound index, for sounds without a stamp: the code read and the keys it plays
        self._unstamped: dict[str, dict[int, tuple[SoundCode, KeyUsage]]] = {}
        # (session id, bank index): (history state, the page's BankUsage). States compare by identity.
        self._results: OrderedDict[tuple[str, int], tuple[object, dict[str, Any]]] = OrderedDict()
        self._thread: threading.Thread | None = None

    def expose(self, window: Window) -> None:
        """Register desktop.getBankUsage on a window's page."""
        window.content.expose("desktop.getBankUsage", lambda args: self.usage(*args))

    def close_session(self, session_id: str) -> None:
        """Answer the closed archive's requests with None and drop what's kept of it."""
        with self._lock:
            for key in [key for key in self._pending if key[0] == session_id]:
                _answer(self._pending.pop(key), None)
            self._sounds.pop(session_id, None)
            self._unstamped.pop(session_id, None)
            for key in [key for key in self._results if key[0] == session_id]:
                del self._results[key]

    def usage(self, session_id: str, bank_index: Any) -> dict[str, Any] | None:
        """Return the BankUsage of a bank, by BankRow.index.

        Returns:
            None if the archive closed, the bank is gone or the work took longer than WAIT_SECONDS.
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
        """Queue a request unless the same one is queued or running, and return the one to wait on."""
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
                playing = {index for program in usage.programs.values() for index in program.sounds}
                names = {index: sound_name(index, archive.sounds[index]) for index in {*playing, *usage.uncertain}}
            return self._remember(session, request.key, state, _page(usage, names))
        logger.warning("bank %s kept changing while its usage was worked out", request.bank_index)
        return None

    def _counted(self, session: Session, state: object, model: Any, users: list[Any],
                 stamps: list[CodeStamp | None]) -> BankUsage:
        """Count the keys the users play. The timing processes read what they can, the app's process the rest.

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

    def _remember(self, session: Session, key: tuple[str, int], state: object,
                  usage: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            # Sessions.close() sets closed before close_session() runs. Don't keep a closed tab's usage.
            if session.closed:
                return usage
            self._results[key] = (state, usage)
            self._results.move_to_end(key)
            while len(self._results) > KEPT_RESULTS:
                self._results.popitem(last=False)
        return usage


def _from_pool(session: Session, stamps: set[CodeStamp]) -> dict[CodeStamp, KeyUsage | None]:
    """Have the timing processes read the sounds of their origin with these code stamps.

    Returns:
        What they answered by stamp. Stamps they don't know or didn't answer are left out.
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
    """KEYS jobs for sounds of the pool's origin, asked again for the sounds a job left for a more urgent one."""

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
            self._ask(ids[first:first + KEYS_BATCH])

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
            # Lost with the pool, or failed. The app's process reads these sounds.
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
    """Return the keys a sound plays, reading them only if its code isn't the one kept."""
    try:
        code = bank_usage.sound_code(model, sound)
        known = kept.get(index)
        # The code's parts are shared objects. Its port inputs are made anew each time.
        if known is not None and all(part is same for part, same in zip(known[0][:3], code[:3], strict=True)) \
                and known[0][3] == code[3]:
            return known[1]
        # Reading a JAudio1 SE engine takes seconds. It waits while a click is held.
        keys = bank_usage.code_keys(code, scheduling.wait_while_held)
    except EXPECTED:
        # Missing files and damaged sequences are common. The usage says it's incomplete.
        return None
    kept[index] = (code, keys)
    return keys


def _page(usage: BankUsage, names: dict[int, str]) -> dict[str, Any]:
    """Build the page's BankUsage."""
    programs = {}
    for number in sorted(usage.programs):
        program = usage.programs[number]
        keys = [{"key": key, "velocities": [use.lowest, use.highest], "notes": use.notes}
                for key, use in sorted(program.keys.items())]
        programs[str(number)] = {"sounds": [names[index] for index in program.sounds], "keys": keys,
                                 "complete": program.complete}
    return {"programs": programs, "complete": usage.complete,
            "uncertain": [names[index] for index in usage.uncertain]}


def _answer(request: _Request, answer: dict[str, Any] | None) -> None:
    request.answer = answer
    request.done.set()
