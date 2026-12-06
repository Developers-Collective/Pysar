import threading
import time
from collections.abc import Callable
from contextvars import ContextVar
from functools import partial
from typing import TYPE_CHECKING, Any

from .events import Event

if TYPE_CHECKING:
    from .backend import ContentBackend
    from .window import Window

Method = Callable[..., Any]

_caller: ContextVar["Window | None"] = ContextVar("gui_lib_caller", default=None)


class MissingMethod(LookupError):
    """Raised when a page calls a method not exposed to it."""


def calling_window() -> "Window | None":
    """Return the window whose page called the active method, or None."""
    return _caller.get()


class Content:
    """Methods exposed to a window's web page and events sent to it.

    call_started hears (method) before an exposed method runs. call_ended
    hears (method, seconds, error) once the method returned or raised, where
    error is None if it returned. Both run on the thread of the call.
    """

    def __init__(self, backend: "ContentBackend", window: "Window | None" = None) -> None:
        self._backend = backend
        self._window = window
        self._methods: dict[str, Method] = {}
        self._lock = threading.Lock()
        self.call_started = Event("call_started")
        self.call_ended = Event("call_ended")

    def load_url(self, url: str) -> None:
        self._backend.load_url(url)

    def load_html(self, html: str) -> None:
        self._backend.load_html(html)

    def expose(self, name: str, method: Method | None = None) -> Any:
        """Let the page call a method by name.

        Methods take the page's named parameters and run outside the GUI
        thread, so they may block.
        """
        if method is None:
            return partial(self.expose, name)

        with self._lock:
            self._methods[name] = method

        return method

    def emit(self, event: str, payload: Any = None) -> None:
        """Send an event to the page from any thread without waiting for it."""
        self._backend.emit(event, payload)

    def dispatch(self, method: str, params: dict[str, Any] | None) -> Any:
        """Run an exposed method called by the page and return its result."""
        with self._lock:
            function = self._methods.get(method)

        if function is None:
            raise MissingMethod(f"No method {method!r} is exposed to the page.")

        token = _caller.set(self._window)
        self.call_started.emit(method)
        started = time.perf_counter()
        error: BaseException | None = None
        try:
            return function(**(params or {}))
        except BaseException as raised:
            error = raised
            raise
        finally:
            _caller.reset(token)
            self.call_ended.emit(method, time.perf_counter() - started, error)
