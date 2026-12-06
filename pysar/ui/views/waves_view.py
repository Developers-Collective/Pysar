import hashlib
import logging
import threading
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pysar_core.codec.audio import Audio
from pysar_core.errors import FormatError
from pysar_core.exporting.files import export
from pysar_core.filesystem import save_file
from pysar_core.formats import FileKind
from pysar_core.formats.detection import detect
from pysar_core.formats.wav import write_wav
from pysar_core.handles.waves import Wave
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.stored_waves import stored_waves
from pysar_core.playback.playing import render

from pysar.ui.common import UNREADABLE, expose_rpcs, is_int, rpc, sound_name
from pysar.ui.history.edit_history import undo_point
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.playback.previews import Previews
from pysar.ui.sessions.sessions import Session, Sessions
from pysar.ui.views import wave_files
from pysar.ui.views.view_edits import editing
from pysar.ui.views.wave_playback import WavePlayer
from pysar.ui.views.wave_users import Users, archive_summaries, bank_names, delete_problem, users_of, users_page
from pysar.ui.wording.edits import CHANGED, NO_PICKER, READ_ONLY
from pysar.ui.wording.errors import failed, user_message

logger = logging.getLogger(__name__)

# Peak buckets per wave, and how many waves' peaks are cached.
PEAK_BUCKETS = 600
KEPT_PEAKS = 128

# Magnitude used to normalize signed 16-bit PCM samples.
FULL_SCALE = 32768
GONE = "The archive doesn't have that wave anymore."


class WavesView:
    """Manage wave lists, playback, exports and edits across open archives."""

    def __init__(
        self,
        sessions: Sessions,
        previews: Previews,
        on_edit: Callable[[], None] | None = None,
        report: Callable[..., None] | None = None,
    ) -> None:
        self._sessions = sessions
        self._on_edit = on_edit
        self._report = report
        self._lock = threading.Lock()

        # Last listing per session. The per-session lock makes concurrent
        # requests build it once.
        self._listings: dict[str, _Listing] = {}
        self._making: dict[str, threading.Lock] = {}

        # Keyed by wave data digest, most recently used last. Cache None for
        # waves that can't be decoded to avoid repeated decoding attempts.
        self._peaks: OrderedDict[bytes, dict[str, list[float]] | None] = OrderedDict()
        self._player = WavePlayer(previews)

    def expose(self, window: Any) -> None:
        """Register wave calls with file dialogs in the calling window."""
        expose_rpcs(self, window)

    @rpc("desktop.getWaves")
    def waves(self, session_id: str) -> dict[str, Any]:
        """Return the archive's wave archives and individual wave rows."""
        return self._listing(self._sessions.get(session_id)).page

    @rpc("desktop.getWave")
    def wave(self, session_id: str, archive_index: int, wave_index: int) -> dict[str, Any] | None:
        """Return a wave's audio properties, waveform and referencing sounds.

        Return None if the wave is missing or its data cannot be read.
        """
        session = self._sessions.get(session_id)
        found = self._wave_data(session, archive_index, wave_index)
        if found is None:
            return None

        listing, row, data = found
        users = listing.users.get((archive_index, wave_index), Users())
        version = None
        try:
            if isinstance(data, bytes):
                version = str(detect(data).version)
        except FormatError:
            pass
        rate = row["sampleRate"]
        duration = 0
        if rate > 0:
            duration = row["samples"] / rate
        peaks = None
        if "error" not in row:
            peaks = self._peaks_of(data)

        page = {
            "editRevision": listing.revision,
            "platform": listing.page["platform"],
            "extension": listing.page["extension"],
            "archive": listing.page["archives"][archive_index],
            "row": row,
            "version": version,
            "duration": duration,
            "peaks": peaks,
        }
        page.update(users_page(users, listing.banks, listing.groups, listing.sound_names))
        return page

    @rpc("desktop.getWavePreview")
    def preview(self, session_id: str, archive_index: Any, wave_index: Any) -> dict[str, Any] | None:
        """Return a wave's WavePreview: its header fields and peaks.

        Return None if the wave is missing or its data cannot be read. Skip
        building the full listing and finding the wave's users.
        """
        if not is_int(archive_index) or not is_int(wave_index):
            return None

        session = self._sessions.get(session_id)
        with session.lock:
            model = session.archive.model
            if not 0 <= archive_index < len(model.wave_archives):
                return None

            wave_archive = model.wave_archives[archive_index]
            stored = _stored(model, wave_archive)
            if isinstance(stored, str) or not 0 <= wave_index < len(stored.waves):
                return None

            family, platform = model.family, model.platform
            try:
                data = wave_files.wave_data(model, wave_archive, wave_index)
            except (*UNREADABLE, LookupError):
                return None

        header = None
        if stored.headers is not None:
            header = stored.headers[wave_index]
        row = wave_files.wave_row(family, platform, stored.waves[wave_index], stored.files, header)
        peaks = None
        if "error" not in row:
            peaks = self._peaks_of(data)

        return {"row": row, "peaks": peaks}

    def close_session(self, session_id: str) -> None:
        """Drop the cached data of a closed archive."""
        with self._lock:
            self._listings.pop(session_id, None)
            self._making.pop(session_id, None)

    def _listing(self, session: Session) -> "_Listing":
        with self._lock:
            making = self._making.get(session.id)
            if making is None:
                making = threading.Lock()

                # Sessions.close() sets closed before close_session() runs.
                # Don't cache for a closed tab.
                if not session.closed:
                    self._making[session.id] = making
        with making:
            with session.lock:
                revision = session.archive.model.history.revision
            with self._lock:
                known = self._listings.get(session.id)
            if known is not None and known.revision == revision:
                return known

            listing = _list(session)
            with self._lock:
                if not session.closed:
                    self._listings[session.id] = listing
            return listing

    def _wave_data(
        self, session: Session, archive_index: Any, wave_index: Any
    ) -> tuple["_Listing", dict[str, Any], bytes | Audio] | None:
        """Return the current listing, the wave's row and its data.

        Return None for missing or unreadable waves, or after three attempts
        to read the wave at the listing's revision while edits keep changing it.
        """
        if not is_int(archive_index) or not is_int(wave_index):
            return None

        for _ in range(3):
            listing = self._listing(session)
            row = listing.rows.get((archive_index, wave_index))
            if row is None:
                return None

            with session.lock:
                model = session.archive.model
                if model.history.revision != listing.revision:
                    continue

                try:
                    data = wave_files.wave_data(model, model.wave_archives[archive_index], wave_index)
                except (*UNREADABLE, LookupError):
                    return None

            return listing, row, data

        return None

    def _peaks_of(self, data: bytes | Audio) -> dict[str, list[float]] | None:
        digest = hashlib.blake2b(digest_size=16)
        if isinstance(data, bytes):
            digest.update(data)
        else:
            for channel in data.channels:
                digest.update(channel)
        key = digest.digest()
        with self._lock:
            if key in self._peaks:
                self._peaks.move_to_end(key)
                return self._peaks[key]

        found = None
        try:
            found = _peaks(data)
        except UNREADABLE:
            pass
        except Exception:
            logger.exception("couldn't work out the peaks of a wave")

        with self._lock:
            self._peaks[key] = found
            while len(self._peaks) > KEPT_PEAKS:
                self._peaks.popitem(last=False)
        return found

    @rpc("desktop.playWave")
    def play(self, session_id: str, archive_index: int, wave_index: int, looping: Any = True) -> dict[str, Any]:
        """Start wave playback and stop the previously playing wave.

        Return WavePlayback or an error. Pass looping=False to stop at the
        loop end. Otherwise loop up to the wave player's preview limit.
        """
        session = self._sessions.get(session_id)
        found = self._wave_data(session, archive_index, wave_index)
        if found is None:
            return {"error": GONE}

        _, row, data = found
        if "error" in row:
            return {"error": row["error"]}

        try:
            return self._player.play(data, row, looping=looping is not False)
        except UNREADABLE as error:
            return failed(error, "The wave can't be played")
        except Exception as error:
            logger.exception("couldn't play a wave")
            return failed(error, "The wave can't be played")

    @rpc("desktop.stopWave")
    def stop(self, token: Any = None) -> None:
        """Fade out the wave, optionally requiring its token to match."""
        if not isinstance(token, str):
            token = None
        self._player.stop(token)

    @rpc("desktop.setWaveLoop")
    def set_loop(self, token: Any, looping: Any) -> None:
        """Change looping when token matches the currently playing wave.

        Disabling looping stops at the end of the current loop iteration.
        """
        if isinstance(token, str):
            self._player.set_loop(token, looping is True)

    @rpc("desktop.getWavePlayback")
    def playback(self) -> dict[str, Any]:
        """Return the last wave's token, playback state and elapsed seconds."""
        return self._player.state()

    @rpc("desktop.exportWave", pass_window=True)
    def export(self, session_id: str, archive_index: int, wave_index: int, window: Any = None) -> bool:
        """Save a WAV with its loop or a native wave file in a chosen location.

        Return whether it was saved. Send errors to the report callback.
        """
        session = self._sessions.get(session_id)
        found = self._wave_data(session, archive_index, wave_index)
        if found is None or window is None:
            return False

        listing, _, data = found
        path = wave_files.ask_export_path(window, session.path.parent, listing.page, archive_index, wave_index)
        if path is None:
            return False

        try:
            if isinstance(data, Audio):
                save_file(path, write_wav(data))
            else:
                export(data, to=path)
        except Exception as error:
            if not isinstance(error, UNREADABLE):
                logger.exception("couldn't export a wave to %s", path)
            if self._report is not None:
                self._report(f"Couldn't export {path.name}", error)
            return False

        return True

    @rpc("desktop.replaceWave", pass_window=True)
    def replace(
        self, session_id: str, archive_index: int, wave_index: int, revision: Any = None, window: Any = None
    ) -> dict[str, Any]:
        """Replace a wave with a file the user picks, as one undoable edit.

        Imported audio is encoded like the old wave and keeps its own loop.
        Ask how to loop only when the new audio has no loop and the old wave
        looped. A platform wave file goes in as is.

        Pass revision to refuse replacement if the page's selection is stale.
        Also refuse if the archive changes while the file picker is open.
        """
        session = self._sessions.get(session_id)
        if window is None:
            return {"error": NO_PICKER}

        found = self._wave_data(session, archive_index, wave_index)
        if found is None:
            return {"error": GONE}

        listing, row, data = found
        records = isinstance(data, Audio)
        with session.lock:
            read_only = capabilities_of(session.archive.model).read_only
        if read_only:
            return {"error": READ_ONLY}

        if is_int(revision) and listing.revision != revision:
            return {"error": CHANGED}

        picked = wave_files.ask_replacement(window, session, listing.page, row, records)
        if isinstance(picked, dict):
            return picked

        replacement, loop = picked
        label = listing.page["archives"][archive_index]["label"]
        with session.lock:
            archive = session.archive
            model = archive.model
            if model.history.revision != listing.revision:
                return {"error": "The archive changed while the file was picked. Try again."}

            try:
                wave_archive = model.wave_archives[archive_index]

                # Refused if the tab closed while the file was picked.
                with editing(session, f"Replace wave {wave_index} of {label}") as edited:
                    # An .aw wave keeps its own format.
                    code = None
                    if not records:
                        code = wave_files.sample_format_of(model.family, row["code"])
                    wave = Wave(archive, wave_archive, wave_index)
                    wave.replace(replacement, loop=loop, sample_format=code)
            except (*UNREADABLE, LookupError) as error:
                return failed(error)

        if edited.changed and self._on_edit is not None:
            self._on_edit()
        return {"replaced": edited.changed, "editRevision": edited.revision, "dirty": edited.dirty}

    @rpc("desktop.deleteWave")
    def delete(self, session_id: str, archive_index: Any, wave_index: Any, revision: Any = None) -> dict[str, Any]:
        """Delete a wave that nothing plays, as one undoable edit.

        No instrument or sound may reference the wave. Later waves move down
        one index and their references are updated. Unused wave sound data
        entries referencing the deleted wave are removed in the same edit.

        Pass revision to refuse deletion if the page's selection is stale.
        """
        session = self._sessions.get(session_id)
        found = self._wave_data(session, archive_index, wave_index)
        if found is None:
            return {"error": GONE}

        listing, _, data = found
        if is_int(revision) and listing.revision != revision:
            return {"error": CHANGED}

        users = listing.users.get((archive_index, wave_index), Users())
        problem = delete_problem(users, records=isinstance(data, Audio))
        if problem is not None:
            return {"error": problem}

        label = listing.page["archives"][archive_index]["label"]
        with session.lock:
            archive = session.archive
            model = archive.model
            if model.history.revision != listing.revision:
                return {"error": CHANGED}

            try:
                with editing(session, f"Delete wave {wave_index} of {label}") as edited:
                    wave = Wave(archive, model.wave_archives[archive_index], wave_index)
                    wave.remove(with_unused=True)
            except (*UNREADABLE, LookupError) as error:
                return failed(error)

            undo = None
            if edited.changed:
                undo = undo_point(archive.history)

        if edited.changed and self._on_edit is not None:
            self._on_edit()

        return {"deleted": edited.changed, "undo": undo, "editRevision": edited.revision, "dirty": edited.dirty}


@dataclass
class _Listing:
    """An archive's wave rows and references captured at one edit revision.

    page is the WaveList returned to the page. The remaining fields supply
    lookup tables and display names for individual wave details.
    """

    revision: int
    page: dict[str, Any]

    # Both keyed by (wave archive index, wave index).
    rows: dict[tuple[int, int], dict[str, Any]]
    users: dict[tuple[int, int], Users]

    # (display name, own name or None, sequence sound count) per bank.
    banks: list[tuple[str, str | None, int]]
    groups: list[str]
    sound_names: dict[int, str]


def _list(session: Session) -> _Listing:
    """Build wave rows from a snapshot read under the session lock.

    Parse the snapshot's headers after releasing the lock.
    """
    with session.lock:
        model = session.archive.model
        sounds = session.archive.sounds
        revision = model.history.revision
        family, platform = model.family, model.platform

        # JAudio games reference fixed wave-system IDs. Deleting a wave would
        # invalidate references outside the audio archive.
        can_delete = not capabilities_of(model).wave_systems
        stored = [_stored(model, wave_archive) for wave_archive in model.wave_archives]
        users = users_of(model)
        counts = []
        for waves in stored:
            if isinstance(waves, str):
                counts.append(waves)
            else:
                counts.append(len(waves.waves))
        archives = archive_summaries(model, counts, sounds)
        banks = bank_names(model)
        groups = [group.name or f"GROUP_{group_id}" for group_id, group in enumerate(model.groups)]
        sound_names = {}
        for found in users.values():
            for sound_id in found.sounds:
                sound_names[sound_id] = sound_name(sound_id, sounds[sound_id])
    try:
        extension = FileKind.WAVE.extension(family)
    except ValueError:
        # JAudio waves are in .aw files and have no file type of their own.
        extension = ""
    rows: dict[tuple[int, int], dict[str, Any]] = {}
    for archive_index, waves in enumerate(stored):
        if isinstance(waves, str):
            continue

        for wave_index, wave in enumerate(waves.waves):
            found = users.get((archive_index, wave_index))
            header = None
            if waves.headers is not None:
                header = waves.headers[wave_index]
            row = wave_files.wave_row(family, platform, wave, waves.files, header)
            row.update(archive=archive_index, index=wave_index, name=None, instruments=0, sounds=0)
            if found is not None:
                row["instruments"] = len(found.regions)
                row["sounds"] = len(found.sounds)
                if found.sounds:
                    row["name"] = sound_names[found.sounds[0]]
            rows[archive_index, wave_index] = row
    page = {
        "editRevision": revision,
        "platform": platform_name(model),
        "extension": extension,
        "canDelete": can_delete,
        "archives": archives,
        "waves": list(rows.values()),
    }
    return _Listing(revision, page, rows, users, banks, groups, sound_names)


def _stored(model: Any, wave_archive: Any) -> wave_files.StoredWaves | str:
    """Return the wave archive's stored waves, or why they can't be read.

    The reason is a sentence for the page. Call with the session lock held.
    """
    if wave_archive.is_empty:
        # Newer platforms can keep a wave archive in a separate group file.
        stored = wave_archive.external_path
        if stored:
            return f"Its waves are in {stored}, outside the archive."

        return "The archive doesn't hold its waves: they're in a group file next to it."

    try:
        found = stored_waves(model, wave_archive)
    except UNREADABLE as error:
        return f"Its waves can't be read: {user_message(error)}."

    headers = None
    if found.headers is not None:
        headers = list(found.headers)
    waves = list(found.waves)
    return wave_files.StoredWaves(waves, found.whole, headers)


def _peaks(data: bytes | Audio) -> dict[str, list[float]] | None:
    """Return minimum and maximum amplitudes across all audio channels.

    Divide the audio into at most PEAK_BUCKETS buckets. Values are fractions
    of full scale. Return None if the audio has no samples or channels.
    """
    # Import numpy lazily. It is slow to import and only needed here.
    import numpy

    audio = render(data)
    count = audio.sample_count
    if not count or not audio.channels:
        return None

    channels = numpy.stack([numpy.frombuffer(channel, dtype=numpy.int16, count=count) for channel in audio.channels])
    buckets = min(PEAK_BUCKETS, count)
    starts = numpy.arange(buckets) * count // buckets
    lows = numpy.minimum.reduceat(channels.min(axis=0), starts) / FULL_SCALE
    highs = numpy.maximum.reduceat(channels.max(axis=0), starts) / FULL_SCALE
    return {"min": [round(float(value), 3) for value in lows], "max": [round(float(value), 3) for value in highs]}
