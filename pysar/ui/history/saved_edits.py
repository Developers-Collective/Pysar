import threading
from weakref import WeakKeyDictionary

from pysar_core.model.history import Edit, History

from pysar.ui.common import index_of

# Undo applies steps in reverse order. Redo applies them in their stored order.
TAKE_BACK = -1
MAKE_AGAIN = 1

Walk = list[tuple[Edit, int]]

# Keep the saved state token and its edit chain for each history. Undoing past
# the save and then making a new edit removes this chain from the history.
_chains: "WeakKeyDictionary[History, tuple[object, list[Edit]]]" = WeakKeyDictionary()
_chains_lock = threading.Lock()


def dropped_edits(history: History, count: int) -> bool:
    """Return whether the history may have discarded older edits.

    A recorded trim or an edit count at the history limit is treated as
    evidence that earlier states may no longer be available.
    """
    full = history.limit is not None and count >= history.limit
    return full or bool(getattr(history, "trimmed", False))


def saved_chain(history: History) -> list[Edit] | None:
    """Return the ordered chain of edits leading to the saved state.

    The caller must hold the session lock.

    The chain is cached when available. This preserves the saved branch if
    undo followed by a new edit removes that branch from the active history.

    Returns:
        The edits in order, or None if they're no longer known.
    """
    try:
        undo, redo = list(history._undo), list(history._redo)
        saved, base = history._saved, history._base
        states = [edit.state for edit in undo], [edit.state for edit in redo]
    except AttributeError:
        # This version of pysar_core uses a different History layout.
        return None

    chain = None
    position = index_of(states[0], saved)
    if position is not None:
        chain = undo[: position + 1]
    else:
        position = index_of(states[1], saved)
        if position is not None:
            # Redo remakes the most recently undone edit first.
            chain = undo + redo[position:][::-1]
    with _chains_lock:
        if chain is not None:
            _chains[history] = (saved, chain)
            return chain

        kept = _chains.get(history)
    if kept is not None and kept[0] is saved:
        return kept[1]

    if saved is base:
        # The saved state precedes all edits, so it remains reachable only
        # while the history retains its oldest edit. Count undone edits too
        # when checking whether earlier edits may have been dropped.
        if dropped_edits(history, len(undo) + len(redo)):
            return None

        return []

    return None


def edits_since_save(history: History) -> Walk | None:
    """Return the operations required to move from the current to saved state.

    The caller must hold the session lock.

    Returns:
        Pairs of edits and directions in application order. Current edits are
        undone newest first with TAKE_BACK. Saved-branch edits are then replayed
        oldest first with MAKE_AGAIN. Return None if the saved state is unknown.
    """
    chain = saved_chain(history)
    if chain is None:
        return None

    undo = list(history._undo)

    # The remembered chain may still have edits the history has since dropped.
    offset = 0
    if undo:
        offset = index_of(chain, undo[0])
    if offset is None:
        if dropped_edits(history, len(undo)):
            return None

        offset = 0
    shared = 0
    while shared < len(undo) and offset + shared < len(chain) and undo[shared] is chain[offset + shared]:
        shared += 1
    taken = [(edit, TAKE_BACK) for edit in reversed(undo[shared:])]
    remade = [(edit, MAKE_AGAIN) for edit in chain[offset + shared :]]
    return taken + remade
