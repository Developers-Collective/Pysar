"""Edit JAudio's JaiSeq sequences as text.

JAudio1 and JAudio2 sequences are JaiSeq (pysar_core's sequence/jaiseq/). pysar_core writes
a text form per dialect that reads back byte for byte (sequence/jaiseq/mml/). sequences.py
calls into this module for JaiSeq sounds, and the editor treats the text like MML: live
checks, flow from a label, draft playback and apply.

The text of a sound is pysar_core's own_listing(). For music that's the whole BMS file. For
a sound effect it's only its own code (its start plus the subroutines it calls), because
thousands of sound effects share one file. Applying a sound effect's text gives it code of
its own (pysar_core's model/jaiseq_sequences.py) and leaves the others unchanged.

Some sound effects run inside an SE engine sequence that the game enters through ports of
their category's track (Luigi's Mansion). Their drafts play the same way, in the engine with
the draft's code (played_with()). Flow comes from jaiseq_flow.py. A sequence whose text
can't be made shows read-only as a listing (listings.py).
"""

import logging
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Any, NamedTuple

from gui_lib import FileType
from pysar_core import Family, PysarCoreError, SequenceSound, Variation
from pysar_core.errors import MmlError, UnsupportedError
from pysar_core.filesystem import save_file
from pysar_core.handles import Archive
from pysar_core.model import items as model_items
from pysar_core.model import sources
from pysar_core.model.families import sequence_dialect
from pysar_core.model.jaiseq_sequences import own_entry, own_listing, played_with, shares_code
from pysar_core.sequence.jaiseq import Sequence as JaiSequence
from pysar_core.sequence.jaiseq import encode
from pysar_core.sequence.jaiseq.mml import flow_words
from pysar_core.sequence.languages import language_of
from pysar_core.sequence.mml import Listing

from pysar.ui.common import UserError
from pysar.ui.sequences import listings, mml_text
from pysar.ui.sequences.sequence_flow import flow

logger = logging.getLogger(__name__)

# The editor's language name by family
DIALECTS = {Family.JAUDIO2: "JaiSeq (JAudio2)", Family.JAUDIO1: "JaiSeq (JAudio1)"}
# Export offers the text and MIDI, plus the BMS file for music
TEXT_FILES = FileType("JaiSeq text", ("mml", "txt"))
MIDI_FILES = FileType("MIDI", ("mid",))
BMS_FILES = FileType("BMS sequence", ("bms",))
# Most sounds the editor lists as references to a text's labels
MOST_REFERENCES = 400
# _OWN caches own_text() by sequence and start. _STARTS caches _starts_of() by sequence and
# the archive's revision.
KEPT_TEXTS = 8
KEPT_FILES = 4
_OWN: "OrderedDict[tuple[int, int], OwnText]" = OrderedDict()
_STARTS: "OrderedDict[tuple[int, int], tuple[Any, dict[int, list[dict[str, Any]]]]]" = OrderedDict()
_CACHE_LOCK = threading.Lock()


class OwnText(NamedTuple):
    """A sound's text, the sequence and start it was made from, and its entry label."""

    sequence: Any
    start: Any
    listing: Listing
    entry: str | None


def own_text(sound: SequenceSound) -> OwnText:
    """Get the text of a sound's sequence, or of a sound effect's own code.

    Cached while the file's sequence and the start stay the same, since the inspector,
    editor and score all ask for it. Call with the session's lock held.
    """
    model = sound.archive.model
    sequence, start, _ = sources.own_code_of(model, sound.item)
    key = (id(sequence), id(start))
    with _CACHE_LOCK:
        found = _OWN.get(key)
        if found is not None and found.sequence is sequence and found.start is start:
            _OWN.move_to_end(key)
            return found
    listed = own_listing(model, sound.item)
    made = OwnText(sequence, start, listed, own_entry(model, sound.item))
    with _CACHE_LOCK:
        _OWN[key] = made
        while len(_OWN) > KEPT_TEXTS:
            _OWN.popitem(last=False)
    return made


def is_jaiseq(sound: SequenceSound) -> bool:
    """Whether a sound's sequence is JaiSeq."""
    return listings.listed(sound)


def editable(sound: SequenceSound) -> bool:
    """Whether a JaiSeq sound's text can be made. Call with the session's lock held."""
    try:
        own_text(sound)
    except PysarCoreError:
        return False
    return True


def details(sound_id: int, sound: SequenceSound, shown: dict[str, Any]) -> dict[str, Any]:
    """Fill in a JaiSeq sound's SequenceDetails.

    Adds the fingerprint and entry label to listings.details(). A sound whose text can't be
    made stays read-only. Call with the session's lock held.
    """
    from pysar.ui.sequences.sequences import fingerprint

    shown = listings.details(sound_id, sound, shown)
    if shown["status"] != "ready":
        return shown
    try:
        # own_entry() doesn't build the text, so a clicked sound shows at once
        entry = own_entry(sound.archive.model, sound.item)
        stamp = fingerprint(sound)
    except PysarCoreError as error:
        logger.info("can't make the text of %s: %s", shown["name"], error)
        return shown
    # The text has one start label. A different start is a different text.
    shown.update(entryLabel=entry, fingerprint=stamp, readOnly=None, dialect=dialect(sound.archive),
                 labels=[entry] if entry is not None else [])
    return shown


def source(sound: SequenceSound, shown: dict[str, Any], longest: int) -> dict[str, Any]:
    """Build a JaiSeq sound's SequenceSource.

    Falls back to the read-only listing from listings.py when the text can't be made or
    doesn't read back. Call with the session's lock held.
    """
    if shown.get("readOnly"):
        return listings.source(sound, shown, longest)
    archive = sound.archive
    try:
        own = own_text(sound)
    except PysarCoreError as error:
        return {"error": str(error)}
    text = own.listing.text
    if len(text) > longest:
        return {"error": mml_text.TOO_LONG}
    read, mistakes = mml_text.read(text, archive.family)
    if read is None:
        # pysar_core should read back its own text. If it doesn't, that's a pysar_core bug.
        logger.warning("text of %s doesn't read back: %s", shown["name"], mistakes[:1])
        return listings.source(sound, {**shown, "readOnly": listings.READ_ONLY}, longest)
    entry = shown["entryLabel"] or own.entry
    return {
        "details": shown,
        "source": text,
        "entryLabel": entry,
        "flow": flow(read.sequence, read.lines, text, entry),
        "soundReferences": references(sound, read.sequence),
        "dialect": dialect(archive),
        "vocabulary": vocabulary(archive),
    }


def references(sound: SequenceSound, read: JaiSequence) -> list[dict[str, Any]]:
    """List the file's sounds that start at the text's labels (SequenceSoundReference).

    A sound effect's text includes the labels of sound effects that share its code. Stops at
    MOST_REFERENCES. Call with the session's lock held.
    """
    model = sound.archive.model
    try:
        sequence, _ = sources.code_of(model, sound.item)
    except PysarCoreError:
        return []
    starts = _starts_of(sound, sequence)
    found: list[dict[str, Any]] = []
    for name in read.labels:
        command = sequence.labels.get(name)
        for reference in starts.get(id(command), ()) if command is not None else ():
            found.append({**reference, "symbol": name})
            if len(found) >= MOST_REFERENCES:
                return found
    return found


def _starts_of(sound: SequenceSound, sequence: Any) -> dict[int, list[dict[str, Any]]]:
    """Map the id() of each start command to the file's sounds starting there.

    Cached per sequence and archive revision.
    """
    archive = sound.archive
    model, file = archive.model, sound.item.file
    key = (id(sequence), archive.history.revision)
    with _CACHE_LOCK:
        known = _STARTS.get(key)
        if known is not None and known[0] is sequence:
            _STARTS.move_to_end(key)
            return known[1]
    players = {id(player): place for place, player in enumerate(model.players)}
    starts: dict[int, list[dict[str, Any]]] = {}
    for index, other in enumerate(model.sounds):
        if not isinstance(other, model_items.SequenceSound) or other.file is not file:
            continue
        try:
            _, start = sources.code_of(model, other)
        except PysarCoreError:
            continue
        starts.setdefault(id(start), []).append({"soundId": index, "name": other.name or f"SOUND_{index}",
                                                 "playerId": players.get(id(other.player), -1)})
    with _CACHE_LOCK:
        _STARTS[key] = (sequence, starts)
        while len(_STARTS) > KEPT_FILES:
            _STARTS.popitem(last=False)
    return starts


def dialect(archive: Archive) -> str:
    """Name the editor's language after the archive's game dialect, else its family."""
    found = sequence_dialect(archive.model)
    return f"JaiSeq ({found.name})" if found is not None else DIALECTS.get(archive.family, "JaiSeq")


def vocabulary(archive: Archive) -> dict[str, Any]:
    """Get the text's words for completion and hints (SequenceVocabulary).

    Adds the flow commands the editor highlights.
    """
    words = archive.mml_vocabulary
    language = language_of(archive.family)
    dialect = getattr(language, "dialect", None)
    return {
        "commands": [{"name": word.name, "arguments": list(word.arguments), "suffixes": list(word.suffixes)}
                     for word in words.commands],
        "note": {"arguments": list(words.note.arguments), "suffixes": list(words.note.suffixes)},
        "aliases": dict(words.aliases),
        "constants": dict(words.constants),
        "flow": list(flow_words(dialect)) if dialect is not None else [],
        "options": ["voice", "tie", "sweep", "gate", "bytes", "release", "prefix"],
    }


def apply(sound: SequenceSound, name: str, read: JaiSequence, text: str, entry: str) -> None:
    """Make a sound play a draft from a label, as one edit named after the sound.

    A draft that encodes to the current sequence changes nothing. Call with the session's
    lock held.

    Raises:
        PysarCoreError: If pysar_core refuses, as safe mode does or for code the sound can't play.
    """
    current = own_text(sound).listing.text
    before, _ = mml_text.read(current, sound.archive.family)
    # A sound effect's local label names are file offsets. They differ in the draft.
    # Compare the encoded bytes instead.
    if before is not None and encode(before.sequence) == encode(read):
        return
    # Name the edit ourselves. pysar_core's own name would read like SequenceSound 'BGM_A'.
    with sound.archive.edit(f"Replace the sequence of {name}"):
        sound.set_mml(text, start=entry)


def draft_variation(archive: Archive, sound: SequenceSound | None, text: str, symbol: str) -> Variation:
    """Build a Variation that plays a draft from a label the way sound plays.

    played_with() puts an SE engine sound effect's draft inside its engine.

    Args:
        symbol: The label's symbol. Local labels are "STORED::_local" (SequenceFlowLabel).

    Raises:
        MmlError: If the text has mistakes.
        UserError: If the text has no such label.
    """
    sequence, start, _ = draft_code(archive, text, symbol)
    if sound is None:
        return Variation(start, sequence)
    played = played_with(archive.model, sound.item, sequence, start)
    return Variation(played.start, played.sequence)


def draft_code(archive: Archive, text: str, symbol: str) -> tuple[JaiSequence, str, list[int]]:
    """Read a draft and make sure the label of symbol is a stored one to start at.

    Returns:
        The sequence, the stored label and the line of each command.

    Raises:
        MmlError: If the text has mistakes.
        UserError: If the text has no such label.
    """
    read, mistakes = mml_text.read(text, archive.family)
    if read is None:
        raise MmlError(mistakes)
    label = next((label for label in mml_text.labels(text) if label.symbol == symbol), None)
    if label is None:
        raise UserError(f"The sequence has no label {symbol.split('::')[-1]}.")
    if label.stored:
        return read.sequence, label.name, read.lines
    name, stored = mml_text.stored_label(read.sequence, read.lines, label)
    return stored, name, read.lines


def export_types(sound: SequenceSound) -> list[FileType]:
    """Get the export file types for a JaiSeq sound.

    The BMS file is offered only for sounds with a file of their own, not shared sound effects.
    """
    if shares_code(sound.archive.model, sound.item):
        return [TEXT_FILES, MIDI_FILES]
    return [TEXT_FILES, MIDI_FILES, BMS_FILES]


def export(sound: SequenceSound, text: str, path: Path, entry: str | None) -> None:
    """Write the text, MIDI or a music sound's BMS file, picked by the path's extension.

    Unchanged text exports MIDI through pysar_core's sound export. A draft exports from the
    label entry, else from the sound's start. Call with the session's lock held.

    Raises:
        UserError: If the draft has mistakes or lacks the label.
        UnsupportedError: For BMS export of a sound effect that shares its code.
    """
    extension = path.suffix.lower()
    if extension in (".mml", ".txt"):
        save_file(path, text.encode("utf-8"))
        return
    own = own_text(sound).listing.text
    start = entry or sound.start
    if extension in (".mid", ".midi"):
        if text == own and entry in (None, sound.start):
            sound.export(path)
            return
        try:
            variation = draft_variation(sound.archive, sound, text, start or "")
        except MmlError as error:
            line, message = error.mistakes[0]
            raise UserError(f"MML error on line {line}: {message}") from None
        sound.export(path, variation=variation)
        return
    if shares_code(sound.archive.model, sound.item):
        raise UnsupportedError("A sound effect has no sequence file of its own, export its text or MIDI.")
    sequence, _, _ = draft_code(sound.archive, text, start or "")
    data, _ = encode(sequence)
    save_file(path, data)
