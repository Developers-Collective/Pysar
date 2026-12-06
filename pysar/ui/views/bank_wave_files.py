import dataclasses
import re
from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, Window
from pysar_core import PysarCoreError
from pysar_core.codec.audio import AudioChanges
from pysar_core.importing import AUDIO_EXTENSIONS, AudioFile, read_audio_file
from pysar_core.sounds.banks import Instrument

from pysar.ui.common import AUDIO_FILES
from pysar.ui.sessions.sessions import Session
from pysar.ui.views.bank_common import MAX_VALUE, bank_name, bank_of, dropped_files, free_numbers
from pysar.ui.wording.errors import failed

AUDIO_KINDS = "audio files"

# Recognize note names such as C3, F#2, Gs4 or Bb-1 within filenames.
NOTE = re.compile(r"(?<![A-Za-z0-9])([A-Ga-g])(#|s|b)?(-1|[0-9])(?![A-Za-z0-9])")
SEMITONES = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}
CENTS_PER_OCTAVE = 1200
MIXED_DOWN = "{platform} waves are mono, so {files} {were} mixed down."
MONO_BANK = "This bank's waves are mono, so {files} {were} mixed down."
RESAMPLED = "Resampled {files} to fit {platform} hardware."
ALL_KEYS = range(MAX_VALUE + 1)


@dataclasses.dataclass
class Picked:
    """Decoded audio and instrument tuning read from an imported file.

    A note in the file name supplies root_key before the WAV smpl chunk is
    considered. root_key is None if neither source provides a key. tune is a
    pitch multiplier derived from the smpl chunk's fine tuning. It is None
    when no tuning adjustment is required or the file name supplied the key.
    """

    name: str
    read: AudioFile
    root_key: int | None
    tune: float | None = None


def pick_files(
    session: Session, window: Window | None, paths: Any, multiple: bool
) -> list[Picked] | dict[str, Any] | None:
    """Read selected or dropped audio files in alphabetical file name order.

    Call without holding the session lock.

    Args:
        paths: Dropped files' paths. None asks for the files.

    Returns:
        The files, an error, or None if the dialog was cancelled.
    """
    if paths is not None:
        dropped = dropped_files(paths, AUDIO_EXTENSIONS, AUDIO_KINDS, multiple)
        if isinstance(dropped, dict):
            return dropped

        chosen = dropped
    else:
        if window is None:
            return {"error": "Waves can't be imported here."}

        opened = window.open_dialog([AUDIO_FILES, ALL_FILES], multiple=multiple, directory=session.path.parent)
        if not opened:
            return None

        chosen = [Path(each) for each in opened]
    picked = []
    for path in sorted(chosen, key=lambda path: path.name.lower()):
        read = _read(path)
        if isinstance(read, dict):
            return read

        picked.append(read)
    return picked


def _read(path: Path) -> Picked | dict[str, Any]:
    """Read an audio file and the root key it names, or return the error."""
    try:
        read = read_audio_file(path)
        read.audio.check()
    except OSError as error:
        return failed(error, f"{path.name} can't be read")
    except (PysarCoreError, ValueError) as error:
        return failed(error, f"{path.name} couldn't be imported")

    if not read.audio.sample_count:
        return {"error": f"{path.name} contains no audio. Choose another file."}

    key = note_key(path.stem)
    if key is not None or read.sampler is None:
        return Picked(path.name, read, key)

    cents = read.sampler.fine_tune

    # Lower playback pitch to compensate for the recording's fine tune.
    tune = None
    if cents:
        tune = 2 ** (-cents / CENTS_PER_OCTAVE)

    return Picked(path.name, read, read.sampler.root_key, tune)


def note_key(name: str) -> int | None:
    """Return the key of the note in a file name like kick_C3 or test.A3.

    C-1 is key 0 and C4 is 60. Sharps are # or s, flats b. Use the last note
    in the name. Return None if no note is found or its key is outside 0-127.
    """
    found = None
    for match in NOTE.finditer(name):
        letter, accidental, octave = match.groups()
        semitone = SEMITONES[letter.lower()]
        adjustment = {"#": 1, "s": 1, "b": -1}.get(accidental or "", 0)
        key = (int(octave) + 1) * 12 + semitone + adjustment
        found = key if key in ALL_KEYS else None

    return found


def instrument_for(
    tunes: bool,
    wave: int,
    file: Picked,
    base: Instrument | int,
    keys: range | None = None,
) -> Instrument:
    """Create an instrument using the imported wave's root key and tuning.

    Args:
        tunes: Whether the bank stores instrument tuning. Otherwise the wave
            must already have its sample rate adjusted for fine tuning.
        base: The instrument whose other settings are retained. Pass an
            integer to create an instrument with that default root key.
        keys: The keys of the region that plays the instrument. Pass them for
            a file that may name no root key. A root key kept from base then
            moves to the nearest key in the region. A root key supplied by
            the file is kept even when it lies outside the region.
    """
    if isinstance(base, Instrument):
        instrument = base
    else:
        instrument = Instrument(wave, original_key=base)

    changes: dict[str, Any] = {"wave": wave}
    if file.root_key is not None:
        changes["original_key"] = file.root_key
        if file.tune is not None and tunes:
            changes["tune"] = file.tune
    elif keys is not None and instrument.original_key not in keys:
        changes["original_key"] = min(max(instrument.original_key, keys[0]), keys[-1])

    return dataclasses.replace(instrument, **changes)


def kit_program(
    session: Session,
    bank_index: int,
    number: int | None,
    picked: list[Picked],
    keys: range,
) -> tuple[int, str] | dict[str, Any]:
    """Choose a destination program and history description for a kit import.

    If number is None, select the lowest free program number. Return an error
    response if no number is available or the destination already uses one of
    the requested keys. The caller must hold the session lock.
    """
    archive = session.archive
    item = bank_of(session, bank_index)
    name = bank_name(bank_index, item)
    if number is None:
        free = free_numbers(archive, item, 1)
        if not free:
            return {"error": "No program numbers available. Remove a program before adding another."}

        (number,) = free
        description = f"Add program {number} to {name}"
    elif len(picked) == 1:
        description = f"Add {picked[0].name} to program {number} of {name}"
    else:
        description = f"Add {len(picked)} waves to program {number} of {name}"

    zones = archive.banks[bank_index].programs[number].zones
    for key in keys:
        if any(key in zone.keys for zone in zones):
            return {"error": f"Program {number} already plays key {key}."}

    return number, description


def encoding_notes(changes: dict[str, AudioChanges], mono: bool, platform: str) -> list[str]:
    """Describe channel mixing and resampling performed during an import.

    changes maps file names to their encoding changes. Pass mono=True when
    the bank only supports mono waves. platform is the console's display
    name, such as "DS".
    """
    mixed = [name for name, changed in changes.items() if changed.mixed_down]
    resampled = [name for name, changed in changes.items() if changed.sample_rate is not None]
    notes = []
    if mixed:
        text = MONO_BANK if mono else MIXED_DOWN
        notes.append(text.format(platform=platform, files=_files(mixed), were=_were(mixed)))

    if resampled:
        notes.append(RESAMPLED.format(platform=platform, files=_files(resampled)))

    return notes


def _files(names: list[str]) -> str:
    """Name files for a note, like "kick.wav and snare.wav".

    More than three files are counted instead, like "5 files".
    """
    if len(names) > 3:
        return f"{len(names)} files"

    if len(names) == 1:
        return names[0]

    return f"{', '.join(names[:-1])} and {names[-1]}"


def _were(names: list[str]) -> str:
    return "was" if len(names) == 1 else "were"
