import threading
from pathlib import Path
from typing import Any
from weakref import WeakKeyDictionary

from gui_lib import Window
from pysar_core import Family, PysarCoreError

from pysar.ui.common import UserError, expose_rpcs, rpc
from pysar.ui.playback.previews import Previews
from pysar.ui.sessions.sessions import Session, SessionError, Sessions
from pysar.ui.wording.errors import failed, sentence


class AltoEvents:
    """Find Alto game audio projects and expose their events to the page.

    Projects are cached per session. Event selections can be inspected or
    registered with the shared player for static or live playback.
    """

    def __init__(self, sessions: Sessions, previews: Previews) -> None:
        self._sessions = sessions
        self._previews = previews
        self._projects: WeakKeyDictionary[Session, Any] = WeakKeyDictionary()
        self._lock = threading.RLock()

    def expose(self, window: Window) -> None:
        expose_rpcs(self, window)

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
            for session in list(self._projects):
                if session.id == session_id:
                    del self._projects[session]

    @rpc("desktop.getAltoEvents")
    def catalog(self, session_id: str) -> dict[str, Any]:
        """Return the events and global properties of an archive's project.

        available is False when the archive is not Alto or no project is
        found nearby. The lists are empty in that case.
        """
        try:
            project = self._project(self._sessions.get(session_id))
            if project is None:
                return {"available": False, "events": [], "globals": []}

            events = []
            for event in project.catalog.events.values():
                properties = [_property(prop) for prop in event.properties]
                events.append({"name": event.name, "nodes": len(event.nodes), "properties": properties})
            globals_ = [_property(prop) for prop in project.catalog.global_properties]
            return {"available": True, "events": events, "globals": globals_}
        except (PysarCoreError, OSError, ValueError, SessionError) as error:
            result = {"available": False, "events": [], "globals": []}
            result.update(failed(error))
            return result

    def _context(self, session_id: str, name: str, properties: Any, seed: Any) -> tuple[Any, Any]:
        session = self._sessions.get(session_id)
        if not isinstance(name, str) or not isinstance(properties, dict):
            raise TypeError(
                f"expected an event name and a property dict, got {type(name).__name__} and {type(properties).__name__}"
            )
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

    @rpc("desktop.getAltoEvent")
    def event(self, session_id: str, name: str, properties: Any, seed: int = 0) -> dict[str, Any]:
        """Return the layers an event selects for the given properties and seed.

        The result also holds the event's problems, warnings and duration in
        seconds. A selection failure returns a problem with no layers.
        """
        try:
            session, project, plan = self._plan(session_id, name, properties, seed)
            problems = list(plan.problems)
            duration = None
            if plan.layers and not problems:
                try:
                    with session.lock:
                        duration = project.duration(plan).seconds
                except (PysarCoreError, ValueError, OSError) as error:
                    problems.append(sentence(error))
            layers = []
            for layer in plan.layers:
                path = None
                if layer.path is not None:
                    path = str(layer.path)
                layers.append(
                    {
                        "key": layer.key,
                        "assetName": layer.asset_name,
                        "path": path,
                        "volume": layer.volume,
                        "pitch": layer.pitch,
                    }
                )

            return {
                "name": name,
                "layers": layers,
                "waiting": list(plan.waiting),
                "problems": problems,
                "warnings": list(plan.warnings),
                "duration": duration,
            }
        except (PysarCoreError, OSError, ValueError, TypeError, SessionError) as error:
            return {
                "name": name,
                "layers": [],
                "waiting": [],
                "problems": [sentence(error)],
                "warnings": [],
                "duration": None,
            }

    @rpc("desktop.prepareAltoEventPreview")
    def prepare(self, session_id: str, name: str, properties: Any, seed: int = 0) -> dict[str, Any]:
        """Register an event's initial selection to play, and return its token.

        The preview plays what the event selects for properties and seed. It
        doesn't follow later property changes. prepare_live() makes a preview
        that does.

        Returns:
            {"token": ..., "name": ..., "duration": ...} with seconds for
            duration, or {"error": ...} if the preview cannot be prepared.
        """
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
            return failed(error)

    @rpc("desktop.prepareAltoLivePreview")
    def prepare_live(self, session_id: str, name: str, properties: Any, seed: int = 0) -> dict[str, Any]:
        """Register an event preview whose properties can change as it plays.

        Returns:
            {"token": ..., "name": ...}, or {"error": ...}. update_live()
            changes the playing preview's properties by its token.
        """
        try:
            session, project = self._context(session_id, name, properties, seed)
            with session.lock:
                renderer = project.live_renderer(name, properties, seed=seed)
            token = self._previews.register_live_event(session.id, renderer)
            return {"token": token, "name": name}
        except (PysarCoreError, OSError, ValueError, TypeError, SessionError) as error:
            return failed(error)

    @rpc("desktop.updateAltoLivePreview")
    def update_live(self, session_id: str, token: str, properties: Any) -> dict[str, Any]:
        """Set the properties of a live preview that prepare_live() registered.

        Returns:
            {"error": None, "revision": ...} with the number of this update,
            or {"error": ...}.
        """
        try:
            if not isinstance(properties, dict):
                raise TypeError(f"live properties must be a dict, got {type(properties).__name__}")

            renderer = self._previews.live_event(session_id, token, updating=True)
            revision = renderer.update(properties)
            return {"error": None, "revision": revision}
        except (PysarCoreError, OSError, ValueError, TypeError, SessionError) as error:
            return failed(error)

    @rpc("desktop.getAltoLivePreview")
    def live_state(self, session_id: str, token: str) -> dict[str, Any]:
        """Return a live preview's playback state or an error report."""
        try:
            return self._previews.live_event_state(session_id, token)
        except (PysarCoreError, OSError, ValueError, TypeError, SessionError) as error:
            return failed(error)


def _property(prop: Any) -> dict[str, Any]:
    return {
        "id": prop.id,
        "kind": prop.kind,
        "initial": prop.initial,
        "name": prop.name,
        "nameHash": f"{prop.name_hash:08X}",
    }


def _project_near(path: Path) -> Path | None:
    # Bound the search to 12 ancestors, stopping at home or a ROM dump root.
    start = path
    if not path.is_dir():
        start = path.parent
    for directory in (start, *start.parents)[:12]:
        if directory == Path.home() or directory.parent == directory:
            break

        for folder in (
            directory,
            directory / "Sound",
            directory / "romfs" / "Sound",
            directory / "base" / "romfs" / "Sound",
        ):
            if (folder / "Bgm").is_dir() and any((folder / "Bgm").glob("bgm.Product.*.byml*")):
                return folder

        if any((directory / name).is_dir() for name in ("romfs", "RomFS", "exefs", "ExeFS")):
            break

    return None
