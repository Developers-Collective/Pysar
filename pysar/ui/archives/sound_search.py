"""The sound list's search, run on the host for SoundList.sound_page().

The page sends a SoundQuery (web/shared/archives.ts, built by web/src/sounds/soundSearch.ts)
from the search field's words and chips:

    {"text": "earth", "kinds": ["SEQ", "WAVE"], "states": ["loops"], "players": ["PL_BGM"],
     "banks": ["BANK_SE"], "groups": ["GRP_CMN"], "ids": [[100, 200]]}

A missing or empty field matches every sound. Fields combine with AND, and the values of
one field with OR, so type:seq type:wave finds sequences and waves. Players, banks and
groups match by whole name, ignoring case. The text matches part of a name or number.
query_of() also takes the older form: plain text plus kind and state bits
(common.SOUND_TYPES, sound_states.BITS).

Index caches each sound's name, kind, player, banks and groups per archive state. Players,
banks and groups are only worked out once a search names one. The list asks for pages
over and over while scrolling, so this has to stay fast on archives with thousands of sounds.
"""

import threading
import weakref
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

from pysar_core.handles import SequenceSound, Sound

from pysar.ui.common import SOUND_TYPES, UserError, is_int
from pysar.ui.views.groups_view import sound_groups
from pysar.ui.archives.sound_states import BITS, STATE_BITS
from pysar.ui.archives.sessions import Session

# Kind bits by the page's kind names
KINDS = dict(SOUND_TYPES.values())
ALL_KINDS = 7
# Longest search text, most values per field and longest single name
TEXT_LIMIT = 512
VALUE_LIMIT = 64
NAME_LIMIT = 256
FIELDS = frozenset({"text", "kinds", "states", "players", "banks", "groups", "ids"})
NOT_A_SEARCH = "Invalid search. Clear the filters and try again."

# The sound list's name for a sound (common.sound_name), and its kind bit
NameOf = Callable[[int, Sound[Any]], str]
KindOf = Callable[[Sound[Any]], int]


@dataclass(frozen=True)
class Query:
    """A parsed search. Text and names are casefolded, and an empty field matches any sound."""
    text: str = ""
    kinds: int = ALL_KINDS
    # State bits (sound_states.BITS), 0 for any
    states: int = 0
    players: frozenset[str] = frozenset()
    banks: frozenset[str] = frozenset()
    groups: frozenset[str] = frozenset()
    # Inclusive (first, last) id ranges
    ids: tuple[tuple[int, int], ...] = ()


def query_of(query: Any, types: Any = ALL_KINDS) -> Query:
    """Parse the page's search.

    Args:
        query: A SoundQuery dict, or plain text for the older form.
        types: For plain text, the kind and state bits. Must stay ALL_KINDS with a SoundQuery.

    Raises:
        UserError: If the query is malformed or over the limits.
        ValueError: If types isn't a valid set of bits.
    """
    if isinstance(query, str):
        if len(query) > TEXT_LIMIT:
            raise UserError(NOT_A_SEARCH)
        if not is_int(types) or not types & ALL_KINDS or types & ~(ALL_KINDS | STATE_BITS):
            raise ValueError(f"types must be kind and state bits with at least one kind, got {types!r}")
        return Query(text=query.strip().casefold(), kinds=types & ALL_KINDS, states=types & STATE_BITS)
    if not isinstance(query, dict) or not FIELDS.issuperset(query) or types != ALL_KINDS:
        raise UserError(NOT_A_SEARCH)
    text = query.get("text", "")
    if not isinstance(text, str) or len(text) > TEXT_LIMIT:
        raise UserError(NOT_A_SEARCH)
    kinds = _bits(query.get("kinds"), KINDS)
    return Query(text=text.strip().casefold(), kinds=kinds or ALL_KINDS, states=_bits(query.get("states"), BITS),
                 players=_names(query.get("players")), banks=_names(query.get("banks")),
                 groups=_names(query.get("groups")), ids=_ranges(query.get("ids")))


class Index:
    """Per-sound search data for one state of an archive, indexed by sound id.

    Players, banks and groups are computed on first use. Use with the session's lock held.
    """

    def __init__(self, archive: Any, name_of: NameOf, kind_of: KindOf) -> None:
        self.archive = archive
        self.state = archive.history.state
        self._sounds = list(archive.sounds)
        self.count = len(self._sounds)
        # Alto resource paths stay searchable though the list shows only the recording's name
        self.names = [(sound.name or name_of(sound_id, sound)).casefold() for sound_id, sound in enumerate(self._sounds)]
        self.kinds = [kind_of(sound) for sound in self._sounds]
        self._players: list[int] | None = None
        self._banks: list[tuple[int, ...]] | None = None
        self._groups: list[tuple[int, ...]] | None = None

    def fits(self, archive: Any) -> bool:
        """Whether the index still matches the archive's current state."""
        return self.archive is archive and self.state is archive.history.state and self.count == len(archive.sounds)

    @property
    def players(self) -> list[int]:
        """Each sound's player index, -1 for none."""
        if self._players is None:
            indexes = {player: index for index, player in enumerate(self.archive.players)}
            self._players = [indexes.get(sound.player, -1) for sound in self._sounds]
        return self._players

    @property
    def banks(self) -> list[tuple[int, ...]]:
        """Each sequence's bank indexes. Other sounds get an empty tuple."""
        if self._banks is None:
            indexes = {bank: index for index, bank in enumerate(self.archive.banks)}
            self._banks = [tuple(indexes[bank] for bank in sound.banks if bank in indexes)
                           if isinstance(sound, SequenceSound) else () for sound in self._sounds]
        return self._banks

    @property
    def groups(self) -> list[tuple[int, ...]]:
        """Each sound's group indexes, as the Groups view has them (groups_view.sound_groups()).

        Those are the groups that store the sound's file. DS groups store no files, so there
        it's the groups that load the sound or its sequence archive.
        """
        if self._groups is None:
            self._groups = sound_groups(self.archive.model)
        return self._groups

    def find(self, query: Query, states: Sequence[int]) -> list[int]:
        """Find the ids of the matching sounds, in order.

        Args:
            states: Each sound's state bits so far (sound_states.known_all()).
        """
        text, kinds, wanted = query.text, query.kinds, query.states
        names, of_kind = self.names, self.kinds
        # Matching indexes, or None for any. The per-sound lists are only built when needed.
        players = _matching(self.archive.players, query.players)
        banks = _matching(self.archive.banks, query.banks)
        groups = _matching(self.archive.groups, query.groups)
        of_player = self.players if players is not None else []
        of_banks = self.banks if banks is not None else []
        of_groups = self.groups if groups is not None else []
        found = []
        for sound_id in self._candidates(query.ids):
            if not kinds & of_kind[sound_id] or (wanted and not states[sound_id] & wanted):
                continue
            if players is not None and of_player[sound_id] not in players:
                continue
            if banks is not None and banks.isdisjoint(of_banks[sound_id]):
                continue
            if groups is not None and groups.isdisjoint(of_groups[sound_id]):
                continue
            if text and text not in names[sound_id] and text not in str(sound_id):
                continue
            found.append(sound_id)
        return found

    def filters(self) -> dict[str, list[dict[str, Any]]]:
        """Get the chip suggestions as a SoundFilters (web/shared/archives.ts).

        Lists the named players, banks and groups that have sounds, in index order, each
        with its sound count.
        """
        players = Counter(self.players)
        banks = Counter(index for each in self.banks for index in set(each))
        groups = Counter(index for each in self.groups for index in set(each))
        return {"players": _options(self.archive.players, players), "banks": _options(self.archive.banks, banks),
                "groups": _options(self.archive.groups, groups)}

    def _candidates(self, ranges: tuple[tuple[int, int], ...]) -> Sequence[int]:
        """Get the sorted unique ids within the ranges, or every id for no ranges."""
        if not ranges:
            return range(self.count)
        ids: set[int] = set()
        for first, last in ranges:
            ids.update(range(min(first, self.count), min(last, self.count - 1) + 1))
        return sorted(ids)


class Indexes:
    """The current Index of each open archive, rebuilt after edits.

    Indexes are held weakly by session and go away with it.
    """

    def __init__(self, name_of: NameOf, kind_of: KindOf) -> None:
        self._name_of = name_of
        self._kind_of = kind_of
        self._indexes: weakref.WeakKeyDictionary[Session, Index] = weakref.WeakKeyDictionary()
        self._lock = threading.Lock()

    def of(self, session: Session) -> Index:
        """Get the index for the session's archive. Call with the session's lock held."""
        archive = session.archive
        with self._lock:
            index = self._indexes.get(session)
        if index is None or not index.fits(archive):
            index = Index(archive, self._name_of, self._kind_of)
            with self._lock:
                self._indexes[session] = index
        return index


def _matching(items: Any, names: frozenset[str]) -> frozenset[int] | None:
    """Get the indexes of the items with one of the names, or None if no names are given."""
    if not names:
        return None
    return frozenset(index for index, item in enumerate(items) if item.name is not None and item.name.casefold() in names)


def _options(items: Any, counts: Counter[int]) -> list[dict[str, Any]]:
    return [{"name": item.name, "count": counts[index]} for index, item in enumerate(items)
            if item.name and counts[index]]


def _bits(values: Any, bits: dict[str, int]) -> int:
    """Add up the bits of a list of names. None gives 0."""
    if values is None:
        return 0
    if not isinstance(values, list) or len(values) > VALUE_LIMIT or not all(isinstance(each, str) and each in bits for each in values):
        raise UserError(NOT_A_SEARCH)
    return sum(bits[each] for each in set(values))


def _names(values: Any) -> frozenset[str]:
    if values is None:
        return frozenset()
    if not isinstance(values, list) or len(values) > VALUE_LIMIT \
            or not all(isinstance(each, str) and 0 < len(each) <= NAME_LIMIT for each in values):
        raise UserError(NOT_A_SEARCH)
    return frozenset(each.casefold() for each in values)


def _ranges(values: Any) -> tuple[tuple[int, int], ...]:
    """Parse a list of inclusive [first, last] id ranges."""
    if values is None:
        return ()
    if not isinstance(values, list) or len(values) > VALUE_LIMIT:
        raise UserError(NOT_A_SEARCH)
    ranges = []
    for each in values:
        if not isinstance(each, list) or len(each) != 2 or not all(is_int(end) and end >= 0 for end in each) \
                or each[0] > each[1]:
            raise UserError(NOT_A_SEARCH)

        ranges.append((each[0], each[1]))
    return tuple(ranges)
