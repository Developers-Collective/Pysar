import re
from typing import Any

from pysar_core import PysarCoreError
from pysar_core.handles import SequenceSound

from pysar.ui.common import SessionCache, UserError, is_int, sound_name
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.views.pasting.planning import Planned
from pysar.ui.views.pasting.protocol import SOURCE_CLOSED
from pysar.ui.wording.errors import failed

# Cached (sequence, revision) entries. A sheet asks for the few sequences it
# ports as streams, and again when the user goes back.
TRACKS_KEPT = 32

# Show at most three instrument names before a "+N" suffix.
LABEL_NAMES = 3

# pysar_core's name for an instrument. Bank files don't name instruments.
INSTRUMENT = re.compile(r"(?P<bank>.+) program (?P<program>\d+)")


class TrackCache:
    """Cache sequence track summaries by archive revision for paste planning.

    Sequences normally render into one stereo stream track. The paste sheet
    can instead assign sequence tracks to separate stream tracks so a game
    can fade parts such as drums independently.

    Both the plan and track list carry the source revision. If an edit removes
    a selected track, the sheet must request a new plan before conversion.
    Keep up to TRACKS_KEPT summaries across sessions and revisions.
    """

    def __init__(self, sessions: Sessions) -> None:
        self._sessions = sessions

        # SequenceTracks by (session ID, sound ID, revision). The revision is
        # part of the key so an undo finds the tracks of the earlier state.
        self._tracks: SessionCache[tuple[str, int, int], dict[str, Any]] = SessionCache(TRACKS_KEPT)

    def sequence_tracks(self, session_id: Any, sound_id: Any) -> dict[str, Any]:
        """Return a sequence's tracks and timing with its archive revision.

        Read cached results for the current revision when available. Finding
        uncached tracks simulates the sequence through to its end and can be
        slow for a long song. Duration and loop positions are in seconds.
        Duration ends at the loop end or the sequence end.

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
                return failed(error)

            revision = session.archive.history.revision
        tracks = [dict(each) for each in found["tracks"]]
        loop = None
        if found["loop"] is not None:
            loop = dict(found["loop"])

        return {
            "tracks": tracks,
            "loop": loop,
            "duration": found["duration"],
            "revision": revision,
        }

    def played(self, source: Session, planned: Planned) -> set[int] | None:
        """Return the track numbers a planned sequence plays.

        The caller must hold the source session's lock. Return None when the
        tracks cannot be determined so validation can defer to the converter.
        """
        try:
            found = self._tracks_of(source, planned.sound_id)
            return {each["track"] for each in found["tracks"]}
        except (PysarCoreError, SessionError, ValueError):
            return None

    def close_session(self, session_id: str) -> None:
        """Drop a closed archive's cached tracks."""
        self._tracks.drop_session(session_id)

    def _tracks_of(self, session: Session, sound_id: int) -> dict[str, Any]:
        """Return tracks, loop and duration for the archive's current revision.

        Call with the session's lock held. Failures raise and are not cached.
        """
        key = (session.id, sound_id, session.archive.history.revision)
        kept = self._tracks.get(key)
        if kept is not None:
            return kept

        sound = session.sound(sound_id)
        if not isinstance(sound, SequenceSound):
            raise UserError(f"{sound_name(sound_id, sound)} isn't a sequence sound.")

        tracks = sound.sequence_tracks()
        found = _tracks_page(tracks)

        # Sessions.close() sets closed before close_session() runs. Don't
        # cache for a closed tab.
        if not session.closed:
            self._tracks.put(key, found)

        return found


def _tracks_page(found: Any) -> dict[str, Any]:
    """Serialize tracks with instrument labels and timing in seconds."""
    # Most sequences use one bank. Then labels list programs only. The bank name
    # on every line would be noise.
    banks = set()
    for each in found.tracks:
        for name in _instruments(each):
            banks.add(_bank_of(name))
    one_bank = len(banks) <= 1 and None not in banks
    tracks = []
    for each in found.tracks:
        label = _track_label(each, one_bank)
        row = {"track": each.track, "label": label, "notes": each.notes, "drums": bool(each.drums)}
        tracks.append(row)
    loop = None
    if found.loop is not None:
        loop = {"start": float(found.loop[0]), "end": float(found.loop[1])}

    return {"tracks": tracks, "loop": loop, "duration": float(found.duration)}


def _track_label(track: Any, one_bank: bool) -> str:
    """Build SequenceTrack.label from the track number and what it plays.

    The number matches the MML's track and the player's. Pass one_bank when
    every instrument belongs to the same bank to omit repeated bank names.
    Some labels:

    - "Track 3: Programs 40, 41"
    - "Track 1: BANK_A program 3, BANK_B programs 5, 7" (several banks)
    - "Track 2: Strings, Piano" (named instruments)
    - "Track 0: No notes"
    """
    number = f"Track {track.track}"
    names = list(dict.fromkeys(_instruments(track)))
    if names and not one_bank:
        return f"{number}: {_instrument_list(names)}"

    programs = list(dict.fromkeys(track.programs or ()))
    if programs:
        word = "Program" if len(programs) == 1 else "Programs"
        listed = _first_few([str(each) for each in programs])
        return f"{number}: {word} {listed}"

    notes = track.notes
    if not notes:
        return f"{number}: No notes"

    word = "note" if notes == 1 else "notes"
    return f"{number}: {notes:,} {word}"


def _instruments(track: Any) -> list[str]:
    """Return TrackInfo.instruments without empty names (from unnamed banks)."""
    return [name for name in getattr(track, "instruments", None) or () if name]


def _bank_of(name: str) -> str | None:
    """Extract "BANK_A" from an instrument name such as "BANK_A program 3".

    The result is None for other names.
    """
    found = INSTRUMENT.fullmatch(name)
    return found["bank"] if found else None


def _instrument_list(names: list[str]) -> str:
    """List instruments with their programs grouped by bank.

    A list looks like "BANK_A program 3, BANK_B programs 5, 7".
    """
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
    told = []
    for word in words:
        if word in programs:
            values = programs[word]
            noun = "program" if len(values) == 1 else "programs"
            listed = _first_few(values)
            word = f"{word} {noun} {listed}"
        told.append(word)

    return _first_few(told)


def _first_few(words: list[str]) -> str:
    """Join the first LABEL_NAMES words and count the rest: "A, B, C +2"."""
    shown = ", ".join(words[:LABEL_NAMES])
    more = len(words) - LABEL_NAMES
    if more > 0:
        return f"{shown} +{more}"

    return shown
