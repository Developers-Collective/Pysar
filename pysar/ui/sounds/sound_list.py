from collections.abc import Iterable
from typing import Any

from pysar_core import Archive, Family, PysarCoreError
from pysar_core.handles import SequenceSound, Sound, StreamSound
from pysar_core.model.items import StreamFileType

from pysar.ui.common import is_int, sound_name, type_of
from pysar.ui.playback.empty_sounds import UNKNOWN, known, why_empty
from pysar.ui.playback.preview_selection import sequence_tracks
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.sounds.sound_finder import Finder
from pysar.ui.sounds.sound_search import Indexes, query_of
from pysar.ui.sounds.sound_states import EMPTY, ORDER, Shown, counts, known_all, shown, states_now

ALL_TYPES = 7

# Maximum sounds returned in one page. The UI asks for 128 at a time.
PAGE_LIMIT = 256


class SoundList:
    """Serve the page's sound list and search filters for every open archive.

    Args:
        states: Analyzes sounds whose playback state is not yet known.
        search: Per-archive search indexes.
    """

    def __init__(self, sessions: Sessions, states: Finder, search: Indexes) -> None:
        self._sessions = sessions
        self._states = states
        self._search = search

    def forget(self, session: Session) -> None:
        """Release a session's search index before unloading its archive."""
        self._search.forget(session)

    def sound_page(
        self, session_id: str, offset: int, limit: int, query: Any = "", types: int = ALL_TYPES
    ) -> dict[str, Any]:
        """Return one page of sounds matching query and types, in ID order.

        State filters match only sounds already known to have that state. Any
        sound whose states aren't exact yet is queued with Finder.

        Args:
            offset: Zero-based position in the filtered matches.
            limit: Maximum rows to return, from 1 through PAGE_LIMIT.
            query: A SoundQuery from the search field, or plain text matched
                against names and IDs.
            types: Bitmask of sound kinds (common.SOUND_TYPES) and state bits
                (sound_states.BITS) to include. For a SoundQuery, leave types
                at ALL_TYPES.

        Returns:
            A SoundPage dict: rows, total match count and archive-wide state
            counts.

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
            page = [(sound_id, sounds[sound_id]) for sound_id in found[offset : offset + limit]]
            sets = _sets_as_groups(archive)
            rows = [_row(sound_id, sound, players, sets) for sound_id, sound in page]

            urgent = []
            for row, (sound_id, sound) in zip(rows, page):
                each = shown(sound_id, sound)
                _with_states(row, sound_id, sound, each)
                if not each.exact:
                    urgent.append(sound_id)

            # "complete" includes cached states from before an edit so rows
            # stay visible until analysis finishes. "counting" is True during
            # the initial analysis when no saved states were available.
            summary = {
                "counts": counts(every.bits),
                "complete": not every.unseen,
                "counting": every.counting,
                "known": len(sounds) - every.unseen,
            }

        self._states.later(session, urgent, every.unknown, incomplete=bool(every.unseen), state=state)

        return {"offset": offset, "total": len(found), "rows": rows, "states": summary}

    def sound_row(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Return one sound's row and queue any unfinished analysis."""
        session = self._sessions.get(session_id)
        with session.lock:
            sound = session.sound(sound_id)
            players = {player: index for index, player in enumerate(session.archive.players)}
            sets = _sets_as_groups(session.archive)
            row = _row(sound_id, sound, players, sets)
            row["empty"] = why_empty(sound_id, sound)
            now = states_now(session, sound_id, sound)
            _with_states(row, sound_id, sound, now)

        if not now.exact:
            self._states.later(session, [sound_id])

        return row

    def sound_filters(self, session_id: str) -> dict[str, Any]:
        """Return the players, banks and groups with sound counts for search."""
        session = self._sessions.get(session_id)
        with session.lock:
            return self._search.of(session).filters()

    def work_out(self, session: Session, sound_ids: Iterable[int], state: object = None) -> None:
        """Queue sound analysis for views outside the sound list.

        Results and completion are reported through desktop.soundRowsChanged.

        Pass the request's history state as state to defer offscreen analysis
        after a change. None leaves the remembered state and delay unchanged.
        """
        self._states.later(session, [], sound_ids, incomplete=True, state=state)


def _sets_as_groups(archive: Archive) -> bool:
    """Return True when sound sets stand in for groups, as in JAudio."""
    return archive.family in (Family.JAUDIO1, Family.JAUDIO2)


def _plays_aac(sound: Sound[Any]) -> bool:
    return isinstance(sound, StreamSound) and getattr(sound.item, "file_type", None) is StreamFileType.AAC


def _row(sound_id: int, sound: Sound[Any], players: dict[Any, int], sets: bool = False) -> dict[str, Any]:
    """Build a SoundRow dict without computed states.

    Pass sets=True to list the first sound set as group_name instead of the
    first file-loading group. player_index is -1 without a player, as for DS
    streams.
    """
    groups = sound.sound_sets if sets else sound.groups
    tracks = None
    if isinstance(sound, SequenceSound):
        tracks = len(sequence_tracks(sound, None)) or None

    row: dict[str, Any] = {
        "sound_id": sound_id,
        "name": sound_name(sound_id, sound),
        "sound_type": type_of(sound)[0],
        "group_name": groups[0].name if groups else None,
        "player_index": players.get(sound.player, -1),
        "empty": None,
        "states": {},
        "tracks": tracks,
        "game_name": _game_name(sound),
    }
    if sound.archive.family is Family.ALTO:
        row["source_name"] = sound.name
    if _plays_aac(sound):
        row["stream_format"] = "AAC"
    if sound.archive.model.provenance.added(sound.item):
        row["added"] = True

    return row


def _game_name(sound: Sound[Any]) -> str | None:
    """Return the sound's game event names, or None if unavailable.

    Join multiple event names with a comma and space. Call with the session's
    lock held.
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
    """Fill row's state badges, empty reason and stream track count.

    Streams use analyzed facts for emptiness and track counts because those
    values may require reading their file. Preserve an existing empty reason
    in row. Call with the session's lock held.
    """
    states = shown.states()
    empty = row["empty"]
    if empty is None:
        reason = UNKNOWN
        if not isinstance(sound, StreamSound):
            reason = known(sound_id, sound)
        if reason is UNKNOWN:
            empty = states.get(EMPTY)
        else:
            empty = reason

    if empty:
        states[EMPTY] = empty
    else:
        states.pop(EMPTY, None)

    row["empty"] = empty
    if isinstance(sound, StreamSound):
        row["tracks"] = shown.tracks or None

    # Order states so the most important icon shows first.
    row["states"] = {state: states[state] for state in ORDER if state in states}
