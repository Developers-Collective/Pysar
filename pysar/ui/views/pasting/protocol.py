"""Checks for what the page sends about sounds to paste, and the shared UI messages.

The page names sounds in a SoundTransfer by id and name, and a drag also sends its pointer
position. transfer_of(), moving_of() and point_of() validate those before planning or pasting
looks at them. The page's kind names (KINDS) and refusal() for paste sheet messages live here
too.
"""

import math
from typing import Any

from pysar_core.errors import ProtectedError
from pysar_core.model import items as model_items

from pysar.ui.common import is_int

# More than any archive has
SOUND_LIMIT = 65536
# Sounds forwarded with each drag move. More than the drag ghost shows (SoundStack.tsx). The
# full count goes along separately.
DRAG_SOUNDS = 8
# Page kind names (PasteSoundPlan.kinds) to pysar_core model classes (Archive.paste())
KINDS = {"SEQ": model_items.SequenceSound, "WAVE": model_items.WaveSound, "STRM": model_items.StreamSound}
KIND_NAMES = {kind: name for name, kind in KINDS.items()}
NO_SOUNDS = "No sounds copied. Copy sounds first."
SAFE_MODE = "Turn off safe mode to allow this paste."
SOURCE_CLOSED = "Source archive closed. Reopen it and copy the sounds again."
TARGET_CLOSED = "Destination archive closed. Reopen it to paste."


def transfer_of(value: Any) -> dict[str, Any]:
    """Check a complete SoundTransfer, as Copy sends it and a drop delivers it.

    Raises:
        ValueError: If it's malformed, or its count differs from the sounds sent. A drag
            move's first few sounds must not paste as if they were all.
    """
    if not isinstance(value, dict) or not isinstance(value.get("sourceId"), str):
        raise ValueError(f"expected a SoundTransfer with a string sourceId, got {_shape(value)}")
    sounds = value.get("sounds")
    if not isinstance(sounds, list) or len(sounds) > SOUND_LIMIT:
        raise ValueError(f"transfer sounds must be a list of at most {SOUND_LIMIT}, got {_shape(sounds)}")
    count = value.get("count", len(sounds))
    if not is_int(count) or count != len(sounds):
        raise ValueError(f"transfer count {count!r} doesn't match its {len(sounds)} sounds")
    return {"sourceId": value["sourceId"], "sounds": [_sound(each) for each in sounds]}


def moving_of(value: Any) -> dict[str, Any]:
    """Check the SoundTransfer of a drag move, keeping only the first DRAG_SOUNDS sounds.

    Moves arrive many times a second and are only shown, never pasted. The rest isn't
    checked. The result keeps the page's count of all the dragged sounds.
    """
    if not isinstance(value, dict) or not isinstance(value.get("sourceId"), str):
        raise ValueError(f"expected a SoundTransfer with a string sourceId, got {_shape(value)}")
    sounds = value.get("sounds")
    if not isinstance(sounds, list):
        raise ValueError(f"transfer sounds must be a list, got {_shape(sounds)}")
    count = value.get("count", len(sounds))
    if not (is_int(count) and len(sounds) <= count <= SOUND_LIMIT):
        raise ValueError(f"drag count must be {len(sounds)}-{SOUND_LIMIT}, got {count!r}")
    return {"sourceId": value["sourceId"], "sounds": [_sound(each) for each in sounds[:DRAG_SOUNDS]], "count": count}


def _sound(value: Any) -> dict[str, Any]:
    """Check a TransferSound."""
    if not (isinstance(value, dict) and is_int(value.get("soundId")) and value["soundId"] >= 0
            and isinstance(value.get("name"), str) and isinstance(value.get("soundType"), str)):
        raise ValueError(f"not a valid TransferSound: {value!r}")
    return {"soundId": value["soundId"], "name": value["name"], "soundType": value["soundType"]}


def point_of(value: Any) -> tuple[float, float]:
    """Check a SoundDragPoint and return it as (x, y) in page coordinates."""
    if isinstance(value, dict):
        x, y = value.get("x"), value.get("y")
        if _is_number(x) and _is_number(y) and math.isfinite(x) and math.isfinite(y):
            return float(x), float(y)
    raise ValueError(f"expected a SoundDragPoint with finite x and y, got {value!r}")


def refusal(error: BaseException) -> str:
    """Turn the error a sound failed with into the sentence the paste sheet shows.

    Safe mode refusals get a hint on how to paste anyway.
    """
    message = sentence(str(error).strip() or type(error).__name__)
    return f"{message} {SAFE_MODE}" if isinstance(error, ProtectedError) else message


def sentence(words: str) -> str:
    """Capitalize a pysar_core message and end it with a full stop."""
    return f"{words[:1].upper()}{words[1:].rstrip('.')}."


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _shape(value: Any) -> str:
    # Transfers can name thousands of sounds. Describe them instead of echoing them.
    return f"a list of {len(value)}" if isinstance(value, list) else type(value).__name__
