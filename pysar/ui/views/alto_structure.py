import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from gui_lib import Window
from pysar_core import Family, PysarCoreError
from pysar_core.game_audio.alto import sound_events
from pysar_core.game_audio.alto.layers import romfs_of
from pysar_core.game_audio.alto.resources import layout_of
from pysar_core.game_audio.alto.structure import Index, SoundEvent, Structure, find_sound_folder
from pysar_core.model import sources
from pysar_core.rendering.alto_events import event_duration, event_renderer

from pysar.ui.common import UserError, expose_rpcs, is_int, rpc
from pysar.ui.playback.previews import Previews
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.views.alto_rows import (
    FIRST_ITEMS,
    background_work,
    bus_details,
    group_details,
    mix_rows,
    recording_ref,
    step_row,
    trigger_row,
)
from pysar.ui.wording.errors import failed, sentence

# Cap event results. A narrower search lets the page find omitted events.
EVENT_ROWS = 400

# Seconds to wait for the game's event and recording index.
INDEX_WAIT = 5.0


@dataclass
class _Tab:
    """The loaded game structure and event index belonging to an archive tab.

    structure is None while loading or when no supported game dump was read.
    The opened event marks the end of that attempt. The worker then builds
    index to associate events with recordings. Until then index is None.
    Failed reads are recorded in error or index_error as messages for the page.
    """

    structure: Structure | None = None
    error: str | None = None
    index: Index | None = None
    index_error: str | None = None
    worker: threading.Thread | None = None

    opened: threading.Event = field(default_factory=threading.Event)

    # Cached sound IDs by recording name. The lock protects this mapping and
    # the archive revision for which it was built.
    sounds: dict[str, list[int]] = field(default_factory=dict)
    revision: int | None = None
    lock: threading.Lock = field(default_factory=threading.Lock)


class AltoStructure:
    """Provide event, recording and mixer information for open Switch games.

    Each tab loads its game structure on first use. Loading, event indexing
    and releasing a closed tab's structure run on worker threads.
    """

    def __init__(self, sessions: Sessions, previews: Previews) -> None:
        self._sessions = sessions
        self._previews = previews
        self._tabs: dict[str, _Tab] = {}
        self._lock = threading.Lock()

    def expose(self, window: Window) -> None:
        expose_rpcs(self, window)

    def close_session(self, session_id: str) -> None:
        """Remove a closed tab and release its structure on a worker thread."""
        with self._lock:
            tab = self._tabs.pop(session_id, None)
        if tab is not None and tab.worker is not None:
            threading.Thread(target=_release, args=(tab,), name="alto-structure-release", daemon=True).start()

    def _tab(self, session: Session) -> _Tab:
        """Return the tab's state.

        The first call for an Alto tab starts reading its game on a worker
        thread.
        """
        with self._lock:
            tab = self._tabs.get(session.id)
            if tab is not None:
                return tab

            tab = _Tab()
            if not session.closed:
                self._tabs[session.id] = tab
        if session.archive.family is not Family.ALTO:
            tab.opened.set()
            return tab

        tab.worker = threading.Thread(target=self._prepare, args=(session, tab), name="alto-structure", daemon=True)
        tab.worker.start()
        return tab

    def _prepare(self, session: Session, tab: _Tab) -> None:
        try:
            roots = _romfs_layers(session)
            if roots:
                tab.structure = Structure.open(roots)
        except (PysarCoreError, OSError) as error:
            tab.error = sentence(error)
        finally:
            tab.opened.set()
        if tab.structure is None:
            return

        with session.lock:
            names = [_recording(sound.name) for sound in session.archive.sounds]
        with background_work():
            try:
                tab.index = tab.structure.index(names)
            except (PysarCoreError, OSError, ValueError) as error:
                tab.index_error = sentence(error)

    def _indexed(self, tab: _Tab, wait: float = 0.0) -> Index | None:
        """Return the tab's event index if indexing has completed.

        Return None while indexing is in progress or after an indexing error.

        Args:
            wait: Seconds to wait for the index. Each page call runs on a
                thread of its own, so waiting blocks only that call.
        """
        if wait > 0 and tab.worker is not None:
            tab.worker.join(wait)
        return tab.index

    def _opened(self, session: Session) -> _Tab:
        """Wait for the game structure to load and return the tab's state.

        Wait at most INDEX_WAIT seconds. The returned state may still be
        loading when this timeout expires.
        """
        tab = self._tab(session)
        tab.opened.wait(INDEX_WAIT)
        return tab

    def _sound_ids(self, session: Session, tab: _Tab) -> dict[str, list[int]]:
        revision = session.archive.history.revision
        with tab.lock:
            if tab.revision != revision:
                with session.lock:
                    found: dict[str, list[int]] = {}
                    for sound_id, sound in enumerate(session.archive.sounds):
                        found.setdefault(_recording(sound.name), []).append(sound_id)
                tab.sounds, tab.revision = found, revision
            return tab.sounds

    def _context(self, session_id: str) -> tuple[Session, _Tab, Index | None, dict[str, Any] | None]:
        """Return the session, tab state and event index for a page request.

        The final tuple element is a pending or error response if the index
        is unavailable. Otherwise the tuple contains the completed index and
        the final element is None.
        """
        session = self._sessions.get(session_id)
        tab = self._tab(session)
        if not tab.opened.is_set():
            return session, tab, None, {"available": True, "pending": True}

        if tab.structure is None:
            return session, tab, None, {"available": False, "error": tab.error}

        index = self._indexed(tab)
        if index is None:
            if tab.index_error:
                return session, tab, None, {"available": False, "error": tab.index_error}

            return session, tab, None, {"available": True, "pending": True}

        return session, tab, index, None

    @rpc("desktop.getSoundEvents")
    def events(self, session_id: str, query: Any = "", limit: Any = EVENT_ROWS) -> dict[str, Any]:
        """List music and sound events that contain every word of query.

        Words match an event's name or key, user, group or recordings. Music
        events also match "bgm" and "music". The matched field counts all
        matches even when the rows are truncated. limit accepts 1 through
        5000 rows and otherwise defaults to EVENT_ROWS.
        """
        try:
            _, tab, index, answer = self._context(session_id)
        except SessionError as error:
            result = {"available": False}
            result.update(failed(error))
            return result

        if answer is not None:
            return answer

        assert tab.structure is not None and index is not None
        words = str(query).lower().split()
        most = EVENT_ROWS
        if is_int(limit) and 0 < limit <= 5000:
            most = limit
        users = tab.structure.users
        rows: list[dict[str, Any]] = []
        matched = 0
        for number, item in enumerate(index.music):
            text = f"{item.name} {item.user} bgm music {' '.join(item.recordings)}".lower()
            if all(word in text for word in words):
                matched += 1
                if len(rows) < most:
                    rows.append(
                        {
                            "id": f"m{number}",
                            "kind": "music",
                            "name": item.name,
                            "user": item.user,
                            "recordings": len(item.recordings),
                            "group": None,
                        }
                    )
        for event in index.events:
            user = users[event.user].label
            if words and not all(word in _event_text(event, user) for word in words):
                continue

            matched += 1
            if len(rows) < most:
                rows.append(
                    {
                        "id": f"s{event.index}",
                        "kind": "sound",
                        "name": event.key,
                        "user": user,
                        "recordings": len(event.recordings),
                        "group": event.group,
                    }
                )
        return {"available": True, "total": len(index.events) + len(index.music), "matched": matched, "rows": rows}

    @rpc("desktop.getSoundEvent")
    def event(self, session_id: str, event_index: Any) -> dict[str, Any]:
        """Return a sound event's facts, triggers, tree and recordings."""
        try:
            session, tab, index, answer = self._context(session_id)
            if answer is not None:
                return answer

            assert tab.structure is not None and index is not None
            event = _event_at(index, event_index)
            structure = tab.structure
            user = structure.user(event.user)
            ids = self._sound_ids(session, tab)
            tree = sound_events.tree(user, event.call, structure.defaults)
            return {
                "index": event.index,
                "key": event.key,
                "user": structure.users[event.user].label,
                "userNamed": bool(structure.users[event.user].name),
                "group": event.group,
                "distance": event.distance,
                "triggers": [trigger_row(trigger) for trigger in event.triggers],
                "tree": step_row(tree, ids),
                "recordings": [recording_ref(name, ids) for name in event.recordings],
                "missing": list(event.missing),
            }
        except (PysarCoreError, OSError, SessionError, ValueError) as error:
            return failed(error)

    @rpc("desktop.prepareSoundEventPreview")
    def prepare(self, session_id: str, event_index: Any, seed: Any = 0) -> dict[str, Any]:
        """Pick one variation of a sound event and make it playable.

        seed decides which variation the event's random choices pick. The
        variation is registered with Previews. The page plays the returned
        token as selection.eventPreview with sound ID -1.
        """
        try:
            if not is_int(seed) or not 0 <= seed <= 0xFFFFFFFF:
                raise ValueError(f"seed must be an integer in 0-4294967295, got {seed!r}")

            session, tab, index, answer = self._context(session_id)
            if answer is not None:
                raise UserError("Events are still loading.")

            assert tab.structure is not None and index is not None
            event = _event_at(index, event_index)
            user = tab.structure.user(event.user)
            picked = sound_events.pick(user, event.call, index.known, seed)
            ids = self._sound_ids(session, tab)
            layers = [(layer, ids[layer.recording][0]) for layer in picked.layers if layer.recording in ids]
            if not layers:
                if picked.missing:
                    raise UserError("This variation's recordings aren't in this collection.")

                raise UserError("This variation plays nothing.")

            with session.lock:
                archive = session.archive
                handles = [(layer, archive.sounds[sound_id]) for layer, sound_id in layers]
                duration = event_duration([(handle.timing(), layer.pitch, layer.delay) for layer, handle in handles])

            def renderer() -> Any:
                with session.lock:
                    streams = [
                        (sources.stream_of(archive.model, handle.item, archive.external_files), layer)
                        for layer, handle in handles
                    ]
                return event_renderer([(stream, layer.volume, layer.pitch, layer.delay) for stream, layer in streams])

            token = self._previews.register_event(session.id, renderer, duration)
            return {
                "token": token,
                "duration": duration.seconds,
                "path": list(picked.path),
                "layers": [
                    {
                        "recording": layer.recording,
                        "soundId": sound_id,
                        "volume": layer.volume,
                        "pitch": layer.pitch,
                        "delay": layer.delay,
                    }
                    for layer, sound_id in layers
                ],
                "missing": list(picked.missing),
            }
        except (PysarCoreError, OSError, SessionError, ValueError, TypeError) as error:
            return failed(error)

    @rpc("desktop.getRecordingUses")
    def uses(self, session_id: str, sound_id: Any) -> dict[str, Any]:
        """List sound and BGM events that can play the selected recording.

        Return the full count and at most FIRST_ITEMS entries for each kind.
        While the event index is loading, return pending=True instead.
        """
        try:
            session, tab, index, answer = self._context(session_id)
            if answer is not None:
                return answer

            assert tab.structure is not None and index is not None
            with session.lock:
                name = _recording(session.sound(sound_id).name)
            users = tab.structure.users
            events = index.event_uses.get(name, [])
            music = index.music_uses.get(name, [])
            return {
                "available": True,
                "eventCount": len(events),
                "musicCount": len(music),
                "events": [
                    {"index": i, "key": index.events[i].key, "user": users[index.events[i].user].label}
                    for i in events[:FIRST_ITEMS]
                ],
                "music": music[:FIRST_ITEMS],
            }
        except (PysarCoreError, OSError, SessionError) as error:
            result = {"available": False}
            result.update(failed(error))
            return result

    @rpc("desktop.getAltoPacks")
    def packs(self, session_id: str) -> dict[str, Any] | None:
        """Return the game's resource packs for the Groups view.

        Return None if no game structure has been loaded for this session.
        """
        session = self._sessions.get(session_id)
        tab = self._opened(session)
        if tab.structure is None:
            return None

        resources = self._resources(session)
        rows = []
        for number, pack in enumerate(tab.structure.packs):
            count = sum(len(resources.get(_stem(name), ())) for name in pack.resources)
            rows.append(
                {
                    "index": number,
                    "name": pack.user,
                    "label": pack.user,
                    "resourceCount": len(pack.resources),
                    "recordingCount": count,
                }
            )
        return {"groups": rows}

    @rpc("desktop.getAltoPack")
    def pack(self, session_id: str, number: Any) -> dict[str, Any]:
        """Return a resource pack's files and the recordings they hold.

        number is the pack's row in packs(). The result lists every resource
        file and counts every recording, with a preview of the first
        FIRST_ITEMS recordings.

        Raises:
            SessionError: If the tab has no game or no such pack.
        """
        session = self._sessions.get(session_id)
        tab = self._opened(session)
        if tab.structure is None or not is_int(number) or not 0 <= number < len(tab.structure.packs):
            raise SessionError(f"no resource pack {number!r}")

        pack = tab.structure.packs[number]
        resources = self._resources(session)
        files = [{"name": name, "recordingCount": len(resources.get(_stem(name), ()))} for name in pack.resources]
        ids = []
        for name in pack.resources:
            ids.extend(resources.get(_stem(name), ()))
        with session.lock:
            first = [
                {"soundId": i, "name": _recording(session.archive.sounds[i].name), "type": "STRM"}
                for i in ids[:FIRST_ITEMS]
            ]
        user = tab.structure.user_index(pack.user)
        user_name = None
        if user is not None:
            user_name = pack.user

        return {
            "index": number,
            "name": pack.user,
            "label": pack.user,
            "files": files,
            "sounds": {"count": len(ids), "first": first},
            "user": user_name,
        }

    def _resources(self, session: Session) -> dict[str, list[int]]:
        """Map each resource file's stem to the sound IDs of its recordings."""
        found: dict[str, list[int]] = {}
        with session.lock:
            for sound_id, sound in enumerate(session.archive.sounds):
                parts = (sound.name or "").split("/")
                if len(parts) >= 2:
                    found.setdefault(parts[-2], []).append(sound_id)
        return found

    @rpc("desktop.getAltoMix")
    def mix(self, session_id: str) -> dict[str, Any] | None:
        """Return the game's mix groups and buses for the Players view.

        Return None if no game structure has been loaded for this session.
        Event counts remain None until the event index is available.
        """
        session = self._sessions.get(session_id)
        tab = self._opened(session)
        structure = tab.structure
        if structure is None:
            return None

        index = self._indexed(tab, INDEX_WAIT)
        counts: dict[str, int] | None = None
        if index is not None:
            counts = {}
            for event in index.events:
                if event.group:
                    counts[event.group] = counts.get(event.group, 0) + 1

        rows = mix_rows(structure, counts)
        return {"pending": index is None and tab.index_error is None, "players": rows}

    @rpc("desktop.getAltoMixItem")
    def mix_item(self, session_id: str, number: Any) -> dict[str, Any]:
        """Return the details of a mix group or bus.

        number is the row index in mix(). While event indexing is in progress,
        a group has an empty event list and pending=True in the result.

        Raises:
            SessionError: If the tab has no game or no such row.
        """
        session = self._sessions.get(session_id)
        tab = self._opened(session)
        structure = tab.structure
        if structure is None:
            raise SessionError(f"no mix group or bus {number!r}")

        groups = ()
        if structure.group_settings:
            groups = structure.group_settings.groups
        total = len(groups) + len(structure.buses)
        if not is_int(number) or not 0 <= number < total:
            raise SessionError(f"no mix group or bus {number!r}")

        if number >= len(groups):
            return bus_details(structure, number)

        index = self._indexed(tab, INDEX_WAIT)
        name = groups[number].name
        events = []
        if index is not None:
            events = [event for event in index.events if event.group == name]
        result = group_details(structure, number, events)
        result["pending"] = index is None and tab.index_error is None
        return result


# How many items a closed tab's index frees before it yields the GIL.
RELEASE_SLICE = 500


def _romfs_layers(session: Session) -> list[Path]:
    """Return the romfs folders of the opened collection's game, newest first.

    A layered collection stacks the base game, updates, add-on content and
    a mod. If no layer contains SLink2, use the dump that contains the opened
    Sound folder. Return an empty list when no such folder can be found.
    """
    collection = layout_of(session.archive.model)
    roots: list[Path] = []
    layers = []
    if collection is not None:
        layers = collection.layers
    for layer in reversed(layers):
        split = romfs_of(layer.folder)
        if split is not None and split[0] not in roots:
            roots.append(split[0])
    if any((root / "SLink2").is_dir() for root in roots):
        return roots

    folder = find_sound_folder(session.path)
    if folder is None:
        return []

    return [folder.parent]


def _release(tab: _Tab) -> None:
    if tab.worker is not None:
        tab.worker.join()
    structure, tab.structure, tab.index, tab.sounds = tab.structure, None, None, {}
    if structure is not None:
        structure.release(lambda: time.sleep(0), slice_size=RELEASE_SLICE)


def _recording(name: str | None) -> str:
    return (name or "").rsplit("/", 1)[-1]


def _stem(resource: str) -> str:
    return resource.removesuffix(".zs").removesuffix(".bars")


def _event_text(event: SoundEvent, user: str) -> str:
    return f"{event.key} {user} {event.group or ''} {' '.join(event.recordings)}".lower()


def _event_at(index: Index, value: Any) -> SoundEvent:
    if not is_int(value) or not 0 <= value < len(index.events):
        raise SessionError(f"no sound event {value!r}")

    event: SoundEvent = index.events[value]
    return event
