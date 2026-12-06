import json
import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pysar_core import PysarCoreError, SequenceSound, StreamSound, Variation
from pysar_core.playback.renderers import renderer_for
from pysar_core.rendering import Renderer, SequenceRenderer
from pysar_core.rendering.systems import SoundSystem
from pysar_core.sounds.timing import Duration

from pysar.ui.playback.preview_rendering import LivePreview
from pysar.ui.sequences import sequence_passes
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.wording.errors import user_message

logger = logging.getLogger(__name__)


@dataclass
class LiveEvent:
    """A registered game event and the live preview created for its playback."""

    session_id: str
    renderer: Any
    preview: LivePreview | None = None
    cancelled: bool = False


@dataclass(frozen=True, slots=True)
class Request:
    """A requested sound, playback selection and starting position.

    The position is measured in seconds. The revision distinguishes newer
    requests so background work can discard results for a replaced request.
    """

    revision: int
    session_id: str
    sound_id: int
    position: float
    selection: dict[str, Any]

    def same_sound(self, other: "Request | None") -> bool:
        """Return whether other plays the same sound with the same selection."""
        return (
            other is not None
            and other.session_id == self.session_id
            and other.sound_id == self.sound_id
            and other.selection == self.selection
        )


def renderer_of(
    session: Session, sound: Any, tracks: list[int] | None, variation: Variation | None, system: SoundSystem
) -> Callable[..., Renderer | None]:
    """Create a factory that loads renderers for the selected sound.

    The returned factory accepts wait and timed arguments. With wait=False,
    return None if the archive lock cannot be acquired immediately. A known
    Duration can be passed as timed to avoid an extra timing simulation.

    Each factory call loads its renderer's data before returning the renderer.
    Later archive edits cannot change that renderer's audio.
    """
    lock = session.lock

    def made(timed: Duration | None) -> Renderer:
        archive = sound.archive
        renderer = renderer_for(
            archive.model,
            sound.item,
            directory=archive.external_files,
            tracks=tracks,
            variation=variation,
            system=system,
            timed=timed,
        )

        # Load data now so later archive edits cannot affect rendering.
        renderer.load()
        return renderer

    def new_renderer(wait: bool = True, timed: Duration | None = None) -> Renderer | None:
        if not lock.acquire(blocking=wait):
            return None

        try:
            state = sound.archive.history.state
        finally:
            lock.release()

        # Build outside the lock: the first sound of a bank or sequence file
        # decodes a lot, and page calls wait for the lock. pysar_core only reads
        # the archive. If an edit landed meanwhile, build again under the lock.
        try:
            renderer: Renderer | None = made(timed)
        except Exception:
            renderer = None
        if not lock.acquire(blocking=wait):
            return None

        try:
            if renderer is None or sound.archive.history.state is not state:
                renderer = made(timed)
        finally:
            lock.release()
        if isinstance(renderer, SequenceRenderer):
            renderer.follow_keys()

        return renderer

    return new_renderer


def read_ahead(session: Session, sound_id: int) -> None:
    """Pre-decode what a sound plays into pysar_core's caches.

    Skip streams because each play decodes them again. Return immediately if
    the archive lock is busy. Decoding runs outside the lock and only reads
    the archive. Playback started meanwhile waits for that decode to finish.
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
        renderer = renderer_for(model, item, directory=where)
        renderer.load()
    except (PysarCoreError, ValueError, LookupError):
        pass


def state_of(sessions: Sessions, session_id: str) -> object | None:
    """Return an archive's History.state, None if the archive is closed.

    This reads without the session's lock.
    """
    try:
        return sessions.get(session_id).archive.history.state
    except SessionError:
        return None


def kept_key_of(request: Request) -> str:
    """Return the key a played Preview is kept under.

    The key is "<session id>/<sound id>/<selection as JSON>".
    """
    return f"{request.session_id}/{request.sound_id}/{json.dumps(request.selection, sort_keys=True)}"


def shared_duration(session: Session, sound_id: int) -> Duration | None:
    """Return the cached duration of a sequence's default playback.

    Return None if the duration is unknown, the session has closed or the
    selected sound is not a sequence.
    """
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


def message(error: Exception, missing: dict[str, Any] | None = None) -> str:
    """Return the player's error text and log unexpected exceptions."""
    # pysar_core's errors are worded for the page by wording/errors.py. Anything
    # else is a bug worth a traceback.
    if not isinstance(error, (PysarCoreError, SessionError, ValueError)):
        logger.exception("sound failed to play", exc_info=error)

    return user_message(error, missing)
