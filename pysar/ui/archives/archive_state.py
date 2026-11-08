"""Builds and sends each window's tab state as desktop.archiveState.

StatePublisher.publish() is the main entry point. Anything that changes an archive calls it
afterwards. Each state carries a monotonically increasing revision, and archives edited
since the last state also get a desktop.archiveChanged event. StatePublisher keeps a
TabHistory snapshot per archive so the menus can read it without taking archive locks.

document() builds one tab's ArchiveDocument and is also used by other code that shows an
archive the way its tab does.
"""

import threading
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from weakref import WeakKeyDictionary

from gui_lib import Window
from pysar_core import Archive, Family, FileKind
from pysar_core.model.capabilities import capabilities_of

from pysar.ui.archives.archive_names import Naming, TabNames, clean_name, naming_of, qualifiers
from pysar.ui.archives.missing_files import missing_files
from pysar.ui.archives.sessions import Session, Sessions
from pysar.ui.archives.tab_windows import TabWindows, Tabs, tab_group
from pysar.ui.common import type_of
from pysar.ui.metadata.platform_names import platform_name


@dataclass(frozen=True)
class TabHistory:
    """A snapshot of an archive's edit state as of the last published state.

    The menu bar reads it on the GUI thread. That thread mustn't wait for an archive's lock.
    """
    # Descriptions of what undo and redo would do. None if there's nothing to undo or redo.
    undo: str | None
    redo: str | None
    # Unsaved edits or sequence drafts
    unsaved: bool
    # For the Edit menu's Turn On/Turn Off Safe Mode
    safe_mode: bool = True


@dataclass(frozen=True)
class _Label:
    """A tab's full label (archive_names.py)."""
    naming: Naming
    # ArchiveDocument's inner: the archive's path inside the opened ROM or container
    inner: str | None = None
    # The user's name for the tab. Replaces the title.
    custom: str | None = None
    # Tells it apart from another archive with the same label
    qualifier: str | None = None

    @property
    def title(self) -> str:
        return self.custom or self.naming.title

    @property
    def text(self) -> str:
        """The title and muted subtitle, like "pit.nds / sound_data.sdat"."""
        part = self.naming.subtitle or (Path(self.inner).name if self.inner else None)
        return f"{self.title} / {part}" if part else self.title


class StatePublisher:
    """Builds each window's archive state and sends it to the page.

    Args:
        sessions: The open archives.
        tab_windows: The archives' windows. Their lock is shared with this publisher.
        drafts: Returns how many unapplied sequence drafts a session has.
        on_published: Called after each state the pages received.
    """

    def __init__(self, sessions: Sessions, tab_windows: TabWindows, tab_names: TabNames,
                 drafts: Callable[[str], int], on_published: Callable[[], None]) -> None:
        self._sessions = sessions
        self._tab_windows = tab_windows
        self._lock: threading.Lock = tab_windows.lock
        self.tab_names = tab_names
        self._drafts = drafts
        self._on_published = on_published
        # The last revision handed out, and the last one sent to the pages
        self._revision = 0
        self._sent = 0
        # Per session, as of the last sent state. Edit revisions show whether an archive was
        # edited since. Undo and redo record their action in steps for the next state.
        self.histories: dict[str, TabHistory] = {}
        self._edit_revisions: dict[str, int] = {}
        self.steps: dict[str, tuple[str, str]] = {}
        # Cached naming_of() results by session id, keyed by (path, inner)
        self._namings: dict[str, tuple[tuple[Path, str | None], Naming]] = {}

    def state(self, revision: int | None = None, window: Window | None = None) -> dict[str, Any]:
        """Build a window's ArchiveState (web/shared/archives.ts).

        Args:
            window: The window to build it for. Defaults to the front window.
        """
        if window is None:
            tabs = self._tab_windows.front()
        else:
            with self._lock:
                tabs = self._tab_windows.entry(window)
        return self._state(tabs, revision)[0]

    def _state(self, tabs: Tabs | None, revision: int | None,
               labels: dict[str, _Label] | None = None) -> tuple[dict[str, Any], dict[str, TabHistory]]:
        with self._lock:
            revision = self._revision if revision is None else revision
            active, opening = (tabs.active, tabs.opening > 0) if tabs is not None else (None, False)
            count = len(self._tab_windows.entries)
        if labels is None:
            labels = self._labels()
        documents, histories = [], {}
        for group in self._tab_windows.groups_of(tabs):
            with self._lock:
                showing = self._tab_windows.shown_of(tabs, group).id if tabs is not None else group[0].id
            for session in group:
                drafts = self._drafts(session.id)
                with session.lock:
                    shown = document(session, drafts, labels.get(session.id))
                    histories[session.id] = _history(session.archive, drafts)
                # The archives of a ROM share a tab. It shows one of them at a time.
                shown["group"] = tab_group(session)
                shown["shown"] = session.id == showing
                with self._lock:
                    handoff = self._tab_windows.handoffs.get(session.id)
                if handoff is not None:
                    shown["handoff"] = handoff
                documents.append(shown)
        return {"revision": revision, "documents": documents, "activeId": active, "opening": opening,
                "windowCount": count}, histories

    def publish(self) -> None:
        """Send every window's page its current archive state.

        Call after anything that changes an archive, like an edit. Archives edited since the
        last state also get desktop.archiveChanged.
        """
        with self._lock:
            self._revision += 1
            revision = self._revision
            windows = list(self._tab_windows.entries)
        # Built outside the lock because archive locks may be held by other work. A state
        # that finishes after a newer one is dropped below. Labels depend on every window's
        # tabs.
        labels = self._labels()
        states = [(tabs, *self._state(tabs, revision, labels)) for tabs in windows]
        with self._lock:
            if revision < self._sent or not windows:
                return
            self._sent = revision
            histories = {session_id: history for _, _, own in states for session_id, history in own.items()}
            documents = [(tabs, document) for tabs, state, _ in states for document in state["documents"]]
            for tabs, state, _ in states:
                tabs.window.content.emit("desktop.archiveState", state)
                tabs.title = _title(state)
            # Send each change to the window that has the archive
            owners = {document["id"]: tabs for tabs, document in documents}
            for change in self._changes([document for _, document in documents], histories):
                owners[change["id"]].window.content.emit("desktop.archiveChanged", change)
            self.histories = histories
        for tabs, _, own in states:
            # The dot in the macOS close button
            tabs.window.set_edited(any(history.unsaved for history in own.values()))
        self._on_published()

    def _labels(self) -> dict[str, _Label]:
        """Build the label of every open archive in all windows, by session id.

        Labels that clash get a qualifier (archive_names.qualifiers()).
        """
        sessions = self._sessions.all()
        labels = {}
        for session in sessions:
            naming, inner = self.naming(session)
            custom = self.tab_names.get(*name_key(session, naming, inner))
            labels[session.id] = _Label(naming, inner, custom)
        with self._lock:
            # Drop cached namings of archives closed meanwhile
            open_now = {session.id for session in sessions}
            for gone in [session_id for session_id in self._namings if session_id not in open_now]:
                del self._namings[gone]
        paths = {session.id: session.path for session in sessions}
        found = qualifiers({session_id: (label.text, paths[session_id]) for session_id, label in labels.items()})
        return {session_id: _Label(label.naming, label.inner, label.custom, found.get(session_id))
                for session_id, label in labels.items()}

    def naming(self, session: Session) -> tuple[Naming, str | None]:
        """Get an archive's Naming and its inner path.

        The naming is cached per opened path. It changes only when the archive is saved as
        another file.
        """
        with self._lock:
            cached = self._namings.get(session.id)
        with session.lock:
            archive = session.archive
            inner = inner_of(archive)
            key = (session.path, inner)
            if cached is not None and cached[0] == key:
                return cached[1], inner
            naming = naming_of(session.path, archive)
        with self._lock:
            self._namings[session.id] = (key, naming)
        return naming, inner

    def rename(self, session_id: str, name: Any = None) -> None:
        """Rename an archive's tab (Rename Tab… in the tab menu).

        None or a blank name resets it (Reset Name). The name is stored for the archive's
        path and survives restarts. The archive's files don't change.

        Raises:
            TypeError: If name isn't a str or None.
        """
        session = self._sessions.get(session_id)
        cleaned = clean_name(name)
        naming, inner = self.naming(session)
        # Typing the default name back is the same as resetting it
        if cleaned == naming.title:
            cleaned = None
        self.tab_names.set(*name_key(session, naming, inner), cleaned)
        self.publish()

    def _changes(self, documents: list[dict[str, Any]], histories: dict[str, TabHistory]) -> list[dict[str, Any]]:
        """List archives edited since the last state as ArchiveChange (web/shared/archives.ts).

        Undo and redo count as edits. Call with the lock held.
        """
        changes = []
        revisions = {document["id"]: document["editRevision"] for document in documents}
        for document in documents:
            session_id, before = document["id"], self._edit_revisions.get(document["id"])
            # Skip new archives and unedited ones
            if before is None or before == document["editRevision"]:
                continue
            action, description = self.steps.pop(session_id, ("edit", histories[session_id].undo))
            changes.append({"id": session_id, "action": action, "description": description,
                            "editRevision": document["editRevision"], "dirty": document["dirty"]})
        self._edit_revisions = revisions
        return changes

    def has_unsaved(self, window: Window | None = None) -> bool:
        """Whether any archive had unsaved work in the last sent state.

        Safe to call on the GUI thread. With window, only that window's archives count.
        """
        with self._lock:
            if window is None:
                return any(history.unsaved for history in self.histories.values())
            tabs = self._tab_windows.entry(window)
            return any(history.unsaved for session_id, history in self.histories.items()
                       if self._tab_windows.owners.get(session_id) is tabs)

    def active_history(self) -> TabHistory | None:
        tabs = self._tab_windows.front()
        with self._lock:
            active = tabs.active if tabs is not None else None
            return self.histories.get(active) if active is not None else None

    def forget(self, session_id: str) -> None:
        """Drop cached data of a closed archive. Call with the lock held."""
        self._namings.pop(session_id, None)
        self.steps.pop(session_id, None)


def document(session: Session, sequence_drafts: int = 0, label: _Label | None = None) -> dict[str, Any]:
    """Build an archive's ArchiveDocument (web/shared/archives.ts).

    Args:
        label: The tab's label from StatePublisher._labels(). Without one, the tab is named
            after the opened file.
    """
    with session.lock:
        archive = session.archive
        naming = label.naming if label is not None else None
        return {
            "id": session.id,
            "path": str(session.path),
            # See archive_names.py. A user rename (customName) wins.
            "title": label.title if label is not None else session.title,
            # The muted part after the title, like AudioRes for a folder archive
            "subtitle": naming.subtitle if naming is not None else None,
            # Tells it apart from another open archive with the same label
            "qualifier": label.qualifier if label is not None else None,
            "customName": label.custom if label is not None else None,
            # The game and where that came from
            "game": ({"name": naming.game, "from": naming.game_from,
                      **({"icon": naming.icon} if naming.icon else {})}
                     if naming is not None and naming.game else None),
            # The console name for the badge, like "Wii U"
            "platform": platform_name(archive),
            # The sound library, like "JAudio2". The badge shows it quietly when it isn't
            # the console's SDK family.
            "family": archive.family.display_name,
            "sdkFamily": archive.family is archive.platform.sdk_family,
            # Read-only archives can't be edited or saved
            "readOnly": is_read_only(archive),
            # The path inside the opened ROM or container, like Sound/sound_data.sdat. None for
            # a standalone file, including one saved out of a ROM.
            "inner": inner_of(archive),
            "summary": _summary(archive),
            "safeMode": archive.safe_mode,
            "streams": _streams(archive),
            "dirty": archive.history.is_modified,
            # The tab shows unsaved changes for these too
            "sequenceDraftCount": sequence_drafts,
            "editRevision": archive.history.revision,
        }


def _history(archive: Archive, drafts: int) -> TabHistory:
    """Call with the session's lock held."""
    history = archive.history
    return TabHistory(undo=history.undo_description if history.can_undo else None,
                      redo=history.redo_description if history.can_redo else None,
                      unsaved=drafts > 0 or history.is_modified, safe_mode=archive.safe_mode)


def _title(state: dict[str, Any]) -> str:
    """Build the window title for the active tab, like "pit.nds / sound_data.sdat — Pysar"."""
    active = next((document for document in state["documents"] if document["id"] == state["activeId"]), None)
    if active is None:
        return "Pysar"
    part = active.get("subtitle") or (Path(active["inner"]).name if active["inner"] else None)
    name = f"{active['title']} / {part}" if part else active["title"]
    qualifier = f" — {active['qualifier']}" if active.get("qualifier") else ""
    return f"{name}{qualifier} — Pysar"


def name_key(session: Session, naming: Naming, inner: str | None) -> tuple[Path, str | None]:
    """Get the TabNames key for an archive's tab.

    That's the folder for a folder archive, even when opened through its root file.
    Otherwise it's the opened file and the inner path.
    """
    return (naming.folder, None) if naming.folder is not None else (session.path, inner)


def inner_of(archive: Archive) -> str | None:
    """Get an archive's path inside the opened ROM or container, None once it's a standalone file."""
    inside = archive.opened_from
    return inside.name if inside is not None and archive.path is None else None


def is_read_only(archive: Archive) -> bool:
    """Whether pysar_core opens an archive read-only. Call with the session's lock held."""
    return capabilities_of(archive.model).read_only


def _summary(archive: Archive) -> dict[str, Any]:
    return _of_state(archive, _summaries, _count)


def _count(archive: Archive) -> dict[str, Any]:
    kinds = Counter(type_of(sound)[0] for sound in archive.sounds)
    model = archive.model
    # Files stored inside the archive, as opposed to external ones like streams. NW4R wave
    # archives are part of a bank's or wave sound's file. Elsewhere they're separate files.
    stored = sum(not file.is_external for file in model.files)
    if archive.family is not Family.NW4R:
        stored += sum(not wave_archive.is_external for wave_archive in model.wave_archives)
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


def _streams(archive: Archive) -> dict[str, int]:
    """Count the archive's external stream files and how many are missing.

    DS archives have none. JAudio2 sequences are external too but load with the archive,
    so only streams count.
    """
    external = _of_state(archive, _external_counts, lambda archive: sum(
        file.is_external and file.kind in (None, FileKind.STREAM) for file in archive.model.files))
    return {"total": external, "missing": len(missing_files(archive))}


# What _of_state() worked out for each archive, with the history state it's of
_summaries: "WeakKeyDictionary[Archive, tuple[object, Any]]" = WeakKeyDictionary()
_external_counts: "WeakKeyDictionary[Archive, tuple[object, Any]]" = WeakKeyDictionary()


def _of_state(archive: Archive, cache: "WeakKeyDictionary[Archive, tuple[object, Any]]", work_out: Callable[[Archive], Any]) -> Any:
    """Get what work_out() finds for the archive, again only after an edit.

    Every publish needs these, and counting over a large archive's sounds takes a while. Call
    with the session's lock held.
    """
    state = archive.history.state
    cached = cache.get(archive)
    if cached is not None and cached[0] is state:
        return cached[1]
    found = work_out(archive)
    cache[archive] = (state, found)
    return found
