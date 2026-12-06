import logging
from typing import Any

from . import native

logger = logging.getLogger(__name__)


class OwnerActivation:
    """A mixin of Win32WindowBackend for windows with options.dialog_for."""

    _options: Any
    _hwnd: int

    def _closing(self) -> bool | None:
        keep_open: bool | None = super()._closing()  # type: ignore[misc]
        owner = self._options.dialog_for
        if keep_open is None and owner is not None and native.GetForegroundWindow() == self._hwnd:
            try:
                native.come_to_front(int(owner.native_window.Handle.ToInt64()))
            except Exception:
                logger.debug("couldn't activate the dialog's owner", exc_info=True)
        return keep_open
