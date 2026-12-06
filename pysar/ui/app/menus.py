import contextvars
import threading
import weakref
from collections.abc import Callable
from typing import Any, TypeVar

from gui_lib import Application, MenuItem, Window, WindowPlatform

from pysar.ui.app.help_window import HelpWindow
from pysar.ui.app.last_session import LastSession
from pysar.ui.app.menu_commands import (
    COMMANDS,
    TABLE,
    PageContext,
    _combos,
    allows_title,
    menu_shortcut,
    menu_title,
    page_context,
    platform_name,
)
from pysar.ui.app.menu_contents import MenuContents
from pysar.ui.app.settings_window import SettingsWindow
from pysar.ui.app.sidebar_layout import SidebarLayouts
from pysar.ui.app.updates import Updates
from pysar.ui.reports.trail import Trail
from pysar.ui.sessions.archives import Archives

# The tests import the command table's helpers from here.
__all__ = ["COMMANDS", "Menus", "_combos", "allows_title", "menu_shortcut", "platform_name"]

T = TypeVar("T")


class Menus(MenuContents):
    """Manage app commands and their menus for the currently focused window.

    macOS uses the native menu bar. Other platforms display the same commands
    in the page's title bar. Menu labels and enabled states follow the active
    archive and the selection reported by its page.
    """

    def __init__(
        self,
        app: Application,
        window: Window,
        archives: Archives,
        settings: SettingsWindow,
        layouts: SidebarLayouts | None = None,
        last_session: LastSession | None = None,
        updates: Updates | None = None,
        help: HelpWindow | None = None,
        trail: Trail | None = None,
    ) -> None:
        self._app = app
        self._platform = platform_name(app.platform)

        # The first archives window, used until one is in front.
        self._window = window
        self._archives = archives
        self._settings = settings
        self._help = help
        self._layouts = layouts
        self._last_session = last_session
        self._updates = updates

        # Problem reports list the menu commands the user ran.
        self._trail = trail
        self._lock = threading.Lock()

        # Rebuild the menu only when its labels or command states change.
        self._shown: tuple[object, ...] | None = None

        # What each window's page last reported.
        self._pages: weakref.WeakKeyDictionary[Window, PageContext] = weakref.WeakKeyDictionary()

        # Builds collect items by command ID. The lock keeps simultaneous
        # builds from mixing their items.
        self._building = threading.RLock()
        self._built: dict[str, MenuItem] = {}

        if archives.recents is not None:
            archives.recents.changed.connect(lambda recents: self.update())

        # Undo and Redo include the names of the edits they act on.
        archives.changed.connect(lambda archives: self._refresh())
        if layouts is not None:
            layouts.changed.connect(lambda layouts: self._refresh())
        self.watch(window)

    def watch(self, window: Window) -> None:
        """Follow another archives window and let its page use the commands.

        Its focus decides which archive the items act on. Its maximized state
        switches the page menu's Maximize to Restore.
        """
        window.state_changed.connect(lambda window, state: self._refresh())
        expose = window.content.expose
        expose("desktop.runCommand", lambda args: self.run_command(args[0]))
        expose("desktop.getCommandStates", lambda args: self.command_states())
        expose("desktop.setCommandContext", lambda args: self.set_page_context(window, args[0]))

    def _front(self) -> Window:
        """Return the window the items act on."""
        return self._archives.front_window() or self._window

    def _page(self) -> PageContext:
        """Return what the front window's page shows."""
        return self._pages.get(self._front(), PageContext())

    def update(self) -> None:
        """Rebuild the app's menu from the current state."""
        with self._lock:
            self._shown = _in_front(self._titles)
            self._app.set_menu(_in_front(self.items))

    def _refresh(self) -> None:
        if _in_front(self._titles) != self._shown:
            self.update()

    def _titles(self) -> tuple[object, ...]:
        """Return the state used to detect changes in menu labels and commands.

        Ignore maximization on macOS because its Zoom menu title never changes.
        """
        maximized = self._front().state.maximized and self._app.platform is not WindowPlatform.MACOS
        return (
            *self._archives.edit_titles(),
            maximized,
            self._sidebar_shown(),
            self._page(),
        )

    def set_page_context(self, window: Window, payload: Any) -> None:
        """Record what a window's page shows and rebuild the menu if needed."""
        self._pages[window] = page_context(payload)
        self._refresh()

    def items(self) -> list[MenuItem]:
        return self._build()[0]

    def _build(self) -> tuple[list[MenuItem], dict[str, MenuItem]]:
        """Build the menu and map each command ID to its executable item."""
        with self._building:
            self._built = {}
            if self._platform == "mac":
                built = self._menu_bar()
            else:
                built = self._page_menu()

            return built, self._built

    def _command(
        self,
        command_id: str,
        action: Callable[[], Any] | None = None,
        *,
        title: str | None = None,
        enabled: bool | Callable[[], bool] = True,
        role: str | None = None,
        mac_role: str | None = None,
        items: tuple[MenuItem, ...] | None = None,
    ) -> MenuItem:
        """Build a command's item with its title and shortcut from the table.

        When mac_role is set on macOS, AppKit handles native menu activation.
        The supplied action still runs when the page requests the command.

        Raises:
            ValueError: If title isn't one the table has for the command.
        """
        command = COMMANDS[command_id]
        if title is None:
            title = menu_title(command, self._platform)
        if not allows_title(command, title):
            raise ValueError(f"{title!r} isn't a title of {command_id!r} in {TABLE.name}")

        shortcut = menu_shortcut(command, self._platform)
        action = self._noted(command_id, action)
        item = MenuItem(title, action, shortcut, enabled, items, role)
        self._built[command_id] = item
        if mac_role is not None and self._platform == "mac":
            return MenuItem(title, None, shortcut, enabled, items, mac_role)

        return item

    def _noted(self, command_id: str, action: Callable[[], Any] | None) -> Callable[[], Any] | None:
        """Wrap a menu action so the trail notes each run of it."""
        trail = self._trail
        if trail is None or action is None:
            return action

        def run() -> Any:
            with trail.doing(command_id):
                return action()

        return run

    def run_command(self, command_id: Any) -> bool:
        """Execute a host command requested by the page.

        Disabled commands and commands without an action are not executed.

        Returns:
            Whether the command ran.

        Raises:
            ValueError: If the ID does not identify a host command.
        """
        if not isinstance(command_id, str) or COMMANDS.get(command_id, {}).get("runs") != "host":
            raise ValueError(f"no command {command_id!r} runs in the host (see {TABLE.name})")

        _, commands = self._build()
        item = commands.get(command_id)
        if item is None or item.action is None or not item.is_enabled():
            return False

        item.action()
        return True

    def command_states(self) -> dict[str, dict[str, Any]]:
        """Return the title of each command Python owns and whether it can run.

        The page's command mode lists them, like
        {"file.save": {"enabled": True, "title": "Save"}}.
        """
        _, commands = self._build()
        states = {}
        for command_id, item in commands.items():
            if COMMANDS[command_id].get("runs") == "host":
                enabled = item.action is not None and item.is_enabled()
                states[command_id] = {"enabled": enabled, "title": item.title}

        return states


def _in_front(function: Callable[[], T]) -> T:
    """Run function outside any page call's context.

    calling_window() would otherwise return a background window whose page
    triggered the rebuild. The menu must follow the window that had focus last.
    """
    return contextvars.Context().run(function)
