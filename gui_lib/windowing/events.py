import logging
import threading
from collections.abc import Callable
from typing import Any

logger = logging.getLogger(__name__)

Handler = Callable[..., Any]


class Event:
    """A named list of callbacks invoked in connection order.

    A failing handler logs its traceback and doesn't block or stop later ones.
    """

    def __init__(self, name: str) -> None:
        self._name = name
        self._handlers: list[Handler] = []
        self._lock = threading.Lock()

    def connect(self, handler: Handler) -> Callable[[], None]:
        """Add handler and return a function that disconnects it."""
        with self._lock:
            self._handlers.append(handler)
        return lambda: self.disconnect(handler)

    def disconnect(self, handler: Handler) -> None:
        with self._lock:
            if handler in self._handlers:
                self._handlers.remove(handler)

    def emit(self, *args: Any) -> list[Any]:
        """Call every handler and return each result, or None if it raised."""
        with self._lock:
            handlers = list(self._handlers)

        results = []
        for handler in handlers:
            try:
                results.append(handler(*args))
            except Exception:  # I know this is bad but idc
                logger.exception("a %s handler failed", self._name)
                results.append(None)

        return results
