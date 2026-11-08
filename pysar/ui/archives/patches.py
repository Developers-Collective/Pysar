"""Export an archive's changes as a patch, and apply patches (pysar_core.patches).

A patch holds the changes since the archive's original: the file as Pysar first opened it, kept by versions.py.
A Switch game's original is its read-only dump without the mod it saves into.
Applying is two steps so the page can show what applies first. desktop.choosePatch reads a patch the user picks and
checks it against the archive. desktop.applyPatch applies it as one edit.
"""

from typing import Any

import pysar_core
from gui_lib import ALL_FILES, FileType, Window
from pysar_core import Family
from pysar_core.errors import FormatError
from pysar_core.model import SoundArchive
from pysar_core.patches import LeftOut, Patch, check, make_patch, read_patch, write_patch
from pysar_core.patches import apply as apply_patch

from pysar.ui.archives.archives import Archives
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.archives.version_changes import open_version, outcome_row
from pysar.ui.archives.versions import Versions, own_file
from pysar.ui.common import UserError

PATCH_FILES = FileType("Pysar patch", ("pysarpatch",))
ORIGINAL = "v1"


class Patches:
    def __init__(self, sessions: Sessions, archives: Archives, versions: Versions) -> None:
        self._sessions = sessions
        self._archives = archives
        self._versions = versions
        # The patch each archive's page is showing, until it applies or cancels it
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
        """Ask where to save the archive's changes since its original as a patch. None if the user cancels."""
        session = self._session(session_id, original=True)
        original = self._original(session)
        with session.lock:
            patch, left_out = make_patch(original, self._archive(session), "")
        if not patch.operations:
            raise UserError("None of the changes can go into a patch." if left_out else "No changes to export.")
        if window is None:
            return None
        chosen = window.save_dialog([PATCH_FILES], name=f"{session.path.stem}.pysarpatch",
                                    directory=session.path.parent)
        if chosen is None:
            return None
        patch.name = chosen.stem
        write_patch(patch, chosen)
        left = [_left_out(each) for each in left_out]
        return {"path": str(chosen), "operations": len(patch.operations), "leftOut": left}

    def choose(self, session_id: str, window: Window | None = None) -> dict[str, Any] | None:
        """Ask for a patch and check it against the archive. None if the user cancels."""
        session = self._session(session_id)
        chosen = window.open_dialog([PATCH_FILES, ALL_FILES], directory=session.path.parent) if window else None
        if not chosen:
            return None
        try:
            patch = read_patch(chosen[0])
        except (FormatError, OSError) as error:
            raise UserError(f"{chosen[0].name} isn't a Pysar patch, or it's damaged.") from error
        with session.lock:
            outcomes = check(patch, self._archive(session))
        self._chosen[session_id] = patch
        rows = [outcome_row(each) for each in outcomes]
        return {"name": patch.name, "platform": patch.platform.value, "outcomes": rows}

    def cancel(self, session_id: str) -> None:
        self._chosen.pop(session_id, None)

    def apply(self, session_id: str) -> list[dict[str, Any]]:
        """Apply the patch choose() checked as one edit. Lists what each operation did."""
        session = self._session(session_id)
        patch = self._chosen.pop(session_id, None)
        if patch is None:
            raise SessionError(f"no patch is waiting to apply to {session_id!r}")
        with session.lock:
            outcomes = apply_patch(patch, self._archive(session))
        self._archives.publish()
        return [outcome_row(each) for each in outcomes]

    def _session(self, session_id: str, *, original: bool = False) -> Session:
        """Find an archive's session. original asks for one whose original versions.py keeps."""
        session = self._sessions.get(session_id)
        if original and not own_file(session):
            raise UserError("Exporting patches of archives inside a ROM isn't supported yet.")
        return session

    def _archive(self, session: Session) -> SoundArchive:
        return session.archive.model

    def _original(self, session: Session) -> SoundArchive:
        with session.lock:
            model = session.archive.model
            platform, alto = model.platform, model.family is Family.ALTO
        if alto:
            return pysar_core.open_audio_collection(session.path, platform=platform).model
        return open_version(self._versions, session, ORIGINAL)


def _left_out(left_out: LeftOut) -> dict[str, Any]:
    return {"kind": left_out.kind, "name": left_out.name, "reason": left_out.reason.value}

