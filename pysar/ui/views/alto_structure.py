"""Host side of the Alto structure views (web/shared/altoStructure.ts).

An Alto collection opens as a flat list of recordings. AltoStructure finds the game's Sound folder around it and
exposes what pysar_core's game_audio.alto.structure reads there:

- sound events (SLink root calls) and BGM events for the Events view, with an event's tree, its triggers and a preview
  of one picked variation,
- resource packs (what loads together) for the Groups view,
- mix groups and buses for the Players view,
- the events and BGM events that use a recording, for the recording inspector.

Structure.open() is cheap and runs on the first call. Linking events to recordings reads every SLink user and takes
about a second. It runs once per tab on a worker thread. Calls that need it answer {"pending": true} until it's done
and the page asks again. Nothing here edits the archive.
"""

import gc
import sys
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from gui_lib import Window
from pysar_core import Family, PysarCoreError
from pysar_core.formats import slink
from pysar_core.game_audio.alto import sound_events
from pysar_core.game_audio.alto.layers import romfs_of
from pysar_core.game_audio.alto.resources import layout_of
from pysar_core.game_audio.alto.structure import Index, SoundEvent, Structure, find_sound_folder
from pysar_core.model import sources
from pysar_core.rendering.alto_events import event_duration, event_renderer

from pysar.ui.common import UserError, is_int
from pysar.ui.archives.sessions import Session, SessionError, Sessions
from pysar.ui.playback.previews import Previews

# Rows the Events list sends at most. The page asks for more with a narrower search.
EVENT_ROWS = 400
# Seconds the Groups and Players views' calls wait for the game to be read and linked
INDEX_WAIT = 5.0
# Sounds, events and uses the details list before "N more"
FIRST_ITEMS = 12
SETTING_NAMES = {"Volume": "Volume", "Pitch": "Pitch", "Delay": "Delay", "GroupName": "Group",
                 "DistanceParamSetName": "Attenuation", "FadeInTime": "Fade in", "StartTimePos": "Start"}


@dataclass
class _Tab:
    """What one tab knows of its game. structure stays None outside a game dump."""
    structure: Structure | None = None
    error: str | None = None
    index: Index | None = None
    index_error: str | None = None
    worker: threading.Thread | None = None
    # Set once structure (or error) is final
    opened: threading.Event = field(default_factory=threading.Event)
    # Recording name -> sound ids, for the archive revision in revision
    sounds: dict[str, list[int]] = field(default_factory=dict)
    revision: int | None = None
    lock: threading.Lock = field(default_factory=threading.Lock)


class AltoStructure:
    def __init__(self, sessions: Sessions, previews: Previews) -> None:
        self._sessions = sessions
        self._previews = previews
        self._tabs: dict[str, _Tab] = {}
        self._lock = threading.Lock()

    def expose(self, window: Window) -> None:
        expose = window.content.expose
        expose("desktop.getSoundEvents", lambda args: self.events(*args[:3]))
        expose("desktop.getSoundEvent", lambda args: self.event(*args[:2]))
        expose("desktop.prepareSoundEventPreview", lambda args: self.prepare(*args[:3]))
        expose("desktop.getRecordingUses", lambda args: self.uses(*args[:2]))
        expose("desktop.getAltoPacks", lambda args: self.packs(*args[:1]))
        expose("desktop.getAltoPack", lambda args: self.pack(*args[:2]))
        expose("desktop.getAltoMix", lambda args: self.mix(*args[:1]))
        expose("desktop.getAltoMixItem", lambda args: self.mix_item(*args[:2]))

    def close_session(self, session_id: str) -> None:
        """Forget a closed tab. Its index is freed on a worker thread, in slices."""
        with self._lock:
            tab = self._tabs.pop(session_id, None)
        if tab is not None and tab.worker is not None:
            threading.Thread(target=_release, args=(tab,), name="alto-structure-release", daemon=True).start()

    def _tab(self, session: Session) -> _Tab:
        """Return the tab's state. The first call for an Alto tab starts reading its game on a worker thread."""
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
            tab.error = str(error)
        finally:
            tab.opened.set()
        if tab.structure is None:
            return
        with session.lock:
            names = [_recording(sound.name) for sound in session.archive.sounds]
        with _background_work():
            try:
                tab.index = tab.structure.index(names)
            except (PysarCoreError, OSError, ValueError) as error:
                tab.index_error = str(error)

    def _indexed(self, tab: _Tab, wait: float = 0.0) -> Index | None:
        """Return the tab's index, None while it's being made.

        Args:
            wait: Seconds to wait for it. Each page call runs on a thread of its own, so waiting blocks only it.
        """
        if wait > 0 and tab.worker is not None:
            tab.worker.join(wait)
        return tab.index

    def _opened(self, session: Session) -> _Tab:
        """Return the tab once its structure is read, waiting up to INDEX_WAIT."""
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
        """Look up a tab and its index. The dict is the page's answer when there's nothing to show yet."""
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

    def events(self, session_id: str, query: Any = "", limit: Any = EVENT_ROWS) -> dict[str, Any]:
        """List events whose key, user, group or recordings contain every word of query."""
        try:
            _, tab, index, answer = self._context(session_id)
        except SessionError as error:
            return {"available": False, "error": str(error)}
        if answer is not None:
            return answer
        assert tab.structure is not None and index is not None
        words = str(query).lower().split()
        most = limit if is_int(limit) and 0 < limit <= 5000 else EVENT_ROWS
        users = tab.structure.users
        rows: list[dict[str, Any]] = []
        matched = 0
        for number, item in enumerate(index.music):
            text = f"{item.name} {item.user} bgm music {' '.join(item.recordings)}".lower()
            if all(word in text for word in words):
                matched += 1
                if len(rows) < most:
                    rows.append({"id": f"m{number}", "kind": "music", "name": item.name,
                                 "user": item.user, "recordings": len(item.recordings), "group": None})
        for event in index.events:
            user = users[event.user].label
            if words and not all(word in _event_text(event, user) for word in words):
                continue
            matched += 1
            if len(rows) < most:
                rows.append({"id": f"s{event.index}", "kind": "sound", "name": event.key, "user": user,
                             "recordings": len(event.recordings), "group": event.group})
        return {"available": True, "total": len(index.events) + len(index.music), "matched": matched, "rows": rows}

    def event(self, session_id: str, event_index: Any) -> dict[str, Any]:
        """Return a sound event's details: facts, triggers, tree and recordings."""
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
                "triggers": [_trigger(trigger) for trigger in event.triggers],
                "tree": _step(tree, ids),
                "recordings": [_recording_ref(name, ids) for name in event.recordings],
                "missing": list(event.missing),
            }
        except (PysarCoreError, OSError, SessionError, ValueError) as error:
            return {"error": str(error)}

    def prepare(self, session_id: str, event_index: Any, seed: Any = 0) -> dict[str, Any]:
        """Pick a variation, register it with Previews and return its token.

        The page plays the token as selection.eventPreview with sound id -1.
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
                raise UserError("This variation plays nothing." if not picked.missing
                                else "This variation's recordings aren't in this collection.")
            with session.lock:
                archive = session.archive
                handles = [(layer, archive.sounds[sound_id]) for layer, sound_id in layers]
                duration = event_duration([(handle.timing(), layer.pitch, layer.delay) for layer, handle in handles])

            def renderer() -> Any:
                with session.lock:
                    streams = [(sources.stream_of(archive.model, handle.item, archive.external_files), layer)
                               for layer, handle in handles]
                return event_renderer([(stream, layer.volume, layer.pitch, layer.delay) for stream, layer in streams])

            token = self._previews.register_event(session.id, renderer, duration)
            return {"token": token, "duration": duration.seconds, "path": list(picked.path),
                    "layers": [{"recording": layer.recording, "soundId": sound_id, "volume": layer.volume,
                                "pitch": layer.pitch, "delay": layer.delay} for layer, sound_id in layers],
                    "missing": list(picked.missing)}
        except (PysarCoreError, OSError, SessionError, ValueError, TypeError) as error:
            return {"error": str(error)}

    def uses(self, session_id: str, sound_id: Any) -> dict[str, Any]:
        """List the events and BGM events that can play a recording."""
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
            return {"available": True, "eventCount": len(events), "musicCount": len(music),
                    "events": [{"index": i, "key": index.events[i].key, "user": users[index.events[i].user].label}
                               for i in events[:FIRST_ITEMS]],
                    "music": music[:FIRST_ITEMS]}
        except (PysarCoreError, OSError, SessionError) as error:
            return {"available": False, "error": str(error)}

    def packs(self, session_id: str) -> dict[str, Any] | None:
        """Return the resource packs as the Groups view's list, or None outside a game."""
        session = self._sessions.get(session_id)
        tab = self._opened(session)
        if tab.structure is None:
            return None
        resources = self._resources(session)
        rows = []
        for number, pack in enumerate(tab.structure.packs):
            count = sum(len(resources.get(_stem(name), ())) for name in pack.resources)
            rows.append({"index": number, "name": pack.user, "label": pack.user, "resourceCount": len(pack.resources),
                         "recordingCount": count})
        return {"groups": rows}

    def pack(self, session_id: str, number: Any) -> dict[str, Any]:
        session = self._sessions.get(session_id)
        tab = self._opened(session)
        if tab.structure is None or not is_int(number) or not 0 <= number < len(tab.structure.packs):
            raise SessionError(f"no resource pack {number!r}")
        pack = tab.structure.packs[number]
        resources = self._resources(session)
        files = [{"name": name, "recordingCount": len(resources.get(_stem(name), ()))} for name in pack.resources]
        ids = [sound_id for name in pack.resources for sound_id in resources.get(_stem(name), ())]
        with session.lock:
            first = [{"soundId": i, "name": _recording(session.archive.sounds[i].name), "type": "STRM"}
                     for i in ids[:FIRST_ITEMS]]
        user = tab.structure.user_index(pack.user)
        return {"index": number, "name": pack.user, "label": pack.user, "files": files,
                "sounds": {"count": len(ids), "first": first}, "user": pack.user if user is not None else None}

    def _resources(self, session: Session) -> dict[str, list[int]]:
        """Map each resource file's stem to the ids of the recordings it holds."""
        found: dict[str, list[int]] = {}
        with session.lock:
            for sound_id, sound in enumerate(session.archive.sounds):
                parts = (sound.name or "").split("/")
                if len(parts) >= 2:
                    found.setdefault(parts[-2], []).append(sound_id)
        return found

    def mix(self, session_id: str) -> dict[str, Any] | None:
        """Return the mix groups and buses as the Players view's list, or None outside a game.

        Event counts need the index. They're None until it's ready.
        """
        session = self._sessions.get(session_id)
        tab = self._opened(session)
        structure = tab.structure
        if structure is None:
            return None
        index = self._indexed(tab, INDEX_WAIT)
        counts: dict[str, int] = {}
        for event in index.events if index is not None else ():
            if event.group:
                counts[event.group] = counts.get(event.group, 0) + 1
        rows: list[dict[str, Any]] = []
        for group in structure.group_settings.groups if structure.group_settings else ():
            rows.append({"index": len(rows), "name": group.name, "label": group.name, "path": group.path,
                         "kind": "folder" if group.folder else "group",
                         "events": counts.get(group.name, 0) if index is not None else None})
        for bus in structure.buses:
            rows.append({"index": len(rows), "name": bus.name, "label": bus.name, "path": bus.name, "kind": "bus",
                         "events": None})
        return {"pending": index is None and tab.index_error is None, "players": rows}

    def mix_item(self, session_id: str, number: Any) -> dict[str, Any]:
        session = self._sessions.get(session_id)
        tab = self._opened(session)
        structure = tab.structure
        groups = structure.group_settings.groups if structure is not None and structure.group_settings else ()
        total = len(groups) + (len(structure.buses) if structure is not None else 0)
        if structure is None or not is_int(number) or not 0 <= number < total:
            raise SessionError(f"no mix group or bus {number!r}")
        if number >= len(groups):
            bus = structure.buses[number - len(groups)]
            senders = [{"name": other.name, "kind": "bus", "volume": send.volume}
                       for other in structure.buses for send in other.sends if send.destination == bus.name]
            senders += [{"name": group.name, "kind": "group", "volume": send.volume}
                        for group in groups for send in group.sends if send.bus == bus.name]
            return {"index": number, "kind": "bus", "name": bus.name, "label": bus.name, "channels": bus.channels,
                    "volume": bus.volume, "effects": list(bus.effects),
                    "sends": [{"name": send.destination, "volume": send.volume} for send in bus.sends],
                    "sources": senders}
        group = groups[number]
        settings = structure.group_settings
        assert settings is not None
        index = self._indexed(tab, INDEX_WAIT)
        events = [event for event in index.events if event.group == group.name] if index is not None else []
        return {
            "index": number,
            "kind": "folder" if group.folder else "group",
            "name": group.name,
            "label": group.name,
            "path": group.path,
            "parent": groups[group.parent].name if group.parent is not None else None,
            "children": [groups[child].name for child in group.children],
            "sends": [{"name": send.bus, "volume": send.volume} for send in group.sends],
            "ducking": [{"preset": preset, "volume": _number(target.get("Volume")),
                         "duckIn": _number(target.get("DuckInTime")), "duckOut": _number(target.get("DuckOutTime"))}
                        for preset, target in settings.ducking_targets(group.name)],
            "pauses": settings.pause_presets(group.name),
            "pending": index is None and tab.index_error is None,
            "eventCount": len(events),
            "events": [{"index": event.index, "key": event.key, "user": structure.users[event.user].label}
                       for event in events[:FIRST_ITEMS]],
        }


# Items a closed tab's index frees between handing the GIL over
RELEASE_SLICE = 500
# Interpreter switch interval in seconds while a structure is linked, and how many links run
LINKING_SWITCH_INTERVAL = 0.0005
_linking = 0
_linking_lock = threading.Lock()
_switch_interval = 0.0


@contextmanager
def _background_work() -> Iterator[None]:
    """Keep a CPU-bound linking thread from holding up clicks and audio.

    Linking allocates enough to trigger full collections, and each one scans the whole open archive while holding
    the GIL (over 100 ms for Mario Kart World). Frozen objects aren't scanned. A thread waiting for the GIL gets it
    after the switch interval, so a shorter one lets the click path through sooner. The interval is never raised.
    Both are process wide and are restored when the last link ends.
    """
    global _linking, _switch_interval
    with _linking_lock:
        if not _linking:
            _switch_interval = sys.getswitchinterval()
            sys.setswitchinterval(min(_switch_interval, LINKING_SWITCH_INTERVAL))
            gc.freeze()
        _linking += 1
    try:
        yield
    finally:
        with _linking_lock:
            _linking -= 1
            if not _linking:
                gc.unfreeze()
                sys.setswitchinterval(_switch_interval)


def _romfs_layers(session: Session) -> list[Path]:
    """The romfs folders whose files make up the opened collection's game, newest first.

    The collection layers base, updates, add-on content and a mod (pysar_core's game_audio.alto.layers). Outside a
    layered collection, it's the dump the Sound folder belongs to.
    """
    collection = layout_of(session.archive.model)
    roots: list[Path] = []
    for layer in reversed(collection.layers if collection is not None else []):
        split = romfs_of(layer.folder)
        if split is not None and split[0] not in roots:
            roots.append(split[0])
    if any((root / "SLink2").is_dir() for root in roots):
        return roots
    folder = find_sound_folder(session.path)
    return [folder.parent] if folder is not None else []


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


def _trigger(trigger: slink.Trigger) -> dict[str, Any]:
    return {"kind": trigger.kind, "source": trigger.source, "slot": trigger.slot, "global": trigger.global_property}


def _recording_ref(name: str, ids: dict[str, list[int]]) -> dict[str, Any]:
    found = ids.get(name)
    return {"name": name, "soundId": found[0] if found else None}


def _step(step: sound_events.Step, ids: dict[str, list[int]]) -> dict[str, Any]:
    recording = step.recording
    sound_id = ids[recording][0] if recording is not None and recording in ids else None
    return {
        "call": step.call,
        "key": step.key,
        "kind": step.kind,
        "recording": recording,
        "soundId": sound_id,
        "settings": [[SETTING_NAMES.get(name, name), _setting(value)] for name, value in step.settings.items()],
        "weight": step.weight,
        "condition": step.condition,
        "property": step.property_name,
        "target": step.target,
        "children": [_step(child, ids) for child in step.children],
    }


def _setting(value: sound_events.Setting) -> str:
    if isinstance(value, bool):
        return "On" if value else "Off"
    if isinstance(value, float):
        return f"{value:.3g}"
    if isinstance(value, tuple):
        return f"{value[0]:.3g} to {value[1]:.3g}"
    if isinstance(value, slink.Curve):
        return f"Curve on {value.property_name}"
    if isinstance(value, slink.Reference):
        return f"Reference {value.kind}:{value.index}"
    return str(value)


def _number(value: Any) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None
