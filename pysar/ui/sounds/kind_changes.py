from collections.abc import Callable
from dataclasses import replace
from typing import Any

from gui_lib import Window
from pysar_core import Family, PysarCoreError
from pysar_core.handles import Sound
from pysar_core.kind_changes import FIXED_KIND_FAMILIES
from pysar_core.model import cleanup
from pysar_core.model.capabilities import capabilities_of

from pysar.ui.common import KIND_NAMES, SOUND_TYPES, expose_rpcs, is_int, rpc, type_of
from pysar.ui.history import edit_history
from pysar.ui.jobs import CANCELLED, DONE, FAILED, Job, Jobs
from pysar.ui.sessions.edits import Refused, editing
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.wording.errors import worded
from pysar.ui.wording.words import labelled, plural

# The page's type names for the sound handle classes that change_kind() takes.
KINDS = {name: kind for kind, (name, _) in SOUND_TYPES.items()}

# Completes job labels such as "Making #117 SE_JUMP a stream".
NOUNS = {"SEQ": "a sequence", "WAVE": "a wave sound", "STRM": "a stream"}

# Converting a recording to a sequence would require transcribing its notes.
# pysar_core can only wrap the recording in a single-note sequence.
CONVERSIONS = {"SEQ": ("WAVE", "STRM"), "WAVE": ("STRM",), "STRM": ("WAVE",)}


def possible_kinds(session: Session, sound: Sound[Any]) -> list[str]:
    """Return destination type codes, such as ["WAVE", "STRM"].

    A sequence can become a wave sound or a stream. Wave sounds and streams
    can become each other if the archive supports the destination type.

    Return an empty list for read-only archives and Alto collections. JAudio
    archives also cannot convert sounds in place because their IDs encode
    the sound type. Call with the session's lock held.
    """
    archive = session.archive
    if archive.family in FIXED_KIND_FAMILIES or archive.family is Family.ALTO:
        return []

    if capabilities_of(archive.model).read_only:
        return []

    fitting = {KIND_NAMES[kind] for kind in sound.pasteable_kinds(archive)}

    return [name for name in CONVERSIONS[type_of(sound)[0]] if name in fitting]


class KindChanges:
    """Convert sound types through background jobs with undo support.

    Validate the requested type against the archive's capabilities before
    starting a job. A changed archive revision prevents the queued conversion
    from modifying a different sound at the same ID.

    Args:
        on_edit: Called after the change so the tabs and lists refresh.
    """

    def __init__(self, sessions: Sessions, jobs: Jobs, on_edit: Callable[[], None]) -> None:
        self._sessions = sessions
        self._jobs = jobs
        self._on_edit = on_edit

    def expose(self, window: Window) -> None:
        """Let a window's page ask for the types and start a change."""
        expose_rpcs(self, window)

    @rpc("desktop.getSoundKinds")
    def kinds(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Return the types a sound can become, as {"kinds": [...]}."""
        session = self._sessions.get(session_id)
        with session.lock:
            sound = session.sound(sound_id)
            return {"kinds": possible_kinds(session, sound)}

    @rpc("desktop.startKindChange", pass_window=True)
    def start(self, session_id: str, sound_id: Any, kind: Any, window: Window | None = None) -> dict[str, Any]:
        """Start changing a sound's type as a background job of its archive.

        Returns:
            {"jobId": ...}, or {"error": ...} when the sound can't become
            that type.

        Raises:
            ValueError: If sound_id isn't an integer or kind isn't SEQ, WAVE
                or STRM.
        """
        if not is_int(sound_id) or kind not in KINDS:
            raise ValueError(f"expected a sound ID and SEQ, WAVE or STRM, got {sound_id!r} and {kind!r}")

        session = self._sessions.get(session_id)
        with session.lock:
            sound = session.sound(sound_id)
            label = labelled(sound_id, sound)
            if kind not in possible_kinds(session, sound):
                return {"error": f"{label} can't become {NOUNS[kind]} in this archive."}

            revision = session.archive.history.revision

        def work(job: Job) -> None:
            result = self._change(session, sound_id, kind, label, revision)
            self._jobs.finish(job, *result)

        title = f"Making {label} {NOUNS[kind]}"
        job = self._jobs.start(
            "convert", session.id, session.title, title, "Converting", work, window=window, indeterminate=True
        )

        return {"jobId": job.id}

    def _change(
        self, session: Session, sound_id: int, kind: str, label: str, revision: int
    ) -> tuple[str, str, dict[str, Any]]:
        """Make the edit and return the job's state, summary and result."""
        with session.lock:
            if session.closed:
                return CANCELLED, f"Cancelled because {session.title} closed. Nothing changed.", {}

            # The ID could name another sound by now.
            if session.archive.history.revision != revision:
                return FAILED, f"{session.title} changed meanwhile. Change the type again.", {}

            try:
                with editing(session, f"Make {label} {NOUNS[kind]}"):
                    removed = _change_kind(session, sound_id, kind)
            except (PysarCoreError, Refused) as error:
                return FAILED, worded(error, f"Couldn't change {label}"), {}

            undo = edit_history.undo_point(session.archive.history)

        # Refreshing other views can acquire locks for other sessions.
        self._on_edit()
        summary = f"{label} is {NOUNS[kind]} now. No game sound moved.{_removed_text(removed)}"

        return DONE, summary, {"undo": undo, "soundId": sound_id}


def _change_kind(session: Session, sound_id: int, kind: str) -> cleanup.Unused:
    """Convert the sound and remove resources made unused by the conversion.

    Remove the old file, wave sound entry and waves only when no remaining
    sound uses them. Preserve resources that were already unused. Banks are
    retained as independently editable resources for use by other sequences.

    Call inside an edit of the session's archive.

    Returns:
        What was removed.
    """
    model = session.archive.model
    unused = cleanup.find_unused(model)
    kept = replace(unused, banks=list(model.banks))
    sound = session.sound(sound_id)
    sound.change_kind(KINDS[kind])

    return cleanup.remove_unused(model, keep=kept)


def _removed_text(removed: cleanup.Unused) -> str:
    """Format the resources removed by a type change for the job summary.

    The sentence starts with a space, as in " Removed 2 files that only it
    used." A wave archive counts as a file. Return an empty string when no
    files or waves were removed.
    """
    files = len(removed.files) + len(removed.wave_archives)
    parts = []
    if files:
        parts.append(plural(files, "file"))
    if removed.waves:
        parts.append(plural(len(removed.waves), "wave"))

    if not parts:
        return ""

    return f" Removed {' and '.join(parts)} that only it used."
