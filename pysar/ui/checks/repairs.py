import logging
import re
import threading
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pysar_core
from gui_lib import ALL_FILES, Window
from pysar_core import Finding, PysarCoreError
from pysar_core.errors import NotFoundError
from pysar_core.handles import Archive, Container
from pysar_core.model import items as model_items
from pysar_core.model.diagnosis.checks import NW_FAMILIES

from pysar.ui.common import UserError, expose_rpcs, is_int, rpc
from pysar.ui.history import edit_history
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.archive_files import ARCHIVES, diagnoses_inner
from pysar.ui.sessions.archive_state import is_read_only
from pysar.ui.sessions.archives import Archives
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.wording.edits import CLOSED, READ_ONLY
from pysar.ui.wording.errors import explain_open, sentence, technical
from pysar.ui.wording.words import name_of, sound_label

logger = logging.getLogger(__name__)

CHANGED = "The archive changed since it was checked. Check it again."
INSIDE_UNSUPPORTED = "Pysar can't repair archives inside ROMs yet."

# Labels for model items attached to a diagnosis finding.
ITEM_KINDS = (
    (model_items.Sound, "sound"),
    (model_items.Bank, "bank"),
    (model_items.Group, "group"),
    (model_items.SoundSet, "sound set"),
    (model_items.Player, "player"),
)


@dataclass
class _Check:
    """Findings and their history revision, retained until the sheet closes."""

    findings: list[Finding]
    revision: int
    original: Archive | None = None
    original_name: str | None = None


class Repairs:
    """Manage archive checks and apply repairs requested by the Repair sheet.

    Each open sheet retains its findings and optional reference archive.
    Repairs apply only while the archive still has the checked revision and
    are recorded as one undoable edit.
    """

    def __init__(self, sessions: Sessions, archives: Archives) -> None:
        self._sessions = sessions
        self._archives = archives
        self._checks: dict[str, _Check] = {}
        self._lock = threading.Lock()

    def expose(self, window: Window) -> None:
        """Register Repair sheet RPC handlers on window."""
        expose_rpcs(self, window)

    @rpc("desktop.closeRepair")
    def close_sheet(self, session_id: str) -> None:
        """Release the sheet's check state and reference archive."""
        with self._lock:
            self._checks.pop(session_id, None)

    def close_session(self, session_id: str) -> None:
        """Release check state and cached findings when a session closes."""
        self.close_sheet(session_id)
        self._archives.diagnoses.release(session_id)

    @rpc("desktop.checkArchive")
    def check(self, session_id: str) -> dict[str, Any]:
        """Diagnose session_id and return a RepairCheck payload for the page.

        Use the sheet's chosen reference archive when present. Otherwise reuse
        cached findings or diagnose the current revision if it has no findings.
        """
        session = self._sessions.get(session_id)
        with self._lock:
            kept = self._checks.get(session_id)
        original = kept.original if kept is not None else None
        original_name = kept.original_name if kept is not None else None
        with session.lock:
            archive = session.archive
            if original is not None:
                findings = archive.diagnose(original)
            else:
                findings = self._archives.diagnoses.findings(session)
            check = _Check(findings, archive.history.revision, original, original_name)
            shown = _shown(session, check)
        with self._lock:
            self._checks[session_id] = check

        return shown

    @rpc("desktop.chooseRepairOriginal", pass_window=True)
    def choose_original(self, session_id: str, window: Window | None) -> dict[str, Any] | None:
        """Ask for a reference archive and return updated diagnosis findings.

        Return None if no window is available or the user cancels the file
        picker. The chosen archive must belong to the same format family.

        Raises:
            UserError: When the chosen file is not a matching sound archive.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            family, platform = archive.family, platform_name(archive)
        if window is None:
            return None

        chosen = window.open_dialog([ARCHIVES, ALL_FILES], directory=session.path.parent)
        if not chosen:
            return None

        path = chosen[0]
        original = _open_original(path, session.inside)
        if original.family is not family:
            raise UserError(
                f"{path.name} is a {platform_name(original)} archive. Choose the original of this {platform} archive."
            )

        with self._lock:
            self._checks[session_id] = _Check([], -1, original, path.name)

        return self.check(session_id)

    @rpc("desktop.repairArchive")
    def repair(self, session_id: str, ids: Any) -> dict[str, Any]:
        """Apply the selected finding indices from the latest check as one edit.

        Returns repaired count, change descriptions and undo info, or an
        {"error": ...} dict when refused.
        """
        chosen = _ids(ids)
        session = self._sessions.get(session_id)
        with self._lock:
            check = self._checks.get(session_id)
        if check is None:
            return {"error": CHANGED}

        if any(position >= len(check.findings) for position in chosen):
            raise ValueError(f"no finding {max(chosen)} in the check of {session_id!r}")

        findings = [check.findings[position] for position in chosen]
        with session.lock:
            # Call archive.repair() directly rather than editing(). repair()
            # makes its own edit, named like "Repair 4 problems".
            if session.closed:
                return {"error": CLOSED}

            archive = session.archive
            if is_read_only(archive):
                return {"error": READ_ONLY}

            if archive.history.revision != check.revision:
                return {"error": CHANGED}

            try:
                changes = archive.repair(findings, check.original)
            except Exception as error:
                # pysar_core rolled the edit back and left undo history intact.
                if not isinstance(error, PysarCoreError):
                    logger.exception("couldn't repair %s", session.title)
                return {"error": sentence(error), "details": technical(error)}

            undo = edit_history.undo_point(archive.history)

        with self._lock:
            # Keep the reference archive for checks after undoing the repair.
            self._checks[session_id] = _Check([], -1, check.original, check.original_name)

        self._archives.diagnoses.refresh(session_id)
        self._archives.publish()

        descriptions = [change.description for change in changes]
        return {"repaired": len(findings), "changes": descriptions, "undo": undo}

    @rpc("desktop.tryRepair", pass_window=True)
    def try_repair(self, target: Any, window: Window | None) -> dict[str, Any] | None:
        """Read past file corruption and open the recovered archive in window.

        Args:
            target: File path or a dict such as {"path": "game.rom",
                "inner": "sound.brsar"} for an archive inside a ROM.

        Returns:
            {"id": ...} for the opened tab or {"error": ..., "details": ...}
            when recovery fails. Return None after reporting a failure to open
            the recovered archive.

        Raises:
            UserError: When the target file cannot be read.
        """
        file, inner = _target(target)
        name = name_of(file, inner)
        try:
            diagnosis = _diagnose_file(file, inner)
        except (OSError, NotFoundError) as error:
            # Report missing files or missing ROM entries like open failures.
            raise UserError(explain_open(error, name).message) from error
        except UserError:
            raise
        except Exception as error:
            if isinstance(error, PysarCoreError):
                logger.warning("couldn't diagnose %s: %s", name, technical(error))
            else:
                logger.exception("couldn't diagnose %s", name)
            return {"error": explain_open(error, name).message, "details": technical(error)}

        if diagnosis.archive is None:
            lost = "\n".join(finding.message for finding in diagnosis.findings)
            logger.warning("nothing of %s could be read: %s", name, lost)
            return {"error": f"Nothing usable is left in {name}.", "details": lost or None}

        opened_from = diagnosis.archive.opened_from
        if inner is not None and (opened_from is None or opened_from.name != inner):
            # Refuse to open if saving would overwrite the outer ROM file.
            logger.error("diagnose_file() read %s of %s without its place in the ROM", inner, file)
            raise UserError(INSIDE_UNSUPPORTED)

        session = self._archives.open_damaged(file, diagnosis.archive, window)
        if session is None:
            return None

        return {"id": session.id}


def _target(target: Any) -> tuple[Path, str | None]:
    """Return the file path and optional archive name from a repair target.

    Accept a path string or a dict with path and optional inner fields.
    """
    if isinstance(target, str):
        return Path(target), None

    if isinstance(target, dict) and isinstance(target.get("path"), str):
        inner = target.get("inner")
        if inner is None or isinstance(inner, str):
            return Path(target["path"]), inner or None

    raise ValueError(f"expected a repair target, got {target!r}")


def _diagnose_file(file: Path, inner: str | None) -> Any:
    """Diagnose file corruption and recover any readable archive data.

    Pass inner to select an archive inside a ROM. None diagnoses file itself.

    Raises:
        UserError: When pysar_core lacks inner ROM recovery support.
    """
    if inner is None:
        return pysar_core.diagnose_file(file)

    if not diagnoses_inner():
        raise UserError(INSIDE_UNSUPPORTED)

    return pysar_core.diagnose_file(file, inner=inner)


def _shown(session: Session, check: _Check) -> dict[str, Any]:
    """Return findings and repair availability for the Repair sheet.

    The caller must hold session.lock while resolving sound IDs and archive
    capabilities.
    """
    archive = session.archive
    model = archive.model
    positions = {id(sound): position for position, sound in enumerate(model.sounds)}
    findings = [_finding(position, finding, positions) for position, finding in enumerate(check.findings)]
    return {
        "findings": findings,
        "original": check.original_name,
        "canUseOriginal": archive.family in NW_FAMILIES,
        "readOnly": is_read_only(archive),
    }


def _finding(position: int, finding: Finding, positions: dict[int, int]) -> dict[str, Any]:
    fix = finding.fix
    fix_info = None
    if fix is not None:
        description = _labelled(fix.description, finding.items, positions)
        fix_info = {"description": description, "certainty": fix.certainty.value}

    message = _labelled(finding.message, finding.items, positions)
    items = [_item(item, positions) for item in finding.items]
    return {
        "id": position,
        "kind": finding.kind,
        "message": message,
        "severity": finding.severity.value,
        "fix": fix_info,
        "items": items,
    }


def _labelled(text: str, items: tuple[object, ...], positions: dict[int, int]) -> str:
    """Prefix sound names in finding text with IDs, such as "#4 SE_JUMP".

    pysar_core omits IDs because they shift on edits. Only replace names that
    occur once among the supplied sound items and have an entry in positions.
    positions maps model object identities to current sound IDs.
    """
    sounds = [item for item in items if isinstance(item, model_items.Sound) and item.name and id(item) in positions]
    alike = Counter(sound.name for sound in sounds)
    for sound in sounds:
        if alike[sound.name] == 1:
            label = sound_label(positions[id(sound)], sound.name)
            pattern = rf"(?<![\w#]){re.escape(sound.name)}(?!\w)"
            text = re.sub(pattern, lambda _, shown=label: shown, text, count=1)

    return text


def _item(item: object, positions: dict[int, int]) -> dict[str, Any]:
    """Serialize a finding's model item with its soundId when applicable."""
    kind = "file"
    for type_, name in ITEM_KINDS:
        if isinstance(item, type_):
            kind = name
            break

    shown: dict[str, Any] = {"kind": kind, "name": getattr(item, "name", None)}
    if kind == "sound" and id(item) in positions:
        shown["soundId"] = positions[id(item)]

    return shown


def _open_original(path: Path, inside: str | None) -> Archive:
    """Open a reference archive without a tab, resolving ROM containers.

    For a ROM, prefer the archive named inside. If it is absent or None, the
    ROM must contain exactly one sound archive.

    Raises:
        UserError: When path cannot be opened or no archive can be selected.
    """
    try:
        opened = pysar_core.open(path)
        if isinstance(opened, Container):
            names = opened.sound_archives
            if inside in names:
                name = inside
            elif len(names) == 1:
                name = names[0]
            else:
                raise UserError(f"{path.name} holds more than one sound archive. Choose the archive itself.")

            opened = opened.sound_archive(name)
    except (PysarCoreError, OSError) as error:
        raise UserError(f"{path.name} didn't open. {explain_open(error, path.name).message}") from error

    if not isinstance(opened, Archive):
        raise UserError(f"{path.name} isn't a sound archive.")

    return opened


def _ids(ids: Any) -> list[int]:
    if not isinstance(ids, list) or not ids or not all(is_int(each) and each >= 0 for each in ids):
        raise ValueError(f"expected a list of finding ids, got {ids!r}")

    return sorted(set(ids))
