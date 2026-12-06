from typing import Any

from pysar.ui.common import is_int, is_number

# Maximum number of sounds accepted in a copy or drag transfer.
SOUND_LIMIT = 65536

# Sounds forwarded with each drag move. The drag ghost shows fewer, and the
# full count goes along separately.
DRAG_SOUNDS = 8

NO_SOUNDS = "No sounds copied. Copy sounds first."
SOURCE_CLOSED = "Source archive closed. Reopen it and copy the sounds again."
TARGET_CLOSED = "Destination archive closed. Reopen it to paste."


def transfer_of(value: Any) -> dict[str, Any]:
    """Validate a complete SoundTransfer and return its source ID and sounds.

    Raises:
        ValueError: If the transfer is malformed or its count differs from
            the supplied sounds. A drag preview cannot stand in for the
            full selection.
    """
    if not isinstance(value, dict) or not isinstance(value.get("sourceId"), str):
        raise ValueError(f"expected a SoundTransfer with a string sourceId, got {_shape(value)}")

    sounds = value.get("sounds")
    if not isinstance(sounds, list) or len(sounds) > SOUND_LIMIT:
        raise ValueError(f"transfer sounds must be a list of at most {SOUND_LIMIT}, got {_shape(sounds)}")

    count = value.get("count", len(sounds))
    if not is_int(count) or count != len(sounds):
        raise ValueError(f"transfer count {count!r} doesn't match its {len(sounds)} sounds")

    checked = [_sound(each) for each in sounds]
    return {"sourceId": value["sourceId"], "sounds": checked}


def moving_of(value: Any) -> dict[str, Any]:
    """Validate a drag preview and return its source ID, sounds and count.

    The result holds the first DRAG_SOUNDS sounds and the page's count of
    all dragged sounds. Drag moves arrive many times a second and only update
    the preview. The remaining sounds are not checked until the drop arrives.
    """
    if not isinstance(value, dict) or not isinstance(value.get("sourceId"), str):
        raise ValueError(f"expected a SoundTransfer with a string sourceId, got {_shape(value)}")

    sounds = value.get("sounds")
    if not isinstance(sounds, list):
        raise ValueError(f"transfer sounds must be a list, got {_shape(sounds)}")

    count = value.get("count", len(sounds))
    if not (is_int(count) and len(sounds) <= count <= SOUND_LIMIT):
        raise ValueError(f"drag count must be {len(sounds)}-{SOUND_LIMIT}, got {count!r}")

    preview = [_sound(each) for each in sounds[:DRAG_SOUNDS]]
    return {"sourceId": value["sourceId"], "sounds": preview, "count": count}


def _sound(value: Any) -> dict[str, Any]:
    """Validate a TransferSound and return only the supported fields."""
    if not (
        isinstance(value, dict)
        and is_int(value.get("soundId"))
        and value["soundId"] >= 0
        and isinstance(value.get("name"), str)
        and isinstance(value.get("soundType"), str)
    ):
        raise ValueError(f"not a valid TransferSound: {value!r}")

    return {"soundId": value["soundId"], "name": value["name"], "soundType": value["soundType"]}


def point_of(value: Any) -> tuple[float, float]:
    """Check a SoundDragPoint and return it as (x, y) in page coordinates."""
    if isinstance(value, dict):
        x, y = value.get("x"), value.get("y")
        if is_number(x) and is_number(y):
            return float(x), float(y)

    raise ValueError(f"expected a SoundDragPoint with finite x and y, got {value!r}")


def sentence(words: str) -> str:
    """Capitalize a pysar_core message and end it with a full stop."""
    return f"{words[:1].upper()}{words[1:].rstrip('.')}."


def _shape(value: Any) -> str:
    # Avoid echoing transfers that may contain thousands of sounds.
    if isinstance(value, list):
        return f"a list of {len(value)}"

    return type(value).__name__
