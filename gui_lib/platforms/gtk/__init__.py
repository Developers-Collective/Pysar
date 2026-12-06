from typing import Any

from .app_config import apply_name
from .appearance import system_prefers_dark
from .runtime import prepare_process

__all__ = ["WindowBackend", "apply_name", "prepare_process", "run", "system_prefers_dark"]


def __getattr__(name: str) -> Any:
    if name in ("WindowBackend", "run"):
        from . import backend

        return {"WindowBackend": backend.GtkWindowBackend, "run": backend.run}[name]

    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
