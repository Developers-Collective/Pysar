"""Alto BGM events: the page's Events view.

AltoEvents finds the game audio project next to an Alto archive (a Bgm folder with
bgm.Product.*.byml) and exposes its event catalog to the page. An event plays either as
a snapshot of its initial selection or live, where the page can change its properties
while it plays. Both kinds play through Previews by a token.
"""

import threading
from pathlib import Path
from typing import Any
from weakref import WeakKeyDictionary

from pysar_core import Family, PysarCoreError

from gui_lib import Window
from pysar.ui.common import UserError
from pysar.ui.playback.previews import Previews
from pysar.ui.archives.sessions import Session, SessionError, Sessions


class AltoEvents:
    def __init__(self, sessions: Sessions, previews: Previews) -> None:
        self._sessions = sessions
        self._previews = previews
        self._projects: WeakKeyDictionary[Session, Any] = WeakKeyDictionary()
        self._lock = threading.RLock()

    def expose(self, window: Window) -> None:
        window.content.expose("desktop.getAltoEvents", lambda args: self.catalog(*args))
        window.content.expose("desktop.getAltoEvent", lambda args: self.event(*args))
        window.content.expose("desktop.prepareAltoEventPreview", lambda args: self.prepare(*args))
        window.content.expose("desktop.prepareAltoLivePreview", lambda args: self.prepare_live(*args))
        window.content.expose("desktop.updateAltoLivePreview", lambda args: self.update_live(*args))
        window.content.expose("desktop.getAltoLivePreview", lambda args: self.live_state(*args))

    def _project(self, session: Session) -> Any:
        if session.archive.family is not Family.ALTO:
            return None
        with self._lock:
            if session not in self._projects:
                root = _project_near(session.path)
                if root is None:
                    self._projects[session] = None
                else:
                    from pysar_core.game_audio.alto.project import Project
                    self._projects[session] = Project.open(root)
            return self._projects[session]

    def close_session(self, session_id: str) -> None:
        """Drop the game audio project of an archive whose tab closed."""
        with self._lock:
            for session in [session for session in self._projects if session.id == session_id]:
                del self._projects[session]

    def catalog(self, session_id: str) -> dict[str, Any]:
        try:
            project = self._project(self._sessions.get(session_id))
            if project is None:
                return {"available": False, "events": [], "globals": []}
            return {"available": True,
                    "events": [{"name": event.name, "nodes": len(event.nodes),
                                "properties": [_property(p) for p in event.properties]}
                               for event in project.catalog.events.values()],
                    "globals": [_property(p) for p in project.catalog.global_properties]}
        except (PysarCoreError, OSError, ValueError, SessionError) as error:
            return {"available": False, "events": [], "globals": [], "error": str(error)}

    def _context(self, session_id: str, name: str, properties: Any, seed: Any) -> tuple[Any, Any]:
        session = self._sessions.get(session_id)
        if not isinstance(name, str) or not isinstance(properties, dict):
            raise TypeError(f"expected an event name and a property dict, got {type(name).__name__} and "
                            f"{type(properties).__name__}")
        if type(seed) is not int or not 0 <= seed <= 0xFFFFFFFF:
            raise ValueError(f"seed must be an integer in 0-4294967295, got {seed!r}")
        project = self._project(session)
        if project is None:
            raise UserError("No game audio project was found beside this collection.")
        if name not in project.catalog.events:
            raise UserError("That game audio event is not in this project.")
        return session, project

    def _plan(self, session_id: str, name: str, properties: Any, seed: Any) -> tuple[Any, Any, Any]:
        session, project = self._context(session_id, name, properties, seed)
        with session.lock:
            plan = project.select(name, properties, seed=seed)
        return session, project, plan

    def event(self, session_id: str, name: str, properties: Any, seed: int = 0) -> dict[str, Any]:
        try:
            session, project, plan = self._plan(session_id, name, properties, seed)
            problems = list(plan.problems)
            duration = None
            if plan.layers and not problems:
                try:
                    with session.lock:
                        duration = project.duration(plan).seconds
                except (PysarCoreError, ValueError, OSError) as error:
                    problems.append(str(error))
            return {"name": name, "layers": [{"key": layer.key, "assetName": layer.asset_name,
                     "path": str(layer.path) if layer.path is not None else None,
                     "volume": layer.volume, "pitch": layer.pitch} for layer in plan.layers],
                    "waiting": list(plan.waiting), "problems": problems,
                    "warnings": list(plan.warnings), "duration": duration}
        except (PysarCoreError, OSError, ValueError, TypeError, SessionError) as error:
            return {"name": name, "layers": [], "waiting": [], "problems": [str(error)],
                    "warnings": [], "duration": None}

    def prepare(self, session_id: str, name: str, properties: Any, seed: int = 0) -> dict[str, Any]:
        try:
            session, project, plan = self._plan(session_id, name, properties, seed)
            if plan.problems:
                raise UserError("; ".join(plan.problems))
            if not plan.layers:
                raise UserError("This initial event selection has no active recordings.")
            with session.lock:
                duration = project.duration(plan)

            def renderer() -> Any:
                # The project caches archive handles that other calls share.
                with session.lock:
                    return project.renderer(plan)

            token = self._previews.register_event(session.id, renderer, duration)
            return {"token": token, "name": name, "duration": duration.seconds}
        except (PysarCoreError, OSError, ValueError, TypeError, SessionError) as error:
            return {"error": str(error)}

    def prepare_live(self, session_id: str, name: str, properties: Any, seed: int = 0) -> dict[str, Any]:
        try:
            session, project = self._context(session_id, name, properties, seed)
            with session.lock:
                renderer = project.live_renderer(name, properties, seed=seed)
            token = self._previews.register_live_event(session.id, renderer)
            return {"token": token, "name": name}
        except (PysarCoreError, OSError, ValueError, TypeError, SessionError) as error:
            return {"error": str(error)}

    def update_live(self, session_id: str, token: str, properties: Any) -> dict[str, Any]:
        try:
            if not isinstance(properties, dict):
                raise TypeError(f"live properties must be a dict, got {type(properties).__name__}")
            revision = self._previews.live_event(session_id, token, updating=True).update(properties)
            return {"error": None, "revision": revision}
        except (PysarCoreError, OSError, ValueError, TypeError, SessionError) as error:
            return {"error": str(error)}

    def live_state(self, session_id: str, token: str) -> dict[str, Any]:
        try:
            return self._previews.live_event_state(session_id, token)
        except (PysarCoreError, OSError, ValueError, TypeError, SessionError) as error:
            return {"error": str(error)}


def _property(prop: Any) -> dict[str, Any]:
    return {"id": prop.id, "kind": prop.kind, "initial": prop.initial, "name": prop.name,
            "nameHash": f"{prop.name_hash:08X}"}


def _project_near(path: Path) -> Path | None:
    # Walks up at most 12 folders and stops at the home folder or a ROM dump root.
    start = path if path.is_dir() else path.parent
    for directory in (start, *start.parents)[:12]:
        if directory == Path.home() or directory.parent == directory:
            break
        for folder in (directory, directory / "Sound", directory / "romfs" / "Sound",
                       directory / "base" / "romfs" / "Sound"):
            if (folder / "Bgm").is_dir() and any((folder / "Bgm").glob("bgm.Product.*.byml*")):
                return folder
        if any((directory / name).is_dir() for name in ("romfs", "RomFS", "exefs", "ExeFS")):
            break
    return None
