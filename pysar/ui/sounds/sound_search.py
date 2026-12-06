import threading
import weakref
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

from pysar_core.handles import SequenceSound, Sound

from pysar.ui.common import SOUND_TYPES, UserError, is_int
from pysar.ui.sessions.sessions import Session
from pysar.ui.sounds.group_sounds import loadable_sounds, sound_groups
from pysar.ui.sounds.sound_states import BITS, STATE_BITS

# Kind bits by the page's kind names.
KINDS = dict(SOUND_TYPES.values())
ALL_KINDS = 7

# Limit search text and names by character count, and filters by value count.
TEXT_LIMIT = 512
VALUE_LIMIT = 64
NAME_LIMIT = 256
FIELDS = frozenset({"text", "kinds", "states", "players", "banks", "groups", "ids", "outsideGroup"})
NOT_A_SEARCH = "Invalid search. Clear the filters and try again."

# Functions returning a sound's list name and kind bit.
NameOf = Callable[[int, Sound[Any]], str]
KindOf = Callable[[Sound[Any]], int]


@dataclass(frozen=True)
class Query:
    """Validated criteria for filtering an archive's sounds.

    Text and resource names are casefolded. Empty text and empty sets leave
    their respective fields unrestricted.
    """

    text: str = ""
    kinds: int = ALL_KINDS

    # Bitmask from sound_states.BITS, or 0 for any state.
    states: int = 0
    players: frozenset[str] = frozenset()
    banks: frozenset[str] = frozenset()
    groups: frozenset[str] = frozenset()

    # Inclusive (first, last) sound ID ranges.
    ids: tuple[tuple[int, int], ...] = ()

    # Match group-loadable sounds that this group does not already load.
    outside: int | None = None


def query_of(query: Any, types: Any = ALL_KINDS) -> Query:
    """Parse the page's search input into a Query.

    Args:
        query: A SoundQuery dict or text matched against sound names and IDs.
        types: Kind and state bits when query is plain text. Must be ALL_KINDS
            when query is a dict.

    Raises:
        UserError: If query is malformed, exceeds size limits or combines a
            SoundQuery dict with types other than ALL_KINDS.
        ValueError: If a text query has an invalid kind and state bitmask.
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
    states = _bits(query.get("states"), BITS)
    players = _names(query.get("players"))
    banks = _names(query.get("banks"))
    groups = _names(query.get("groups"))
    ids = _ranges(query.get("ids"))
    outside = _group(query.get("outsideGroup"))
    return Query(
        text=text.strip().casefold(),
        kinds=kinds or ALL_KINDS,
        states=states,
        players=players,
        banks=banks,
        groups=groups,
        ids=ids,
        outside=outside,
    )


class Index:
    """Cached search fields for one archive history state, indexed by sound ID.

    Players, banks and groups are populated on first access. Create and use
    the index with the session's lock held.
    """

    def __init__(self, archive: Any, name_of: NameOf, kind_of: KindOf) -> None:
        self.archive = archive
        self.state = archive.history.state
        self._sounds = list(archive.sounds)
        self.count = len(self._sounds)

        # Keep Alto resource paths searchable even when rows show short names.
        self.names = []
        for sound_id, sound in enumerate(self._sounds):
            name = sound.name or name_of(sound_id, sound)
            self.names.append(name.casefold())

        self.kinds = [kind_of(sound) for sound in self._sounds]
        self._players: list[int] | None = None
        self._banks: list[tuple[int, ...]] | None = None
        self._groups: list[tuple[int, ...]] | None = None
        self._loadable: list[bool] | None = None

    def fits(self, archive: Any) -> bool:
        """Return True when this index matches archive's current state."""
        return self.archive is archive and self.state is archive.history.state and self.count == len(archive.sounds)

    @property
    def players(self) -> list[int]:
        """Return each sound's player index, or -1 when unset."""
        if self._players is None:
            indexes = {player: index for index, player in enumerate(self.archive.players)}
            self._players = [indexes.get(sound.player, -1) for sound in self._sounds]

        return self._players

    @property
    def banks(self) -> list[tuple[int, ...]]:
        """Return each sequence sound's bank indexes, or () for other sounds."""
        if self._banks is None:
            indexes = {bank: index for index, bank in enumerate(self.archive.banks)}
            of_sounds: list[tuple[int, ...]] = []
            for sound in self._sounds:
                banks: tuple[int, ...] = ()
                if isinstance(sound, SequenceSound):
                    banks = tuple(indexes[bank] for bank in sound.banks if bank in indexes)
                of_sounds.append(banks)
            self._banks = of_sounds

        return self._banks

    @property
    def groups(self) -> list[tuple[int, ...]]:
        """Return each sound's group indexes as shown in the Groups view."""
        if self._groups is None:
            self._groups = sound_groups(self.archive.model)

        return self._groups

    @property
    def loadable(self) -> list[bool]:
        """Return whether each sound has files that a group can load."""
        if self._loadable is None:
            self._loadable = loadable_sounds(self.archive.model)

        return self._loadable

    def find(self, query: Query, states: Sequence[int]) -> list[int]:
        """Return the sorted IDs of sounds matching query and state bitmasks.

        Args:
            states: Known state bitmask per sound ID, as in Known.bits.
        """
        text, kinds, wanted = query.text, query.kinds, query.states
        names, of_kind = self.names, self.kinds

        # Build per-sound lookup tables only for filter fields actually in use.
        players = _matching(self.archive.players, query.players)
        banks = _matching(self.archive.banks, query.banks)
        groups = _matching(self.archive.groups, query.groups)
        outside = query.outside
        of_player = self.players if players is not None else []
        of_banks = self.banks if banks is not None else []
        of_groups = self.groups if groups is not None or outside is not None else []
        loadable = self.loadable if outside is not None else []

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

            if outside is not None and (outside in of_groups[sound_id] or not loadable[sound_id]):
                continue

            if text and text not in names[sound_id] and text not in str(sound_id):
                continue

            found.append(sound_id)

        return found

    def filters(self) -> dict[str, list[dict[str, Any]]]:
        """Return named players, banks and groups with non-zero sound counts."""
        players = Counter(self.players)
        banks: Counter[int] = Counter()
        groups: Counter[int] = Counter()
        for each in self.banks:
            banks.update(set(each))
        for each in self.groups:
            groups.update(set(each))

        return {
            "players": _options(self.archive.players, players),
            "banks": _options(self.archive.banks, banks),
            "groups": _options(self.archive.groups, groups),
        }

    def _candidates(self, ranges: tuple[tuple[int, int], ...]) -> Sequence[int]:
        """Return sorted unique IDs within ranges, or all IDs when empty."""
        if not ranges:
            return range(self.count)

        ids: set[int] = set()
        for first, last in ranges:
            start = min(first, self.count)
            stop = min(last, self.count - 1) + 1
            ids.update(range(start, stop))

        return sorted(ids)


class Indexes:
    """Per-session cache of Index instances, rebuilt after archive edits."""

    def __init__(self, name_of: NameOf, kind_of: KindOf) -> None:
        self._name_of = name_of
        self._kind_of = kind_of
        self._indexes: weakref.WeakKeyDictionary[Session, Index] = weakref.WeakKeyDictionary()
        self._lock = threading.Lock()

    def of(self, session: Session) -> Index:
        """Return the current Index for session. Call with session.lock held."""
        archive = session.archive
        with self._lock:
            index = self._indexes.get(session)

        if index is None or not index.fits(archive):
            index = Index(archive, self._name_of, self._kind_of)
            with self._lock:
                self._indexes[session] = index

        return index

    def forget(self, session: Session) -> None:
        """Release the cached search index before unloading an archive."""
        with self._lock:
            self._indexes.pop(session, None)


def _matching(items: Any, names: frozenset[str]) -> frozenset[int] | None:
    if not names:
        return None

    matches = set()
    for index, item in enumerate(items):
        if item.name is not None and item.name.casefold() in names:
            matches.add(index)

    return frozenset(matches)


def _options(items: Any, counts: Counter[int]) -> list[dict[str, Any]]:
    options = []
    for index, item in enumerate(items):
        if item.name and counts[index]:
            options.append({"name": item.name, "count": counts[index]})

    return options


def _bits(values: Any, bits: dict[str, int]) -> int:
    if values is None:
        return 0

    if (
        not isinstance(values, list)
        or len(values) > VALUE_LIMIT
        or not all(isinstance(each, str) and each in bits for each in values)
    ):
        raise UserError(NOT_A_SEARCH)

    return sum(bits[each] for each in set(values))


def _group(value: Any) -> int | None:
    if value is None:
        return None

    if not is_int(value) or value < 0:
        raise UserError(NOT_A_SEARCH)

    return int(value)


def _names(values: Any) -> frozenset[str]:
    if values is None:
        return frozenset()

    if (
        not isinstance(values, list)
        or len(values) > VALUE_LIMIT
        or not all(isinstance(each, str) and 0 < len(each) <= NAME_LIMIT for each in values)
    ):
        raise UserError(NOT_A_SEARCH)

    return frozenset(each.casefold() for each in values)


def _ranges(values: Any) -> tuple[tuple[int, int], ...]:
    if values is None:
        return ()

    if not isinstance(values, list) or len(values) > VALUE_LIMIT:
        raise UserError(NOT_A_SEARCH)

    ranges = []
    for each in values:
        if (
            not isinstance(each, list)
            or len(each) != 2
            or not all(is_int(end) and end >= 0 for end in each)
            or each[0] > each[1]
        ):
            raise UserError(NOT_A_SEARCH)

        ranges.append((each[0], each[1]))

    return tuple(ranges)
