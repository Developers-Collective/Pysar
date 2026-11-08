"""Host side of the page's sequence inspector and editor (web/src/sequences/).

Sequences exposes a sequence sound's settings, its sequence as MML and the editor's drafts.
The editor edits the MML of the sound's whole sequence file. Other sounds may play the same
file (a DS sequence archive holds hundreds). It shows what runs from one label: the lines
that run, the labels and where the code branches (SequenceFlow in web/shared/sequences.ts).

The page validates its text as it changes. It applies it together with the fingerprint of
the sequence it started from, so a draft can't overwrite an edit made since (an undo, say).
Unapplied drafts count as unsaved in the archive's tab.

Each platform reads MML in its own dialect (pysar_core's sequence/mml/). JAudio's JaiSeq
goes through jaiseq_editing.py, and read-only listings through listings.py.

CodeMirror counts lines and columns its own way. A line ends only at \\n, \\r\\n or \\r and
columns count UTF-16 code units. mml_text.lines() and mml_text.diagnostic() follow that.
Python's splitlines() also breaks at other Unicode line breaks, so mml_text.readable()
turns those into spaces before pysar_core reads the text.
"""

import hashlib
import logging
import re
import threading
from collections import OrderedDict
from collections.abc import Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from pathlib import Path
from typing import Any

from gui_lib import FileType, Window
from pysar_core import Family, PysarCoreError, Platform, SequenceSound, Variation
from pysar_core.errors import MmlError, ProtectedError, UnsupportedError
from pysar_core.filesystem import save_file
from pysar_core.handles import Archive
from pysar_core.model import items as model_items
from pysar_core.model import sources
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.families import stores
from pysar_core.model.safe_mode import protected
from pysar_core.model.sequence_files import sequence_start
from pysar_core.sequence.bytecode import Sequence, command_offsets
from pysar_core.sequence.commands import FIRST_TRACK, AllocTrack
from pysar_core.sequence.game_interface import game_interface
from pysar_core.sequence.mml import ReadListing, listing, to_mml
from pysar_core.sequence.languages import SeqLanguage, language_of
from pysar_core.sounds import sound_formats

from pysar.ui.sequences import jaiseq_editing, listings, mml_text
from pysar.ui.sequences.mml_text import LINE_BREAK, MAX_DIAGNOSTICS, MAX_SOURCE, TOO_LONG
from pysar.ui.sequences.sequence_flow import flow, opened_tracks
from pysar.ui.common import UserError, index_of, is_int, sound_name
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.archives.categories import edit_sound
from pysar.ui.playback import empty_sounds
from pysar.ui.playback.empty_sounds import why_empty
from pysar.ui.archives.sessions import Session, Sessions
from pysar.ui.views.details import protected_settings

logger = logging.getLogger(__name__)

# The page's names of a sequence sound's settings (SequenceEntryPatch) mapped to pysar_core's.
# entryLabel maps to the start offset in the file.
SETTINGS = {"volume": "volume", "priority": "player_priority", "playerId": "player",
            "channelPriority": "channel_priority", "releasePriorityFix": "release_priority_fix",
            "bankIds": "banks", "entryLabel": "start_offset", "gameSwitches": "game_switches"}
# Cache for _unreserved_tracks() by family, platform and fingerprint. ALL_TRACKS is a player's 16 tracks.
MAX_OPENED = 256
ALL_TRACKS = 0xFFFF
_OPENED: OrderedDict[tuple[Family, Platform, str], list[int]] = OrderedDict()
_OPENED_LOCK = threading.Lock()
# start_labels() by decoded sequence, newest last. Finding the offsets encodes the whole
# sequence, which takes tens of ms for a song. A decoded sequence never changes.
KEPT_STARTS = 8
_STARTS: OrderedDict[int, tuple[Sequence, dict[int, str]]] = OrderedDict()
_STARTS_LOCK = threading.Lock()
# How long details() waits for a sequence's first decode before answering without it. A
# song's decode takes 15 ms alone and several times that while a sound plays.
DECODE_WAIT_SECONDS = 0.02
# Export choices besides the platform's sequence file
MML_FILES = FileType("MML", ("mml",))
MIDI_FILES = FileType("MIDI", ("mid",))


class Sequences:
    """Serve the page's sequence inspector and editor."""

    def __init__(self, sessions: Sessions, on_edit: Callable[[], None] | None = None,
                 report: Callable[[str, BaseException], None] | None = None) -> None:
        self._sessions = sessions
        # on_edit runs after an edit and when a draft appears or goes (Archives.publish).
        # report shows export failures (Archives.report).
        self._on_edit = on_edit
        self._report = report
        self._window: Window | None = None
        # Sound IDs with unapplied drafts, by session
        self._drafts: dict[str, set[int]] = {}
        self._lock = threading.Lock()
        # Checks of a sound's text run one at a time behind its gate. A check that a newer one
        # overtook while it waited is skipped (see validate()).
        self._newest_check: dict[tuple[str, int], int] = {}
        self._check_gates: dict[tuple[str, int], threading.Lock] = {}
        # First decodes of sequences for details(), by session and sound
        self._decodes: dict[tuple[str, int], Future[None]] = {}
        self._decoder = ThreadPoolExecutor(max_workers=1, thread_name_prefix="pysar-sequence-decode")

    def expose(self, window: Window) -> None:
        """Let the window's page inspect and edit sequence sounds.

        The page calls these as desktop.<name> with its arguments in order as `args`.
        """
        self._window = window
        expose = window.content.expose
        expose("desktop.getSequenceDetails", lambda args: self.details(*args))
        expose("desktop.editSequenceEntry", lambda args: self.edit_entry(*args))
        expose("desktop.getSequenceSource", lambda args: self.source(*args))
        expose("desktop.validateSequence", lambda args: self.validate(*args))
        expose("desktop.applySequence", lambda args: self.apply(*args))
        expose("desktop.exportSequenceSource", lambda args: self.export(*args))
        expose("desktop.setSequenceDraft", lambda args: self.set_draft(*args))

    def details(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Describe a sequence sound for the inspector (SequenceDetails).

        The sequence file is decoded outside the lock the first time, which takes up to half
        a second for large files. Without it after DECODE_WAIT_SECONDS the answer has only the
        sound's settings and peaksPending set. The page then asks again (useSoundDetails.ts).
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
                return {**_settings_details(sound_id, _sequence_sound(session, sound_id), decoded=False),
                        "peaksPending": True}
        with self._lock:
            if self._decodes.get(key) is future:
                del self._decodes[key]
        with session.lock:
            return _details(sound_id, _sequence_sound(session, sound_id))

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
                values, label = _entry_values(sound, patch)
                if values or label is not None:
                    with archive.edit(f"Change {sound_name(sound_id, sound)}"):
                        if values:
                            # edit_sound() handles JAudio2, where a sound's player is its group's category
                            edit_sound(sound, values)
                        if label is not None:
                            sound.set_start(label)
            except (PysarCoreError, ValueError) as error:
                return _failure(error)
            changed = archive.history.revision != revision
            result = {"details": _details(sound_id, sound), "changed": changed, **_edit_state(archive)}
        if changed and self._on_edit is not None:
            self._on_edit()
        return result

    def source(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Get the MML of a sound's sequence file with its start and flow (SequenceSource)."""
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sequence_sound(session, sound_id)
            details = _details(sound_id, sound)
            if details["status"] != "ready":
                return {"error": details["error"]}
            # JAudio sequences are JaiSeq (jaiseq_editing.py), or a read-only listing where
            # no text can be made (listings.py)
            if jaiseq_editing.is_jaiseq(sound):
                return jaiseq_editing.source(sound, details, MAX_SOURCE)
            # Take the text and lines from the same decoded sequence. pysar_core decodes again after an edit.
            sequence = sound.sequence
            text, lines = listing(sequence)
            entry = details["entryLabel"]
            if entry is None:
                try:
                    text, lines, entry = with_start_label(sound, sequence, text, lines)
                except ValueError as error:
                    return {"error": str(error)}
            if len(text) > MAX_SOURCE:
                return {"error": TOO_LONG}
            return _editor_source(sound, details, text, entry, sequence, lines, False)

    def validate(self, session_id: str, sound_id: int, text: str, focus: str | None = None) -> dict[str, Any]:
        """Check MML text for mistakes and get the flow from the focused label (SequenceValidation).

        The page uses only the answer to its newest check. Long sequences take over half a
        second to read, so a sound's checks run one at a time. A check that a newer one
        overtook while it waited returns at once with superseded set.
        """
        _check_text(text)
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sequence_sound(session, sound_id)
            family = sound.archive.family
        key = (session_id, sound_id)
        open_ids = {each.id for each in self._sessions.all()} if key not in self._check_gates else None
        with self._lock:
            if open_ids is not None:
                # Drop the gates of archives closed since
                for closed in [each for each in self._check_gates if each[0] not in open_ids]:
                    del self._check_gates[closed], self._newest_check[closed]
            number = self._newest_check[key] = self._newest_check.get(key, 0) + 1
            gate = self._check_gates.setdefault(key, threading.Lock())
        with gate:
            with self._lock:
                # The key is gone if the archive closed meanwhile
                superseded = self._newest_check.get(key) != number
            if superseded:
                return {"valid": False, "superseded": True, "diagnostics": [], "labels": [], "commandCount": 0,
                        "flow": None}
            # Reading needs only the family's dialect, so run it outside the session lock
            return _validation(text, family, focus if isinstance(focus, str) else None)

    def apply(self, session_id: str, sound_id: int, request: dict[str, Any]) -> dict[str, Any]:
        """Make a sound play MML from a label as one edit (SequenceApplyRequest/Result).

        Refused if the sequence changed since the editor loaded it. Text that compiles to
        the current sequence (only comments changed, say) changes at most the start label,
        and the sound keeps sharing its file. The same goes for the label injected by
        with_start_label() until something else changes. A sound that keeps its start label
        and that label's alloc_track keeps its reserved tracks, even custom ones from
        another tool (SequenceReservedSource.custom).
        """
        text, expected, entry = _apply_request(request)
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sequence_sound(session, sound_id)
            archive = sound.archive
            jaiseq = jaiseq_editing.is_jaiseq(sound)
            read = _read_to_apply(sound, text, expected, entry)
            if isinstance(read, dict):
                return read
            revision = archive.history.revision
            try:
                name = sound_name(sound_id, sound)
                if jaiseq:
                    jaiseq_editing.apply(sound, name, read.sequence, mml_text.readable(text), entry)
                else:
                    _apply(sound, name, read.sequence, mml_text.readable(text), entry)
            except (PysarCoreError, ValueError) as error:
                return _failure(error)
            changed = archive.history.revision != revision
            # The page keeps its own text with comments, so the flow is computed from that.
            # The result replaces the SequenceSource the page opened.
            details = _details(sound_id, sound)
            result = {**_editor_source(sound, details, text, entry, read.sequence, read.lines, jaiseq),
                      "changed": changed, **_edit_state(archive)}
        if changed and self._on_edit is not None:
            self._on_edit()
        return result

    def export(self, session_id: str, sound_id: int, text: str, entry: str | None = None) -> bool:
        """Save the editor's text as MML, MIDI or the platform's sequence file.

        Asks the user for the path. A draft exports as MIDI from the label entry, else from
        the sound's start.

        Returns:
            Whether the file was saved.
        """
        _check_text(text)
        entry = entry if isinstance(entry, str) and entry else None
        window = self._window
        session = self._sessions.get(session_id)
        with session.lock:
            sound = _sequence_sound(session, sound_id)
            name = sound_name(sound_id, sound)
            platform, family = sound.archive.platform, sound.archive.family
            file = sound.item.file
            extension = file.kind.extension(family) if file is not None and file.kind is not None else None
            listed = listings.listed(sound)
            # Without a JaiSeq text the listing is exported instead (listings.py)
            jaiseq_types = ((jaiseq_editing.export_types(sound) if jaiseq_editing.editable(sound)
                             else listings.export_types()) if listed else [])
        if window is None:
            return False
        own = [FileType(f"{platform.value} sequence", (extension[1:],))] if extension else []
        # JaiSeq offers text and MIDI, plus the BMS file for music (jaiseq_editing.py)
        types = jaiseq_types or [MML_FILES, MIDI_FILES, *own]
        first = f".{types[0].extensions[0]}"
        chosen = window.save_dialog(types, name=f"{name}{first}", directory=session.path.parent)
        if chosen is None:
            return False
        # A name without an offered extension gets the first type's extension
        offered = {".mid", ".midi", first, *([] if listed or not extension else [extension]),
                   *(f".{each}" for kind in jaiseq_types for each in kind.extensions)}
        path = chosen if chosen.suffix.lower() in offered else chosen.with_name(f"{chosen.name}{first}")
        try:
            with session.lock:
                _export(_sequence_sound(session, sound_id), text, path, entry)
        except Exception as error:
            if not isinstance(error, PysarCoreError | OSError | ValueError):
                logger.exception("couldn't export %s", path)
            if self._report is not None:
                self._report(f"Couldn't export {path.name}", error)
            return False
        return True

    def set_draft(self, session_id: str, sound_id: int, dirty: bool) -> None:
        """Record whether the editor has an unapplied draft of a sound.

        Drafts count as unsaved in the archive's tab.
        """
        if not isinstance(dirty, bool):
            raise ValueError(f"dirty must be a bool, got {dirty!r}")
        session = self._sessions.get(session_id)
        # Clearing a draft works even for a sound an undo removed, like a pasted one
        if dirty:
            with session.lock:
                _sequence_sound(session, sound_id)
        open_ids = {each.id for each in self._sessions.all()}
        with self._lock:
            # Drop the drafts of archives closed since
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
            for key in [key for key in self._decodes if key[0] == session_id]:
                del self._decodes[key]
            for key in [key for key in self._check_gates if key[0] == session_id]:
                del self._check_gates[key]
            for key in [key for key in self._newest_check if key[0] == session_id]:
                del self._newest_check[key]


def draft_variation(archive: Archive, text: str, symbol: str, sound: SequenceSound | None = None) -> Variation:
    """Build a Variation that plays a draft from a label, for draft previews.

    Args:
        symbol: The label's symbol. Local labels are "STORED::_local" (SequenceFlowLabel).
        sound: For JaiSeq, the sound whose way of playing the draft copies.

    Raises:
        MmlError: If the text has mistakes.
        UserError: If the text has no such label.
    """
    if not isinstance(language_of(archive.family), SeqLanguage):
        return jaiseq_editing.draft_variation(archive, sound, text, symbol)
    read, mistakes = mml_text.read(text, archive.family)
    if read is None:
        raise MmlError(mistakes)
    label = next((label for label in mml_text.labels(text) if label.symbol == symbol), None)
    if label is None:
        raise UserError(f"The sequence has no label {symbol.split('::')[-1]}.")
    if label.stored:
        return Variation(label.name, read.sequence)
    # A Variation must start at a stored label, so store the local one for the preview
    name, stored = mml_text.stored_label(read.sequence, read.lines, label)
    return Variation(name, stored)


def _read_to_apply(sound: SequenceSound, text: str, expected: str, entry: str) -> ReadListing | dict[str, Any]:
    """Read text to apply to a sound from the label entry.

    Call with the session's lock held.

    Returns:
        The read listing, or an {"error": ...} result for the page if the sequence no longer
        matches the expected fingerprint, the text has mistakes or entry isn't a label.
    """
    try:
        if fingerprint(sound) != expected:
            return {"error": "The sequence changed. Copy the edits, then reopen the sequence to apply them."}
    except PysarCoreError as error:
        return _failure(error)
    read, mistakes = mml_text.read(text, sound.archive.family)
    if read is None:
        line, message = mistakes[0]
        return {"error": f"Line {line}: {message}"}
    if entry not in read.sequence.labels:
        return {"error": f"Label {entry} not found. Choose another start label."}
    return read


def _editor_source(sound: SequenceSound, details: dict[str, Any], text: str, entry: str, sequence: Any,
                   lines: list[int], jaiseq: bool) -> dict[str, Any]:
    """Build the SequenceSource the editor shows for a sound's text.

    Call with the session's lock held.

    Args:
        lines: The text's line of each command of sequence.
        jaiseq: Take the references, dialect and vocabulary from jaiseq_editing.
    """
    archive = sound.archive
    return {
        "details": details,
        "source": text,
        "entryLabel": entry,
        "flow": flow(sequence, lines, text, entry),
        "soundReferences": jaiseq_editing.references(sound, sequence) if jaiseq else _sound_references(sound),
        "dialect": jaiseq_editing.dialect(archive) if jaiseq else _dialect(archive),
        "vocabulary": jaiseq_editing.vocabulary(archive) if jaiseq else _vocabulary(archive),
    }


def _sequence_sound(session: Session, sound_id: int) -> SequenceSound:
    """Get a session's sequence sound. Call with its lock held."""
    sound = session.sound(sound_id)
    if not isinstance(sound, SequenceSound):
        raise UserError(f"{sound_name(sound_id, sound)} isn't a sequence sound.")
    return sound


def _details(sound_id: int, sound: SequenceSound) -> dict[str, Any]:
    """Build a sound's SequenceDetails from its settings and, if readable, its sequence.

    Call with the session's lock held.
    """
    details = _settings_details(sound_id, sound)
    if listings.listed(sound):
        return jaiseq_editing.details(sound_id, sound, details)
    try:
        details.update(_sequence_details(sound, details["name"]))
    except (PysarCoreError, ValueError) as error:
        # Read-only archives can hold sequences pysar_core can't read yet
        unsupported = isinstance(error, UnsupportedError) and capabilities_of(sound.archive.model).read_only
        details.update(status="unsupported" if unsupported else "invalid", error=str(error))
    return details


def _decode(model: Any, item: Any, sound_id: int) -> None:
    """Decode a sound's sequence file. pysar_core only reads the archive and keeps the result."""
    try:
        sources.code_of(model, item)
    except Exception:
        # _details() reports it under the lock. A concurrent edit can also break this read.
        logger.debug("Decoding the sequence of sound %s ahead failed", sound_id, exc_info=True)


def _settings_details(sound_id: int, sound: SequenceSound, *, decoded: bool = True) -> dict[str, Any]:
    """Build the settings part of a sound's SequenceDetails.

    Args:
        decoded: False keeps from decoding the sequence. The empty reason is then the one
            known so far and the start label isn't protected.
    """
    archive = sound.archive
    model, item = archive.model, sound.item
    players, banks = model.players, model.banks
    details: dict[str, Any] = {
        "soundId": sound_id,
        "name": sound_name(sound_id, sound),
        "platform": platform_name(archive),
        "volume": item.volume,
        "priority": item.player_priority,
        # 127, or 255 on JAudio
        "maxPriority": capabilities_of(model).max_priority,
        "playerId": _index(players, item.player),
        "channelPriority": item.channel_priority,
        # None where the platform doesn't store it (DS)
        "releasePriorityFix": (item.release_priority_fix
                               if stores(model, model_items.SequenceSound, "release_priority_fix") else None),
        # Game-read switches. Only JAudio's sound tables store them (16 bits in JAudio2,
        # 32 in JAudio1). None elsewhere.
        "gameSwitches": item.game_switches if stores(model, model_items.SequenceSound, "game_switches") else None,
        "maxGameSwitches": capabilities_of(model).max_game_switches,
        "players": [{"id": index, "name": player.name or f"PLAYER_{index}"} for index, player in enumerate(players)],
        "bankIds": [None if bank is None else _index(banks, bank) for bank in item.banks],
        # One, or four on 3DS and Wii U. Tracks pick one with bank_select.
        "bankSlots": capabilities_of(model).banks_per_sequence,
        "banks": [{"id": index, "name": bank.name or f"BANK_{index}"} for index, bank in enumerate(banks)],
        "entryLabel": None,
        "entryOffset": item.start_offset,
        "allocatedTracks": item.track_flags,
        # Where allocatedTracks come from and the tracks the code opens without reserving
        # them. None and [] for an unreadable sequence.
        "reservedSource": None,
        "unreservedTracks": [],
        # Tracks reserved when starting at each label with an alloc_track
        "labelTracks": {},
        "file": None,
        "labels": [],
        "commandCount": 0,
        "fingerprint": None,
        "groups": [group.name or "" for group in sound.groups],
        "status": "ready",
        "error": None,
        # For the Empty badge: why it plays nothing (a label right before fin, say)
        "empty": why_empty(sound_id, sound) if decoded else _known_empty(sound_id, sound),
        "protected": _protected(sound, with_start=decoded),
        # Why the editor shows it read-only (listings.py)
        "readOnly": None,
    }
    return details


def _sequence_details(sound: SequenceSound, name: str) -> dict[str, Any]:
    """Build the sequence part of a sound's SequenceDetails.

    Raises:
        PysarCoreError: If the sequence can't be read.
        UserError: If the sound has no sequence file.
    """
    archive = sound.archive
    model, item = archive.model, sound.item
    file = item.file
    if file is None:
        raise UserError(f"{name} has no sequence file.")
    sequence = sound.sequence
    starts = start_labels(sequence)
    entry = entry_label(sound, starts)
    stamp = fingerprint(sound)
    return dict(
        entryLabel=entry,
        reservedSource=_reserved_source(sound, sequence, entry),
        unreservedTracks=_unreserved_tracks(sound, stamp),
        labels=list(sequence.labels),
        labelTracks=_label_tracks(sound, sequence),
        commandCount=len(sequence.commands),
        fingerprint=stamp,
        file={
            "id": _index(model.files, file),
            # Like RSEQ, or SSAR for a DS sequence archive
            "kind": file.magic or "",
            "extension": file.kind.extension(archive.family) if file.kind is not None else "",
            # The header's version (1.0, say) for the badge beside the format
            "version": _file_version(file),
            "size": file.size,
            # Every sound that plays the file, with its start label
            "sounds": [{"soundId": index, "name": name, "label": label}
                       for index, name, label, _ in _file_sounds(sound, starts)],
        },
    )


def _known_empty(sound_id: int, sound: SequenceSound) -> str | None:
    found = empty_sounds.known(sound_id, sound)
    return None if found is empty_sounds.UNKNOWN else found


def _protected(sound: SequenceSound, *, with_start: bool = True) -> list[str]:
    """List the page's names of the settings safe mode protects on an original sound.

    These are the settings the game reads, plus the start label when there is one
    (pysar_core's safe_mode/interfaces.py). A sound that starts without a label may still
    move to one if the game can use it as before. The edit itself checks that.
    Call with the session's lock held.

    Args:
        with_start: False leaves out the start label, which takes decoding the sequence.
    """
    model, item = sound.archive.model, sound.item
    if not protected(model, item):
        return []
    kept = protected_settings(sound, SETTINGS)
    if not with_start:
        return kept
    try:
        # Safe mode's notion of the start label, including its reserved tracks
        labelled = sequence_start(item, model) is not None
    except PysarCoreError:
        labelled = False
    if labelled and "entryLabel" not in kept:
        kept.append("entryLabel")
    return kept


def _entry_values(sound: SequenceSound, patch: Any) -> tuple[dict[str, Any], str | None]:
    """Turn a SequenceEntryPatch into pysar_core settings that change.

    Returns:
        The changed settings by pysar_core name, and the new start label or None.

    Raises:
        ValueError: If the patch is malformed.
        UserError: If a value is out of range or the archive can't store it.
    """
    keys = {"volume", "priority", "playerId", "channelPriority", "releasePriorityFix", "bankIds", "entryLabel",
            "gameSwitches"}
    if not isinstance(patch, dict) or not patch or not patch.keys() <= keys:
        raise ValueError(f"expected a SequenceEntryPatch with keys from {sorted(keys)}, got {patch!r}")
    archive, item = sound.archive, sound.item
    model = archive.model
    values = _number_values(model, patch)
    if "playerId" in patch:
        values["player"] = _item_at(model.players, patch["playerId"], "player")
    if "gameSwitches" in patch:
        values["game_switches"] = _game_switches(model, patch["gameSwitches"])
    if "releasePriorityFix" in patch:
        if not stores(model, model_items.SequenceSound, "release_priority_fix"):
            raise UserError("The archive doesn't store whether its sounds keep their priority during the release.")
        if not isinstance(patch["releasePriorityFix"], bool):
            raise ValueError(f"releasePriorityFix must be a bool, got {patch['releasePriorityFix']!r}")
        values["release_priority_fix"] = patch["releasePriorityFix"]
    if "bankIds" in patch:
        values["banks"] = _bank_values(archive, patch["bankIds"])
    label = patch.get("entryLabel")
    if label is not None and not isinstance(label, str):
        raise ValueError(f"entryLabel must be a string, got {label!r}")
    # Keep only real changes so resending the same values isn't an edit
    current = {name: getattr(item, name) for name in values}
    changes = {name: value for name, value in values.items() if not _same(current[name], value)}
    return changes, label if label is not None and label != _start_label(sound) else None


def _number_values(model: Any, patch: dict[str, Any]) -> dict[str, Any]:
    """Get the volume and priorities a patch sets, by pysar_core name.

    Raises:
        UserError: If a value is out of range.
    """
    values: dict[str, Any] = {}
    # JAudio's sound tables store the priority in a byte
    priority = capabilities_of(model).max_priority
    for key, name, highest in (("volume", "volume", 255), ("priority", "player_priority", priority),
                               ("channelPriority", "channel_priority", 127)):
        if key in patch:
            value = patch[key]
            if not is_int(value) or not 0 <= value <= highest:
                raise UserError(f"Enter a whole number from 0 to {highest} for {key}.")
            values[name] = value
    return values


def _game_switches(model: Any, value: Any) -> Any:
    """Validate the game switches a patch sets.

    Raises:
        UserError: If the archive stores no game switches or can't store the value.
    """
    highest = capabilities_of(model).max_game_switches
    if not stores(model, model_items.SequenceSound, "game_switches"):
        raise UserError("The archive stores no game switches of its sounds.")
    if not is_int(value) or not 0 <= value <= highest:
        raise UserError(f"Enter a whole number from 0 to {highest} for game switches.")
    return value


def _bank_values(archive: Archive, ids: Any) -> list[Any]:
    """Turn a patch's bank IDs into banks. None is an empty slot.

    Raises:
        UserError: If there are more slots than the platform plays or a bank doesn't exist.
    """
    model = archive.model
    slots = capabilities_of(model).banks_per_sequence
    if not isinstance(ids, list) or not 1 <= len(ids) <= slots or ids[0] is None and slots == 1:
        plays = "one bank" if slots == 1 else f"up to {slots} banks"
        raise UserError(f"A sequence sound of the {archive.platform.value} plays with {plays}.")
    banks = [None if each is None else _item_at(model.banks, each, "bank") for each in ids]
    # Drop empty trailing slots like Nintendo's tools do
    while len(banks) > 1 and banks[-1] is None:
        banks.pop()
    return banks


def _edit_state(archive: Archive) -> dict[str, Any]:
    return {"dirty": archive.history.is_modified, "editRevision": archive.history.revision}


def _failure(error: Exception) -> dict[str, Any]:
    """Build the page's result for a refused edit.

    Safe mode refusals add a hint and set protected, so the page offers to turn it off.
    """
    message = str(error) or type(error).__name__
    if isinstance(error, ProtectedError):
        return {"error": f"{message}. Turn off safe mode to allow this change.", "protected": True}
    return {"error": message}


def _start_label(sound: SequenceSound) -> str | None:
    """Get the label a sound starts at, None if there's no label at its start."""
    if jaiseq_editing.is_jaiseq(sound):
        return sound.start
    return entry_label(sound, start_labels(sound.sequence))


def entry_label(sound: SequenceSound, starts: dict[int, str]) -> str | None:
    """Get the label a sound starts at.

    Prefers pysar_core's sequence_start(). It matches the start and the reserved tracks
    the way Nintendo's tools do. An alloc_track's label starts after it with its tracks. A
    label right after an alloc_track starts with track 0 alone. On the DS the label of the
    sound's own sequence in a sequence archive wins. If tracks were set by another tool,
    falls back to any label at the start offset (starts, from start_labels()).

    Returns:
        The label, or None if there's none at the start.
    """
    try:
        label = sequence_start(sound.item, sound.archive.model)
    except PysarCoreError:
        label = None
    return label if label is not None else starts.get(sound.item.start_offset)


def start_labels(sequence: Sequence) -> dict[int, str]:
    """Map start offsets to labels.

    A label maps to its command's offset. An unconditional alloc_track's label also maps
    to the offset after it. Cached for the last KEPT_STARTS sequences.
    """
    with _STARTS_LOCK:
        known = _STARTS.get(id(sequence))
        if known is not None and known[0] is sequence:
            _STARTS.move_to_end(id(sequence))
            return dict(known[1])
    offsets = command_offsets(sequence)
    places = sequence.positions()
    found: dict[int, str] = {}
    for name, command in sequence.labels.items():
        found.setdefault(offsets[places[command]], name)
    for name, command in sequence.labels.items():
        after = places[command] + 1
        if isinstance(command, AllocTrack) and not command.conditional and after < len(offsets):
            found.setdefault(offsets[after], name)
    with _STARTS_LOCK:
        _STARTS[id(sequence)] = (sequence, found)
        while len(_STARTS) > KEPT_STARTS:
            _STARTS.popitem(last=False)
    return dict(found)


def _reserved_source(sound: SequenceSound, sequence: Sequence, label: str | None) -> dict[str, Any]:
    """Describe where a sound's reserved tracks come from (SequenceReservedSource).

    They come from the alloc_track at the start label, or are track 0 alone without one.
    Nintendo's tools store them plus track 0 in the archive and Wii, 3DS and Wii U read
    that. The DS and Wii betas store nothing and read the alloc_track. custom means another
    tool stored different tracks.
    """
    model, item = sound.archive.model, sound.item
    command = None if label is None else sequence.labels.get(label)
    alloc = command if isinstance(command, AllocTrack) and not command.conditional else None
    # The DS stores only a start offset. pysar_core keeps its tracks with the start.
    stored = model.platform is not Platform.DS and stores(model, model_items.SequenceSound, "track_flags")
    made = FIRST_TRACK if alloc is None else alloc.tracks | FIRST_TRACK
    return {"label": label, "fromAlloctrack": alloc is not None, "stored": stored,
            "custom": stored and label is not None and item.track_flags != made}


def _label_tracks(sound: SequenceSound, sequence: Sequence) -> dict[str, int]:
    """Map each alloc_track label to the track bits a sound starting there reserves.

    The inspector shows what another start label would reserve. Normally that's the
    alloc_track's tracks plus track 0. Wii betas start on the alloc_track and reserve its
    tracks alone. Computed here because pysar_core's label_start() is slow per label of a
    sequence archive. Labels without an alloc_track reserve track 0 alone and aren't listed.
    """
    on_alloctrack = not stores(sound.archive.model, model_items.SequenceSound, "track_flags")
    return {name: command.tracks if on_alloctrack else command.tracks | FIRST_TRACK
            for name, command in sequence.labels.items() if isinstance(command, AllocTrack) and not command.conditional}


def _unreserved_tracks(sound: SequenceSound, stamp: str) -> list[int]:
    """List the tracks a sound's code can open without reserving them.

    Those tracks don't play in the game. Following a song's code is slow, so it's skipped
    when every track is reserved and the result is cached by fingerprint (stamp).
    """
    flags = sound.item.track_flags
    if flags & ALL_TRACKS == ALL_TRACKS:
        return []
    key = (sound.archive.family, sound.archive.platform, stamp)
    with _OPENED_LOCK:
        known = _OPENED.get(key)
        if known is not None:
            _OPENED.move_to_end(key)
            return list(known)
    try:
        sequence, start = sources.sequence_of(sound.archive.model, sound.item)
        # game_interface() takes minutes for some sequences (see runs_from()). Only call it
        # when the code may open an unreserved track.
        if all(flags >> track & 1 for track in opened_tracks(sequence, start)):
            tracks = []
        else:
            tracks = sorted(track for track in game_interface(sequence, start).tracks if not flags >> track & 1)
    except (PysarCoreError, ValueError):
        return []
    with _OPENED_LOCK:
        _OPENED[key] = tracks
        while len(_OPENED) > MAX_OPENED:
            _OPENED.popitem(last=False)
    return list(tracks)


def fingerprint(sound: SequenceSound) -> str:
    """Hash a sound's sequence file, start offset and track flags.

    The editor sends it back on apply to detect changes since it loaded. Edits to other
    settings or other sounds don't change it. Call with the session's lock held.
    """
    digest = hashlib.sha256(sound.file.data if sound.file is not None else b"")
    digest.update(f"/{sound.item.start_offset}/{sound.item.track_flags}".encode())
    return digest.hexdigest()


def _file_sounds(sound: SequenceSound, starts: dict[int, str]) -> Iterator[tuple[int, str, str | None, int]]:
    """Yield (sound ID, name, start label, player ID) for every sound playing this file."""
    model, file = sound.archive.model, sound.item.file
    users = {id(user) for user in model.users(file)} if file is not None else set()
    for index, other in enumerate(model.sounds):
        if id(other) in users and isinstance(other, model_items.SequenceSound):
            player = _index(model.players, other.player)
            yield index, other.name or f"SOUND_{index}", starts.get(other.start_offset), player


def _sound_references(sound: SequenceSound) -> list[dict[str, Any]]:
    """List the sounds starting at the file's labels as SequenceSoundReference entries.

    The editor counts them as references to those labels.
    """
    return [{"symbol": label, "soundId": index, "name": name, "playerId": player}
            for index, name, label, player in _file_sounds(sound, start_labels(sound.sequence))
            if label is not None]


def with_start_label(sound: SequenceSound, sequence: Sequence, text: str,
                     lines: list[int]) -> tuple[str, list[int], str]:
    """Insert a label at a sound's unlabelled start so the editor has one to start at.

    The label comes from _injected_start() and is only stored once the MML is applied.

    Returns:
        The new text, its command lines shifted for the inserted line, and the label.
    """
    name, place = _injected_start(sound, sequence)
    line = lines[place]
    # Offsets where the editor's lines start (see the module docstring)
    starts = [0, *(found.end() for found in LINE_BREAK.finditer(text))]
    at = starts[line - 1] if line <= len(starts) else len(text)
    return f"{text[:at]}{name}:\n{text[at:]}", [each + (each >= line) for each in lines], name


def _injected_start(sound: SequenceSound, sequence: Sequence) -> tuple[str, int]:
    """Pick a label for a sound that starts where there's none.

    The name comes from the sound's name in MML's characters. The label must reproduce the
    start and reserved tracks the way Nintendo's tools would. So if the sound starts right
    after an alloc_track whose tracks it reserves, the label goes on the alloc_track.

    Returns:
        The label name and the index of the command it labels.

    Raises:
        UserError: If the sound starts in the middle of a command.
    """
    offsets = command_offsets(sequence)
    if sound.item.start_offset not in offsets:
        raise UserError(f"{sound.item.name or 'The sound'} starts in the middle of a command of its sequence "
                        f"at {sound.item.start_offset:#x}. The editor can't start it there.")
    place = offsets.index(sound.item.start_offset)
    model, item = sound.archive.model, sound.item
    before = sequence.commands[place - 1] if place else None
    if (isinstance(before, AllocTrack) and not before.conditional
            and stores(model, model_items.SequenceSound, "track_flags")
            and before.tracks | FIRST_TRACK == item.track_flags):
        place -= 1
    name = re.sub(r"[^A-Za-z0-9_]", "_", item.name or "").lstrip("_") or "START"
    return mml_text.free_label(sequence, name), place


def _apply(sound: SequenceSound, name: str, read: Sequence, text: str, entry: str) -> None:
    """Make a sound play a sequence read from MML from a label, as one edit.

    See Sequences.apply(). Call with the session's lock held.

    Args:
        text: The text as pysar_core reads it (mml_text.readable()).

    Raises:
        PysarCoreError: If pysar_core refuses the edit, as safe mode does.
    """
    archive, item = sound.archive, sound.item
    sequence = sound.sequence
    start = _start_label(sound)
    if start is None:
        injected, place = _injected_start(sound, sequence)
        before = sequence.commands[place]
    else:
        injected, before = None, sequence.labels.get(start)
    current = to_mml(sequence)
    same = to_mml(read) == current
    if not same and injected is not None and entry == injected:
        labels = {label: command for label, command in read.labels.items() if label != injected}
        same = to_mml(Sequence(read.commands, labels, read.dialect)) == current
    if same:
        if entry != (start or injected):
            sound.set_start(entry)
        return
    flags = item.track_flags
    keeps = (entry == (start or injected) and _alloc_tracks(before) == _alloc_tracks(read.labels[entry])
             and stores(archive.model, model_items.SequenceSound, "track_flags"))
    # set_mml() takes the reserved tracks from the label's alloc_track like Nintendo's tools.
    # Restore kept tracks in the same edit since safe mode checks the edit as a whole.
    with archive.edit(f"Replace the sequence of {name}"):
        sound.set_mml(text, start=entry)
        if keeps and item.track_flags != flags:
            sound.track_flags = flags


def _alloc_tracks(command: Any) -> int | None:
    """Get the tracks an unconditional alloc_track reserves, None for any other command."""
    return command.tracks if isinstance(command, AllocTrack) and not command.conditional else None


def _dialect(archive: Archive) -> str:
    """Name the editor's language after the platform."""
    return f"{archive.platform.value} MML"


def _vocabulary(archive: Archive) -> dict[str, Any]:
    """Get the platform's MML words for completion and hints (SequenceVocabulary)."""
    words = archive.mml_vocabulary
    return {
        "commands": [{"name": word.name, "arguments": list(word.arguments), "suffixes": list(word.suffixes)}
                     for word in words.commands],
        "note": {"arguments": list(words.note.arguments), "suffixes": list(words.note.suffixes)},
        "aliases": dict(words.aliases),
        "constants": dict(words.constants),
    }


def _validation(text: str, family: Family, focus: str | None) -> dict[str, Any]:
    """Check MML text and get the flow from the focused label (SequenceValidation)."""
    read, mistakes = mml_text.read(text, family)
    found = list(mml_text.labels(text))
    labels = [{"name": label.name, "line": label.line, "public": label.stored} for label in found]
    if read is None:
        lines = mml_text.lines(text)
        return {"valid": False, "diagnostics": [mml_text.diagnostic(lines, *mistake, getattr(mistake, "span", None))
                                                for mistake in mistakes[:MAX_DIAGNOSTICS]],
                "labels": labels, "commandCount": 0, "flow": None}
    return {"valid": True, "diagnostics": [], "labels": labels, "commandCount": len(read.sequence.commands),
            "flow": flow(read.sequence, read.lines, text, focus, found)}


def _export(sound: SequenceSound, text: str, path: Path, entry: str | None = None) -> None:
    """Write the text as MML, or what it plays as MIDI or the platform's sequence file.

    Unchanged text exports through pysar_core's sound export. A draft exports from the
    label entry, else from the sound's start label or the one with_start_label() injected.
    Call with the session's lock held.

    Raises:
        UserError: If the text has mistakes or lacks the start label.
    """
    extension = path.suffix.lower()
    if listings.listed(sound):
        if jaiseq_editing.editable(sound):
            jaiseq_editing.export(sound, text, path, entry)
        else:
            listings.export(sound, text, path)
        return
    if extension == ".mml":
        save_file(path, text.encode("utf-8"))
        return
    if text == sound.mml and entry in (None, _start_label(sound)):
        sound.export(path)
        return
    archive = sound.archive
    read, mistakes = mml_text.read(text, archive.family)
    if read is None:
        line, message = mistakes[0]
        raise UserError(f"MML error on line {line}: {message}")
    if extension in (".mid", ".midi"):
        start = entry or _start_label(sound) or _injected_start(sound, sound.sequence)[0]
        if start not in read.sequence.labels:
            raise UserError(f"The draft has no label {start} for the sound to start at.")
        sound.export(path, variation=Variation(start, read.sequence))
    else:
        save_file(path, sound_formats(archive.family, archive.platform).write_sequence(read.sequence, archive.target))


def _check_text(text: Any) -> None:
    if not isinstance(text, str) or len(text) > MAX_SOURCE:
        got = f"{len(text)} characters" if isinstance(text, str) else type(text).__name__
        raise ValueError(f"expected MML text of up to {MAX_SOURCE} characters, got {got}")


def _apply_request(request: Any) -> tuple[str, str, str]:
    if not isinstance(request, dict):
        raise ValueError(f"expected a SequenceApplyRequest, got {type(request).__name__}")
    text, fingerprint, entry = request.get("source"), request.get("fingerprint"), request.get("entryLabel")
    _check_text(text)
    if not isinstance(fingerprint, str) or not isinstance(entry, str):
        raise ValueError("SequenceApplyRequest needs string fingerprint and entryLabel, "
                         f"got {type(fingerprint).__name__} and {type(entry).__name__}")
    return text, fingerprint, entry


def _item_at(items: list[Any], index: Any, kind: str) -> Any:
    if not is_int(index) or not 0 <= index < len(items):
        raise UserError(f"The archive has no {kind} {index!r}.")
    return items[index]


def _index(items: list[Any], item: Any) -> int:
    """Get an item's index in its list, -1 for none as SequenceDetails expects."""
    found = index_of(items, item)
    return -1 if found is None else found


def _file_version(file: Any) -> str | None:
    """Get a sequence file's header version (1.0, say), None if it can't be read."""
    try:
        version = getattr(file.peek_contents(), "version", None)
    except (PysarCoreError, ValueError):
        return None
    return None if version is None else str(version)


def _same(old: Any, new: Any) -> bool:
    """Whether a setting is unchanged. Model items compare by identity, also inside lists."""
    if isinstance(old, list) and isinstance(new, list):
        return len(old) == len(new) and all(_same(a, b) for a, b in zip(old, new, strict=True))
    if isinstance(old, bool | int | str | float) or old is None:
        return type(old) is type(new) and old == new
    return old is new
