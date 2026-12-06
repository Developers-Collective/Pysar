import webbrowser
from collections.abc import Callable
from functools import partial
from typing import Any

from gui_lib import SEPARATOR, MenuItem

from pysar.ui.app.last_session import LastSession
from pysar.ui.app.menu_actions import MenuActions
from pysar.ui.app.menu_commands import PageContext
from pysar.ui.sessions.archive_names import qualifiers

PROJECT = "https://github.com/Developers-Collective/Pysar"


class MenuContents(MenuActions):
    """Menu definitions shared by the native menu bar and the page's menus.

    MenuActions supplies action handlers. Menus initializes the service
    references and provides the command builder and current window context.
    """

    _platform: str
    _last_session: LastSession | None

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
        raise NotImplementedError

    def _page(self) -> PageContext:
        raise NotImplementedError

    def _tab_open(self) -> bool:
        return self._archives.active_id() is not None

    def _archive_open(self) -> bool:
        """Whether the active tab is an archive.

        A single sound file's tab has no patches, checks or other sounds.
        """
        return self._tab_open() and not self._archives.active_is_file()

    def _archives_in_front(self) -> bool:
        return not self._dialog_focused()

    def _several_tabs(self) -> bool:
        return self._archives_in_front() and self._archives.tab_count() > 1

    def _on_sounds(self) -> bool:
        """Return whether the visible sound list has any selected sounds."""
        return self._tab_open() and self._page().selected

    def _on_sound(self) -> bool:
        """Whether the front window's sound list has one sound selected."""
        return self._tab_open() and self._page().single

    def _on_sequence(self) -> bool:
        """Whether the front window's sound list has one sequence selected."""
        return self._tab_open() and self._page().sequence

    def _playable(self) -> bool:
        """Whether the front window's page has a sound to play.

        The player holds one, or the sound list has sounds selected.
        """
        return self._tab_open() and (self._page().sound or self._page().selected)

    def _file_items(self) -> list[MenuItem]:
        """Build the File menu's items that every platform has.

        macOS closes right below Open, as its apps do. Windows and Linux
        close at the end of the menu after Settings.
        """
        archives = self._archives
        command, ask = self._command, self._ask_page
        items = [
            command("file.new", items=self._new_items()),
            SEPARATOR,
            command("file.open", archives.open_archive),
            command("file.openFolder", archives.open_folder),
            command("file.openRecent", items=self._recent_items()),
            *self._restore_items(),
            SEPARATOR,
        ]
        if self._platform == "mac":
            # Not AppKit's performClose:. gui_lib can't distinguish it from
            # quitting. Quitting prompts about every window's unsaved work.
            items.extend([self._close_tab(), command("file.closeWindow", self._close_window), SEPARATOR])

        items.extend(
            [
                command("file.save", archives.save_active, enabled=self._tab_open),
                command("file.saveAs", partial(archives.save_active, save_as=True), enabled=self._tab_open),
                SEPARATOR,
                command("file.exportSounds", partial(ask, "desktop.exportSoundsRequested"), enabled=self._tab_open),
                command(
                    "file.addToArchive",
                    partial(ask, "desktop.addToArchiveRequested"),
                    enabled=archives.active_is_file,
                ),
                SEPARATOR,
                command("file.applyPatch", partial(ask, "desktop.applyPatchRequested"), enabled=self._archive_open),
                command("file.exportPatch", partial(ask, "desktop.exportPatchRequested"), enabled=self._archive_open),
                command(
                    "file.checkArchive",
                    partial(ask, "desktop.checkArchiveRequested"),
                    enabled=self._archive_open,
                ),
            ]
        )

        return items

    def _new_items(self) -> tuple[MenuItem, ...]:
        """Build File's New submenu.

        Sound adds a sound to the open archive. The other items each open a
        tab of their own: an empty archive, or a file made from audio.
        """
        command, ask = self._command, self._ask_page

        return (
            command(
                "file.newSound",
                partial(ask, "desktop.newSoundRequested"),
                title="Sound…",
                enabled=self._archive_open,
            ),
            SEPARATOR,
            command("file.newArchive", partial(ask, "desktop.newArchiveRequested"), title="Archive…"),
            command("file.newStreamFile", partial(ask, "desktop.newStreamFileRequested"), title="Stream file…"),
            command("file.newWaveFile", partial(ask, "desktop.newWaveFileRequested"), title="Wave file…"),
        )

    def _close_tab(self) -> MenuItem:
        return self._command("file.closeTab", self._close, enabled=lambda: self._tab_open() or self._dialog_focused())

    def _edit_items(self) -> tuple[MenuItem, ...]:
        archives = self._archives
        command = self._command
        undo, redo = archives.edit_titles()
        copy = partial(self._ask_page, "desktop.copySoundsRequested")
        paste = partial(self._ask_page, "desktop.pasteSoundsRequested")

        return (
            command(
                "edit.undo",
                archives.undo,
                title=undo,
                role="undo",
                enabled=lambda: self._archives_in_front() and archives.can_undo(),
            ),
            command(
                "edit.redo",
                archives.redo,
                title=redo,
                role="redo",
                enabled=lambda: self._archives_in_front() and archives.can_redo(),
            ),
            SEPARATOR,
            # Without these items macOS text fields get no Cmd+C, Cmd+V and so
            # on. Outside a text field Copy and Paste act on the sound list.
            command("edit.cut", role="cut"),
            command("edit.copy", copy, role="copy", enabled=self._archives_in_front),
            command("edit.paste", paste, role="paste", enabled=self._archives_in_front),
            command("edit.selectAll", role="selectAll"),
            SEPARATOR,
            self._page_command("edit.find", enabled=self._tab_open),
            self._page_command("edit.commands"),
        )

    def _view_items(self) -> list[MenuItem]:
        page = self._page()
        command, ask = self._command, self._page_command
        view = [ask("view.sounds", enabled=self._tab_open)]
        players = "Players"
        if page.family == "Alto":
            players = "Mix"
            view.append(ask("view.events", enabled=self._tab_open))
        else:
            view.extend([ask("view.banks", enabled=self._tab_open), ask("view.waves", enabled=self._tab_open)])
            if (page.family or "").startswith("JAudio"):
                players = "Categories"

        view.extend(
            [
                ask("view.groups", enabled=self._tab_open),
                ask("view.players", title=players, enabled=self._tab_open),
                ask("view.history", enabled=self._tab_open),
                ask("view.problems", enabled=self._tab_open),
            ]
        )

        # The front window's page shows or hides its sidebar. The shortcut is
        # Ctrl+Cmd+S on macOS and Ctrl+B elsewhere, as in VS Code.
        sidebar = command(
            "view.sidebar",
            self._toggle_sidebar,
            enabled=self._archives_in_front,
            title="Hide sidebar" if self._sidebar_shown() else "Show sidebar",
        )
        details_title = "Hide details" if page.details else "Show details"

        # The page broadcasts this setting to all archive windows.
        status_title = "Hide status bar" if page.status_bar else "Show status bar"

        view.extend(
            [
                SEPARATOR,
                sidebar,
                ask("view.details", title=details_title),
                ask("view.statusBar", title=status_title),
                SEPARATOR,
                # AppKit supplies the Enter or Exit full screen title.
                command("view.fullScreen", lambda: self._front().toggle_fullscreen(), mac_role="fullscreen"),
            ]
        )
        if self._app.debug:
            view.extend([SEPARATOR, command("view.devtools", lambda: self._front().show_devtools())])

        return view

    def _go_items(self) -> tuple[MenuItem, ...]:
        ask = self._page_command

        return (
            ask("view.back", enabled=lambda: self._page().back),
            ask("view.forward", enabled=lambda: self._page().forward),
            SEPARATOR,
            # Cmd+J is the macOS shortcut for Jump to Selection.
            self._command(
                "view.reveal",
                partial(self._ask_page, "desktop.revealSoundRequested"),
                enabled=lambda: self._archives_in_front() and self._tab_open(),
            ),
        )

    def _sound_items(self) -> tuple[MenuItem, ...]:
        """Build the Sound menu for the sound list's selection.

        The items come in the order of the sound's right-click menu. Play,
        Copy, Export sounds and New sound keep their places in the other
        menus.
        """
        ask = self._page_command

        # Duplicate and Delete take every selected sound. The others take one
        # sound, and two of them only a sequence.
        one = partial(ask, enabled=self._on_sound)
        sequence = partial(ask, enabled=self._on_sequence)
        several = partial(ask, enabled=self._on_sounds)

        # A sequence's own file holds notes. Its audio is its banks' waves.
        replace_title = "Replace notes…" if self._page().sequence else "Replace audio…"

        return (
            sequence("sound.openEditor"),
            one("sound.replace", title=replace_title),
            sequence("sound.replaceWaves"),
            one("sound.changeKind"),
            SEPARATOR,
            several("sound.duplicate"),
            one("sound.rename"),
            several("sound.delete"),
            SEPARATOR,
            one("sound.findUsages"),
        )

    def _tab_items(self) -> tuple[MenuItem, ...]:
        """Build the Window menu's items for the front window's tabs."""
        archives = self._archives
        command = self._command

        # The tab items use Safari's names and keys on macOS. The page handles
        # Ctrl+Tab. Move tab to new window asks the page to hand the active tab
        # over. Safari has no shortcut for this action, so Cmd+Shift+N is free.
        return (
            command("view.previousTab", partial(archives.select_adjacent, -1), enabled=self._several_tabs),
            command("view.nextTab", partial(archives.select_adjacent, 1), enabled=self._several_tabs),
            command("window.moveTab", archives.request_detach, enabled=self._several_tabs),
        )

    def _playback_items(self) -> tuple[MenuItem, ...]:
        """Build the Playback menu for the front window's player."""
        page = self._page()
        ask = self._page_command
        play_title = "Pause" if page.playing else "Play"
        loop_title = "Turn off loop" if page.looping else "Turn on loop"
        autoplay_title = "Turn off autoplay" if page.autoplay else "Turn on autoplay"

        return (
            ask("playback.toggle", title=play_title, enabled=self._playable),
            ask("playback.fromStart", enabled=self._playable),
            ask("playback.stop", enabled=lambda: self._page().sound),
            SEPARATOR,
            ask("playback.previous", enabled=lambda: self._page().previous),
            ask("playback.next", enabled=lambda: self._page().next),
            SEPARATOR,
            ask("playback.loop", title=loop_title),
            ask("playback.autoplay", title=autoplay_title),
        )

    def _page_command(
        self, command_id: str, *, title: str | None = None, enabled: bool | Callable[[], bool] = True
    ) -> MenuItem:
        """Create a menu item that requests a command in the front window.

        Activation sends desktop.commandRequested to the page. The item is
        disabled while the settings or help window has focus.
        """
        action = partial(self._ask_page, "desktop.commandRequested", command=command_id)

        def available() -> bool:
            if not self._archives_in_front():
                return False

            if callable(enabled):
                return enabled()

            return enabled

        return self._command(command_id, action, title=title, enabled=available)

    def _shared_menus(self) -> list[MenuItem]:
        """Build the menus between File and Window, alike on every platform."""
        return [
            MenuItem("Edit", items=self._edit_items()),
            MenuItem("View", items=tuple(self._view_items())),
            MenuItem("Go", items=self._go_items()),
            MenuItem("Sound", items=self._sound_items()),
            MenuItem("Playback", items=self._playback_items()),
        ]

    def _page_menu(self) -> list[MenuItem]:
        """Build the page's title bar menu for Windows and Linux."""
        command = self._command
        front = self._front()
        window = (
            command("window.minimize", lambda: self._front().minimize()),
            command(
                "window.maximize",
                lambda: self._front().toggle_maximize(),
                title="Restore" if front.state.maximized else "Maximize",
            ),
            SEPARATOR,
            *self._tab_items(),
        )

        # File ends with the app's items, as in VS Code and Notepad.
        app = (
            SEPARATOR,
            command("app.settings", self._show_settings),
            SEPARATOR,
            self._close_tab(),
            command("app.quit", self._quit),
        )
        about = (*self._update_items(), command("help.about", partial(self._show_help, "about")))

        return [
            MenuItem("File", items=(*self._file_items(), *app)),
            *self._shared_menus(),
            MenuItem("Window", items=window),
            MenuItem("Help", items=(*self._help_items(), SEPARATOR, *about)),
        ]

    def _menu_bar(self) -> list[MenuItem]:
        """Build the macOS menu bar."""
        command = self._command

        return [
            MenuItem(
                self._app.name,
                items=(
                    # The help window's About page, not AppKit's panel.
                    command("help.about", partial(self._show_help, "about")),
                    *self._update_items(),
                    SEPARATOR,
                    command("app.settings", self._show_settings),
                    SEPARATOR,
                    command("app.services", role="services", items=()),
                    SEPARATOR,
                    command("app.hide", mac_role="hide"),
                    command("app.hideOthers", mac_role="hideOthers"),
                    command("app.showAll", mac_role="showAll"),
                    SEPARATOR,
                    # AppKit asks the windows first so unsaved work gets a
                    # prompt.
                    command("app.quit", self._quit, mac_role="quit"),
                ),
            ),
            MenuItem("File", items=tuple(self._file_items())),
            *self._shared_menus(),
            MenuItem(
                "Window",
                role="window",
                items=(
                    command("window.minimize", lambda: self._front().minimize(), mac_role="minimize"),
                    command("window.maximize", lambda: self._front().toggle_maximize(), mac_role="zoom"),
                    SEPARATOR,
                    *self._tab_items(),
                    SEPARATOR,
                    command("window.front", mac_role="front"),
                ),
            ),
            # macOS adds its menu item search here.
            MenuItem("Help", role="help", items=self._help_items()),
        ]

    def _restore_items(self) -> tuple[MenuItem, ...]:
        """Build Restore previous session, or nothing without a LastSession.

        The item is enabled while the last run's tabs can still be opened
        again.
        """
        last_session = self._last_session
        if last_session is None:
            return ()

        return (
            self._command(
                "file.restoreSession",
                lambda: last_session.restore(self._front()),
                enabled=lambda: last_session.offer() is not None,
            ),
        )

    def _help_items(self) -> tuple[MenuItem, ...]:
        ask = self._page_command

        return (
            # Documentation is a page of the help window, and so is Keyboard
            # shortcuts. ? opens that one too. The page opens What's new.
            self._command("help.documentation", partial(self._show_help, "getting-started")),
            ask("help.shortcuts"),
            ask("help.whatsNew"),
            SEPARATOR,
            # The report sheet gathers diagnostic data before the user saves it.
            ask("help.report"),
            self._command("help.source", partial(webbrowser.open, PROJECT)),
        )

    def _update_items(self) -> tuple[MenuItem, ...]:
        """Build Check for updates, or nothing in a build without updates.

        The item goes into the app menu on macOS and into Help elsewhere.
        """
        if self._updates is None:
            return ()

        return (self._command("help.updates", self._check_for_updates),)

    def _recent_items(self) -> tuple[MenuItem, ...]:
        recents = self._archives.recents
        entries = []
        if recents is not None:
            entries = recents.entries()

        labels = []
        for recent in entries:
            label = recent.path.name
            if recent.game:
                label = f"{recent.game} / {label}"
            labels.append(label)

        # Disambiguate duplicate labels with their differing path components.
        named = {index: (labels[index], recent.path) for index, recent in enumerate(entries)}
        found = qualifiers(named)
        items = []
        for index, recent in enumerate(entries):
            label = labels[index]
            if index in found:
                label = f"{label} ({found[index]})"
            items.append(MenuItem(label, partial(self._archives.open_recent, str(recent.path))))

        clear = self._command("file.clearRecents", self._archives.clear_recents, enabled=bool(items))
        if items:
            items.append(SEPARATOR)
        items.append(clear)

        return tuple(items)
