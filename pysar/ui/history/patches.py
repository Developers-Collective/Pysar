from typing import Any

import pysar_core
from gui_lib import ALL_FILES, FileType, Window
from pysar_core import Family
from pysar_core.errors import FormatError
from pysar_core.model import SoundArchive
from pysar_core.patches import LeftOut, Patch, check, make_patch, read_patch, write_patch
from pysar_core.patches import apply as apply_patch

from pysar.ui.common import UserError
from pysar.ui.history.version_branches import own_file
from pysar.ui.history.version_changes import open_version, outcome_row
from pysar.ui.history.versions import Versions
from pysar.ui.sessions.archives import Archives
from pysar.ui.sessions.sessions import Session, SessionError, Sessions

PATCH_FILES = FileType("Pysar patch", ("pysarpatch",))
ORIGINAL = "v1"


class Patches:
    """Export archive changes and manage patches selected for application.

    A selected patch is checked against the archive and retained until applied
    or cancelled. Applying it records the supported operations as one edit.
    """

    def __init__(self, sessions: Sessions, archives: Archives, versions: Versions) -> None:
        self._sessions = sessions
        self._archives = archives
        self._versions = versions

        # Retain each displayed patch until the page applies or cancels it.
        self._chosen: dict[str, Patch] = {}

    def expose(self, window: Window) -> None:
        expose = window.content.expose
        expose("desktop.exportPatch", lambda args: self.export(args[0], window))
        expose("desktop.choosePatch", lambda args: self.choose(args[0], window))
        expose("desktop.applyPatch", lambda args: self.apply(args[0]))
        expose("desktop.cancelPatch", lambda args: self.cancel(args[0]))

    def close_session(self, session_id: str) -> None:
        self._chosen.pop(session_id, None)

    def export(self, session_id: str, window: Window | None = None) -> dict[str, Any] | None:
        """Export changes from the original archive to a selected patch file.

        Return the destination path, operation count and unsupported changes.
        Return None if no window is available or the user cancels the dialog.
        """
        session = self._session(session_id, original=True)
        original = self._original(session)
        with session.lock:
            patch, left_out = make_patch(original, session.archive.model, "")
        if not patch.operations:
            if left_out:
                raise UserError("None of the changes can go into a patch.")

            raise UserError("No changes to export.")

        if window is None:
            return None

        chosen = window.save_dialog(
            [PATCH_FILES], name=f"{session.path.stem}.pysarpatch", directory=session.path.parent
        )
        if chosen is None:
            return None

        patch.name = chosen.stem
        write_patch(patch, chosen)
        left = [_left_out(each) for each in left_out]
        return {"path": str(chosen), "operations": len(patch.operations), "leftOut": left}

    def choose(self, session_id: str, window: Window | None = None) -> dict[str, Any] | None:
        """Select a patch and preview its results for the current archive.

        The patch is retained for a later apply() call. Return None if no
        window is available or the user cancels the file picker.
        """
        session = self._session(session_id)
        if window is None:
            return None

        chosen = window.open_dialog([PATCH_FILES, ALL_FILES], directory=session.path.parent)
        if not chosen:
            return None

        try:
            patch = read_patch(chosen[0])
        except (FormatError, OSError) as error:
            raise UserError(f"{chosen[0].name} isn't a Pysar patch, or it's damaged.") from error

        with session.lock:
            outcomes = check(patch, session.archive.model)
        self._chosen[session_id] = patch
        rows = [outcome_row(each) for each in outcomes]
        return {"name": patch.name, "platform": patch.platform.value, "outcomes": rows}

    def cancel(self, session_id: str) -> None:
        self._chosen.pop(session_id, None)

    def apply(self, session_id: str) -> list[dict[str, Any]]:
        """Apply the patch as one edit and return each operation's result.

        The pending patch is removed before application. A new patch must be
        selected before this method can be called again.
        """
        session = self._session(session_id)
        patch = self._chosen.pop(session_id, None)
        if patch is None:
            raise SessionError(f"no patch is waiting to apply to {session_id!r}")

        with session.lock:
            outcomes = apply_patch(patch, session.archive.model)
        self._archives.publish()
        return [outcome_row(each) for each in outcomes]

    def _session(self, session_id: str, *, original: bool = False) -> Session:
        """Find an archive's session.

        When original is True, raise UserError unless the archive has a saved
        file of its own.
        """
        session = self._sessions.get(session_id)
        if original and not own_file(session):
            raise UserError("Exporting patches of archives inside a ROM isn't supported yet.")

        return session

    def _original(self, session: Session) -> SoundArchive:
        with session.lock:
            model = session.archive.model
            platform, family = model.platform, model.family
        if family is Family.ALTO:
            return pysar_core.open_audio_collection(session.path, platform=platform).model

        return open_version(self._versions, session, ORIGINAL)


def _left_out(left_out: LeftOut) -> dict[str, Any]:
    return {"kind": left_out.kind, "name": left_out.name, "reason": left_out.reason.value}
