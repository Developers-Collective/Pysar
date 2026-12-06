import threading
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from weakref import WeakKeyDictionary

from gui_lib import Window
from pysar_core import Archive, Family, FileArchive, FileKind
from pysar_core.model.capabilities import capabilities_of

from pysar.ui.common import type_of
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.sessions.archive_names import Naming, TabNames, clean_name, naming_of, qualifiers
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.sessions.tab_windows import Tabs, TabWindows, tab_group
from pysar.ui.sounds.missing_files import file_kinds, missing_kinds

# File kind labels in the page's ArchiveDocument.
FILE_KINDS = {
    FileKind.STREAM: "STRM",
    FileKind.WAVE: "WAVE",
    FileKind.SEQUENCE: "SEQ",
    FileKind.BANK: "BANK",
    FileKind.WAVE_SOUND: "WSD",
    FileKind.WAVE_ARCHIVE: "WARC",
}


@dataclass(frozen=True)
class TabHistory:
    """A snapshot of an archive's edit state as of the last published state.

    The menu bar reads this on the GUI thread without acquiring archive locks.

    undo and redo describe the edit that Undo or Redo would act on, or are
    None when there is none. unsaved covers unsaved edits and sequence
    drafts.
    """

    undo: str | None
    redo: str | None
    unsaved: bool


@dataclass(frozen=True)
class _Label:
    """A tab's full label.

    inner is the archive's path inside the opened ROM or container, or None
    for a standalone file. custom is the user's name for the tab and replaces
    the title. qualifier tells the tab apart from another archive with the
    same label.
    """

    naming: Naming
    inner: str | None = None
    custom: str | None = None
    qualifier: str | None = None

    @property
    def title(self) -> str:
        return self.custom or self.naming.title

    @property
    def text(self) -> str:
        """Return the title and subtitle, like "pit.nds / sound_data.sdat"."""
        part = self.naming.subtitle
        if not part and self.inner:
            part = Path(self.inner).name
        if part:
            return f"{self.title} / {part}"

        return self.title


class StatePublisher:
    """Publish archive state and edit notifications to every archive window.

    The most recent state is retained for menus and close confirmations that
    cannot wait for an archive lock on the GUI thread.

    Args:
        sessions: The open archives.
        tab_windows: The archives' windows. This publisher shares their
            lock.
        drafts: Returns how many unapplied sequence drafts a session has.
        on_published: Called after the new state has been sent to all windows.
    """

    def __init__(
        self,
        sessions: Sessions,
        tab_windows: TabWindows,
        tab_names: TabNames,
        drafts: Callable[[str], int],
        on_published: Callable[[], None],
    ) -> None:
        self._sessions = sessions
        self._tab_windows = tab_windows
        self._lock: threading.Lock = tab_windows.lock
        self.tab_names = tab_names
        self._drafts = drafts
        self._on_published = on_published

        self._revision = 0
        self._sent = 0

        # Retain edit snapshots for GUI-thread reads without archive locks.
        # Undo and redo leave their action in steps for the next publication.
        self.histories: dict[str, TabHistory] = {}
        self._edit_revisions: dict[str, int] = {}
        self.steps: dict[str, tuple[str, str]] = {}

        self._namings: dict[str, tuple[tuple[Path, str | None], Naming]] = {}

        # Keep published fields and history while idle archives are unloaded.
        self._sleeping: dict[str, tuple[dict[str, Any], TabHistory]] = {}

        # Returns the problems that the background diagnosis found in an
        # archive, or None until they're known. Called with the session's
        # lock held.
        self.problems: Callable[[Session], Any] = lambda session: None

    def state(self, revision: int | None = None, window: Window | None = None) -> dict[str, Any]:
        """Build the page's ArchiveState for a window.

        Args:
            revision: The revision to stamp the state with. None uses the
                last revision handed out.
            window: The window to build the state for. None builds it for
                the front window.
        """
        if window is None:
            tabs = self._tab_windows.front()
        else:
            with self._lock:
                tabs = self._tab_windows.entry(window)
        return self._state(tabs, revision)[0]

    def _state(
        self, tabs: Tabs | None, revision: int | None, labels: dict[str, _Label] | None = None
    ) -> tuple[dict[str, Any], dict[str, TabHistory]]:
        with self._lock:
            revision = self._revision if revision is None else revision
            active, opening, opening_names = None, False, []
            if tabs is not None:
                active, opening = tabs.active, tabs.opening > 0
                opening_names = list(tabs.opening_names)
            count = len(self._tab_windows.entries)
        if labels is None:
            labels = self._labels()
        documents, histories = [], {}
        for group in self._tab_windows.groups_of(tabs):
            with self._lock:
                showing = group[0].id
                if tabs is not None:
                    showing = self._tab_windows.shown_of(tabs, group).id
            for session in group:
                drafts = self._drafts(session.id)
                with session.lock:
                    kept = None
                    with self._lock:
                        if session.sleeping:
                            kept = self._sleeping.get(session.id)
                    problems = self.problems(session)
                    if kept is not None:
                        # Reuse the last loaded state. Unloaded archives have
                        # no unsaved edits or unapplied drafts.
                        shown = document(session, drafts, labels.get(session.id), kept[0], problems)
                        histories[session.id] = kept[1]
                    else:
                        shown = document(session, drafts, labels.get(session.id), problems=problems)
                        histories[session.id] = _history(session.archive, drafts)

                # A ROM's archives share a tab. Only one archive is shown.
                shown["group"] = tab_group(session)
                shown["shown"] = session.id == showing
                with self._lock:
                    handoff = self._tab_windows.handoffs.get(session.id)
                if handoff is not None:
                    shown["handoff"] = handoff
                documents.append(shown)
        return {
            "revision": revision,
            "documents": documents,
            "activeId": active,
            "opening": opening,
            "openingNames": opening_names,
            "windowCount": count,
        }, histories

    def publish(self) -> None:
        """Send every window's page its current archive state.

        Call after anything that changes an archive, like an edit. Archives
        edited since the last state also get desktop.archiveChanged.
        """
        with self._lock:
            self._revision += 1
            revision = self._revision
            windows = list(self._tab_windows.entries)

        # Built outside the lock because archive locks may be held by other
        # work. A state that finishes after a newer one is dropped below. Labels
        # depend on every window's tabs.
        labels = self._labels()
        states = [(tabs, *self._state(tabs, revision, labels)) for tabs in windows]
        with self._lock:
            if revision < self._sent or not windows:
                return

            self._sent = revision
            histories, owners, documents = {}, {}, []
            for tabs, state, own in states:
                histories.update(own)
                for shown in state["documents"]:
                    owners[shown["id"]] = tabs
                    documents.append(shown)
                tabs.window.content.emit("desktop.archiveState", state)
                tabs.title = _title(state)

            for change in self._changes(documents, histories):
                owners[change["id"]].window.content.emit("desktop.archiveChanged", change)
            self.histories = histories
        for tabs, _, own in states:
            # Shows as the dot in the macOS close button.
            tabs.window.set_edited(any(history.unsaved for history in own.values()))
        self._on_published()

    def _labels(self) -> dict[str, _Label]:
        """Build the label of every open archive in all windows, by session ID.

        Archives whose labels would read the same each get a qualifier.
        """
        sessions = self._sessions.all()
        labels = {}
        for session in sessions:
            naming, inner = self.naming(session)
            custom = self.tab_names.get(*name_key(session, naming, inner))
            labels[session.id] = _Label(naming, inner, custom)
        with self._lock:
            open_now = {session.id for session in sessions}
            for gone in self._namings.keys() - open_now:
                del self._namings[gone]
        paths = {session.id: session.path for session in sessions}
        found = qualifiers({session_id: (label.text, paths[session_id]) for session_id, label in labels.items()})
        for session_id, label in labels.items():
            labels[session_id] = _Label(label.naming, label.inner, label.custom, found.get(session_id))
        return labels

    def naming(self, session: Session) -> tuple[Naming, str | None]:
        """Return an archive's Naming and its path inside a ROM or container.

        The path is None for a standalone file. The naming is cached per
        opened path. It changes only when the archive is saved as another
        file.
        """
        with self._lock:
            cached = self._namings.get(session.id)
        with session.lock:
            # Read the cached container path without waking an unloaded archive.
            inner = session.inside if session.archive_path is None else None
            key = (session.path, inner)
            if cached is not None and cached[0] == key:
                return cached[1], inner

            naming = naming_of(session.path, session.archive)
        with self._lock:
            self._namings[session.id] = (key, naming)
        return naming, inner

    def rename(self, session_id: str, name: Any = None) -> None:
        """Rename an archive's tab (Rename Tab… in the tab menu).

        None or a blank name resets it (Reset Name). The name is stored for the
        archive's path and survives restarts. The archive's files don't change.

        Raises:
            TypeError: If name isn't a str or None.
        """
        session = self._sessions.get(session_id)
        cleaned = clean_name(name)
        naming, inner = self.naming(session)

        # Typing the default name back is the same as resetting it.
        if cleaned == naming.title:
            cleaned = None
        self.tab_names.set(*name_key(session, naming, inner), cleaned)
        self.publish()

    def _changes(self, documents: list[dict[str, Any]], histories: dict[str, TabHistory]) -> list[dict[str, Any]]:
        """List the archives edited since the last state as ArchiveChanges.

        Undo and redo count as edits. Call with self._lock held.
        """
        changes = []
        revisions = {document["id"]: document["editRevision"] for document in documents}
        for document in documents:
            session_id, before = document["id"], self._edit_revisions.get(document["id"])

            if before is None or before == document["editRevision"]:
                continue

            action, description = self.steps.pop(session_id, ("edit", histories[session_id].undo))
            changes.append(
                {
                    "id": session_id,
                    "action": action,
                    "description": description,
                    "editRevision": document["editRevision"],
                    "dirty": document["dirty"],
                }
            )
        self._edit_revisions = revisions
        return changes

    def has_unsaved(self, window: Window | None = None) -> bool:
        """Return whether any archive had unsaved work in the last sent state.

        Safe on the GUI thread. Pass window to restrict the check to its tabs.
        """
        with self._lock:
            if window is None:
                return any(history.unsaved for history in self.histories.values())

            tabs = self._tab_windows.entry(window)
            for session_id, history in self.histories.items():
                if history.unsaved and self._tab_windows.owners.get(session_id) is tabs:
                    return True

            return False

    def active_history(self) -> TabHistory | None:
        tabs = self._tab_windows.front()
        if tabs is None:
            return None

        with self._lock:
            if tabs.active is None:
                return None

            return self.histories.get(tabs.active)

    def keep_sleeping(self, session: Session) -> None:
        """Retain the archive fields needed to display an unloaded tab.

        Call with the session's lock held, before an idle archive is unloaded
        from memory.
        """
        kept = (archive_fields(session.archive), _history(session.archive, 0))
        self.naming(session)
        with self._lock:
            self._sleeping[session.id] = kept

    def forget(self, session_id: str) -> None:
        """Drop a closed archive's cached data. Call with self._lock held."""
        self._namings.pop(session_id, None)
        self.steps.pop(session_id, None)
        self._sleeping.pop(session_id, None)


def document(
    session: Session,
    sequence_drafts: int = 0,
    label: _Label | None = None,
    fields: dict[str, Any] | None = None,
    problems: Any = None,
) -> dict[str, Any]:
    """Build the page's ArchiveDocument for an archive's tab.

    Args:
        sequence_drafts: How many unapplied sequence drafts the archive has.
        label: The tab's label. Without one, the tab is named after the
            opened file.
        fields: Previously captured archive fields for an unloaded session.
            If omitted, read the fields from the archive.
        problems: Background diagnosis results, or None before diagnosis
            has completed.
    """
    with session.lock:
        naming = label.naming if label is not None else None
        shown = {
            "id": session.id,
            "path": str(session.path),
            "title": label.title if label is not None else session.title,
            "subtitle": naming.subtitle if naming is not None else None,
            "qualifier": label.qualifier if label is not None else None,
            "customName": label.custom if label is not None else None,
            "game": None,
        }
        if naming is not None and naming.game:
            game = {"name": naming.game, "from": naming.game_from}
            if naming.icon:
                game["icon"] = naming.icon
            shown["game"] = game
        if fields is None:
            fields = archive_fields(session.archive)
        shown.update(fields)
        shown["damaged"] = session.damaged
        shown["problems"] = None
        if problems is not None:
            shown["problems"] = problems.page()
        shown["sequenceDraftCount"] = sequence_drafts
        return shown


def archive_fields(archive: Archive) -> dict[str, Any]:
    """Return the parts of an ArchiveDocument that are read from the archive.

    Call with the session's lock held.
    """
    return {
        "platform": platform_name(archive),
        "family": archive.family.display_name,
        "sdkFamily": archive.family is archive.platform.sdk_family,
        "readOnly": is_read_only(archive),
        "inner": inner_of(archive),
        "summary": _summary(archive),
        "externalFiles": _external_files(archive),
        "dirty": archive.history.is_modified,
        "editRevision": archive.history.revision,
        "file": file_fields(archive),
    }


def file_fields(archive: Archive) -> dict[str, Any] | None:
    """Return the kind and format of a standalone sound file for the page.

    Return None for a sound archive containing multiple resources.
    """
    if not isinstance(archive, FileArchive):
        return None

    return {"kind": FILE_KINDS[archive.kind], "format": archive.extension[1:].upper()}


def _history(archive: Archive, drafts: int) -> TabHistory:
    """Capture the edit state. Call with the session lock held."""
    history = archive.history
    return TabHistory(
        undo=history.undo_description if history.can_undo else None,
        redo=history.redo_description if history.can_redo else None,
        unsaved=drafts > 0 or history.is_modified,
    )


def _title(state: dict[str, Any]) -> str:
    """Build the window title for the active tab.

    The title looks like "pit.nds / sound_data.sdat - Pysar".
    """
    for active in state["documents"]:
        if active["id"] != state["activeId"]:
            continue

        part = active.get("subtitle")
        if not part and active["inner"]:
            part = Path(active["inner"]).name
        name = active["title"]
        if part:
            name += f" / {part}"
        if active.get("qualifier"):
            name += f" ({active['qualifier']})"
        return f"{name} - Pysar"

    return "Pysar"


def name_key(session: Session, naming: Naming, inner: str | None) -> tuple[Path, str | None]:
    """Return the key that TabNames keeps an archive's tab name under.

    The key is the folder for a folder archive, even when opened through its
    root file. Otherwise it's the opened file and the inner path.
    """
    if naming.folder is not None:
        return naming.folder, None

    return session.path, inner


def inner_of(archive: Archive) -> str | None:
    """Return an archive's path inside the opened ROM or container.

    The result is None once the archive is a standalone file.
    """
    inside = archive.opened_from
    return inside.name if inside is not None and archive.path is None else None


def is_read_only(archive: Archive) -> bool:
    """Return whether pysar_core opens an archive read-only.

    Read-only archives can't be edited or saved. Call with the session's
    lock held.
    """
    return capabilities_of(archive.model).read_only


def _summary(archive: Archive) -> dict[str, Any]:
    """Cache resource counts until the archive's history state changes.

    Call with the session lock held. Reuse counts to avoid traversing large
    archives on every state publication.
    """
    state = archive.history.state
    cached = _summaries.get(archive)
    if cached is not None and cached[0] is state:
        return cached[1]

    counts = _count(archive)
    _summaries[archive] = (state, counts)
    return counts


def _count(archive: Archive) -> dict[str, Any]:
    kinds = Counter(type_of(sound)[0] for sound in archive.sounds)
    model = archive.model

    # NW4R stores wave archives within bank and wave sound files. Other
    # families store them separately, so they count as additional files.
    stored = 0
    for file in model.files:
        if not file.is_external:
            stored += 1
    if archive.family is not Family.NW4R:
        for wave_archive in model.wave_archives:
            if not wave_archive.is_external:
                stored += 1

    return {
        "version": str(archive.version),
        "sound_count": len(archive.sounds),
        "seq_count": kinds["SEQ"],
        "wave_count": kinds["WAVE"],
        "stream_count": kinds["STRM"],
        "bank_count": len(archive.banks),
        "player_count": len(archive.players),
        "group_count": len(archive.groups),
        "embedded_file_count": stored,
    }


def _external_files(archive: Archive) -> dict[str, Any]:
    """Count the external files the archive reads from disk.

    The missing ones are counted per kind too: stream files, wave archives
    and the rest. DS archives have no external files. JAudio2 sequences are
    external too but load with the archive, so they don't count.
    """
    kinds = missing_kinds(archive)
    return {"total": len(file_kinds(archive)), "missing": sum(kinds.values()), "kinds": kinds}


# Cached resource counts and the history state used to calculate them.
_summaries: "WeakKeyDictionary[Archive, tuple[object, Any]]" = WeakKeyDictionary()
