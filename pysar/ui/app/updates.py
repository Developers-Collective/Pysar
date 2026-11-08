"""Tell the user when a newer Pysar is released on GitHub.

Updates asks GitHub's releases API for the project's releases a few seconds after start and
then every CHECK_SECONDS. A release newer than the running version is offered to every window's
page (desktop.getUpdate, desktop.updateChanged). The page's title bar shows Update Pysar, which
opens the release page. Drafts never count. Prereleases count only for someone running one.

Nothing but the request for the release list goes out. The checkForUpdates setting turns the
checks off. A version the user skipped isn't offered again, until they check by hand.
"""

import json
import logging
import re
import threading
import urllib.request
import webbrowser
from collections.abc import Callable
from typing import Any

from gui_lib import Window

from pysar.ui.app.preferences import Preferences
from pysar.ui.app.settings import Settings

logger = logging.getLogger(__name__)

RELEASES = "https://api.github.com/repos/Developers-Collective/Pysar/releases?per_page=20"
SETTING = "checkForUpdates"
SKIPPED = "skippedUpdate"
FIRST_CHECK_SECONDS = 8.0
CHECK_SECONDS = 6 * 60 * 60.0
TIMEOUT_SECONDS = 10.0
# How much of the release notes the page shows
NOTES_LIMIT = 1200

# 1.1.1, v2.0.0, 2.0.0b1, 2.0.0-rc.2
_VERSION = re.compile(r"v?(\d+(?:\.\d+)*)(?:[-.]?(a|alpha|b|beta|rc|c)\.?(\d*))?", re.IGNORECASE)
_PRERELEASES = {"a": 0, "alpha": 0, "b": 1, "beta": 1, "c": 2, "rc": 2}


def version_key(text: str) -> tuple[tuple[int, ...], int, int] | None:
    """Order a version or release tag, None if it isn't one.

    A final release sorts after its prereleases, so 2.0.0 is newer than 2.0.0rc1.
    """
    found = _VERSION.fullmatch(text.strip())
    if found is None:
        return None
    numbers = tuple(int(part) for part in found.group(1).split("."))
    # Trailing zeros don't count. 2.0 is 2.0.0.
    while len(numbers) > 1 and numbers[-1] == 0:
        numbers = numbers[:-1]
    stage = found.group(2)
    if stage is None:
        return numbers, 3, 0
    return numbers, _PRERELEASES[stage.lower()], int(found.group(3) or 0)


def newest(releases: list[dict[str, Any]], current: str) -> dict[str, Any] | None:
    """Pick the newest release above current from GitHub's release list, None if there's none.

    Returns:
        {"version", "url", "notes"} for the page.
    """
    running = version_key(current)
    if running is None:
        return None
    prerelease = running[1] < 3
    best, best_key = None, running
    for release in releases:
        if not isinstance(release, dict) or release.get("draft") or (release.get("prerelease") and not prerelease):
            continue
        tag, url = release.get("tag_name"), release.get("html_url")
        key = version_key(tag) if isinstance(tag, str) else None
        if key is None or key <= best_key or not isinstance(url, str):
            continue
        notes = release.get("body")
        best_key = key
        best = {"version": tag.removeprefix("v"), "url": url,
                "notes": notes[:NOTES_LIMIT] if isinstance(notes, str) else ""}
    return best


class Updates:
    """Checks for newer releases and offers them to the windows' pages.

    Args:
        fetch: Gets GitHub's release list. Tests pass their own.
    """

    def __init__(self, settings: Settings, preferences: Preferences, version: str,
                 fetch: Callable[[], Any] | None = None) -> None:
        self._settings = settings
        self._preferences = preferences
        self._version = version
        self._fetch = fetch or _fetch_releases
        self._lock = threading.Lock()
        self._windows: list[Window] = []
        self._found: dict[str, Any] | None = None
        self._wake = threading.Event()
        self._stopped = False
        settings.changed.connect(self._setting_changed)

    @property
    def version(self) -> str:
        """The running Pysar's version"""
        return self._version

    def start(self) -> None:
        """Check in the background now and then, while the setting allows."""
        threading.Thread(target=self._run, name="pysar-updates", daemon=True).start()

    def stop(self) -> None:
        self._stopped = True
        self._wake.set()

    def expose(self, window: Window) -> None:
        with self._lock:
            self._windows.append(window)
        window.closed.connect(self._forget)
        expose = window.content.expose
        expose("desktop.getUpdate", lambda args: self.offer())
        expose("desktop.openUpdate", lambda args: self.open())
        expose("desktop.skipUpdate", lambda args: self.skip())

    def offer(self) -> dict[str, Any] | None:
        """The newer release to offer, with the running version, or None."""
        with self._lock:
            found = self._found
        if found is None or found["version"] == self._preferences.get(SKIPPED):
            return None
        return {**found, "current": self._version}

    def check(self, by_hand: bool = False) -> dict[str, Any] | None:
        """Ask GitHub now and tell the pages.

        Args:
            by_hand: Help's Check for Updates. A skipped release found then is offered again.

        Returns:
            The newest release like offer() does, also if the user skipped it. None if there's none.

        Raises:
            OSError: If GitHub can't be reached.
            ValueError: If its answer isn't a release list.
        """
        releases = self._fetch()
        if not isinstance(releases, list):
            raise ValueError(f"expected a list of releases from GitHub, got {type(releases).__name__}")
        found = newest(releases, self._version)
        unskip = by_hand and found is not None and found["version"] == self._preferences.get(SKIPPED)
        if unskip:
            self._preferences.set(SKIPPED, None)
        with self._lock:
            changed = unskip or found != self._found
            self._found = found
        if changed:
            self._tell()
        return {**found, "current": self._version} if found is not None else None

    def open(self) -> None:
        """Open the offered release's page in the browser."""
        offer = self.offer()
        if offer is not None:
            webbrowser.open(offer["url"])

    def skip(self) -> None:
        """Stop offering this release. A newer one is offered again."""
        offer = self.offer()
        if offer is not None:
            self._preferences.set(SKIPPED, offer["version"])
            self._tell()

    def _run(self) -> None:
        self._wake.wait(FIRST_CHECK_SECONDS)
        while not self._stopped:
            if self._settings.get(SETTING) is True:
                try:
                    self.check()
                except (OSError, ValueError):
                    # Offline, or GitHub is busy. The next check tries again.
                    logger.info("couldn't check for updates", exc_info=True)
            self._wake.clear()
            self._wake.wait(CHECK_SECONDS)

    def _setting_changed(self, key: str, value: Any) -> None:
        if key == SETTING:
            if value is not True:
                with self._lock:
                    self._found = None
                self._tell()
            # Turned on: check now instead of in hours
            self._wake.set()

    def _tell(self) -> None:
        offer = self.offer()
        with self._lock:
            windows = list(self._windows)
        for window in windows:
            window.content.emit("desktop.updateChanged", offer)

    def _forget(self, window: Window) -> None:
        with self._lock:
            if window in self._windows:
                self._windows.remove(window)


def _fetch_releases() -> Any:
    request = urllib.request.Request(RELEASES, headers={"Accept": "application/vnd.github+json", "User-Agent": "Pysar"})
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return json.load(response)
