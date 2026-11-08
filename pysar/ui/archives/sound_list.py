"""The sound list's rows, a page at a time.

SoundList answers the page's sound list: which sounds a search finds and the row for each.
A row carries the states behind the icons after a sound's name and its track count. States
and stream track counts that aren't known yet are worked out by the Finder (sound_finder.py).
It tells the page when they arrive.
"""

from collections.abc import Iterable
from typing import Any

from pysar_core import Archive, Family, PysarCoreError
from pysar_core.handles import SequenceSound, Sound, StreamSound

from pysar.ui.archives.sessions import Session, Sessions
from pysar.ui.archives.sound_search import Indexes, query_of
from pysar.ui.archives.sound_finder import Finder
from pysar.ui.archives.sound_states import EMPTY, ORDER, Shown, counts, known_all, shown, states_now
from pysar.ui.common import is_int, sound_name, type_of
from pysar.ui.playback.empty_sounds import UNKNOWN, known, why_empty
from pysar.ui.playback.preview_selection import sequence_tracks

ALL_TYPES = 7
# The most sounds per page. The page asks for 128.
PAGE_LIMIT = 256


class SoundList:
    """Serves the page's sound list for every open archive.

    Args:
        states: Works out sound states the rows don't know yet.
        search: The per-archive search indexes.
    """

    def __init__(self, sessions: Sessions, states: Finder, search: Indexes) -> None:
        self._sessions = sessions
        self._states = states
        self._search = search

    def sound_page(self, session_id: str, offset: int, limit: int, query: Any = "",
                   types: int = ALL_TYPES) -> dict[str, Any]:
        """Get a page of the sounds a search finds, in id order.

        A state filter only finds sounds known to have that state so far. Sounds whose
        states aren't exact yet are queued with the Finder.

        Args:
            query: A SoundQuery from the search field, or plain text matched against
                names and numbers (see sound_search.query_of()).
            types: Bits of the sound kinds (common.SOUND_TYPES) and states
                (sound_states.BITS) to keep.

        Returns:
            A SoundPage (web/shared/archives.ts): the rows, the total found, and per-state
            counts over the whole archive.

        Raises:
            ValueError: If offset or limit is out of range.
        """
        if not is_int(offset) or offset < 0:
            raise ValueError(f"offset must be a non-negative int, got {offset!r}")
        if not is_int(limit) or not 1 <= limit <= PAGE_LIMIT:
            raise ValueError(f"limit must be 1-{PAGE_LIMIT}, got {limit!r}")
        search = query_of(query, types)
        session = self._sessions.get(session_id)
        with session.lock:
            archive = session.archive
            sounds = archive.sounds
            every = known_all(archive, len(sounds))
            state = archive.history.state
            found = self._search.of(session).find(search, every.bits)
            players = {player: index for index, player in enumerate(archive.players)}
            page = [(sound_id, sounds[sound_id]) for sound_id in found[offset:offset + limit]]
            sets = _sets_as_groups(archive)
            rows = [_row(sound_id, sound, players, sets) for sound_id, sound in page]
            urgent = []
            for row, (sound_id, sound) in zip(rows, page):
                each = shown(sound_id, sound)
                _with_states(row, sound_id, sound, each)
                if not each.exact:
                    urgent.append(sound_id)
            # "complete" also counts sounds only known from before an edit. The page shows
            # those until they're worked out again. "counting" is set during the first pass
            # after opening, unless state_cache.py had the results. The page then waits for
            # all counts and shows progress from "known".
            summary = {"counts": counts(every.bits), "complete": not every.unseen, "counting": every.counting,
                       "known": len(sounds) - every.unseen}
        # This page's sounds first, then the rest of the archive. It can take a while,
        # e.g. the first time a DS game's sequence archives are read.
        self._states.later(session, urgent, every.unknown, incomplete=bool(every.unseen), state=state)
        return {"offset": offset, "total": len(found), "rows": rows, "states": summary}

    def sound_row(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Get one sound's current SoundRow, for views that refresh a row after an edit."""
        session = self._sessions.get(session_id)
        with session.lock:
            sound = session.sound(sound_id)
            players = {player: index for index, player in enumerate(session.archive.players)}
            row = _row(sound_id, sound, players, _sets_as_groups(session.archive))
            row["empty"] = why_empty(sound_id, sound)
            now = states_now(session, sound_id, sound)
            _with_states(row, sound_id, sound, now)
        if not now.exact:
            self._states.later(session, [sound_id])
        return row

    def sound_filters(self, session_id: str) -> dict[str, Any]:
        """Get the search field's chip suggestions.

        Returns:
            A SoundFilters (web/shared/archives.ts): the players, banks and groups that
            have sounds, each with its sound count.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            return self._search.of(session).filters()

    def work_out(self, session: Session, sound_ids: Iterable[int], state: object = None) -> None:
        """Queue sounds with the Finder for views other than the sound list, like Problems.

        The page hears desktop.soundRowsChanged as results come in and once more when done.
        """
        self._states.later(session, [], sound_ids, incomplete=True, state=state)


def _sets_as_groups(archive: Archive) -> bool:
    """Whether a sound's listed group is its sound set.

    True for JAudio archives. Their sound table groups the sounds, and they have no groups
    that load files.
    """
    return archive.family in (Family.JAUDIO1, Family.JAUDIO2)


def _row(sound_id: int, sound: Sound[Any], players: dict[Any, int], sets: bool = False) -> dict[str, Any]:
    """Build a SoundRow (web/shared/archives.ts) without states.

    With sets, the group is the first sound set holding the sound (see _sets_as_groups()).
    """
    groups = sound.sound_sets if sets else sound.groups
    return {
        "sound_id": sound_id,
        "name": sound_name(sound_id, sound),
        **({"source_name": sound.name} if sound.archive.family is Family.ALTO else {}),
        "sound_type": type_of(sound)[0],
        # The first group that stores the sound's file
        "group_name": groups[0].name if groups else None,
        # -1 for none. pysar_core doesn't keep players for DS streams.
        "player_index": players.get(sound.player, -1),
        # Why it plays nothing (empty_sounds.py). None if it plays or that isn't known.
        "empty": None,
        # States for its icons (sound_states.py)
        "states": {},
        # How many tracks it plays. A stream's comes with its states.
        "tracks": (len(sequence_tracks(sound, None)) or None) if isinstance(sound, SequenceSound) else None,
        # The name the game's events use, like BGM 0 in Luigi's Mansion
        "game_name": _game_name(sound),
    }


def _game_name(sound: Sound[Any]) -> str | None:
    """Get the names the game's events use for a sound (pysar_core's game_audio/jaudio/info.py).

    None if there are none or pysar_core lacks game_side. Call with the session's lock held.
    """
    try:
        from pysar_core.game_audio.jaudio.info import game_names
    except ImportError:
        return None
    try:
        names = game_names(sound.archive.model, sound.item)
    except PysarCoreError:
        return None
    return ", ".join(names) or None


def _with_states(row: dict[str, Any], sound_id: int, sound: Sound[Any], shown: Shown) -> None:
    """Fill a row's states and empty reason.

    Uses the current archive's results where known, else the ones from before the last
    edit. Call with the session's lock held. Only a stream's file says whether it's empty
    and how many tracks it has. empty_sounds.py doesn't read files, so streams take the
    Finder's answer.
    """
    states = shown.states()
    empty = row["empty"]
    if empty is None:
        reason = UNKNOWN if isinstance(sound, StreamSound) else known(sound_id, sound)
        empty = states.get(EMPTY) if reason is UNKNOWN else reason
    if empty:
        states[EMPTY] = empty
    else:
        states.pop(EMPTY, None)
    row["empty"] = empty
    if isinstance(sound, StreamSound):
        row["tracks"] = shown.tracks or None
    # In the page's display order, the most important first

    row["states"] = {state: states[state] for state in ORDER if state in states}
