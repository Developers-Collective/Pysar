from pathlib import Path
from typing import Any

from gui_lib import FileType
from pysar_core import PysarCoreError, SequenceSound, Variation
from pysar_core.filesystem import save_file
from pysar_core.handles import Archive
from pysar_core.model import items as model_items
from pysar_core.model.families import stores
from pysar_core.sequence.bytecode import Sequence
from pysar_core.sequence.commands import AllocTrack
from pysar_core.sequence.mml import ReadListing, to_mml
from pysar_core.sounds import sound_formats

from pysar.ui.common import UserError
from pysar.ui.sequences import jaiseq_editing, listings, mml_text
from pysar.ui.sequences.mml_text import MAX_SOURCE
from pysar.ui.sequences.sequence_labels import fingerprint, injected_start, start_label
from pysar.ui.wording.errors import failed, mml_mistake

MML_FILES = FileType("MML", ("mml",))
MIDI_FILES = FileType("MIDI", ("mid",))


def read_to_apply(sound: SequenceSound, text: str, expected: str, entry: str) -> ReadListing | dict[str, Any]:
    """Validate text and its stored entry label against the sound's state.

    Call with the session's lock held.

    Returns:
        The read listing, or an {"error": ...} result for the page if the
        sequence no longer matches the expected fingerprint, the text has
        mistakes or entry isn't a label.
    """
    try:
        if fingerprint(sound) != expected:
            return {"error": "The sequence changed. Copy the edits, then reopen the sequence to apply them."}
    except PysarCoreError as error:
        return failed(error)

    language = mml_text.language_of(sound.archive)
    read, mistakes = mml_text.read(text, language)
    if read is None:
        return {"error": mml_mistake(mistakes)}

    if entry not in read.sequence.labels:
        return {"error": f"Label {entry} not found. Choose another start label."}

    return read


def apply_mml(sound: SequenceSound, name: str, read: Sequence, text: str, entry: str) -> None:
    """Replace a sound's sequence and start label in one undoable edit.

    Call with the session's lock held.

    Args:
        text: MML corresponding to read, with editor-only syntax removed.

    Raises:
        PysarCoreError: If pysar_core refuses the edit.
    """
    archive, item = sound.archive, sound.item
    sequence = sound.sequence
    start = start_label(sound)
    if start is None:
        injected, place = injected_start(sound, sequence)
        before = sequence.commands[place]
    else:
        injected, before = None, sequence.labels.get(start)
    current = to_mml(sequence)
    same = to_mml(read) == current
    if not same and injected is not None and entry == injected:
        labels = {label: command for label, command in read.labels.items() if label != injected}
        without_injected = Sequence(read.commands, labels, read.dialect)
        same = to_mml(without_injected) == current
    if same:
        if entry != (start or injected):
            sound.set_start(entry)
        return

    flags = item.track_flags
    keeps = (
        entry == (start or injected)
        and _alloc_tracks(before) == _alloc_tracks(read.labels[entry])
        and stores(archive.model, model_items.SequenceSound, "track_flags")
    )

    # set_mml() takes the reserved tracks from the label's alloc_track like
    # Nintendo's tools. Preserve the sound's track reservations when the start
    # and its alloc_track are unchanged. Restore them in the same edit so one
    # Undo takes back both changes.
    with archive.edit(f"Replace the sequence of {name}"):
        sound.set_mml(text, start=entry)
        if keeps and item.track_flags != flags:
            sound.track_flags = flags


def _alloc_tracks(command: Any) -> int | None:
    """Return the track flags reserved by an unconditional alloc_track.

    Return None for any other command.
    """
    if isinstance(command, AllocTrack) and not command.conditional:
        return command.tracks

    return None


def dialect_name(archive: Archive) -> str:
    """Return the editor's language name, such as "Wii MML"."""
    return f"{archive.platform.value} MML"


def vocabulary(archive: Archive) -> dict[str, Any]:
    """Return MML commands and constants for editor completion and hints.

    The returned SequenceVocabulary includes command arguments, suffixes and
    aliases supported by the archive's dialect.
    """
    words = archive.mml_vocabulary
    commands = []
    for word in words.commands:
        arguments, suffixes = list(word.arguments), list(word.suffixes)
        commands.append({"name": word.name, "arguments": arguments, "suffixes": suffixes})

    return {
        "commands": commands,
        "note": {"arguments": list(words.note.arguments), "suffixes": list(words.note.suffixes)},
        "aliases": dict(words.aliases),
        "constants": dict(words.constants),
    }


def export_types(sound: SequenceSound) -> list[FileType]:
    """Return the editor's export formats with its text format first.

    Include the native sequence format when sound owns an exportable file.
    Call with the session's lock held.
    """
    if listings.listed(sound):
        if jaiseq_editing.editable(sound):
            return jaiseq_editing.export_types(sound)

        return listings.export_types()

    types = [MML_FILES, MIDI_FILES]
    file = sound.item.file
    if file is None or file.kind is None:
        return types

    archive = sound.archive
    extension = file.kind.extension(archive.family)
    if extension:
        types.append(FileType(f"{archive.platform.value} sequence", (extension[1:],)))

    return types


def export_text(sound: SequenceSound, text: str, path: Path, entry: str | None = None) -> None:
    """Export editor text as MML, MIDI or a platform sequence file.

    The path's extension selects the format. MIDI starts at entry when given,
    otherwise at the sound's original or injected start label. Read-only
    listings export the original sound as MIDI. Text files are saved without
    validation. Call with the session's lock held.

    Raises:
        UserError: If the text has mistakes or lacks the start label.
        MmlError: If a JaiSeq draft exported as BMS has mistakes.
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

    if text == sound.mml and entry in (None, start_label(sound)):
        sound.export(path)
        return

    archive = sound.archive
    language = mml_text.language_of(archive)
    read, mistakes = mml_text.read(text, language)
    if read is None:
        raise UserError(mml_mistake(mistakes))

    if extension in (".mid", ".midi"):
        start = entry or start_label(sound) or injected_start(sound, sound.sequence)[0]
        if start not in read.sequence.labels:
            raise UserError(f"The draft has no label {start} for the sound to start at.")

        variation = Variation(start, read.sequence)
        sound.export(path, variation=variation)
    else:
        formats = sound_formats(archive.family, archive.platform)
        data = formats.write_sequence(read.sequence, archive.target)
        save_file(path, data)


def check_text(text: Any) -> None:
    if not isinstance(text, str) or len(text) > MAX_SOURCE:
        if isinstance(text, str):
            got = f"{len(text)} characters"
        else:
            got = type(text).__name__
        raise ValueError(f"expected MML text of up to {MAX_SOURCE} characters, got {got}")


def apply_request(request: Any) -> tuple[str, str, str]:
    if not isinstance(request, dict):
        raise ValueError(f"expected a SequenceApplyRequest, got {type(request).__name__}")

    text, fingerprint, entry = request.get("source"), request.get("fingerprint"), request.get("entryLabel")
    check_text(text)
    if not isinstance(fingerprint, str) or not isinstance(entry, str):
        raise ValueError(
            "SequenceApplyRequest needs string fingerprint and entryLabel, "
            f"got {type(fingerprint).__name__} and {type(entry).__name__}"
        )
    return text, fingerprint, entry
