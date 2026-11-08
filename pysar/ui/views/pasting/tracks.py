"""Track lists for sequences that a paste turns into streams.

The paste sheet lets the user lay out the new stream's tracks from the sequence's tracks.
TrackCache answers desktop.getSequenceTracks with a labelled list of them and the loop. It
caches per archive revision because pysar_core has to play the sequence through to find them.
"""

import re
import threading
from collections import OrderedDict
from typing import Any

from pysar_core import PysarCoreError
from pysar_core.handles import SequenceSound

from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.common import UserError, is_int, sound_name
from pysar.ui.views.pasting.planning import Planned
from pysar.ui.views.pasting.protocol import SOURCE_CLOSED, sentence

# Cached (sequence, revision) entries. A sheet asks for the few sequences it ports as
# streams, and again when the user goes back.
TRACKS_KEPT = 32
# Instruments or programs a label names before "+N"
LABEL_NAMES = 3
# pysar_core's name for an instrument. Bank files don't name instruments.
INSTRUMENT = re.compile(r"(?P<bank>.+) program (?P<program>\d+)")


# By default a sequence renders into a single stereo stream track. With
# PasteSoundChoice.streamTracks the sheet can instead give each stream track its own set of
# sequence tracks and leave some out. A game can then fade a stream track (drums, say) in and
# out on its own. The platform caps the stream's tracks (PastePlan.streamLimits).
# choices._laid_out() checks the layout before anything changes.
#
# The source can change while the sheet is open (an undo, another window). The plan and the
# tracks carry the revision they were made at (PastePlan.sourceRevision,
# SequenceTracks.revision). A layout naming a track the sequence no longer plays is reported
# as a change so the sheet plans again.

class TrackCache:
    """Caches SequenceTracks per archive revision, up to TRACKS_KEPT entries.

    The cache's lock only guards the cache. Nothing else is locked while it's held.
    """

    def __init__(self, sessions: Sessions) -> None:
        self._sessions = sessions
        self._lock = threading.Lock()
        # (session id, sound id, revision) -> SequenceTracks, most recent last
        self._tracks: OrderedDict[tuple[str, int, int], dict[str, Any]] = OrderedDict()

    def sequence_tracks(self, session_id: Any, sound_id: Any) -> dict[str, Any]:
        """Return the SequenceTracks of a sequence sound with the archive's editRevision.

        Computed once per revision. pysar_core plays the sequence through to find them. That
        takes a moment for a long song.

        Returns:
            SequenceTracks, or {"error": ...} if they can't be found.
        """
        if not isinstance(session_id, str):
            raise ValueError(f"session_id must be a str, got {session_id!r}")
        if not is_int(sound_id):
            raise ValueError(f"sound_id must be an int, got {sound_id!r}")
        try:
            session = self._sessions.get(session_id)
        except SessionError:
            return {"error": SOURCE_CLOSED}
        with session.lock:
            if session.closed:
                return {"error": SOURCE_CLOSED}
            try:
                found = self._tracks_of(session, sound_id)
            except (PysarCoreError, SessionError, ValueError) as error:
                return {"error": sentence(str(error).strip() or type(error).__name__)}
            revision = session.archive.history.revision
        return {"tracks": [dict(each) for each in found["tracks"]],
                "loop": None if found["loop"] is None else dict(found["loop"]), "duration": found["duration"],
                "revision": revision}

    def played(self, source: Session, planned: Planned) -> set[int] | None:
        """Return the track numbers a planned sequence plays. Call with the source's lock held.

        Returns None when they can't be found. pysar_core then refuses the sound with its own
        message.
        """
        try:
            return {each["track"] for each in self._tracks_of(source, planned.sound_id)["tracks"]}
        except (PysarCoreError, SessionError, ValueError):
            return None

    def close_session(self, session_id: str) -> None:
        """Drop a closed archive's cached tracks."""
        with self._lock:
            for key in [key for key in self._tracks if key[0] == session_id]:
                del self._tracks[key]

    def _tracks_of(self, session: Session, sound_id: int) -> dict[str, Any]:
        """Return SequenceTracks for the archive's current revision. Call with its lock held.

        Keyed by revision: every edit, undo and redo changes it, and undo/redo return to a
        revision with its earlier state. Failures raise and aren't cached.
        """
        key = (session.id, sound_id, session.archive.history.revision)
        with self._lock:
            kept = self._tracks.get(key)
            if kept is not None:
                self._tracks.move_to_end(key)
                return kept
        sound = session.sound(sound_id)
        if not isinstance(sound, SequenceSound):
            raise UserError(f"{sound_name(sound_id, sound)} isn't a sequence sound.")
        found = _tracks_page(sound.sequence_tracks())
        with self._lock:
            # Sessions.close() sets closed before close_session() runs. Don't cache for a closed tab.
            if not session.closed:
                self._tracks[key] = found
                while len(self._tracks) > TRACKS_KEPT:
                    self._tracks.popitem(last=False)
        return found


def _tracks_page(found: Any) -> dict[str, Any]:
    """Turn Sound.sequence_tracks() into SequenceTracks. Loop and duration are in seconds."""
    loop = found.loop
    # Most sequences use one bank. Then labels list programs only. The bank name on every
    # line would be noise.
    banks = {_bank_of(name) for each in found.tracks for name in _instruments(each)}
    one_bank = len(banks) <= 1 and None not in banks
    return {"tracks": [{"track": each.track, "label": _track_label(each, one_bank), "notes": each.notes,
                        "drums": bool(each.drums)} for each in found.tracks],
            "loop": None if loop is None else {"start": float(loop[0]), "end": float(loop[1])},
            "duration": float(found.duration)}


def _track_label(track: Any, one_bank: bool) -> str:
    """Build SequenceTrack.label from the track number and what it plays.

    The number matches the MML's track and the player's. Examples: "Track 3 · Programs 40,
    41", "Track 1 · BANK_A program 3, BANK_B programs 5, 7" (several banks), "Track 2 ·
    Strings, Piano" (named instruments), "Track 0 · No notes".
    """
    number = f"Track {track.track}"
    names = list(dict.fromkeys(_instruments(track)))
    if names and not one_bank:
        return f"{number} · {_instrument_list(names)}"
    programs = list(dict.fromkeys(track.programs or ()))
    if programs:
        word = "Program" if len(programs) == 1 else "Programs"
        return f"{number} · {word} {_first_few([str(each) for each in programs])}"
    notes = track.notes
    if not notes:
        return f"{number} · No notes"
    return f"{number} · {notes:,} {'note' if notes == 1 else 'notes'}"


def _instruments(track: Any) -> list[str]:
    """Return TrackInfo.instruments without empty names (from unnamed banks)."""
    return [name for name in getattr(track, "instruments", None) or () if name]


def _bank_of(name: str) -> str | None:
    """Return the bank part of a pysar_core instrument name, None for other names."""
    found = INSTRUMENT.fullmatch(name)
    return found["bank"] if found else None


def _instrument_list(names: list[str]) -> str:
    """List instruments with programs grouped by bank: "BANK_A program 3, BANK_B programs 5, 7"."""
    words: list[str] = []
    programs: dict[str, list[str]] = {}
    for name in names:
        found = INSTRUMENT.fullmatch(name)
        if found is None:
            words.append(name)
        elif found["bank"] in programs:
            programs[found["bank"]].append(found["program"])
        else:
            programs[found["bank"]] = [found["program"]]
            words.append(found["bank"])
    told = [f"{word} {'program' if len(programs[word]) == 1 else 'programs'} {_first_few(programs[word])}"
            if word in programs else word for word in words]
    return _first_few(told)


def _first_few(words: list[str]) -> str:
    """Join the first LABEL_NAMES words and count the rest: "A, B, C +2"."""
    shown = ", ".join(words[:LABEL_NAMES])
    more = len(words) - LABEL_NAMES
    return f"{shown} +{more}" if more > 0 else shown
