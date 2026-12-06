import threading
from collections import OrderedDict
from typing import Any

from pysar_core import Family, Platform, PysarCoreError, SequenceSound
from pysar_core.errors import UnsupportedError
from pysar_core.handles import Archive
from pysar_core.model import items as model_items
from pysar_core.model import sources
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.families import stores
from pysar_core.sequence.bytecode import Sequence
from pysar_core.sequence.commands import FIRST_TRACK, AllocTrack
from pysar_core.sequence.game_interface import game_interface

from pysar.ui.common import UserError, is_int, sound_name
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.playback import empty_sounds
from pysar.ui.playback.empty_sounds import why_empty
from pysar.ui.sequences import jaiseq_editing, listings
from pysar.ui.sequences.sequence_flow import opened_tracks
from pysar.ui.sequences.sequence_labels import (
    entry_label,
    file_sounds,
    fingerprint,
    list_index,
    start_label,
    start_labels,
)
from pysar.ui.wording.errors import sentence

# SequenceEntryPatch setting names and their corresponding model attributes.
# An entryLabel identifies the start offset within the sequence file.
SETTINGS = {
    "volume": "volume",
    "priority": "player_priority",
    "playerId": "player",
    "channelPriority": "channel_priority",
    "releasePriorityFix": "release_priority_fix",
    "bankIds": "banks",
    "entryLabel": "start_offset",
    "gameSwitches": "game_switches",
}

# Cache for _unreserved_tracks() by family, platform and fingerprint.
# ALL_TRACKS is a player's 16 tracks.
MAX_OPENED = 256
ALL_TRACKS = 0xFFFF
_OPENED: OrderedDict[tuple[Family, Platform, str], list[int]] = OrderedDict()
_OPENED_LOCK = threading.Lock()


def sound_details(sound_id: int, sound: SequenceSound) -> dict[str, Any]:
    """Build SequenceDetails from sound settings and readable sequence data.

    Call with the session's lock held.
    """
    details = settings_details(sound_id, sound)
    if listings.listed(sound):
        return jaiseq_editing.details(sound_id, sound, details)

    try:
        details.update(_sequence_details(sound, details["name"]))
    except (PysarCoreError, ValueError) as error:
        # Read-only archives can hold sequences pysar_core can't read yet.
        status = "invalid"
        if isinstance(error, UnsupportedError) and capabilities_of(sound.archive.model).read_only:
            status = "unsupported"
        details.update(status=status, error=sentence(error))
    return details


def settings_details(sound_id: int, sound: SequenceSound, *, decoded: bool = True) -> dict[str, Any]:
    """Build the settings part of a sound's SequenceDetails.

    Unsupported settings are None. Tracks choose among the bank slots with
    bank_select. File metadata and track-reservation analysis remain empty.

    Args:
        decoded: Set to False to avoid decoding the sequence. In that case,
            the reason for empty playback is taken only from cached results.
    """
    archive = sound.archive
    model, item = archive.model, sound.item
    players, banks = model.players, model.banks
    capabilities = capabilities_of(model)
    bank_ids: list[int | None] = [None] * len(item.banks)
    for slot, bank in enumerate(item.banks):
        if bank is not None:
            bank_ids[slot] = list_index(banks, bank)

    if decoded:
        empty = why_empty(sound_id, sound)
    else:
        empty = _known_empty(sound_id, sound)
    details: dict[str, Any] = {
        "soundId": sound_id,
        "name": sound_name(sound_id, sound),
        "platform": platform_name(archive),
        "volume": item.volume,
        "priority": item.player_priority,
        "maxPriority": capabilities.max_priority,
        "playerId": list_index(players, item.player),
        "channelPriority": item.channel_priority,
        "releasePriorityFix": None,
        "gameSwitches": None,
        "maxGameSwitches": capabilities.max_game_switches,
        "players": [{"id": index, "name": player.name or f"PLAYER_{index}"} for index, player in enumerate(players)],
        "bankIds": bank_ids,
        "bankSlots": capabilities.banks_per_sequence,
        "banks": [{"id": index, "name": bank.name or f"BANK_{index}"} for index, bank in enumerate(banks)],
        "entryLabel": None,
        "entryOffset": item.start_offset,
        "allocatedTracks": item.track_flags,
        "reservedSource": None,
        "unreservedTracks": [],
        "labelTracks": {},
        "file": None,
        "labels": [],
        "commandCount": 0,
        "fingerprint": None,
        "groups": [group.name or "" for group in sound.groups],
        "status": "ready",
        "error": None,
        "empty": empty,
        "readOnly": None,
    }
    if stores(model, model_items.SequenceSound, "release_priority_fix"):
        details["releasePriorityFix"] = item.release_priority_fix

    # Only JAudio sound tables store game switches: 16 bits in JAudio2 and 32
    # in JAudio1.
    if stores(model, model_items.SequenceSound, "game_switches"):
        details["gameSwitches"] = item.game_switches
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
    reserved = _reserved_source(sound, sequence, entry)
    unreserved = _unreserved_tracks(sound, stamp)
    labels = list(sequence.labels)
    label_tracks = _label_tracks(sound, sequence)
    command_count = len(sequence.commands)

    file_id = list_index(model.files, file)
    kind = file.magic or ""
    extension = ""
    if file.kind is not None:
        extension = file.kind.extension(archive.family)
    version = _file_version(file)
    size = file.size
    sounds = []
    for index, shown_name, label, _ in file_sounds(sound, starts):
        sounds.append({"soundId": index, "name": shown_name, "label": label})
    file_info = {
        "id": file_id,
        "kind": kind,
        "extension": extension,
        "version": version,
        "size": size,
        "sounds": sounds,
    }
    return dict(
        entryLabel=entry,
        reservedSource=reserved,
        unreservedTracks=unreserved,
        labels=labels,
        labelTracks=label_tracks,
        commandCount=command_count,
        fingerprint=stamp,
        file=file_info,
    )


def _known_empty(sound_id: int, sound: SequenceSound) -> str | None:
    found = empty_sounds.known(sound_id, sound)
    return None if found is empty_sounds.UNKNOWN else found


def entry_values(sound: SequenceSound, patch: Any) -> tuple[dict[str, Any], str | None]:
    """Validate a SequenceEntryPatch and return the settings it changes.

    Returns:
        A pair of changed settings and the new start label. Settings use model
        attribute names. The label is None when no start change is needed.

    Raises:
        ValueError: If the patch is malformed.
        UserError: If a value is out of range or the archive can't store it.
    """
    keys = SETTINGS.keys()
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

    # Keep only real changes so resending the same values isn't an edit.
    changes = {}
    for name, value in values.items():
        if not _same(getattr(item, name), value):
            changes[name] = value
    if label is not None and label == start_label(sound):
        label = None
    return changes, label


def _number_values(model: Any, patch: dict[str, Any]) -> dict[str, Any]:
    """Get the volume and priorities a patch sets, by pysar_core name.

    Raises:
        UserError: If a value is out of range.
    """
    values: dict[str, Any] = {}

    # JAudio's sound tables store the priority in a byte.
    priority = capabilities_of(model).max_priority
    for key, name, highest in (
        ("volume", "volume", 255),
        ("priority", "player_priority", priority),
        ("channelPriority", "channel_priority", 127),
    ):
        if key in patch:
            value = patch[key]
            if not is_int(value) or not 0 <= value <= highest:
                raise UserError(f"Enter a whole number from 0 to {highest} for {key}.")

            values[name] = value
    return values


def _game_switches(model: Any, value: Any) -> Any:
    """Return a validated game-switch bitfield from a settings patch.

    Raises:
        UserError: If the archive stores no game switches or can't store the
            value.
    """
    highest = capabilities_of(model).max_game_switches
    if not stores(model, model_items.SequenceSound, "game_switches"):
        raise UserError("The archive stores no game switches of its sounds.")

    if not is_int(value) or not 0 <= value <= highest:
        raise UserError(f"Enter a whole number from 0 to {highest} for game switches.")

    return value


def _bank_values(archive: Archive, ids: Any) -> list[Any]:
    """Turn a patch's bank IDs into banks.

    A None entry in ids represents an empty slot. Empty trailing slots are
    removed. A format with one bank slot requires a bank in that slot.

    Raises:
        UserError: If the slot count is invalid or a bank doesn't exist.
    """
    model = archive.model
    slots = capabilities_of(model).banks_per_sequence
    if not isinstance(ids, list) or not 1 <= len(ids) <= slots or ids[0] is None and slots == 1:
        plays = "one bank" if slots == 1 else f"up to {slots} banks"
        raise UserError(f"A sequence sound of the {archive.platform.value} plays with {plays}.")

    banks = []
    for index in ids:
        bank = None
        if index is not None:
            bank = _item_at(model.banks, index, "bank")
        banks.append(bank)

    # Drop empty trailing slots like Nintendo's tools do.
    while len(banks) > 1 and banks[-1] is None:
        banks.pop()
    return banks


def _reserved_source(sound: SequenceSound, sequence: Sequence, label: str | None) -> dict[str, Any]:
    """Describe how the sound's reserved tracks are determined.

    The start label's alloc_track supplies the reserved tracks. Without that
    command, only track 0 is reserved. Wii, 3DS and Wii U archives store this
    reservation together with track 0. DS and Wii beta archives instead read
    the command when playback starts.

    The custom flag indicates that the stored tracks differ from the tracks
    implied by the start label.
    """
    model, item = sound.archive.model, sound.item
    command = sequence.labels.get(label)
    alloc = None
    if label is not None and isinstance(command, AllocTrack) and not command.conditional:
        alloc = command

    # DS archives store only the start offset. Reservations come from the code.
    stored = model.platform is not Platform.DS and stores(model, model_items.SequenceSound, "track_flags")
    made = FIRST_TRACK
    if alloc is not None:
        made |= alloc.tracks
    return {
        "label": label,
        "fromAlloctrack": alloc is not None,
        "stored": stored,
        "custom": stored and label is not None and item.track_flags != made,
    }


def _label_tracks(sound: SequenceSound, sequence: Sequence) -> dict[str, int]:
    """Map alloc_track entry labels to the track bits they reserve.

    Details uses this mapping to show the tracks reserved by another start
    label. Normally the reservation includes track 0. Wii beta sequences start
    on alloc_track and reserve only the tracks specified by that command.

    Compute the mapping directly because calling label_start() for every label
    is slow for sequence archives. Labels without alloc_track are omitted.
    """
    on_alloctrack = not stores(sound.archive.model, model_items.SequenceSound, "track_flags")
    reserved = {}
    for name, command in sequence.labels.items():
        if not isinstance(command, AllocTrack) or command.conditional:
            continue

        tracks = command.tracks
        if not on_alloctrack:
            tracks |= FIRST_TRACK
        reserved[name] = tracks
    return reserved


def _unreserved_tracks(sound: SequenceSound, stamp: str) -> list[int]:
    """List the tracks a sound's code can open without reserving them.

    Unreserved tracks do not play in the game. Code analysis is slow, so skip
    it when all tracks are reserved and cache other results by fingerprint.
    Return an empty list if the code cannot be analyzed.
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

        # game_interface() takes minutes for some sequences (see runs_from()).
        # Only call it when the code may open an unreserved track.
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


def _item_at(items: list[Any], index: Any, kind: str) -> Any:
    if not is_int(index) or not 0 <= index < len(items):
        raise UserError(f"The archive has no {kind} {index!r}.")

    return items[index]


def _file_version(file: Any) -> str | None:
    """Get a sequence file's header version, like "1.0". None if unreadable."""
    try:
        version = getattr(file.peek_contents(), "version", None)
    except (PysarCoreError, ValueError):
        return None

    return None if version is None else str(version)


def _same(old: Any, new: Any) -> bool:
    """Return whether the two setting values are equivalent.

    Model items are compared by identity, including those contained in lists.
    Scalar values must match in both type and value.
    """
    if isinstance(old, list) and isinstance(new, list):
        return len(old) == len(new) and all(_same(a, b) for a, b in zip(old, new, strict=True))

    if isinstance(old, bool | int | str | float) or old is None:
        return type(old) is type(new) and old == new

    return old is new
