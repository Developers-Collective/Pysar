"""Build the app's menu and its shortcuts.

Menus builds the macOS menu bar and, on Windows and Linux, the menu the page shows from its
title bar (web/src/shell/AppMenu.tsx). Both come from the same items here so they can't
drift apart.

With several archives windows the items act on the front window (Archives.front_window).
On Windows and Linux that's the window whose page ran the item. On macOS the menu bar
belongs to the whole app, so it's the window that had focus last.

Some titles depend on state: Undo/Redo name the edit they'd undo, Turn On/Off Safe Mode
follows the active archive and Show/Hide Sidebar follows the front window's last reported
layout (app/sidebar_layout.py). The menu is rebuilt when any of them changes.

Inside a text field Undo, Redo, Copy and Paste use the field's own roles (gui_lib), so Cmd+Z
undoes typing and not the archive's last edit. Outside one, Copy and Paste act on the sound
list's selection through the front window's page (views/pasting/).
"""

import contextvars
import threading
import webbrowser
from collections.abc import Callable
from functools import partial
from typing import TypeVar

from gui_lib import SEPARATOR, Application, MenuItem, Window, WindowPlatform

from pysar.ui.archives.archive_names import qualifiers
from pysar.ui.archives.archives import Archives
from pysar.ui.app.last_session import LastSession
from pysar.ui.app.settings_window import SettingsWindow
from pysar.ui.app.updates import Updates
from pysar.ui.app.sidebar_layout import SidebarLayouts

PROJECT = "https://github.com/Developers-Collective/Pysar"
T = TypeVar("T")


class Menus:
    def __init__(self, app: Application, window: Window, archives: Archives, settings: SettingsWindow,
                 layouts: SidebarLayouts | None = None, last_session: LastSession | None = None,
                 updates: Updates | None = None) -> None:
        self._app = app
        # The first archives window, used until one is in front
        self._window = window
        self._archives = archives
        self._settings = settings
        # Labels View's Show/Hide Sidebar
        self._layouts = layouts
        self._last_session = last_session
        self._updates = updates
        self._lock = threading.Lock()
        # The titles' inputs at the last build. The menu is rebuilt only when they change.
        self._shown: tuple[object, ...] | None = None
        # Open Recent lists the recents
        if archives.recents is not None:
            archives.recents.changed.connect(lambda recents: self.update())
        # Undo and Redo name the edit they'd undo
        archives.changed.connect(lambda archives: self._refresh())
        if layouts is not None:
            layouts.changed.connect(lambda layouts: self._refresh())
        self.watch(window)

    def watch(self, window: Window) -> None:
        """Follow another archives window's state.

        Its focus decides which archive the items act on. Its maximized state switches the
        page menu's Maximize to Restore.
        """
        window.state_changed.connect(lambda window, state: self._refresh())

    def _front(self) -> Window:
        """Get the window the items act on."""
        return self._archives.front_window() or self._window

    def update(self) -> None:
        """Rebuild the app's menu from the current state."""
        # The menu bar takes the items in the order they're built
        with self._lock:
            self._shown = _in_front(self._titles)
            self._app.set_menu(_in_front(self.items))

    def _refresh(self) -> None:
        if _in_front(self._titles) != self._shown:
            self.update()

    def _titles(self) -> tuple[object, ...]:
        """Collect what the items' titles depend on.

        Maximized only counts off macOS. The menu bar's Zoom never changes its title.
        """
        maximized = self._front().state.maximized and self._app.platform is not WindowPlatform.MACOS
        return *self._archives.edit_titles(), self._archives.active_safe_mode(), maximized, self._sidebar_shown()

    def items(self) -> list[MenuItem]:
        mac = self._app.platform is WindowPlatform.MACOS
        file = self._file_items()
        edit = self._edit_items()
        view = self._view_items(mac)
        settings = MenuItem("Settings…", self._show_settings, "CmdOrCtrl+,")
        # Moves the active tab to a new window. The page hands it over (Archives.request_detach).
        # Safari's name for it. Safari has no shortcut so ⌘⇧N is free here.
        move_tab = MenuItem("Move tab to new window", self._archives.request_detach, "CmdOrCtrl+Shift+N",
                            enabled=self._several_tabs)
        if not mac:
            return self._page_menu(file, edit, view, settings, move_tab)
        return self._menu_bar(file, edit, view, settings, move_tab)

    def _tab_open(self) -> bool:
        return self._archives.active_id() is not None

    def _archives_in_front(self) -> bool:
        # Not while the settings window has keyboard focus
        return not self._settings.focused

    def _several_tabs(self) -> bool:
        return self._archives_in_front() and self._archives.tab_count() > 1

    def _file_items(self) -> list[MenuItem]:
        archives = self._archives
        tab_open = self._tab_open
        return [
            MenuItem("Open…", archives.open_archive, "CmdOrCtrl+O"),
            # For archives that are folders, like a JAudio2 AudioRes
            MenuItem("Open folder…", archives.open_folder, "CmdOrCtrl+Shift+O"),
            MenuItem("Open recent", items=self._recent_items()),
            *self._restore_items(),
            SEPARATOR,
            MenuItem("Save", archives.save_active, "CmdOrCtrl+S", enabled=tab_open),
            MenuItem("Save as…", partial(archives.save_active, save_as=True), "CmdOrCtrl+Shift+S", enabled=tab_open),
            SEPARATOR,
            # The page's export sheet takes the sound list's selection (web/src/exporting/ExportSheet.tsx)
            MenuItem("Export sounds…", partial(self._ask_page, "desktop.exportSoundsRequested"), "CmdOrCtrl+E",
                     enabled=tab_open),
            # The page shows what applies first (web/src/views/PatchSheet.tsx)
            MenuItem("Apply patch…", partial(self._ask_page, "desktop.applyPatchRequested"), enabled=tab_open),
            MenuItem("Export patch…", partial(self._ask_page, "desktop.exportPatchRequested"), enabled=tab_open),
            SEPARATOR,
            MenuItem("Close tab", self._close, "CmdOrCtrl+W", enabled=lambda: tab_open() or self._settings.focused),
        ]

    def _edit_items(self) -> tuple[MenuItem, ...]:
        archives = self._archives
        archives_in_front = self._archives_in_front
        undo, redo = archives.edit_titles()
        # Ctrl+Y is the Windows convention, also in its text fields
        redo_key = "Ctrl+Y" if self._app.platform is WindowPlatform.WIN32 else "CmdOrCtrl+Shift+Z"
        return (
            MenuItem(undo, archives.undo, "CmdOrCtrl+Z", role="undo",
                     enabled=lambda: archives_in_front() and archives.can_undo()),
            MenuItem(redo, archives.redo, redo_key, role="redo",
                     enabled=lambda: archives_in_front() and archives.can_redo()),
            SEPARATOR,
            # Without these items macOS text fields get no Cmd+C, Cmd+V and so on.
            # Outside a text field Copy and Paste act on the sound list.
            MenuItem("Cut", role="cut", shortcut="CmdOrCtrl+X"),
            MenuItem("Copy", self._copy_sounds, "CmdOrCtrl+C", role="copy", enabled=archives_in_front),
            MenuItem("Paste", self._paste_sounds, "CmdOrCtrl+V", role="paste", enabled=archives_in_front),
            MenuItem("Select all", role="selectAll", shortcut="CmdOrCtrl+A"),
            SEPARATOR,
            self._safe_mode_item(),
        )

    def _view_items(self, mac: bool) -> list[MenuItem]:
        archives = self._archives
        archives_in_front, several_tabs = self._archives_in_front, self._several_tabs
        # Scrolls the list to the selected sound. ⌘J as in macOS's Jump to Selection.
        # Nothing else in the app or the sequence editor uses it.
        reveal = MenuItem("Reveal selected sound", self._reveal_sound, "CmdOrCtrl+J",
                          enabled=lambda: archives_in_front() and self._tab_open())
        # The front window's page shows or hides its sidebar (web/src/sidebar).
        # ⌃⌘S is the macOS shortcut. Elsewhere Ctrl+B as in VS Code.
        sidebar = MenuItem("Hide sidebar" if self._sidebar_shown() else "Show sidebar", self._toggle_sidebar,
                           "Ctrl+Cmd+S" if mac else "Ctrl+B", enabled=archives_in_front)
        # Safari's names and keys on macOS. There the page handles Ctrl+Tab (useTabShortcuts).
        view = [
            sidebar,
            SEPARATOR,
            reveal,
            SEPARATOR,
            MenuItem("Show previous tab" if mac else "Previous tab", partial(archives.select_adjacent, -1),
                     "Cmd+Shift+[" if mac else "Ctrl+Shift+Tab", enabled=several_tabs),
            MenuItem("Show next tab" if mac else "Next tab", partial(archives.select_adjacent, 1),
                     "Cmd+Shift+]" if mac else "Ctrl+Tab", enabled=several_tabs),
            SEPARATOR,
            # AppKit switches the title between Enter and Exit Full Screen itself
            MenuItem("Enter full screen", role="fullscreen", shortcut="Ctrl+Cmd+F") if mac
            else MenuItem("Full screen", lambda: self._front().toggle_fullscreen(), "F11"),
        ]
        if self._app.debug:
            view += [SEPARATOR, MenuItem("Developer tools", lambda: self._front().show_devtools(),
                                         "Cmd+Alt+I" if mac else "Ctrl+Shift+I")]
        return view

    def _page_menu(self, file: list[MenuItem], edit: tuple[MenuItem, ...], view: list[MenuItem],
                   settings: MenuItem, move_tab: MenuItem) -> list[MenuItem]:
        """Build the page's title bar menu for Windows and Linux."""
        front = self._front()
        window = (
            MenuItem("Minimize", lambda: self._front().minimize()),
            MenuItem("Restore" if front.state.maximized else "Maximize", lambda: self._front().toggle_maximize()),
            SEPARATOR,
            move_tab,
        )
        # One menu with File's items first, the other menus as submenus and the app's items last
        return [*file, SEPARATOR, MenuItem("Edit", items=edit), MenuItem("View", items=tuple(view)),
                MenuItem("Window", items=window), MenuItem("Help", items=self._help_items()), SEPARATOR, settings,
                SEPARATOR,
                MenuItem("Quit", self._quit, "CmdOrCtrl+Q")]

    def _menu_bar(self, file: list[MenuItem], edit: tuple[MenuItem, ...], view: list[MenuItem],
                  settings: MenuItem, move_tab: MenuItem) -> list[MenuItem]:
        """Build the macOS menu bar."""
        name = self._app.name
        return [
            MenuItem(name, items=(
                MenuItem(f"About {name}", role="about"),
                SEPARATOR,
                settings,
                SEPARATOR,
                MenuItem("Services", role="services", items=()),
                SEPARATOR,
                MenuItem(f"Hide {name}", role="hide", shortcut="Cmd+H"),
                MenuItem("Hide others", role="hideOthers", shortcut="Cmd+Alt+H"),
                MenuItem("Show all", role="showAll"),
                SEPARATOR,
                # AppKit asks the windows first (Application.quit) so unsaved work gets a prompt
                MenuItem(f"Quit {name}", role="quit", shortcut="Cmd+Q"),
            )),
            # Not AppKit's performClose:. gui_lib can't tell that apart from quitting,
            # which would prompt about every window's unsaved work.
            MenuItem("File", items=(*file, MenuItem("Close window", self._close_window, "Cmd+Shift+W"))),
            MenuItem("Edit", items=edit),
            MenuItem("View", items=tuple(view)),
            MenuItem("Window", role="window", items=(
                MenuItem("Minimize", role="minimize", shortcut="Cmd+M"),
                MenuItem("Zoom", role="zoom"),
                SEPARATOR,
                move_tab,
                SEPARATOR,
                MenuItem("Bring all to front", role="front"),
            )),
            # macOS adds its menu item search here
            MenuItem("Help", role="help", items=self._help_items()),
        ]

    def _restore_items(self) -> tuple[MenuItem, ...]:
        """Restore Previous Session, while the last run's tabs can still be opened again (app/last_session.py)."""
        last_session = self._last_session
        if last_session is None:
            return ()
        return (MenuItem("Restore previous session", lambda: last_session.restore(self._front()),
                         enabled=lambda: last_session.offer() is not None),)

    def _help_items(self) -> tuple[MenuItem, ...]:
        project = MenuItem("View source", partial(webbrowser.open, PROJECT))
        if self._updates is None:
            return (project,)
        return project, SEPARATOR, MenuItem("Check for updates…", self._check_for_updates)

    def _check_for_updates(self) -> None:
        """Ask GitHub off the UI thread and say what it found in the front window."""
        updates = self._updates
        assert updates is not None
        window = self._front()
        name = self._app.name

        def check() -> None:
            try:
                found = updates.check(by_hand=True)
            except (OSError, ValueError) as error:
                window.message_box("Couldn't check for updates", f"Couldn't check for updates: {error}. Try again later.", warning=True)
                return
            if found is None:
                window.message_box("Up to date", f"Version {updates.version}")
            elif window.message_box(f"Version {found['version']} available", f"Current version: {found['current']}",
                                    ("Download", "Later"), default=0, cancel=1) == 0:
                webbrowser.open(found["url"])

        threading.Thread(target=check, name="pysar-update-check", daemon=True).start()

    def _recent_items(self) -> tuple[MenuItem, ...]:
        recents = self._archives.recents
        entries = recents.entries() if recents is not None else []
        labels = [f"{recent.game} — {recent.path.name}" if recent.game else recent.path.name for recent in entries]
        # Same labels get the piece of their path that tells them apart, like the tabs
        found = qualifiers({index: (label, recent.path) for index, (label, recent) in enumerate(zip(labels, entries))})
        items = [MenuItem(f"{label} ({found[index]})" if index in found else label,
                          partial(self._archives.open_recent, str(recent.path)))
                 for index, (label, recent) in enumerate(zip(labels, entries))]
        clear = MenuItem("Clear recent list", self._archives.clear_recents, enabled=bool(items))
        return (*items, SEPARATOR, clear) if items else (clear,)

    def _safe_mode_item(self) -> MenuItem:
        """Build Turn On/Off Safe Mode for the active archive.

        Turning it off asks first (Archives.set_safe_mode). Disabled while the settings
        window has keyboard focus.
        """
        on = self._archives.active_safe_mode()
        return MenuItem("Turn on safe mode" if on is False else "Turn off safe mode",
                        partial(self._archives.set_active_safe_mode, on is False),
                        enabled=lambda: on is not None and not self._settings.focused)

    def _show_settings(self) -> None:
        self._settings.show(self._front())

    def _sidebar_shown(self) -> bool:
        """Whether the front window's left sidebar shows."""
        return self._layouts.shown(self._front()) if self._layouts is not None else False

    def _toggle_sidebar(self) -> None:
        """Ask the front window's page to toggle its sidebar.

        Does nothing while the settings window has keyboard focus.
        """
        if self._settings.focused or self._layouts is None:
            return
        self._layouts.toggle(self._front())

    def _reveal_sound(self) -> None:
        """Ask the front window's page to scroll to the selected sound."""
        self._ask_page("desktop.revealSoundRequested")

    def _copy_sounds(self) -> None:
        """Ask the front window's page to copy the selected sounds.

        The page hands them to Pasting.copy for a later Paste.
        """
        self._ask_page("desktop.copySoundsRequested")

    def _paste_sounds(self) -> None:
        """Ask the front window's page to paste the last copied sounds into its archive."""
        self._ask_page("desktop.pasteSoundsRequested")

    def _ask_page(self, event: str) -> None:
        """Emit a request to the front window's page for its active archive.

        Used for actions that need page state like the selection. Does nothing while the
        settings window has keyboard focus.
        """
        if self._settings.focused:
            return
        self._front().content.emit(event, {"id": self._archives.active_id()})

    def _close(self) -> None:
        # ⌘W closes the settings window when it's in front, not a tab behind it
        if self._settings.focused:
            self._settings.close()
        else:
            self._archives.close_active()

    def _close_window(self) -> None:
        # Archives' closing handler prompts about unsaved work
        if self._settings.focused:
            self._settings.close()
        else:
            self._front().close()

    def _quit(self) -> None:
        # The archives windows prompt about unsaved work before the app quits
        self._app.quit()


def _in_front(function: Callable[[], T]) -> T:
    """Run function outside any page call's context.

    calling_window() would otherwise return a background window whose page triggered the
    rebuild. The menu must follow the window that had focus last.
    """
    return contextvars.Context().run(function)
