import logging
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Any

from pysar_core import PysarCoreError, SequenceSound, Variation
from pysar_core.errors import MmlError

from pysar.ui.sequences.sequences import draft_variation, fingerprint
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.wording.errors import failed, mml_mistake

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True, eq=False)
class Draft:
    """A compiled editor draft used in place of a sound's stored sequence.

    The sequence starts at the selected label and uses the identified sound's
    banks and playback settings. Previewing a draft does not edit the archive.
    """

    session_id: str
    sound_id: int
    sequence: Any
    start: str


def draft_of(sessions: Sessions, session_id: str, sound_id: int, request: Any) -> "Draft | dict[str, Any]":
    """Build the Draft the sequence editor asks to play.

    Args:
        request: The page's request: MML source, the label to play from and the
            sequence fingerprint the editor opened.

    Returns:
        The Draft, or a PreviewError dict explaining a playback failure.
    """
    if not isinstance(request, dict) or not isinstance(request.get("source"), str):
        return {"error": "That isn't a draft of a sequence."}

    label = request.get("focusLabel") or request.get("entryLabel")
    if not isinstance(label, str) or not label:
        return {"error": "Choose a label to play the draft from."}

    try:
        session = sessions.get(session_id)
        with session.lock:
            sound = session.sound(sound_id)
            if not isinstance(sound, SequenceSound):
                return {"error": f"{sound.name} isn't a sequence."}

            # Preview and Apply both reject drafts based on an older sequence.
            if fingerprint(sound) != request.get("fingerprint"):
                return {"error": "The sequence changed. Reopen it to play the draft."}

            try:
                # A JaiSeq draft plays the way the sound plays it.
                way = draft_variation(session.archive, request["source"], label, sound)
            except MmlError as error:
                return {"error": f"The draft can't play. {mml_mistake(error.mistakes)}"}

            played = audition_sound(session, sound_id, way.start)
    except (PysarCoreError, SessionError, ValueError) as error:
        return failed(error, "The draft can't play")

    return Draft(session_id, played, way.sequence, way.start)


def audition_sound(session: Session, sound_id: int, label: str) -> int:
    """Return the sound ID supplying instruments for a draft's start label.

    Search the same sequence file for a sound named after the label and
    starting there. Prefer a sound with the original sound's banks. If no
    matching sound exists, return sound_id. Call with the session's lock held.
    """
    sound = session.sound(sound_id)
    if start_of(sound) == label:
        return sound_id

    # Nintendo's tools name a sound after its start label. Asking every sound of
    # a big file for its start is slow. Only sounds with that name get asked.
    file = sound.item.file
    starting = []
    for index, other in enumerate(session.archive.sounds):
        if not isinstance(other, SequenceSound) or other.name != label or other.item.file is not file:
            continue

        if start_of(other) == label:
            starting.append((index, other))
    if not starting:
        return sound_id

    # Prefer one with the same banks, then the lowest index.
    banks = list(sound.item.banks)
    starting.sort(key=lambda found: (list(found[1].item.banks) != banks, found[0]))
    return starting[0][0]


def start_of(sound: SequenceSound) -> str | None:
    """Return a sequence sound's start label.

    Return None when no start label is available, as with DS sequence files.
    Call with the session's lock held.
    """
    try:
        return sound.start
    except PysarCoreError:
        return None


def draft_searcher(draft: Draft) -> Callable[[Any], list[Variation]]:
    """Return a function that finds playback variations for a draft.

    The function takes a sound for its archive context. Results contain only
    variable values and random choices, so callers must combine them with the
    draft before playback. An unavailable search returns an empty list.
    """
    sequence, start = draft.sequence, draft.start

    def search(sound: Any) -> list[Variation]:
        try:
            from pysar_core.playback import variations

            # The core search normally uses the sound's stored sequence.
            # Override its private hook to substitute the draft. If that API
            # changes, the exception handler disables draft variations.
            searching = variations._VariationSearch

            class Search(searching):  # type: ignore[misc, valid-type]
                def _waves_of(self, variation: Variation) -> Any:
                    drafted = replace(variation, start=start, sequence=sequence)
                    return super()._waves_of(drafted)

            found = Search(sound.archive.model, sound.item)
            found.run()
            ways = list(found.found.values())

            # A single result matching default playback adds no variation.
            if len(ways) == 1 and found.own_waves:
                return []

            return [variation for variation in ways if variation.variables or variation.choices]
        except PysarCoreError:
            return []
        except (AttributeError, TypeError):
            logger.warning("pysar_core's variations search changed, drafts have no variations", exc_info=True)
            return []

    return search
