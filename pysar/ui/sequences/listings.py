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

from pysar.ui.common import UserError, index_of
from pysar.ui.sequences.mml_text import TOO_LONG
from pysar.ui.wording.errors import failed, sentence

READ_ONLY = "Pysar can't write this sequence as MML. This is a listing of its bytecode, which can't be read back."
IN_ENGINE = (
    "{name} runs inside the SE engine {engine}. This is its own code from its entry in its category's jump "
    "table, and what that calls."
)
DIALECT = "JaiSeq listing"

# Explain why the listing has no score.
NO_SCORE = "The score of JaiSeq sequences comes later."

# Export the listing as text or its playback as MIDI.
LISTING_FILES = FileType("Listing", ("txt",))
MIDI_FILES = FileType("MIDI", ("mid",))

# Maximum number of other sounds sharing a file that Details displays.
# Keep this limit in sync with SequenceSettings.tsx.
SHOWN_FILE_SOUNDS = 200

# Layouts kept by sequence identity, newest last. Edited sequences decode fresh.
KEPT_LISTINGS = 4
_listings: OrderedDict[int, Listing] = OrderedDict()
_listings_lock = threading.Lock()


def listed(sound: SequenceSound) -> bool:
    """Return whether the sound uses JaiSeq rather than SEQ bytecode.

    Call with the session's lock held.
    """
    return not isinstance(language_of(sound.archive.family), SeqLanguage)


def details(sound_id: int, sound: SequenceSound, shown: dict[str, Any]) -> dict[str, Any]:
    """Fill in a JaiSeq sound's SequenceDetails.

    Call with the session's lock held.

    Args:
        shown: The settings dictionary to update and return. If the sequence
            cannot be read, set status to "invalid" and include its error.
    """
    model, item = sound.archive.model, sound.item
    try:
        file = item.file
        if file is None:
            raise UserError(f"{shown['name']} has no sequence file.")

        sequence, _ = sources.code_of(model, item)
        firsts = _first_labels(sequence)
        sounds, count = _file_sounds(model, file, firsts, sound_id)
        file_id = index_of(model.files, file)
        extension = ""
        if file.kind is not None:
            extension = file.kind.extension(sound.archive.family)

        # BMS for music in JaiSeq.arc and JaiArcS.arc, BSC for SE banks.
        file_info = {
            "id": file_id if file_id is not None else -1,
            "kind": file.magic or "",
            "extension": extension,
            "version": None,
            "size": file.size,
            "sounds": sounds,
            "soundCount": count,
        }
        shown.update(
            entryLabel=sound.start,
            labels=list(sequence.labels),
            commandCount=len(sequence.commands),
            readOnly=READ_ONLY,
            file=file_info,
        )
    except (PysarCoreError, ValueError) as error:
        shown.update(status="invalid", error=sentence(error))

    return shown


def source(sound: SequenceSound, shown: dict[str, Any], longest: int) -> dict[str, Any]:
    """Build the read-only SequenceSource of a listed sound.

    Starts at sound's start label, or at its jump-table entry when sound runs
    inside an SE engine. Call with the session's lock held.

    Returns:
        The SequenceSource dict, or an {"error": ...} dict when the sequence
        cannot be read or exceeds longest characters.
    """
    try:
        sequence, start, in_engine = sources.own_code_of(sound.archive.model, sound.item)
        listed_seq = _listing(sequence)
        text = listed_seq.reached(start)
    except PysarCoreError as error:
        return failed(error)

    entry, read_only = shown["entryLabel"] or "", READ_ONLY
    if in_engine:
        # Start at the label the listing assigns to the engine entry.
        entry = listed_seq.name_of(start) or entry
        engine = _file_name(sound.item.file)
        note = IN_ENGINE.format(name=shown["name"], engine=engine)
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
    """Return export file types for a listed sound, listing text first."""
    return [LISTING_FILES, MIDI_FILES]


def export(sound: SequenceSound, text: str, path: Path) -> None:
    """Export the sound as MIDI or save its listing as UTF-8 text.

    The .mid and .midi extensions select MIDI export. Any other extension
    writes the provided text. Call with the session's lock held.
    """
    if path.suffix.lower() in (".mid", ".midi"):
        sound.export(path)
    else:
        save_file(path, text.encode("utf-8"))


def _file_name(file: Any) -> str:
    """Return a sequence file's base name, such as "LuigiSe.bms".

    Return "of the archive" when the file has no path or name.
    """
    path = getattr(file, "external_path", None) or getattr(file, "name", None) or ""
    return PurePosixPath(path).name or "of the archive"


def _first_labels(sequence: Any) -> dict[int, str]:
    """Map id(command) to the first label naming that command."""
    firsts: dict[int, str] = {}
    for name, command in sequence.labels.items():
        firsts.setdefault(id(command), name)

    return firsts


def _file_sounds(
    model: Any,
    file: Any,
    firsts: dict[int, str],
    sound_id: int,
) -> tuple[list[dict[str, Any]], int]:
    """Return SequenceFile.sounds and total count for sounds sharing file.

    Includes sound_id's own row plus at most SHOWN_FILE_SOUNDS other sounds.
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
            _, start = sources.code_of(model, other)
            label = firsts.get(id(start))
        except PysarCoreError:
            label = None

        found.append({"soundId": index, "name": other.name or f"SOUND_{index}", "label": label})

    return found, count


def _listing(sequence: Any) -> Listing:
    """Return the cached Listing of sequence, laying it out on a miss."""
    with _listings_lock:
        found = _listings.pop(id(sequence), None)

    if found is None or found.sequence is not sequence:
        found = Listing(sequence)

    with _listings_lock:
        _listings[id(sequence)] = found
        while len(_listings) > KEPT_LISTINGS:
            _listings.popitem(last=False)

    return found
