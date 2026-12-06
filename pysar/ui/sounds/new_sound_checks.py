import re
from typing import Any

from pysar_core import Family, PysarCoreError
from pysar_core.formats import FileKind
from pysar_core.formats.support import platform_support
from pysar_core.handles import Archive, FileArchive, SequenceSound, Sound, StreamSound, WaveSound
from pysar_core.importing import AUDIO_EXTENSIONS, MIDI_EXTENSIONS, WAVE_EXTENSIONS
from pysar_core.model import items as model_items
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.edit_checks import namesakes
from pysar_core.model.external_files import writable_parts
from pysar_core.model.items import kind_name

from pysar.ui.common import DECODED_EXTENSIONS, index_of
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.wording.edits import NO_BANKS, NO_PLAYERS
from pysar.ui.wording.words import labelled, sound_label

KINDS: dict[str, type[Sound[Any]]] = {"stream": StreamSound, "wave": WaveSound, "sequence": SequenceSound}
MODEL_KINDS: dict[str, type[model_items.Sound]] = {
    "stream": model_items.StreamSound,
    "wave": model_items.WaveSound,
    "sequence": model_items.SequenceSound,
}
MML_EXTENSION = ".mml"

# A wave sound plays one wave in mono or stereo. Audio with more channels
# makes a stream. A stream keeps each pair of channels as a track.
WAVE_SOUND_CHANNELS = 2

# Nintendo's tools accept only these identifier characters.
IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


def _native_extensions(kind: FileKind) -> frozenset[str]:
    """Return the extensions of a kind's files in every family that has them."""
    found = set()
    for family in Family:
        try:
            found.add(kind.extension(family))
        except ValueError:
            continue

    return frozenset(found)


STREAM_EXTENSIONS = _native_extensions(FileKind.STREAM)
SEQUENCE_EXTENSIONS = _native_extensions(FileKind.SEQUENCE)


def kind_reasons(archive: Archive) -> dict[str, str | None]:
    """Return the reason each unavailable sound kind cannot be added.

    Returns:
        The reason for each kind, or None for the kinds the archive takes.
    """
    family = archive.family
    named = platform_name(archive)
    if isinstance(archive, FileArchive):
        return dict.fromkeys(KINDS, "A sound file holds one sound. Add sounds to an archive instead.")

    if capabilities_of(archive.model).read_only:
        return dict.fromkeys(KINDS, "Pysar can't save this archive yet.")

    if family is Family.ALTO:
        only = f"{named} games keep only recordings."
        return {"stream": "Pysar can't add recordings to Switch games yet.", "wave": only, "sequence": only}

    if family in (Family.JAUDIO1, Family.JAUDIO2):
        cannot = "Pysar can't add sounds to JAudio games yet."
        return {"stream": cannot, "wave": "JAudio games have no wave sounds.", "sequence": cannot}

    support = platform_support(family, archive.platform)
    waves = FileKind.WAVE_SOUND in support.versions
    reasons = {
        "stream": None,
        "wave": None if waves else f"{named} games have no wave sounds.",
        "sequence": None if len(archive.banks) else NO_BANKS,
    }
    if len(archive.players):
        return reasons

    # A sound without a player can't be saved. DS streams get their own
    # stream player when added, so only those can start without one.
    for kind, reason in reasons.items():
        if kind == "stream" and family is Family.NITRO:
            continue

        reasons[kind] = reason or NO_PLAYERS

    return reasons


def sound_extensions(archive: Archive) -> dict[str, str]:
    """Map dropped file extensions to the sound kinds the sheet should offer.

    Each extension maps to the kind of sound its files make, like ".wav" to
    "stream". Call with the session lock held.

    List common audio formats such as WAV alongside MIDI and MML even when
    the archive cannot accept them, so the sheet can explain refused drops.
    Wave files from any platform make wave sounds where supported, or streams
    when only streams are supported. List native streams and sequences only
    for the archive's own format and supported kinds. Other native files open
    as archives. Return an empty mapping for a single sound file so each
    dropped file opens in its own tab.
    """
    if isinstance(archive, FileArchive):
        return {}

    reasons = kind_reasons(archive)
    family = archive.family
    found = dict.fromkeys(DECODED_EXTENSIONS, "stream")
    found.update(dict.fromkeys(MIDI_EXTENSIONS, "sequence"))
    found[MML_EXTENSION] = "sequence"
    if reasons["wave"] is None:
        found.update(dict.fromkeys(WAVE_EXTENSIONS, "wave"))
    elif reasons["stream"] is None:
        found.update(dict.fromkeys(WAVE_EXTENSIONS, "stream"))
    if reasons["stream"] is None:
        found[FileKind.STREAM.extension(family)] = "stream"
    if reasons["sequence"] is None:
        found[FileKind.SEQUENCE.extension(family)] = "sequence"
    return found


def fits(extension: str, kind: str) -> bool:
    """Return whether a file with this extension can make a sound of the kind.

    Files with an unknown extension can make any kind. Their content decides.
    """
    sequences = {*MIDI_EXTENSIONS, MML_EXTENSION, *SEQUENCE_EXTENSIONS}
    audio = set(AUDIO_EXTENSIONS)
    if kind == "sequence":
        return extension in sequences or extension not in audio | STREAM_EXTENSIONS

    if extension in STREAM_EXTENSIONS:
        return kind == "stream"

    return extension not in sequences


def suggested_name(stem: str) -> str:
    """Make a sound name from a file name's stem, like MY_SONG for "my song".

    Uppercase the stem and replace runs outside A-Z and 0-9 with one
    underscore. Remove leading and trailing underscores.
    """
    return re.sub(r"[^A-Z0-9]+", "_", stem.upper()).strip("_")


def name_problem(archive: Archive, kind: str, name: str) -> str | None:
    """Validate a new sound name and return an error message, or None.

    Call with the session lock held.
    """
    if not name:
        return "The name is empty."

    if name[0].isdigit():
        return f"{name} starts with a digit."

    if not IDENTIFIER.fullmatch(name):
        invalid = set()
        for character in name:
            if not (character.isascii() and (character.isalnum() or character == "_")):
                invalid.add(character)

        others = sorted(invalid)
        return f"{name} has {_listed(others)}. Names use A–Z, 0–9 and _."

    model = archive.model
    for other in namesakes(model, MODEL_KINDS[kind](name=None, file=None, player=None)):
        if other.name != name:
            continue

        sound_id = index_of(model.sounds, other)
        if sound_id is not None:
            return f"Taken by {sound_label(sound_id, name)}."

        return f"Taken by the {kind_name(type(other))} {name}."

    return None


def stored_problem(archive: Archive, stored: str) -> str | None:
    """Validate a stream's stored path and return an error message, or None.

    stored is relative to the archive's folder, like "strm/song.brstm".
    Call with the session lock held.
    """
    try:
        writable_parts(stored)
    except PysarCoreError:
        return f"{stored or 'An empty path'} can't be a stream file's path."

    extension = FileKind.STREAM.extension(archive.family)
    if not stored.lower().endswith(extension):
        return f"{stored} doesn't end in {extension}."

    model = archive.model
    folded = stored.casefold()
    for sound_id, sound in enumerate(model.sounds):
        file = sound.file
        if file is not None and (file.external_path or "").casefold() == folded:
            return f"{labelled(sound_id, archive.sounds[sound_id])} plays {stored} already."

    if any((file.external_path or "").casefold() == folded for file in model.files):
        return f"The archive has a file at {stored} already."

    return None


def stored_note(archive: Archive, stored: str) -> str | None:
    """Return a warning when saving would replace a file on disk, or None."""
    directory = archive.model.directory
    if directory is None or not stored:
        return None

    if directory.joinpath(*stored.split("/")).exists():
        return f"{stored} exists on disk. Saving replaces it."

    return None


def sound_problem(archive: Archive, kind: str, name: Any, stored: Any) -> str | None:
    """Validate a batch sound's name and stored path, returning its first error.

    Return None if both values are valid. Call with the session lock held.
    """
    if not isinstance(name, str):
        name = ""
    problem = name_problem(archive, kind, name)
    if problem is not None or kind != "stream" or archive.family is Family.NITRO or not isinstance(stored, str):
        return problem

    return stored_problem(archive, stored)


def _listed(characters: list[str]) -> str:
    """Name characters for a sentence, like "a space and !"."""
    shown = []
    for character in characters[:3]:
        shown.append("a space" if character == " " else character)
    if len(shown) == 1:
        return shown[0]

    return f"{', '.join(shown[:-1])} and {shown[-1]}"


def check_kind(kind: Any) -> None:
    if kind not in KINDS:
        raise ValueError(f"kind must be one of {', '.join(KINDS)}, got {kind!r}")
