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
from pysar_core.sequence.mml import Listing

from pysar.ui.common import UserError
from pysar.ui.sequences import listings, mml_text
from pysar.ui.sequences.sequence_flow import flow
from pysar.ui.wording.errors import failed, mml_mistake

logger = logging.getLogger(__name__)

# The language name the editor shows for each family.
DIALECTS = {Family.JAUDIO2: "JaiSeq (JAudio2)", Family.JAUDIO1: "JaiSeq (JAudio1)"}

# Music also offers its original BMS file.
TEXT_FILES = FileType("JaiSeq text", ("mml", "txt"))
MIDI_FILES = FileType("MIDI", ("mid",))
BMS_FILES = FileType("BMS sequence", ("bms",))

# Bound the label-reference list sent to the page.
MOST_REFERENCES = 400

# _OWN caches own_text() by sequence and start. _STARTS caches _starts_of() by
# sequence and archive revision.
KEPT_TEXTS = 8
KEPT_FILES = 4


class OwnText(NamedTuple):
    """The editable listing of a JaiSeq sound and its original bytecode.

    The sequence and start command identify the source of the listing. The
    entry is the label from which this sound starts, or None if unavailable.
    """

    sequence: Any
    start: Any
    listing: Listing
    entry: str | None


_OWN: OrderedDict[tuple[int, int], OwnText] = OrderedDict()
_STARTS: OrderedDict[tuple[int, int], tuple[Any, dict[int, list[dict[str, Any]]]]] = OrderedDict()
_CACHE_LOCK = threading.Lock()


def own_text(sound: SequenceSound) -> OwnText:
    """Return the editable listing for the sound's own sequence code.

    For a sound effect running inside an SE engine, the listing contains only
    the effect's own code. The result is cached while the decoded sequence and
    start command remain unchanged. Call with the session's lock held.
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
    entry = own_entry(model, sound.item)
    made = OwnText(sequence, start, listed, entry)
    with _CACHE_LOCK:
        _OWN[key] = made
        while len(_OWN) > KEPT_TEXTS:
            _OWN.popitem(last=False)

    return made


def is_jaiseq(sound: SequenceSound) -> bool:
    """Return whether sound's sequence is JaiSeq."""
    return listings.listed(sound)


def editable(sound: SequenceSound) -> bool:
    """Return whether the sound can be represented as editable JaiSeq text.

    Call with the session's lock held.
    """
    try:
        own_text(sound)
    except PysarCoreError:
        return False

    return True


def details(sound_id: int, sound: SequenceSound, shown: dict[str, Any]) -> dict[str, Any]:
    """Update and return shown with a JaiSeq sound's sequence details.

    Add the file information and entry label. Enable editing when the entry
    and fingerprint can be read. Call with the session's lock held.
    """
    from pysar.ui.sequences.sequences import fingerprint

    shown = listings.details(sound_id, sound, shown)
    if shown["status"] != "ready":
        return shown

    try:
        # Most entries can be found without building the full listing.
        entry = own_entry(sound.archive.model, sound.item)
        stamp = fingerprint(sound)
    except PysarCoreError as error:
        logger.info("can't make the text of %s: %s", shown["name"], error)
        return shown

    # A sound effect's listing is specific to its entry point, so only that
    # entry is offered as a start label.
    labels = []
    if entry is not None:
        labels.append(entry)
    shown.update(
        entryLabel=entry,
        fingerprint=stamp,
        readOnly=None,
        dialect=dialect(sound.archive),
        labels=labels,
    )
    return shown


def source(sound: SequenceSound, shown: dict[str, Any], longest: int) -> dict[str, Any]:
    """Build a JaiSeq sound's SequenceSource.

    Use a read-only listing when shown marks the sound as read-only or the
    generated text cannot be parsed. Call with the session's lock held.

    Returns:
        The source dictionary, or an {"error": ...} dictionary if text cannot
        be built or exceeds longest characters.
    """
    if shown.get("readOnly"):
        return listings.source(sound, shown, longest)

    archive = sound.archive
    try:
        own = own_text(sound)
    except PysarCoreError as error:
        return failed(error)

    text = own.listing.text
    if len(text) > longest:
        return {"error": mml_text.TOO_LONG}

    language = mml_text.language_of(archive)
    read, mistakes = mml_text.read(text, language)
    if read is None:
        # If generated text cannot be parsed, preserve access through a listing.
        logger.warning("text of %s doesn't read back: %s", shown["name"], mistakes[:1])
        return listings.source(sound, {**shown, "readOnly": listings.READ_ONLY}, longest)

    entry = shown["entryLabel"] or own.entry
    sequence_flow = flow(read.sequence, read.lines, text, entry)
    sound_references = references(sound, read.sequence)
    return {
        "details": shown,
        "source": text,
        "entryLabel": entry,
        "flow": sequence_flow,
        "soundReferences": sound_references,
        "dialect": dialect(archive),
        "vocabulary": vocabulary(archive),
    }


def references(sound: SequenceSound, read: JaiSequence) -> list[dict[str, Any]]:
    """List the sounds in the file that start at read's labels.

    The list stops at MOST_REFERENCES sounds.

    A sound effect's text includes labels of sound effects that share its code.
    Call with the session's lock held.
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
        if command is None:
            continue

        for reference in starts.get(id(command), ()):
            found.append({**reference, "symbol": name})
            if len(found) >= MOST_REFERENCES:
                return found

    return found


def _starts_of(sound: SequenceSound, sequence: Any) -> dict[int, list[dict[str, Any]]]:
    """Map id(start command) to the file's sounds starting there.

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

        starts.setdefault(id(start), []).append(
            {
                "soundId": index,
                "name": other.name or f"SOUND_{index}",
                "playerId": players.get(id(other.player), -1),
            }
        )

    with _CACHE_LOCK:
        _STARTS[key] = (sequence, starts)
        while len(_STARTS) > KEPT_FILES:
            _STARTS.popitem(last=False)

    return starts


def dialect(archive: Archive) -> str:
    """Return the editor's language name for the archive's game or family."""
    found = sequence_dialect(archive.model)
    if found is not None:
        return f"JaiSeq ({found.name})"

    return DIALECTS.get(archive.family, "JaiSeq")


def vocabulary(archive: Archive) -> dict[str, Any]:
    """Return the editor's completion and hint table (SequenceVocabulary).

    Includes the flow commands the editor highlights.
    """
    words = archive.mml_vocabulary
    commands = []
    for word in words.commands:
        arguments, suffixes = list(word.arguments), list(word.suffixes)
        commands.append({"name": word.name, "arguments": arguments, "suffixes": suffixes})

    language = mml_text.language_of(archive)
    seq_dialect = getattr(language, "dialect", None)
    flow_commands = []
    if seq_dialect is not None:
        flow_commands = list(flow_words(seq_dialect))

    return {
        "commands": commands,
        "note": {"arguments": list(words.note.arguments), "suffixes": list(words.note.suffixes)},
        "aliases": dict(words.aliases),
        "constants": dict(words.constants),
        "flow": flow_commands,
        "options": ["voice", "tie", "sweep", "gate", "bytes", "release", "prefix"],
    }


def apply(sound: SequenceSound, name: str, read: JaiSequence, text: str, entry: str) -> None:
    """Replace sound's sequence with text starting at entry as one undo step.

    A draft whose encoded bytes match the current sequence changes nothing.
    Pass read as the parsed form of text. Call with the session's lock held.

    Raises:
        PysarCoreError: If sound cannot play the code.
    """
    current = own_text(sound).listing.text
    language = mml_text.language_of(sound.archive)
    before, _ = mml_text.read(current, language)

    # Local label names are file offsets and differ in drafts. Compare bytes.
    if before is not None:
        before_code, after_code = encode(before.sequence), encode(read)
        if before_code == after_code:
            return

    # Name the undo step ourselves instead of pysar_core's SequenceSound label.
    with sound.archive.edit(f"Replace the sequence of {name}"):
        sound.set_mml(text, start=entry)


def draft_variation(archive: Archive, sound: SequenceSound | None, text: str, symbol: str) -> Variation:
    """Create a draft variation using the original sound's playback context.

    A sound effect that depends on an SE engine is wrapped in that engine's
    sequence before playback. If sound is None, play the draft directly.

    Args:
        symbol: Label symbol. Local labels take the form "STORED::_local".

    Raises:
        MmlError: If text has mistakes.
        UserError: If text has no such label.
    """
    sequence, start, _ = draft_code(archive, text, symbol)
    if sound is None:
        return Variation(start, sequence)

    played = played_with(archive.model, sound.item, sequence, start)
    return Variation(played.start, played.sequence)


def draft_code(archive: Archive, text: str, symbol: str) -> tuple[JaiSequence, str, list[int]]:
    """Parse text and provide a stored label for playback from symbol.

    Local symbols include their scope, such as "STORED::_local". Add a stored
    label at a local symbol's command without changing the source text.

    Returns:
        The sequence, the stored label name and each command's one-based
        editor line number.

    Raises:
        MmlError: If text has mistakes.
        UserError: If text has no such label.
    """
    language = mml_text.language_of(archive)
    read, mistakes = mml_text.read(text, language)
    if read is None:
        raise MmlError(mistakes)

    for label in mml_text.labels(text):
        if label.symbol != symbol:
            continue

        if label.stored:
            return read.sequence, label.name, read.lines

        name, stored = mml_text.stored_label(read.sequence, read.lines, label)
        return stored, name, read.lines

    raise UserError(f"The sequence has no label {symbol.split('::')[-1]}.")


def export_types(sound: SequenceSound) -> list[FileType]:
    """Return export file types for a JaiSeq sound.

    BMS export is offered only when the sound owns its sequence file.
    """
    if shares_code(sound.archive.model, sound.item):
        return [TEXT_FILES, MIDI_FILES]

    return [TEXT_FILES, MIDI_FILES, BMS_FILES]


def export(sound: SequenceSound, text: str, path: Path, entry: str | None) -> None:
    """Write text, MIDI or BMS according to path's file extension.

    MIDI starts at entry when supplied, or at sound's own start. Unchanged
    text with the original start exports MIDI directly from sound. Text files
    are saved without validation. Call with the session's lock held.

    Raises:
        UserError: If a MIDI draft has mistakes or the start label is missing
            from a MIDI or BMS draft.
        MmlError: If a BMS draft has mistakes.
        UnsupportedError: For BMS export of a sound effect sharing its file.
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
            raise UserError(mml_mistake(error.mistakes)) from None

        sound.export(path, variation=variation)
        return

    if shares_code(sound.archive.model, sound.item):
        raise UnsupportedError("A sound effect has no sequence file of its own, export its text or MIDI.")

    sequence, _, _ = draft_code(sound.archive, text, start or "")
    data, _ = encode(sequence)
    save_file(path, data)
