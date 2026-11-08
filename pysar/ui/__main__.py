"""Start the Pysar desktop UI in the gui_lib shell.

Usage: python -m pysar.ui [--dev] [--debug] [file ...]

main() builds the host services, wires them to each window's page and opens the first
window. Without --dev the page is the build in web/dist (npm run build in web/). With --dev
it's the Vite dev server (npm run dev in web/). Files named on the command line open at start.
"""

import logging
import logging.handlers
import multiprocessing
import sys
import threading
from collections.abc import Callable
from pathlib import Path

# Run as a file (python pysar/ui/__main__.py) Python only sees this folder.
# Put the project root first so gui_lib and pysar import the same way as with -m.
if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from gui_lib import Application, Window

from pysar import __version__
from pysar.ui.playback.alto_events import AltoEvents
from pysar.ui.views.alto_structure import AltoStructure
from pysar.ui.archives.archive_info import ArchiveInfos
from pysar.ui.archives.archive_names import TabNames, game_title_near
from pysar.ui.archives.archives import Archives
from pysar.ui.views.bank_programs import BankPrograms
from pysar.ui.views.bank_usage import BankUsages
from pysar.ui.views.bank_waves import BankWaves
from pysar.ui.views.banks_view import BanksView
from pysar.ui.archives.changes import Changes
from pysar.ui.views.details import Details
from pysar.ui.views.groups_view import Groups
from pysar.ui.playback.keyboard import Keyboard
from pysar.ui.playback.midi_input import MidiInput
from pysar.ui.app.discord_activity import Activity
from pysar.ui.app.last_session import LastSession
from pysar.ui.app.updates import Updates
from pysar.ui.app.menus import Menus
from pysar.ui.views.pasting import Pasting
from pysar.ui.views.players_view import Players
from pysar.ui.app.preferences import Preferences, config_dir
from pysar.ui.playback.previews import Previews
from pysar.ui.archives.mod_folders import ModFolders
from pysar.ui.archives.problems import Problems
from pysar.ui.app.recents import Recents
from pysar.ui.sequences.sequence_overview import SequenceOverviews
from pysar.ui.sequences.sequences import Sequences
from pysar.ui.archives.sessions import Sessions
from pysar.ui.archives.sound_export import SoundExports
from pysar.ui.app.settings import Settings
from pysar.ui.app.settings_window import SettingsWindow
from pysar.ui.app.sidebar_layout import SidebarLayouts
from pysar.ui.app.sound_drags import SoundDrags, last_used_renderer
from pysar.ui.archives.version_store import VersionStore
from pysar.ui.archives.patches import Patches
from pysar.ui.archives.version_changes import VersionChanges
from pysar.ui.archives.versions import Versions
from pysar.ui.views.waves_view import WavesView
from pysar.ui.app.windows import MainWindows, Page

UI = Path(__file__).resolve().parent
# The Windows taskbar wants an .ico. macOS and Linux take the PNG.
ICON = UI.parents[1] / "resources" / "logo" / ("pysar.ico" if sys.platform == "win32" else "pysar.png")
DEV_SERVER = "http://127.0.0.1:5173/"
# Python's and the page's errors for bug reports, rotated beside the settings
LOG_FILE = config_dir() / "logs" / "ui.log"
LOG_BYTES = 1_000_000
LOG_FILES = 3


def _log() -> None:
    # Warnings and errors go to the console too
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    try:
        LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        handler = logging.handlers.RotatingFileHandler(LOG_FILE, maxBytes=LOG_BYTES, backupCount=LOG_FILES,
                                                       encoding="utf-8")
    except OSError:
        return
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(threadName)s %(name)s: %(message)s"))
    logging.getLogger().addHandler(handler)


def _log_page(window: Window) -> None:
    """Let a window's page write its errors to the log file."""
    page_log = logging.getLogger("pysar.ui.page")
    window.content.expose("desktop.logPageError", lambda args: page_log.error("%s", args[0] if args else ""))


class _Services:
    """The host services that work on the open archives, wired to each other.

    Args:
        sessions: The open archives. All services share them.
        preferences: Where the recent archives and the tabs' names are kept.
    """

    def __init__(self, sessions: Sessions, preferences: Preferences) -> None:
        self.previews = previews = Previews(sessions)
        self.alto_events = AltoEvents(sessions, previews)
        self.alto_structure = AltoStructure(sessions, previews)
        # The sequence editor's keyboard. Its notes play over the current sound.
        self.keyboard = Keyboard(sessions, previews)
        # Archives needs close_session() before the services that keep per-tab state exist.
        # They're added at the end.
        self._closers: list[Callable[[str], None]] = []
        self.archives = archives = Archives(sessions, on_close=self.close_session, recents=Recents(preferences),
                                            tab_names=TabNames(preferences), mod_folders=ModFolders(preferences))
        # Stream files found for playback change the tabs' missing-file counts
        previews.on_streams_found = archives.publish
        # The sequence editor's drafts count as unsaved in the tabs
        self.sequences = Sequences(sessions, on_edit=archives.publish, report=archives.report)
        archives.sequence_drafts = self.sequences.draft_count
        self.overviews = SequenceOverviews(sessions, previews)
        self.details = Details(sessions, on_edit=archives.publish)
        # Changes tracks the edits since the last save so a sound's changes can be discarded
        self.changes = Changes(sessions, on_edit=archives.publish)
        archives.changed.connect(self.changes.remember)
        self.pasting = Pasting(sessions, archives)
        self.problems = Problems(sessions, work_out=archives.work_out, window_of=archives.window_of)
        self.archive_infos = ArchiveInfos(sessions)
        self.banks = BanksView(sessions, on_edit=archives.publish)
        self.bank_waves = BankWaves(sessions, on_edit=archives.publish)
        self.bank_programs = BankPrograms(sessions, on_edit=archives.publish)
        self.bank_usages = BankUsages(sessions)
        self.groups = Groups(sessions, on_edit=archives.publish)
        self.players = Players(sessions, on_edit=archives.publish)
        self.waves = WavesView(sessions, previews, on_edit=archives.publish, report=archives.report)
        # Each window's left sidebar. The View menu toggles it and new windows copy the last layout.
        self.layouts = SidebarLayouts(preferences)
        # Every saved version of each archive file, and backups of unsaved work
        self.versions = Versions(sessions, archives, VersionStore(config_dir() / "versions"))
        self.patches = Patches(sessions, archives, self.versions)
        self.version_changes = VersionChanges(sessions, self.versions, on_edit=archives.publish)
        # Exporting several sounds at once, from the export sheet
        self.sound_exports = SoundExports(sessions, preferences)
        self._closers.extend(service.close_session for service in (
            previews, self.overviews, self.alto_events, self.alto_structure, self.sequences, self.details, self.problems, self.pasting,
            self.banks, self.bank_waves, self.bank_programs, self.bank_usages, self.groups, self.players, self.waves,
            self.versions, self.patches, self.version_changes, self.sound_exports))

    def close_session(self, session_id: str) -> None:
        for close in self._closers:
            close(session_id)

    def expose(self, window: Window, page: Callable[[Window], Page]) -> None:
        """Let a window's page call the services.

        Args:
            page: Wraps the window for services that serve all windows (MainWindows.page).
        """
        self.keyboard.expose(window)
        self.sequences.expose(page(window))
        self.overviews.expose(window)
        self.details.expose(window)
        self.alto_events.expose(window)
        self.alto_structure.expose(window)
        self.changes.expose(window)
        self.pasting.expose(window)
        self.problems.expose(window)
        self.archive_infos.expose(window)
        self.banks.expose(window)
        self.bank_waves.expose(window)
        self.bank_programs.expose(window)
        self.bank_usages.expose(window)
        self.groups.expose(window)
        self.players.expose(window)
        self.waves.expose(page(window))
        self.layouts.expose(window)
        self.versions.expose(window)
        self.patches.expose(window)
        self.version_changes.expose(window)
        self.sound_exports.expose(window)


def main() -> int:
    _log()
    dev = "--dev" in sys.argv
    page = DEV_SERVER if dev else str(UI / "web" / "dist" / "index.html")
    if not dev and not Path(page).exists():
        raise SystemExit("The UI isn't built: run `npm run build` in pysar/ui/web, or `npm run dev` there and pass --dev.")
    # The settings and the recent archives share one file
    preferences = Preferences()
    settings = Settings(preferences)
    sessions = Sessions()
    app = Application("Pysar", icon=ICON if ICON.exists() else None, debug=dev or "--debug" in sys.argv,
                      version=__version__)

    def prepare_settings(window: Window) -> None:
        _log_page(window)
        midi.expose(window)

    settings_window = SettingsWindow(app, settings, page, prepare_settings)
    services = _Services(sessions, preferences)
    # Sounds dragged out into a file manager. The export sheet writes them
    sound_drags = SoundDrags(sessions, last_used_renderer(services.sound_exports, sessions))
    # MIDI devices play the keyboards. They open with the first keyboard shown.
    midi = MidiInput(settings, services.keyboard)
    # Discord Rich Presence for the window in front, unless the settings turn it off
    activity = Activity(settings)
    archives = services.archives
    # Restore Previous Session, offered by the page at start
    last_session = LastSession(archives, preferences)
    # Update Pysar in the title bar once GitHub has a newer release
    updates = Updates(settings, preferences, __version__)
    if archives.recents is not None:
        # Names the games of Open Recent entries from before they were remembered
        threading.Thread(target=archives.recents.fill_in_games, args=(game_title_near,), name="pysar-recent-games",
                         daemon=True).start()
    # One window per torn-off group of tabs. The settings window closes with the last one.
    windows = MainWindows(app, archives, page, settings, services.previews)
    windows.all_closed.connect(settings_window.close)

    def prepare(window: Window) -> None:
        """Expose the rest of the host to a new archives window's page."""
        settings.expose(window)
        _log_page(window)
        window.content.expose("desktop.openSettings", lambda args: settings_window.show(window))
        services.expose(window, windows.page)
        sound_drags.expose(window)
        midi.expose(window)
        activity.expose(window)
        last_session.expose(window)
        updates.expose(window)
        window.files_dropped.connect(lambda window, paths: archives.open_paths(paths, window))

    windows.prepare = prepare
    window = windows.create()
    # The menu bar on macOS and the title bar's menu elsewhere, for the front window
    menus = Menus(app, window, archives, settings_window, services.layouts, last_session, updates)
    windows.opened.connect(menus.watch)
    menus.update()
    # Open command-line files before the page first asks for the archives
    archives.open_paths(arg for arg in sys.argv[1:] if not arg.startswith("--"))
    window.open()
    updates.start()
    try:
        return app.run()
    finally:
        updates.stop()
        services.versions.close()
        activity.close()
        midi.close()


if __name__ == "__main__":
    # A packaged app starts the sequence timing workers (playback/timing_workers.py) as itself
    multiprocessing.freeze_support()
    raise SystemExit(main())
