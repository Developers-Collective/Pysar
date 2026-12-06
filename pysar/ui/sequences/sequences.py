import logging
import threading
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from typing import Any

from gui_lib import Window
from pysar_core import PysarCoreError, SequenceSound, Variation
from pysar_core.errors import MmlError
from pysar_core.handles import Archive
from pysar_core.model import sources
from pysar_core.sequence.bytecode import Sequence
from pysar_core.sequence.languages import Language, SeqLanguage, language_of
from pysar_core.sequence.mml import listing

from pysar.ui.common import UserError, edit_sound, expose_rpcs, rpc, sound_name
from pysar.ui.sequences import jaiseq_editing, mml_text
from pysar.ui.sequences.mml_text import LINE_BREAK, MAX_DIAGNOSTICS, MAX_SOURCE, TOO_LONG
from pysar.ui.sequences.sequence_details import entry_values, settings_details, sound_details
from pysar.ui.sequences.sequence_flow import flow
from pysar.ui.sequences.sequence_labels import fingerprint as fingerprint

# with_start_label() looks this up here, so a test can stand in for it.
from pysar.ui.sequences.sequence_labels import injected_start as _injected_start
from pysar.ui.sequences.sequence_labels import sound_references
from pysar.ui.sequences.sequence_writing import (
    apply_mml,
    apply_request,
    check_text,
    dialect_name,
    export_text,
    export_types,
    read_to_apply,
    vocabulary,
)
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.wording.errors import failed

logger = logging.getLogger(__name__)

# Return partial details after 20 ms of decoding. A song can take 15 ms when
# idle and several times longer while audio plays.
DECODE_WAIT_SECONDS = 0.02


class Sequences:
    """The host service for sequence settings, source text and editor drafts.

    Sequence decoding and draft validation are coordinated across windows.
    Each sound has its own validation queue so a newer draft can replace an
    outdated request before parsing begins.

    The service lock protects its queues and draft markers. Archive access
    uses each session's lock.

    Args:
        on_edit: Called when an archive changes or its draft state changes.
        report: Display an export failure together with its technical details.
    """

    def __init__(
        self,
        sessions: Sessions,
        on_edit: Callable[[], None] | None = None,
        report: Callable[[str, BaseException], None] | None = None,
    ) -> None:
        self._sessions = sessions
        self._on_edit = on_edit
        self._report = report
        self._window: Window | None = None
        self._lock = threading.Lock()
        self._drafts: dict[str, set[int]] = {}
        self._newest_check: dict[tuple[str, int], int] = {}
        self._check_gates: dict[tuple[str, int], threading.Lock] = {}
        self._decodes: dict[tuple[str, int], Future[None]] = {}
        self._decoder = ThreadPoolExecutor(max_workers=1, thread_name_prefix="pysar-sequence-decode")

    def expose(self, window: Window) -> None:
        """Expose sequence inspection and editing calls to a window."""
        self._window = window
        expose_rpcs(self, window)

    @rpc("desktop.getSequenceDetails")
    def details(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Describe a sequence sound for the Details panel (SequenceDetails).

        The sequence file is decoded outside the lock the first time. That
        takes up to half a second for large files. If the decode isn't done
        after DECODE_WAIT_SECONDS, the answer has only the sound's settings
        and peaksPending set.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sequence_sound(session, sound_id)
            model, item = sound.archive.model, sound.item
        key = (session_id, sound_id)
        with self._lock:
            future = self._decodes.get(key)
            if future is None:
                future = self._decodes[key] = self._decoder.submit(_decode, model, item, sound_id)
        try:
            future.result(DECODE_WAIT_SECONDS)
        except FutureTimeout:
            with session.lock:
                sound = _sequence_sound(session, sound_id)
                details = settings_details(sound_id, sound, decoded=False)
                details["peaksPending"] = True
                return details

        with self._lock:
            if self._decodes.get(key) is future:
                del self._decodes[key]
        with session.lock:
            return sound_details(sound_id, _sequence_sound(session, sound_id))

    @rpc("desktop.editSequenceEntry")
    def edit_entry(self, session_id: str, sound_id: int, patch: dict[str, Any]) -> dict[str, Any]:
        """Change a sequence sound's settings as one undoable edit.

        Takes a SequenceEntryPatch and returns a SequenceEditResult.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sequence_sound(session, sound_id)
            archive = sound.archive
            revision = archive.history.revision
            try:
                values, label = entry_values(sound, patch)
                if values or label is not None:
                    with archive.edit(f"Change {sound_name(sound_id, sound)}"):
                        if values:
                            # edit_sound() handles JAudio2, where a sound's
                            # player is its group's category.
                            edit_sound(sound, values)
                        if label is not None:
                            sound.set_start(label)
            except (PysarCoreError, ValueError) as error:
                return failed(error)

            changed = archive.history.revision != revision
            result = {"details": sound_details(sound_id, sound), "changed": changed, **_edit_state(archive)}
        if changed and self._on_edit is not None:
            self._on_edit()
        return result

    @rpc("desktop.getSequenceSource")
    def source(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Get a sound's MML source with its start label and control flow.

        The page reads this as SequenceSource.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sequence_sound(session, sound_id)
            details = sound_details(sound_id, sound)
            if details["status"] != "ready":
                return {"error": details["error"]}

            # A JAudio sequence opens as JaiSeq text, or as a read-only listing
            # where no text can be made.
            if jaiseq_editing.is_jaiseq(sound):
                return jaiseq_editing.source(sound, details, MAX_SOURCE)

            # Take the text and lines from the same decoded sequence. pysar_core
            # decodes again after an edit.
            sequence = sound.sequence
            text, lines = listing(sequence)
            entry = details["entryLabel"]
            if entry is None:
                try:
                    text, lines, entry = with_start_label(sound, sequence, text, lines)
                except ValueError as error:
                    return failed(error)

            if len(text) > MAX_SOURCE:
                return {"error": TOO_LONG}

            return _editor_source(sound, details, text, entry, sequence, lines, False)

    @rpc("desktop.validateSequence")
    def validate(self, session_id: str, sound_id: int, text: str, focus: str | None = None) -> dict[str, Any]:
        """Validate MML and return control flow from the focused label.

        A missing or unknown focus label includes the whole sequence.

        Long sequences can take over half a second to parse. Checks for one
        sound run serially, with superseded set for queued requests overtaken
        by a newer request. The page uses only its newest result.
        """
        check_text(text)
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sequence_sound(session, sound_id)
            language = mml_text.language_of(sound.archive)
        key = (session_id, sound_id)
        open_ids = None
        if key not in self._check_gates:
            open_ids = {each.id for each in self._sessions.all()}
        with self._lock:
            if open_ids is not None:
                for closed in tuple(self._check_gates):
                    if closed[0] not in open_ids:
                        del self._check_gates[closed]
                        del self._newest_check[closed]
            number = self._newest_check[key] = self._newest_check.get(key, 0) + 1
            gate = self._check_gates.setdefault(key, threading.Lock())
        with gate:
            with self._lock:
                # The key is gone if the archive closed meanwhile.
                superseded = self._newest_check.get(key) != number
            if superseded:
                return {
                    "valid": False,
                    "superseded": True,
                    "diagnostics": [],
                    "labels": [],
                    "commandCount": 0,
                    "flow": None,
                }

            # Parsing needs only the language and can run without session.lock.
            if not isinstance(focus, str):
                focus = None
            return _validation(text, language, focus)

    @rpc("desktop.applySequence")
    def apply(self, session_id: str, sound_id: int, request: dict[str, Any]) -> dict[str, Any]:
        """Apply MML and its entry label as one undoable sound edit.

        Reject changes if the sequence changed since the editor loaded it.
        Text that compiles to the current code preserves file sharing and
        changes only the entry label when needed. An injected entry label
        alone does not force a copy either. Keeping the entry label and its
        alloc_track preserves reserved tracks, including custom reservations
        written by another tool.
        """
        text, expected, entry = apply_request(request)
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sequence_sound(session, sound_id)
            archive = sound.archive
            jaiseq = jaiseq_editing.is_jaiseq(sound)
            read = read_to_apply(sound, text, expected, entry)
            if isinstance(read, dict):
                return read

            revision = archive.history.revision
            try:
                name = sound_name(sound_id, sound)
                readable = mml_text.readable(text)
                if jaiseq:
                    jaiseq_editing.apply(sound, name, read.sequence, readable, entry)
                else:
                    apply_mml(sound, name, read.sequence, readable, entry)
            except (PysarCoreError, ValueError) as error:
                return failed(error)

            changed = archive.history.revision != revision

            # The page keeps its own text with comments, so the flow is computed
            # from that. The result replaces the SequenceSource the page opened.
            details = sound_details(sound_id, sound)
            result = _editor_source(sound, details, text, entry, read.sequence, read.lines, jaiseq)
            result["changed"] = changed
            result.update(_edit_state(archive))
        if changed and self._on_edit is not None:
            self._on_edit()
        return result

    @rpc("desktop.exportSequenceSource")
    def export(self, session_id: str, sound_id: int, text: str, entry: str | None = None) -> bool:
        """Save the editor's text as MML, MIDI or the platform's sequence file.

        Ask the user for the destination path. MIDI export begins at entry
        when provided, or at the sound's start label otherwise.

        Returns:
            Whether the file was saved.
        """
        check_text(text)
        if not isinstance(entry, str) or not entry:
            entry = None
        window = self._window
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sequence_sound(session, sound_id)
            name = sound_name(sound_id, sound)
            types = export_types(sound)
        if window is None:
            return False

        first = f".{types[0].extensions[0]}"
        chosen = window.save_dialog(types, name=f"{name}{first}", directory=session.path.parent)
        if chosen is None:
            return False

        # A name without an offered extension gets the first type's extension.
        offered = {".mid", ".midi"}
        for kind in types:
            for extension in kind.extensions:
                offered.add(f".{extension}")
        path = chosen
        if path.suffix.lower() not in offered:
            path = path.with_name(f"{path.name}{first}")
        try:
            with session.lock:
                export_text(_sequence_sound(session, sound_id), text, path, entry)
        except Exception as error:
            if not isinstance(error, PysarCoreError | OSError | ValueError):
                logger.exception("couldn't export %s", path)
            if self._report is not None:
                self._report(f"Couldn't export {path.name}", error)
            return False

        return True

    @rpc("desktop.setSequenceDraft")
    def set_draft(self, session_id: str, sound_id: int, dirty: bool) -> None:
        """Record whether the editor has an unapplied draft of a sound.

        Drafts count as unsaved in the archive's tab.
        """
        if not isinstance(dirty, bool):
            raise ValueError(f"dirty must be a bool, got {dirty!r}")

        session = self._sessions.get(session_id)

        # Undo may remove a pasted sound before its editor clears the draft.
        if dirty:
            with session.lock:
                _sequence_sound(session, sound_id)
        open_ids = {each.id for each in self._sessions.all()}
        with self._lock:
            # Drop the drafts of archives that closed since the last call.
            for closed in self._drafts.keys() - open_ids:
                del self._drafts[closed]
            drafts = self._drafts.setdefault(session_id, set())
            changed = (sound_id in drafts) != dirty
            if dirty:
                drafts.add(sound_id)
            else:
                drafts.discard(sound_id)
        if changed and self._on_edit is not None:
            self._on_edit()

    def draft_count(self, session_id: str) -> int:
        """Count an archive's sounds with unapplied drafts."""
        with self._lock:
            return len(self._drafts.get(session_id, ()))

    def close_session(self, session_id: str) -> None:
        """Forget the drafts and checks of an archive whose tab closed."""
        with self._lock:
            self._drafts.pop(session_id, None)
            for pending in (self._decodes, self._check_gates, self._newest_check):
                for key in tuple(pending):
                    if key[0] == session_id:
                        del pending[key]


def draft_variation(archive: Archive, text: str, symbol: str, sound: SequenceSound | None = None) -> Variation:
    """Create a playback variation for a draft starting at the given label.

    Args:
        symbol: The fully qualified label name. Local labels include their
            scope, such as "STORED::_local".
        sound: The original JaiSeq sound whose SE engine commands should wrap
            the draft. None plays the draft directly. Other formats ignore it.

    Raises:
        MmlError: If the text has mistakes.
        UserError: If the text has no such label.
    """
    if not isinstance(language_of(archive.family), SeqLanguage):
        return jaiseq_editing.draft_variation(archive, sound, text, symbol)

    language = mml_text.language_of(archive)
    read, mistakes = mml_text.read(text, language)
    if read is None:
        raise MmlError(mistakes)

    for label in mml_text.labels(text):
        if label.symbol != symbol:
            continue

        if label.stored:
            return Variation(label.name, read.sequence)

        # Variation requires a stored entry label, including local previews.
        name, stored = mml_text.stored_label(read.sequence, read.lines, label)
        return Variation(name, stored)

    raise UserError(f"The sequence has no label {symbol.split('::')[-1]}.")


def _editor_source(
    sound: SequenceSound,
    details: dict[str, Any],
    text: str,
    entry: str,
    sequence: Any,
    lines: list[int],
    jaiseq: bool,
) -> dict[str, Any]:
    """Build the SequenceSource the editor shows for a sound's text.

    Call with the session's lock held.

    Args:
        lines: The one-based source line for each command in sequence.
        jaiseq: Whether the sequence uses JaiSeq rather than SEQ.
    """
    archive = sound.archive
    control_flow = flow(sequence, lines, text, entry)
    if jaiseq:
        references = jaiseq_editing.references(sound, sequence)
        dialect = jaiseq_editing.dialect(archive)
        words = jaiseq_editing.vocabulary(archive)
    else:
        references = sound_references(sound)
        dialect = dialect_name(archive)
        words = vocabulary(archive)

    return {
        "details": details,
        "source": text,
        "entryLabel": entry,
        "flow": control_flow,
        "soundReferences": references,
        "dialect": dialect,
        "vocabulary": words,
    }


def _sequence_sound(session: Session, sound_id: int) -> SequenceSound:
    """Get a session's sequence sound. Call with session.lock held."""
    sound = session.sound(sound_id)
    if not isinstance(sound, SequenceSound):
        raise UserError(f"{sound_name(sound_id, sound)} isn't a sequence sound.")

    return sound


def _decode(model: Any, item: Any, sound_id: int) -> None:
    """Decode a sound's sequence file.

    Run without the session lock because pysar_core only reads the archive
    and caches the decoded code. Details retries failures under the lock.
    """
    try:
        sources.code_of(model, item)
    except Exception:
        # Concurrent edits can interrupt this read. Details retries under lock.
        logger.debug("Decoding the sequence of sound %s ahead failed", sound_id, exc_info=True)


def _edit_state(archive: Archive) -> dict[str, Any]:
    return {"dirty": archive.history.is_modified, "editRevision": archive.history.revision}


def _validation(text: str, language: Language[Any], focus: str | None) -> dict[str, Any]:
    """Check MML text and get its flow from the focused label.

    Return SequenceValidation with diagnostics if parsing fails. A missing
    or unknown focus label includes the whole sequence in the flow result.
    """
    read, mistakes = mml_text.read(text, language)
    found = list(mml_text.labels(text))
    labels = [{"name": label.name, "line": label.line, "public": label.stored} for label in found]
    if read is None:
        lines = mml_text.lines(text)
        diagnostics = []
        for mistake in mistakes[:MAX_DIAGNOSTICS]:
            span = getattr(mistake, "span", None)
            diagnostics.append(mml_text.diagnostic(lines, *mistake, span))
        return {
            "valid": False,
            "diagnostics": diagnostics,
            "labels": labels,
            "commandCount": 0,
            "flow": None,
        }
    return {
        "valid": True,
        "diagnostics": [],
        "labels": labels,
        "commandCount": len(read.sequence.commands),
        "flow": flow(read.sequence, read.lines, text, focus, found),
    }


def with_start_label(
    sound: SequenceSound, sequence: Sequence, text: str, lines: list[int]
) -> tuple[str, list[int], str]:
    """Insert a label at a sound's unlabelled start for the editor to start at.

    The generated label is stored only when the MML is applied.

    Returns:
        Updated text and command line numbers, followed by the inserted label.
    """
    name, place = _injected_start(sound, sequence)
    line = lines[place]

    # Match the editor's line breaks when locating the insertion offset.
    starts = [0]
    starts.extend(found.end() for found in LINE_BREAK.finditer(text))
    at = starts[line - 1] if line <= len(starts) else len(text)
    updated = []
    for number in lines:
        if number >= line:
            number += 1
        updated.append(number)

    return f"{text[:at]}{name}:\n{text[at:]}", updated, name
