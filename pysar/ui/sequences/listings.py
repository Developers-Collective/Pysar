"""Read-only listings of JAudio sequences whose text can't be made.

jaiseq_editing.py edits the JaiSeq sequences it can turn into text. The rest are shown as
pysar_core's listing of their bytecode. A listing can't be read back and covers only the
code reached from the sound's start, because a sound effect shares its SE collection with
thousands of others. listed() tells whether a sound is JaiSeq. The inspector details and the
editor's export for such sounds come from here. Playback, timing and MIDI export go through
pysar_core like SEQ's.

An SE collection can have thousands of sounds. pysar_core lays a sequence out once (Listing)
and the layout is cached for all its sounds' listings. The inspector gets at most
SHOWN_FILE_SOUNDS of the sounds sharing a file plus the total count.

Some sound effects have no start of their own (Luigi's Mansion's). Each is code inside an SE
engine sequence (LuigiSe.bms) that the game enters through its category's jump table. Their
listing is just their own code from that entry (pysar_core's own_code_of()) with a note that
it runs inside the engine.
"""

import threading
from collections import OrderedDict
from pathlib import Path, PurePosixPath
from typing import Any

from gui_lib import FileType
from pysar_core import PysarCoreError, SequenceSound
from pysar_core.filesystem import save_file
from pysar_core.model import items as model_items
from pysar_core.model import sources
from pysar_core.sequence.jaiseq import Listing
from pysar_core.sequence.languages import SeqLanguage, language_of

from pysar.ui.common import UserError
from pysar.ui.sequences.mml_text import TOO_LONG

# UI text: the read-only reason, the SE engine note and the dialect name
READ_ONLY = "The text of this sequence can't be made, so this is a listing of its bytecode, which can't be read back."
IN_ENGINE = ("{name} runs inside the SE engine {engine}: this is its own code, from its entry in the jump table "
             "of its category, and what that calls.")
DIALECT = "JaiSeq listing"
# Shown instead of a score
NO_SCORE = "The score of JaiSeq sequences comes later."
# Export offers the listing as text, or what the sound plays as MIDI
LISTING_FILES = FileType("Listing", ("txt",))
MIDI_FILES = FileType("MIDI", ("mid",))
# Most other sounds of a file sent to the inspector. Matches MOST in SequenceSettings.tsx.
SHOWN_FILE_SOUNDS = 200
# Layouts kept by sequence identity, newest last. A decoded sequence never changes.
# An edit decodes a new one.
KEPT_LISTINGS = 4
_listings: OrderedDict[int, Listing] = OrderedDict()
_listings_lock = threading.Lock()


def listed(sound: SequenceSound) -> bool:
    """Whether a sound's sequence is JaiSeq rather than SEQ. Call with the session's lock held."""
    return not isinstance(language_of(sound.archive.family), SeqLanguage)


def details(sound_id: int, sound: SequenceSound, shown: dict[str, Any]) -> dict[str, Any]:
    """Fill in a JaiSeq sound's SequenceDetails.

    Call with the session's lock held.

    Args:
        shown: The settings part of the details. Updated in place and returned. An
            unreadable sequence sets status "invalid" with pysar_core's error.
    """
    model, item = sound.archive.model, sound.item
    try:
        file = item.file
        if file is None:
            raise UserError(f"{shown['name']} has no sequence file.")
        sequence, _ = sources.code_of(model, item)
        firsts = _first_labels(sequence)
        sounds, count = _file_sounds(model, file, firsts, sound_id)
        shown.update(
            entryLabel=sound.start,
            labels=list(sequence.labels),
            commandCount=len(sequence.commands),
            readOnly=READ_ONLY,
            file={
                "id": next((index for index, each in enumerate(model.files) if each is file), -1),
                # BMS for music in JaiSeq.arc and JaiArcS.arc, BSC for an SE collection
                "kind": file.magic or "",
                "extension": file.kind.extension(sound.archive.family) if file.kind is not None else "",
                "version": None,
                "size": file.size,
                "sounds": sounds,
                "soundCount": count,
            },
        )
    except (PysarCoreError, ValueError) as error:
        shown.update(status="invalid", error=str(error))
    return shown


def source(sound: SequenceSound, shown: dict[str, Any], longest: int) -> dict[str, Any]:
    """Build the read-only SequenceSource of a listed sound.

    The listing starts at the sound's start, or at its entry for a sound inside an SE
    engine (with a note). Call with the session's lock held.

    Returns:
        The source, or an {"error": ...} result if the sequence can't be read or the
        listing is longer than longest characters.
    """
    try:
        sequence, start, in_engine = sources.own_code_of(sound.archive.model, sound.item)
        listed = _listing(sequence)
        text = listed.reached(start)
    except PysarCoreError as error:
        return {"error": str(error)}
    entry, read_only = shown["entryLabel"] or "", READ_ONLY
    if in_engine:
        # Start at the label the listing gives the entry
        entry = listed.name_of(start) or entry
        note = IN_ENGINE.format(name=shown["name"], engine=_file_name(sound.item.file))
        read_only = f"{READ_ONLY} {note}"
        text = f"; {note}\n\n{text}"
    if len(text) > longest:
        return {"error": TOO_LONG}
    return {
        "details": shown,
        "source": text,
        "entryLabel": entry,
        "flow": None,
        "soundReferences": [],
        "dialect": DIALECT,
        "readOnly": read_only,
    }


def export_types() -> list[FileType]:
    """Get the export file types for a listed sound, the listing first."""
    return [LISTING_FILES, MIDI_FILES]


def export(sound: SequenceSound, text: str, path: Path) -> None:
    """Write the listing, or MIDI for a .mid path. Call with the session's lock held."""
    if path.suffix.lower() in (".mid", ".midi"):
        sound.export(path)
    else:
        save_file(path, text.encode("utf-8"))


def _file_name(file: Any) -> str:
    """Get a sequence file's base name, like LuigiSe.bms from Seqs/JaiArcS.arc/LuigiSe.bms."""
    path = getattr(file, "external_path", None) or getattr(file, "name", None) or ""
    return PurePosixPath(path).name or "of the archive"


def _first_labels(sequence: Any) -> dict[int, str]:
    """Map each labelled command's id() to its first label."""
    firsts: dict[int, str] = {}
    for name, command in sequence.labels.items():
        firsts.setdefault(id(command), name)
    return firsts


def _file_sounds(model: Any, file: Any, firsts: dict[int, str], sound_id: int) -> tuple[list[dict[str, Any]], int]:
    """List the sounds playing a file with their start labels (SequenceFile.sounds).

    Returns:
        sound_id's own entry plus at most SHOWN_FILE_SOUNDS others, and the total count.
    """
    found: list[dict[str, Any]] = []
    count = others = 0
    for index, other in enumerate(model.sounds):
        if not isinstance(other, model_items.SequenceSound) or other.file is not file:
            continue
        count += 1
        if index != sound_id:
            others += 1
            if others > SHOWN_FILE_SOUNDS:
                continue
        try:
            label = firsts.get(id(sources.code_of(model, other)[1]))
        except PysarCoreError:
            label = None
        found.append({"soundId": index, "name": other.name or f"SOUND_{index}", "label": label})
    return found, count


def _listing(sequence: Any) -> Listing:
    """Get the cached Listing of a sequence, laying it out if needed.

    Call with the session's lock held.
    """
    with _listings_lock:
        found = _listings.pop(id(sequence), None)
    if found is None or found.sequence is not sequence:
        found = Listing(sequence)
    with _listings_lock:
        _listings[id(sequence)] = found
        while len(_listings) > KEPT_LISTINGS:
            _listings.popitem(last=False)
    return found
