import threading
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any

from pysar_core import SequenceSound, Variation
from pysar_core.handles import Archive
from pysar_core.sequence.bytecode import Sequence
from pysar_core.sequence.languages import SeqLanguage, language_of
from pysar_core.sequence.mml import listing

from pysar.ui.common import UserError
from pysar.ui.sequences import jaiseq_editing, jaiseq_score, mml_text
from pysar.ui.sequences.mml_text import MAX_SOURCE, TOO_LONG, Reading, reading_of
from pysar.ui.sequences.sequence_labels import entry_label, start_labels
from pysar.ui.sequences.sequences import with_start_label
from pysar.ui.wording.errors import mml_mistake

# How many listings _listing() keeps cached.
MAX_LISTINGS = 4
_LISTINGS: "OrderedDict[int, _Listing]" = OrderedDict()
_LISTINGS_LOCK = threading.Lock()


def source_reading(sound: SequenceSound) -> Reading:
    """Return the source-line mapping for the sound's displayed MML text.

    Line numbers match the editor's source, including any label injected for
    an unlabelled start.

    Raises:
        PysarCoreError: If the sequence can't be read.
        UserError: If the text is too long for the editor.
    """
    if jaiseq_editing.is_jaiseq(sound):
        return jaiseq_score.source_reading(sound)

    sequence = sound.sequence
    listed = _listing(sequence)
    text, lines, labels = listed.text, listed.lines, listed.labels
    entry = entry_label(sound, listed.starts)
    if entry is None:
        text, lines, entry = with_start_label(sound, sequence, text, lines)
        labels = list(mml_text.labels(text))
    if len(text) > MAX_SOURCE:
        raise UserError(TOO_LONG)

    return reading_of(labels, lines, entry, text)


def draft_reading(
    archive: Archive, text: str, symbol: str, sound: SequenceSound | None = None
) -> tuple[Variation, Reading]:
    """Compile draft text for playback and map its commands to source lines.

    Args:
        symbol: The fully qualified start label, including its scope for a
            local label.
        sound: Pass the original sound for a JaiSeq draft to include the
            engine commands that wrap its playback. Those commands have no
            editor source line.

    Raises:
        UserError: For the first mistake in the text or a missing start label.
    """
    if not isinstance(language_of(archive.family), SeqLanguage):
        return jaiseq_score.draft_reading(archive, text, symbol, sound)

    read, mistakes = mml_text.read(text, mml_text.language_of(archive))
    if read is None:
        raise UserError(mml_mistake(mistakes))

    sequence, lines = read.sequence, read.lines
    labels = list(mml_text.labels(text))
    label = None
    for candidate in labels:
        if candidate.symbol == symbol:
            label = candidate
            break

    if label is None:
        raise UserError(f"The sequence has no label {symbol.split('::')[-1]}.")

    if label.stored:
        variation = Variation(label.name, sequence)
    else:
        # Playback requires a stored start label. Promote the local label for
        # this pass without changing the archive.
        name, stored = mml_text.stored_label(sequence, lines, label)
        variation = Variation(name, stored)
    reading = reading_of(labels, lines, symbol, text)
    return variation, reading


@dataclass(frozen=True, slots=True)
class _Listing:
    """A cached MML listing with source lines, labels and start offsets."""

    sequence: Sequence
    text: str
    lines: list[int]
    labels: list[Any]
    starts: dict[int, str]


def _listing(sequence: Sequence) -> _Listing:
    """Get the cached MML listing of a sequence.

    Sounds using the same file share this listing. Listing an entire DS
    sequence archive can be slow. The decoded sequence is immutable and shared
    by pysar_core, so its object identity is a valid cache key.
    """
    key = id(sequence)
    with _LISTINGS_LOCK:
        found = _LISTINGS.get(key)
        if found is not None and found.sequence is sequence:
            _LISTINGS.move_to_end(key)
            return found

    text, lines = listing(sequence)
    labels = list(mml_text.labels(text))
    starts = start_labels(sequence)
    made = _Listing(sequence, text, lines, labels, starts)
    with _LISTINGS_LOCK:
        _LISTINGS[key] = made
        while len(_LISTINGS) > MAX_LISTINGS:
            _LISTINGS.popitem(last=False)
    return made
