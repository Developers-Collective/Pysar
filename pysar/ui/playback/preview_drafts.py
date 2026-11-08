"""Play the sequence editor's unapplied MML drafts.

Each Play in the editor turns its MML into a Draft via draft_of(). Previews keeps the
draft under a token and the page plays it like any other sound
(Previews.prepare_sequence_preview()). A draft plays with the banks of a sound from the
same file that starts at its label (audition_sound()).
"""

import logging
from dataclasses import dataclass, replace
from collections.abc import Callable
from typing import Any

from pysar_core import PysarCoreError, SequenceSound, Variation
from pysar_core.errors import MmlError

from pysar.ui.sequences.sequences import draft_variation, fingerprint
from pysar.ui.archives.sessions import Session, SessionError, Sessions

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True, eq=False)
class Draft:
    """Unapplied editor MML that plays in place of a sound's sequence (Variation.sequence)."""

    session_id: str
    # The sound whose banks and settings play it (audition_sound()).
    sound_id: int
    sequence: Any
    start: str


def draft_of(sessions: Sessions, session_id: str, sound_id: int, request: Any) -> "Draft | dict[str, Any]":
    """Build the Draft the sequence editor asks to play.

    Args:
        request: The page's request: MML source, the label to play from and the
            sequence fingerprint the editor opened.

    Returns:
        The Draft, or a PreviewError dict with UI text explaining why it can't play.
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
            # Same check as applying: the editor's text no longer matches the sequence.
            if fingerprint(sound) != request.get("fingerprint"):
                return {"error": "The sequence changed. Reopen it to play the draft."}
            try:
                # A JaiSeq draft plays the way the sound plays it (sequences/jaiseq_editing.py).
                way = draft_variation(session.archive, request["source"], label, sound)
            except MmlError as error:
                return {"error": _mistakes_message(error.mistakes)}
            played = audition_sound(session, sound_id, way.start)
    except (PysarCoreError, SessionError, ValueError) as error:
        return {"error": f"The draft can't play. {error}"}
    return Draft(session_id, played, way.sequence, way.start)


def audition_sound(session: Session, sound_id: int, label: str) -> int:
    """Return the sound whose banks should play a draft from label.

    That's a sound of the same file starting at label. A file of sound effects gives each
    sound its own banks. Falls back to sound_id when no sound starts there, like for
    a called label. Hold the session's lock.
    """
    sound = session.sound(sound_id)
    if start_of(sound) == label:
        return sound_id
    # Nintendo's tools name a sound after its start label. Asking every sound of a big
    # file for its start is slow. Only sounds with that name get asked.
    file = sound.item.file
    starting = [(index, other) for index, other in enumerate(session.archive.sounds)
                if isinstance(other, SequenceSound) and other.name == label and other.item.file is file
                and start_of(other) == label]
    # Prefer one with the same banks, then the lowest index.
    starting.sort(key=lambda found: (list(found[1].item.banks) != list(sound.item.banks), found[0]))
    return starting[0][0] if starting else sound_id


def start_of(sound: SequenceSound) -> str | None:
    """Return a sequence sound's start label, None where there's none (DS sequence files).

    Hold the session's lock.
    """
    try:
        return sound.start
    except PysarCoreError:
        return None


def _mistakes_message(mistakes: list[tuple[int, str]]) -> str:
    """Format MML mistakes as UI text."""
    line, message = mistakes[0]
    more = len(mistakes) - 1
    others = f" (and {more} more {'mistake' if more == 1 else 'mistakes'})" if more else ""
    return f"The draft can't play. Line {line}: {message}{others}."


def draft_searcher(draft: Draft) -> Callable[[Any], list[Variation]]:
    """Return a variations search for a draft, like timing_jobs.searcher() for a sound.

    pysar_core only searches a sound's own sequence. This subclasses its private _VariationSearch to
    play the draft instead. The variations found only set variables and draws, and
    preview_selection.way() combines them with the draft again. _VariationSearch isn't public API.
    If it changes, a draft just has no variations.
    """
    def search(sound: Any) -> list[Variation]:
        try:
            from pysar_core.playback import variations
            searching = variations._VariationSearch

            class Search(searching):  # type: ignore[misc, valid-type]
                def _waves_of(self, variation: Variation) -> Any:
                    return super()._waves_of(replace(variation, start=draft.start, sequence=draft.sequence))

            found = Search(sound.archive.model, sound.item)
            found.run()
            ways = list(found.found.values())
            # As in pysar_core's sequence_variations(): a single result is the sound's own way.
            if len(ways) == 1 and found.own_waves:
                return []
            return [variation for variation in ways if variation.variables or variation.choices]
        except PysarCoreError:
            return []
        except (AttributeError, TypeError):
            logger.warning("pysar_core's variations search changed, drafts have no variations", exc_info=True)
            return []
    return search
