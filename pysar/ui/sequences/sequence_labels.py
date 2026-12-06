import hashlib
import re
import threading
from collections import OrderedDict
from collections.abc import Iterator
from typing import Any

from pysar_core import PysarCoreError, SequenceSound
from pysar_core.model import items as model_items
from pysar_core.model.families import stores
from pysar_core.model.sequence_files import sequence_start
from pysar_core.sequence.bytecode import Sequence, command_offsets
from pysar_core.sequence.commands import FIRST_TRACK, AllocTrack

from pysar.ui.common import UserError, index_of
from pysar.ui.sequences import jaiseq_editing, mml_text

# Cached start labels for each decoded sequence, ordered by most recent use.
# Finding command offsets encodes the whole sequence and can take tens of
# milliseconds. Decoded sequences are immutable, so the cached offsets remain
# valid for as long as the sequence object exists.
KEPT_STARTS = 8
_STARTS: OrderedDict[int, tuple[Sequence, dict[int, str]]] = OrderedDict()
_STARTS_LOCK = threading.Lock()


def start_label(sound: SequenceSound) -> str | None:
    """Return the sound's start label, or None if its start has no label."""
    if jaiseq_editing.is_jaiseq(sound):
        return sound.start

    starts = start_labels(sound.sequence)
    return entry_label(sound, starts)


def entry_label(sound: SequenceSound, starts: dict[int, str]) -> str | None:
    """Return the label corresponding to the sound's playback start.

    Prefer a label matching both the start offset and the reserved tracks. A
    label on alloc_track includes its reserved tracks. A label immediately
    after the command starts with track 0 alone. For DS sequence archives,
    the sound's own sequence label takes precedence.

    Args:
        starts: Labels indexed by byte offset, as returned by start_labels().
            These are used if the sound's track settings have no exact match.

    Returns:
        The matching label, or None if no label marks the start offset.
    """
    try:
        label = sequence_start(sound.item, sound.archive.model)
    except PysarCoreError:
        label = None
    return label if label is not None else starts.get(sound.item.start_offset)


def start_labels(sequence: Sequence) -> dict[int, str]:
    """Return sequence labels indexed by their command's byte offset.

    A label on an unconditional alloc_track also identifies the following
    command's offset. Results are cached for the last KEPT_STARTS sequences.
    Each call returns a separate dictionary that the caller may modify.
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


def fingerprint(sound: SequenceSound) -> str:
    """Hash a sound's sequence file, start offset and track flags.

    The editor sends the hash back on apply to detect changes since loading.
    Changes to other settings leave it unchanged. Editing a shared sequence
    file changes the hash for every sound that uses it. Call with the session's
    lock held.
    """
    file = sound.file
    data = file.data if file is not None else b""
    digest = hashlib.sha256(data)
    digest.update(f"/{sound.item.start_offset}/{sound.item.track_flags}".encode())
    return digest.hexdigest()


def file_sounds(sound: SequenceSound, starts: dict[int, str]) -> Iterator[tuple[int, str, str | None, int]]:
    """Yield (sound ID, name, start label, player ID) per sound of the file.

    These are all sounds that play the sound's sequence file.
    """
    model, file = sound.archive.model, sound.item.file
    if file is None:
        return

    users = {id(user) for user in model.users(file)}
    for index, other in enumerate(model.sounds):
        if id(other) in users and isinstance(other, model_items.SequenceSound):
            player = list_index(model.players, other.player)
            yield index, other.name or f"SOUND_{index}", starts.get(other.start_offset), player


def sound_references(sound: SequenceSound) -> list[dict[str, Any]]:
    """List label references from sounds that share this sequence file.

    The editor counts them as references to those labels.
    """
    starts = start_labels(sound.sequence)
    references = []
    for index, name, label, player in file_sounds(sound, starts):
        if label is not None:
            references.append({"symbol": label, "soundId": index, "name": name, "playerId": player})

    return references


def injected_start(sound: SequenceSound, sequence: Sequence) -> tuple[str, int]:
    """Choose a new label for a sound whose start offset has no label.

    The label name is derived from the sound's name using characters accepted
    by MML. If a preceding alloc_track reserves the sound's tracks, place the
    label on that command to preserve the sound's playback start.

    Returns:
        The label name and the index of the command it labels.

    Raises:
        UserError: If the sound starts in the middle of a command.
    """
    offsets = command_offsets(sequence)
    if sound.item.start_offset not in offsets:
        raise UserError(
            f"{sound.item.name or 'The sound'} starts in the middle of a command of its sequence "
            f"at {sound.item.start_offset:#x}. The editor can't start it there."
        )
    place = offsets.index(sound.item.start_offset)
    model, item = sound.archive.model, sound.item
    before = sequence.commands[place - 1] if place else None
    if (
        isinstance(before, AllocTrack)
        and not before.conditional
        and stores(model, model_items.SequenceSound, "track_flags")
        and before.tracks | FIRST_TRACK == item.track_flags
    ):
        place -= 1
    name = re.sub(r"[^A-Za-z0-9_]", "_", item.name or "").lstrip("_") or "START"
    return mml_text.free_label(sequence, name), place


def list_index(items: list[Any], item: Any) -> int:
    """Return the item's index by identity, or -1 if it is not in the list."""
    found = index_of(items, item)
    return -1 if found is None else found
