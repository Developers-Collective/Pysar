"""Player edits for JAudio2 sounds, where the player is the sound's category.

Super Mario Galaxy's sound table gives each group of sound effects a player of its own and
one each to music and streams (pysar_core's model/jaudio2/tables.py). A sound's player is
where it sits in the table. Changing it moves the sound to the end of that category's group
(pysar_core's set_category()) and gives it the next id there. Safe mode keeps the game's
own sounds in place. Other families treat the player like any other setting.
"""

from typing import Any

from pysar_core import Family
from pysar_core.handles import Sound
from pysar_core.model.jaudio2.sounds import set_category


def edit_sound(sound: Sound[Any], values: dict[str, Any]) -> None:
    """Change a sound's settings by pysar_core's names.

    Pops "player" from values. For JAudio2 the player change goes through set_category().
    Call inside an edit with the session's lock held.
    """
    model = sound.archive.model
    player = values.pop("player", None) if model.family is Family.JAUDIO2 else None
    if values:
        sound.edit(**values)
    if player is not None:
        # The page and the views may pass a player handle or the model's player
        item = getattr(player, "item", player)
        if item is not sound.item.player:
            set_category(model, sound.item, item)
