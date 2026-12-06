"""Main entry point for Pysar.

Run with:
    python -m pysar.ui [--dev] [--debug] [file ...]
"""

import gc
import logging
import logging.handlers
import multiprocessing
import os
import sys
import threading
import traceback
from collections.abc import Callable
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

    # Skip running main again for each spawned worker process.
    if __name__ == "__main__" and __spec__ is None:
        import importlib.util

        __spec__ = importlib.util.spec_from_file_location("pysar.ui.__main__", __file__)


from gui_lib import Application, Window

from pysar import __version__
from pysar.ui.app.discord_activity import Activity
from pysar.ui.app.help_window import HelpWindow
from pysar.ui.app.last_session import LastSession
from pysar.ui.app.menus import Menus
from pysar.ui.app.preferences import Preferences, config_dir
from pysar.ui.app.recents import Recents
from pysar.ui.app.settings import Settings
from pysar.ui.app.settings_window import SettingsWindow
from pysar.ui.app.sidebar_layout import SidebarLayouts
from pysar.ui.app.sound_drags import SoundDrags, last_used_renderer
from pysar.ui.app.start_page import StartPage, open_link
from pysar.ui.app.updates import Updates
from pysar.ui.app.windows import MainWindows, Page
from pysar.ui.checks.diagnoses import as_jobs
from pysar.ui.checks.problems import Problems
from pysar.ui.checks.repairs import Repairs
from pysar.ui.history.changes import Changes
from pysar.ui.history.patches import Patches
from pysar.ui.history.version_changes import VersionChanges
from pysar.ui.history.version_store import VersionStore
from pysar.ui.history.versions import Versions
from pysar.ui.jobs import Jobs
from pysar.ui.playback.alto_events import AltoEvents
from pysar.ui.playback.keyboard import Keyboard
from pysar.ui.playback.midi_input import MidiInput
from pysar.ui.playback.previews import Previews
from pysar.ui.playback.system_media import SystemMedia
from pysar.ui.reports.gathering import Gathering
from pysar.ui.reports.reports import Reports
from pysar.ui.reports.runs import Run
from pysar.ui.reports.trail import Trail
from pysar.ui.sequences.sequence_overview import SequenceOverviews
from pysar.ui.sequences.sequences import Sequences
from pysar.ui.sessions.archive_info import ArchiveInfos
from pysar.ui.sessions.archive_names import TabNames, game_title_near
from pysar.ui.sessions.archives import Archives
from pysar.ui.sessions.idle_tabs import IdleTabs
from pysar.ui.sessions.mod_folders import ModFolders
from pysar.ui.sessions.new_files import NewFiles
from pysar.ui.sessions.sessions import Sessions
from pysar.ui.sessions.single_files import SingleFiles
from pysar.ui.sounds.creating import Creating
from pysar.ui.sounds.kind_changes import KindChanges
from pysar.ui.sounds.replacing import Replacing
from pysar.ui.sounds.sound_actions import SoundActions
from pysar.ui.sounds.sound_export import SoundExports
from pysar.ui.views.alto_structure import AltoStructure
from pysar.ui.views.bank_programs import BankPrograms
from pysar.ui.views.bank_usage import BankUsages
from pysar.ui.views.bank_waves import BankWaves
from pysar.ui.views.banks_view import BanksView
from pysar.ui.views.details import Details
from pysar.ui.views.groups_view import Groups
from pysar.ui.views.pasting import Pasting
from pysar.ui.views.players_view import Players
from pysar.ui.views.sequence_waves import SequenceWaves
from pysar.ui.views.stream_regions import StreamRegions
from pysar.ui.views.waves_view import WavesView
from pysar.ui.views.wsd_view import WaveSoundDataView

UI = Path(__file__).resolve().parent
ICON_NAME = "pysar.ico" if sys.platform == "win32" else "pysar.png"
ICON = UI.parents[1] / "resources" / "logo" / ICON_NAME
DEV_SERVER = "http://127.0.0.1:5173/"

LOG_FILE = config_dir() / "logs" / "ui.log"
LOG_BYTES = 1_000_000
LOG_FILES = 3

# Records used at startup to detect whether the previous run ended normally.
RUNS = LOG_FILE.parent / "runs"


def _log() -> None:
    # Warnings and errors go to the console as well as the log file.
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    try:
        LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        handler = logging.handlers.RotatingFileHandler(
            LOG_FILE, maxBytes=LOG_BYTES, backupCount=LOG_FILES, encoding="utf-8"
        )
    except OSError:
        return

    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(threadName)s %(name)s: %(message)s"))
    logging.getLogger().addHandler(handler)


def _log_page(window: Window) -> None:
    """Let a window's page write its errors to the log file."""
    page_log = logging.getLogger("pysar.ui.page")

    def log_error(args: list[str]) -> None:
        message = args[0] if args else ""
        page_log.error("%s", message)

    window.content.expose("desktop.logPageError", log_error)


class _Services:
    """Shared services for editing and playing archives across all windows.

    Services retain their state for each open session. Closing a session
    releases all of its state. Unloading an idle session releases only state
    that can be reconstructed when the archive is loaded again.
    """

    def __init__(self, sessions: Sessions, preferences: Preferences) -> None:
        self.previews = previews = Previews(sessions)
        self.alto_events = AltoEvents(sessions, previews)
        self.alto_structure = AltoStructure(sessions, previews)
        self.keyboard = Keyboard(sessions, previews)

        self._closers: list[Callable[[str], None]] = []
        self.archives = archives = Archives(
            sessions,
            on_close=self.close_session,
            recents=Recents(preferences),
            tab_names=TabNames(preferences),
            mod_folders=ModFolders(preferences),
        )

        self.jobs = jobs = Jobs(archives.window_of)
        archives.changed.connect(jobs.moved)

        archives.diagnoses.long_running = as_jobs(jobs)

        # Files discovered during playback update the tabs' missing-file counts.
        previews.on_files_found = archives.publish

        # Unapplied sequence drafts count as unsaved changes on the tab.
        self.sequences = Sequences(sessions, on_edit=archives.publish, report=archives.report)
        archives.sequence_drafts = self.sequences.draft_count
        self.overviews = SequenceOverviews(sessions, previews)
        self.details = Details(sessions, on_edit=archives.publish)
        self.stream_regions = StreamRegions(sessions, previews, self.details.stream_details, on_edit=archives.publish)

        # Track edits since the last save so per-sound changes can be discarded.
        self.changes = Changes(sessions, on_edit=archives.publish)
        archives.changed.connect(self.changes.remember)

        self.pasting = Pasting(sessions, archives, jobs)
        self.problems = Problems(sessions, work_out=archives.work_out, window_of=archives.window_of)
        self.archive_infos = ArchiveInfos(sessions)
        self.banks = BanksView(sessions, on_edit=archives.publish)
        self.bank_waves = BankWaves(sessions, on_edit=archives.publish)
        self.bank_programs = BankPrograms(sessions, on_edit=archives.publish)
        self.bank_usages = BankUsages(sessions)
        self.sequence_waves = SequenceWaves(sessions)
        self.groups = Groups(sessions, on_edit=archives.publish)
        self.players = Players(sessions, on_edit=archives.publish)
        self.waves = WavesView(sessions, previews, on_edit=archives.publish, report=archives.report)
        self.wave_sound_data = WaveSoundDataView(sessions, archives.publish)
        self.layouts = SidebarLayouts(preferences)
        self.versions = Versions(sessions, archives, VersionStore(config_dir() / "versions"))
        self.patches = Patches(sessions, archives, self.versions)
        self.repairs = Repairs(sessions, archives)
        self.version_changes = VersionChanges(sessions, self.versions, on_edit=archives.publish)

        self._add_sound_work(sessions, preferences)
        self._closers.extend(service.close_session for service in self._per_tab())

        # Idle tabs retain unsaved edits. Release only caches that can be
        # rebuilt when the archive is loaded again.
        self._releasers = [service.close_session for service in self._caching()]
        archives.release_session = self.release_session

    def _add_sound_work(self, sessions: Sessions, preferences: Preferences) -> None:
        """Create the services for sound creation, editing and export."""
        self.sound_exports = SoundExports(sessions, preferences, self.jobs)
        self.sound_actions = SoundActions(sessions, on_edit=self.archives.publish)
        self.kind_changes = KindChanges(sessions, self.jobs, on_edit=self.archives.publish)
        self.replacing = Replacing(sessions, on_edit=self.archives.publish, previews=self.previews)
        self.creating = Creating(sessions, on_edit=self.archives.publish)
        self.single_files = SingleFiles(sessions)
        self.new_files = NewFiles(sessions, self.archives)

    def _per_tab(self) -> tuple:
        """Return the services that keep state for each open archive."""
        return (
            self.previews,
            self.overviews,
            self.alto_events,
            self.alto_structure,
            self.sequences,
            self.details,
            self.problems,
            self.pasting,
            self.banks,
            self.bank_waves,
            self.bank_programs,
            self.bank_usages,
            self.groups,
            self.players,
            self.waves,
            self.versions,
            self.patches,
            self.version_changes,
            self.sound_exports,
            self.replacing,
            self.creating,
            self.repairs,
            self.single_files,
        )

    def _caching(self) -> tuple:
        """Return the services whose per-archive state can be built again."""
        return (
            self.previews,
            self.overviews,
            self.alto_events,
            self.alto_structure,
            self.sequences,
            self.details,
            self.problems,
            self.pasting,
            self.banks,
            self.bank_waves,
            self.bank_programs,
            self.bank_usages,
            self.groups,
            self.players,
            self.waves,
            self.version_changes,
            self.repairs,
        )

    def close_session(self, session_id: str) -> None:
        for close in self._closers:
            close(session_id)

    def release_session(self, session_id: str) -> None:
        for release in self._releasers:
            release(session_id)

    def expose(self, window: Window, page: Callable[[Window], Page]) -> None:
        """Expose every archive service to a window's page.

        Args:
            page: Wrap the window so shared services can route events to the
                window containing the affected archive.
        """
        self.keyboard.expose(window)
        self.sequences.expose(page(window))
        self.overviews.expose(window)
        self.details.expose(window)
        self.stream_regions.expose(window)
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
        self.sequence_waves.expose(window)
        self.groups.expose(window)
        self.players.expose(window)
        self.waves.expose(page(window))
        self.wave_sound_data.expose(window)
        self.layouts.expose(window)
        self.versions.expose(window)
        self.patches.expose(window)
        self.repairs.expose(window)
        self.version_changes.expose(window)
        self.sound_exports.expose(window)
        self.jobs.expose(window)
        self.sound_actions.expose(window)
        self.kind_changes.expose(window)
        self.replacing.expose(window)
        self.creating.expose(window)
        self.single_files.expose(window)
        self.new_files.expose(window)


class _WindowServices:
    """App services shared by windows independently of their open archives."""

    def __init__(
        self,
        app: Application,
        settings: Settings,
        preferences: Preferences,
        sessions: Sessions,
        services: _Services,
        trail: Trail,
    ) -> None:
        archives = services.archives
        self.sound_drags = SoundDrags(sessions, last_used_renderer(services.sound_exports, sessions))
        self.midi = MidiInput(settings, services.keyboard)
        self.activity = Activity(settings)
        self.system_media = SystemMedia(app)
        self.last_session = LastSession(archives, preferences)
        self.start_page = StartPage(archives, __version__)
        self.updates = Updates(settings, preferences, __version__)
        gathering = Gathering(sessions, settings, trail, LOG_FILE, __version__)
        self.reports = Reports(gathering, trail, RUNS)

    def expose(self, window: Window) -> None:
        self.sound_drags.expose(window)
        self.midi.expose(window)
        self.activity.expose(window)
        self.system_media.expose(window)
        self.last_session.expose(window)
        self.start_page.expose(window)
        self.updates.expose(window)
        self.reports.follow(window)
        self.reports.expose(window)

    def close(self) -> None:
        self.activity.close()
        self.system_media.close()
        self.midi.close()


def _page(dev: bool) -> str:
    """Return the page URL or file path, or exit if the UI is not built."""
    if dev:
        return DEV_SERVER

    page = UI / "web" / "dist" / "index.html"
    if not page.exists():
        raise SystemExit("The UI isn't built: run 'npm run build' in pysar/ui/web, or 'npm run dev' and pass --dev")

    return str(page)


def _name_recent_games(archives: Archives) -> None:
    if archives.recents is None:
        return

    threading.Thread(
        target=archives.recents.fill_in_games, args=(game_title_near,), name="pysar-recent-games", daemon=True
    ).start()


def _run(app: Application, sessions: Sessions, services: _Services, extras: _WindowServices) -> int:
    archives = services.archives
    idle_tabs = IdleTabs(sessions, archives, services.previews.plays, lambda: not services.previews.output.sounding())
    idle_tabs.start()
    try:
        return app.run()
    finally:
        idle_tabs.stop()
        archives.diagnoses.stop()
        extras.updates.stop()
        services.versions.close()
        extras.close()

        # Keep remaining objects out of cyclic collection during shutdown.
        # Because fuck Windows.
        gc.freeze()


def main() -> int:
    """Start Pysar and return the GUI event loop's exit code."""
    _log()
    trail = Trail()
    run = Run(RUNS, __version__, trail)
    run.begin()
    try:
        return _start(trail)
    except Exception:
        run.crashed(traceback.format_exc())
        raise
    finally:
        run.end()


def _start(trail: Trail) -> int:
    dev = "--dev" in sys.argv
    page = _page(dev)

    preferences = Preferences()
    settings = Settings(preferences)
    sessions = Sessions()
    icon = ICON if ICON.exists() else None
    app = Application("Pysar", icon=icon, debug=dev or "--debug" in sys.argv, version=__version__)
    settings.system_prefers_dark = app.system_prefers_dark

    def prepare_settings(window: Window) -> None:
        _log_page(window)
        extras.midi.expose(window)
        extras.reports.follow(window)

    settings_window = SettingsWindow(app, settings, page, prepare_settings)

    def prepare_help(window: Window) -> None:
        _log_page(window)
        window.content.expose("desktop.getAppVersion", lambda args: __version__)
        window.content.expose("desktop.openLink", lambda args: open_link(args[0]))
        window.content.expose("desktop.runCommand", lambda args: menus.run_command(args[0]))
        extras.reports.follow(window)

    help_window = HelpWindow(app, settings, page, prepare_help)
    services = _Services(sessions, preferences)
    extras = _WindowServices(app, settings, preferences, sessions, services, trail)
    archives = services.archives
    _name_recent_games(archives)

    windows = MainWindows(app, archives, page, settings, services.previews)
    windows.all_closed.connect(settings_window.close)
    windows.all_closed.connect(help_window.close)

    def prepare(window: Window) -> None:
        settings.expose(window)
        _log_page(window)
        window.content.expose("desktop.openSettings", lambda args: settings_window.show(window))
        window.content.expose("desktop.openHelp", lambda args: help_window.show(window, *args[:1]))
        services.expose(window, windows.page)
        extras.expose(window)
        window.files_dropped.connect(lambda window, paths: archives.open_paths(paths, window))

    windows.prepare = prepare
    window = windows.create()

    menus = Menus(
        app,
        window,
        archives,
        settings_window,
        services.layouts,
        extras.last_session,
        extras.updates,
        help_window,
        trail,
    )
    windows.opened.connect(menus.watch)
    menus.update()

    # Open command-line files before the page first asks for the archives.
    archives.open_paths(arg for arg in sys.argv[1:] if not arg.startswith("--"))
    window.open()
    extras.updates.start()

    return _run(app, sessions, services, extras)


if __name__ == "__main__":
    multiprocessing.freeze_support()
    raise SystemExit(main())
