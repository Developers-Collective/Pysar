import threading
import time
from collections import OrderedDict, deque
from collections.abc import Callable, Hashable
from typing import Any

from gui_lib import Window
from pysar_core import Variation
from pysar_core.rendering import Renderer
from pysar_core.sounds.timing import Duration

from pysar.ui.playback.output import Output
from pysar.ui.playback.preview_blocks import Block, Converter
from pysar.ui.playback.preview_drafts import Draft
from pysar.ui.playback.preview_facts import Facts
from pysar.ui.playback.preview_rendering import Preview
from pysar.ui.playback.preview_requests import LiveEvent, Request
from pysar.ui.sessions.sessions import Session, Sessions


class PlayerState:
    """Shared playback state owned by the application's sound player.

    This state includes the current request, rendered previews and output
    device. The playback components use the same lock when changing player
    state. Reader and timing-request queues have their own conditions.
    """

    def __init__(self, sessions: Sessions) -> None:
        self._sessions = sessions
        self._output = Output()

        # A long variation search must not delay the current sound's duration.
        # Timing and searches use separate threads. Searches also pause while
        # the current sound is being timed.
        self._timings = Facts("pysar-sound-timings")
        self._searches = Facts("pysar-sound-variations")
        self._window: Window | None = None

        # Republish the archive after missing external files are found.
        self.on_files_found: Callable[[], None] | None = None

        # Guard playback state. The feeder waits on _wake for new work.
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._feeder: threading.Thread | None = None

        # Advance on play, seek and stop so the page can reject stale states.
        self._revision = 0

        # Retain recent previews with their archive state, newest last. An
        # edit invalidates their rendered audio.
        self._kept: OrderedDict[str, tuple[Preview, object]] = OrderedDict()

        self._drafts: OrderedDict[str, Draft] = OrderedDict()
        self._event_previews: OrderedDict[str, tuple[str, Callable[[], Renderer], Duration, bool]] = OrderedDict()
        self._live_events: OrderedDict[str, LiveEvent] = OrderedDict()

        self._init_playing()
        self._init_threads()

    def _init_playing(self) -> None:
        """Set up the state of the playing sound and what the page sees."""
        self._converter: Converter | None = None
        self._prefilling = False

        # The playing request, and the one the feeder hasn't picked up yet.
        self._current: Request | None = None
        self._request: Request | None = None

        # The feeder applies loop changes. Disabling a loop may need the
        # archive lock, so a pending change is retried on later feeder ticks.
        self._loop_changed = False
        self._loop_waiting = False
        self._warm_rate: int | None = None
        self._warm_sound: tuple[Session, int] | None = None
        self._preview: Preview | None = None

        self._complete = False

        self._status = "idle"
        self._looping = False
        self._paused = False
        self._position = 0.0
        self._duration: float | None = None
        self._loop_info: dict[str, Any] | None = None

        # Associate timing with a history state to detect edits and undo.
        self._timed_for: object | None = None

        self._timing = False

        # (session, duration key, state) of the playing sound.
        self._timing_key: tuple[Session, tuple[str, str, int, Hashable], object] | None = None

        # Rendering can time sounds that simulation cannot. Cache those
        # durations with the archive state so edits invalidate them.
        self._found: OrderedDict[tuple[str, str, int, Hashable], tuple[object, Duration]] = OrderedDict()
        self._error = ""

        self._unsupported = False
        self._missing: dict[str, Any] | None = None
        self._notes = ""
        self._note_tracks: list[dict[str, Any]] = []
        self._reported = 0.0
        self._idle_since = time.monotonic()

    def _init_threads(self) -> None:
        """Initialize device-change tracking and the helper-thread queues."""
        self._moving_since: float | None = None
        self._move_at = 0.0

        # Pre-decode the latest selection on the reader thread.
        self._to_read: tuple[Session, int] | None = None
        self._reading = threading.Condition(threading.Lock())
        self._reader: threading.Thread | None = None

        # Asking for timing can start worker processes. Queue those requests
        # for another thread so process startup cannot stall the feeder.
        self._to_ask: deque[Callable[[], None]] = deque()
        self._asking = threading.Condition(threading.Lock())
        self._asker: threading.Thread | None = None

    # Implemented by the playback components combined in Previews. Declaring
    # these operations here makes their shared interface explicit.

    def _play(
        self,
        session_id: str,
        sound_id: int,
        position: float,
        selection: dict[str, Any],
        paused: bool,
        *,
        moving: bool = False,
    ) -> dict[str, Any]:
        raise NotImplementedError

    def _stop(self) -> None:
        raise NotImplementedError

    def _fail(self, error: str, missing: dict[str, Any] | None = None, *, unsupported: bool = False) -> None:
        raise NotImplementedError

    def _timed(self, duration: Duration, sequence: bool) -> None:
        raise NotImplementedError

    def _state(self) -> dict[str, Any]:
        raise NotImplementedError

    def _emit(self) -> None:
        raise NotImplementedError

    def _clear_keys(self) -> None:
        raise NotImplementedError

    def _keep(self, key: str, preview: Preview, state: object) -> None:
        raise NotImplementedError

    def _trim_kept(self) -> None:
        raise NotImplementedError

    def _follow_device(self) -> None:
        raise NotImplementedError

    def _prepare_live(self, request: Request) -> None:
        raise NotImplementedError

    def _prepare_event(self, request: Request) -> None:
        raise NotImplementedError

    def known_duration_for(self, session: Session, key: tuple[str, str, int, Hashable]) -> Duration | None:
        raise NotImplementedError

    def _draft(self, session_id: str, selection: Any) -> Draft | None:
        raise NotImplementedError

    def _read_later(self, session: Session, sound_id: int) -> None:
        raise NotImplementedError

    def _time_started(
        self,
        request: Request,
        session: Session,
        key: tuple[str, str, int, Hashable],
        played: int,
        variation: Variation | None,
        draft: Draft | None,
        sequence: bool,
    ) -> None:
        raise NotImplementedError

    def _start_feeder(self) -> None:
        raise NotImplementedError

    def _duration_known(self, request: Request, duration: Duration | None, sequence: bool) -> None:
        raise NotImplementedError

    def _kept_or_new(self, kept_key: str, state: object, new: Callable[[], Preview]) -> Preview:
        raise NotImplementedError

    def _failed(self, error: Exception, cancelled: Callable[[], bool], session: Session | None = None) -> None:
        raise NotImplementedError

    def _commit(self, preview: Preview, converter: Converter, blocks: list[Block], position: float) -> None:
        raise NotImplementedError
