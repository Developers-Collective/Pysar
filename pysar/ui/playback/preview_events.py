import uuid
from collections import OrderedDict
from collections.abc import Callable
from typing import Any

from pysar_core.rendering import Renderer
from pysar_core.sounds.timing import Duration

from pysar.ui.common import UserError
from pysar.ui.playback import scheduling
from pysar.ui.playback.preview_blocks import Converter
from pysar.ui.playback.preview_feeder import START_SECONDS
from pysar.ui.playback.preview_rendering import Cancelled, LivePreview, Preview
from pysar.ui.playback.preview_requests import LiveEvent, Request, kept_key_of
from pysar.ui.playback.preview_state import PlayerState


class EventPreviews(PlayerState):
    """Registration and playback of prepared and live game events.

    Events are addressed by tokens tied to their archive session. Prepared
    events can be rendered again. Live events keep their renderer and preview
    while the game event runs.
    """

    def register_event(
        self, session_id: str, renderer: Callable[[], Renderer], duration: Duration, loops: bool = False
    ) -> str:
        """Register a prepared game-event preview and return its token.

        The page plays it with sound id -1 and the token as
        selection.eventPreview.

        Args:
            loops: Enable looping for this preview regardless of the player's
                current setting. Use this when auditioning loop edits. False
                preserves the player's current loop setting.
        """
        self._sessions.get(session_id)
        token = str(uuid.uuid4())
        with self._lock:
            self._event_previews[token] = (session_id, renderer, duration, loops)
            self._drop_oldest(self._event_previews, "eventPreview", 16, lambda entry: entry[0])
        return token

    def register_live_event(self, session_id: str, renderer: Any) -> str:
        """Register a live game event and return its token.

        The page plays it with sound id -1 and the token as
        selection.eventLive.
        """
        self._sessions.get(session_id)
        token = str(uuid.uuid4())
        with self._lock:
            self._live_events[token] = LiveEvent(session_id, renderer)
            for dropped in self._drop_oldest(self._live_events, "eventLive", 4, lambda entry: entry.session_id):
                dropped.renderer.stop()
        return token

    def _drop_oldest(
        self, entries: OrderedDict[str, Any], kind: str, most: int, session_of: Callable[[Any], str]
    ) -> list[Any]:
        """Drop the oldest entries beyond most, except the one playing.

        kind is the selection key that holds the playing entry's token.
        Return the dropped entries. Hold the player's lock.
        """
        request = self._current
        current = None
        if request and self._status != "error":
            current = request.selection.get(kind)
        entry = None
        if isinstance(current, str):
            entry = entries.get(current)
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
        """Return the renderer registered for a live event in this session.

        Set updating when the caller intends to change or resume the event.
        Cancelled events may still be inspected but cannot be updated.

        Raises:
            UserError: If the event has expired or an update targets a stopped
                event.
        """
        self._sessions.get(session_id)
        with self._lock:
            entry = None
            if isinstance(token, str):
                entry = self._live_events.get(token)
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
        if not current:
            return

        token = current.selection.get("eventLive")
        if not isinstance(token, str):
            return

        entry = self._live_events.get(token)
        if entry is not None and entry.session_id == current.session_id:
            entry.cancelled = True
            entry.renderer.stop()

    def _prepare_live(self, request: Request) -> None:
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
            frames = round(0.02 * preview.sample_rate)
            rendered = preview.read(frames)
            block = converter.convert(rendered)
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

    def _prepare_event(self, request: Request) -> None:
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

            _, make_renderer, duration, loops = entry
            if loops:
                # The page's next sound sets the player's Loop again.
                with self._lock:
                    self._looping = True

            rate = self._output.open()
            state = session.archive.history.state
            kept_key = kept_key_of(request)

            def make_preview() -> Preview:
                return Preview(lambda **kwargs: make_renderer(), duration, sequence=False, looping=self._looping)

            preview = self._kept_or_new(kept_key, state, make_preview)
            converter = Converter(preview.sample_rate, rate)
            position = request.position
            if duration.seconds is not None:
                position = min(position, duration.seconds)
            position = preview.seek(position, cancelled)
            frames = round(START_SECONDS * preview.sample_rate)
            rendered = preview.read(frames)
            blocks = [converter.convert(rendered)]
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
