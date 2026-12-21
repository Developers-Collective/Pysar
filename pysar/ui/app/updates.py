import json
import logging
import os
import re
import ssl
import sys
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

# Maximum number of newer releases shown and characters per release note.
NOTES_RELEASES = 10
NOTES_LIMIT = 20_000

# Matches versions like 1.1.1, v2.0.0, 2.0.0b1 and 2.0.0-rc.2.
_VERSION = re.compile(r"v?(\d+(?:\.\d+)*)(?:[-.]?(a|alpha|b|beta|rc|c)\.?(\d*))?", re.IGNORECASE)
_PRERELEASES = {"a": 0, "alpha": 0, "b": 1, "beta": 1, "c": 2, "rc": 2}


def version_key(text: str) -> tuple[tuple[int, ...], int, int] | None:
    """Return a sortable version key or None for an unsupported version string.

    The key contains the version numbers, release stage and stage number.
    A final release sorts after its prereleases: 2.0.0 is newer than 2.0.0rc1.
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
    """Pick the newest release above current from GitHub's release list.

    Include prereleases only when current is a prerelease. Return None if
    current is unsupported or no newer release exists.

    Returns:
        {"version", "url", "releases"} for the page. releases holds the notes
        of up to NOTES_RELEASES releases above current, newest first. Each is
        {"version", "date", "notes"} with the notes in GitHub Markdown and
        date like "2026-12-01" or None.
    """
    running = version_key(current)
    if running is None:
        return None

    prerelease = running[1] < 3
    newer = []
    for release in releases:
        if not isinstance(release, dict) or release.get("draft") or (release.get("prerelease") and not prerelease):
            continue

        tag, url = release.get("tag_name"), release.get("html_url")
        if not isinstance(tag, str):
            continue

        key = version_key(tag)
        if key is not None and key > running and isinstance(url, str):
            newer.append((key, url, release))

    if not newer:
        return None

    newer.sort(key=lambda found: found[0], reverse=True)
    notes = [_notes(release) for _, _, release in newer[:NOTES_RELEASES]]
    return {"version": notes[0]["version"], "url": newer[0][1], "releases": notes}


def _notes(release: dict[str, Any]) -> dict[str, Any]:
    """Return a release's version, date and notes for the page."""
    body, published = release.get("body"), release.get("published_at")
    return {
        "version": release["tag_name"].removeprefix("v"),
        "date": published[:10] if isinstance(published, str) else None,
        "notes": body[:NOTES_LIMIT] if isinstance(body, str) else "",
    }


class Updates:
    """Check for new releases and publish available updates to app windows.

    Automatic checks run on a background thread while the update setting is
    enabled. A skipped release remains hidden until a newer release is found
    or a manual check requests it again.

    Args:
        fetch: Optional function that returns GitHub's release list. If
            omitted, the list is requested from the GitHub API.
    """

    def __init__(
        self, settings: Settings, preferences: Preferences, version: str, fetch: Callable[[], Any] | None = None
    ) -> None:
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
        return self._version

    def start(self) -> None:
        """Start background checks while automatic updates are enabled."""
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
        """Return the offered update and current version, or None."""
        with self._lock:
            found = self._found
        if found is None or found["version"] == self._preferences.get(SKIPPED):
            return None

        return {**found, "current": self._version}

    def check(self, by_hand: bool = False) -> dict[str, Any] | None:
        """Check for newer releases and notify windows when the result changes.

        Args:
            by_hand: Treat this as a user-requested check. A previously skipped
                release becomes visible again if it is still the newest one.

        Returns:
            The newest available release with its URL, release notes and the
            current version. Skipped releases are included in this result.
            Return None if no newer release is available.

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
        if found is None:
            return None

        return {**found, "current": self._version}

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
        if key != SETTING:
            return

        if value is not True:
            with self._lock:
                self._found = None
            self._tell()

        # Wake the worker to apply the new setting without waiting for the
        # next scheduled check.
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
    context = ssl.create_default_context()
    # Bundled OpenSSL may still look for roots in the build machine's Python
    # installation. macOS ships a PEM bundle we can use without that Python.
    # Preserve explicit trust settings and keep certificate/hostname checks on.
    if (
        sys.platform == "darwin"
        and "SSL_CERT_FILE" not in os.environ
        and "SSL_CERT_DIR" not in os.environ
        and not context.cert_store_stats()["x509_ca"]
    ):
        context.load_verify_locations(cafile="/etc/ssl/cert.pem")
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS, context=context) as response:
        return json.load(response)
