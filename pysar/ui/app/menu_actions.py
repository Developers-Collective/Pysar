import logging
import threading
from typing import Any

from gui_lib import Application, Window

from pysar.ui.app.help_window import HelpWindow
from pysar.ui.app.settings_window import SettingsWindow
from pysar.ui.app.sidebar_layout import SidebarLayouts
from pysar.ui.app.updates import Updates
from pysar.ui.sessions.archives import Archives

logger = logging.getLogger(__name__)


class MenuActions:
    """Action handlers used by the app's menus.

    Menus sets the attributes below and provides _front().
    """

    _app: Application
    _archives: Archives
    _settings: SettingsWindow
    _help: HelpWindow | None
    _layouts: SidebarLayouts | None
    _updates: Updates | None

    def _front(self) -> Window:
        raise NotImplementedError

    def _dialog_focused(self) -> bool:
        """Whether the settings or the help window has keyboard focus."""
        return self._settings.focused or (self._help is not None and self._help.focused)

    def _check_for_updates(self) -> None:
        """Ask GitHub for a newer release off the UI thread.

        The front window's page shows a newer release with its release notes.
        A message box reports failures or confirms the app is up to date.
        """
        updates = self._updates
        assert updates is not None
        window = self._front()

        def check() -> None:
            try:
                found = updates.check(by_hand=True)
            except (OSError, ValueError) as error:
                logger.warning("couldn't check for updates: %s", error)

                if isinstance(error, OSError):
                    reason = "Pysar couldn't reach GitHub."
                else:
                    reason = "GitHub's answer couldn't be read."

                window.message_box("Couldn't check for updates", f"{reason} Try again later.", warning=True)
                return

            if found is None:
                window.message_box("Pysar is up to date", f"Version {updates.version} is the latest.")
            else:
                window.content.emit("desktop.updateRequested", found)

        threading.Thread(target=check, name="pysar-update-check", daemon=True).start()

    def _show_settings(self) -> None:
        self._settings.show(self._front())

    def _show_help(self, page: str) -> None:
        if self._help is not None:
            self._help.show(self._front(), page)

    def _sidebar_shown(self) -> bool:
        """Return whether the front window's left sidebar is visible."""
        if self._layouts is None:
            return False

        return self._layouts.shown(self._front())

    def _toggle_sidebar(self) -> None:
        """Ask the front window's page to toggle its sidebar.

        Does nothing while the settings or help window has keyboard focus.
        """
        if self._dialog_focused() or self._layouts is None:
            return

        self._layouts.toggle(self._front())

    def _ask_page(self, event: str, **payload: Any) -> None:
        """Emit a request to the front window's page for its active archive.

        Used for actions that need page state like the selection. Does nothing
        while the settings or help window has keyboard focus.
        """
        if self._dialog_focused():
            return

        self._front().content.emit(event, {"id": self._archives.active_id(), **payload})

    def _close(self) -> None:
        # Cmd+W must close a focused dialog before any archive tab behind it.
        if not self._close_dialog():
            self._archives.close_active()

    def _close_window(self) -> None:
        # Archives' closing handler prompts about unsaved work.
        if not self._close_dialog():
            self._front().close()

    def _close_dialog(self) -> bool:
        """Close the settings or help window if it has keyboard focus.

        Returns:
            Whether a window was closed.
        """
        if self._settings.focused:
            self._settings.close()
        elif self._help is not None and self._help.focused:
            self._help.close()
        else:
            return False

        return True

    def _quit(self) -> None:
        # The archives windows prompt about unsaved work before the app quits.
        self._app.quit()
