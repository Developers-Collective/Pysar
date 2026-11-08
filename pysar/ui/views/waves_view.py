"""Host side of the Waves view (web/src/views/WavesView.tsx, web/shared/waves.ts).

WavesView lists every wave of an archive's wave archives, shows one in detail (with peaks
and what plays it), plays it, exports it and replaces it. A wave is addressed by wave archive
index and wave index (pysar_core.handles.waves). pysar_core presents every platform's storage
as wave archives: DS SWARs (named by bank slots), Wii RWARs next to their bank or wave sound
data (or raw wave data in older files), and 3DS/Wii U CWARs and FWARs as separate items.
A wave sound's wave is listed too.

The list reads headers only, never samples. It's built once per archive revision. The lock is
held only to take the stored waves (stored_waves()) and what plays them (wave_players()).
Headers are parsed afterwards from the taken bytes. Edits replace those bytes and never
mutate them. Peaks are cached by a digest of the wave's data.

JAudio .aw files hold bare sample data described by the banks' wave systems (pysar_core's
model/wave_systems.py). Headers come from there (StoredWaves.headers), and a wave is its
decoded Audio. Such waves export as WAV only and replace from WAV only, keeping their format
(pysar_core's model/jaudio_waves.py).

Playback is one wave at a time on Previews' Output as a voice, like keyboard notes
(playback/keyboard.py). It plays at its own pitch the way the platform plays a stream. A
looping wave stops after LOOP_SECONDS. Replacing is one undoable edit (Wave.replace()) that
encodes WAV audio like the old wave.
"""

import hashlib
import logging
import math
import re
import threading
import time
import uuid
from collections import Counter, OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from gui_lib import ALL_FILES, FileType, Window, calling_window
from pysar_core import Family, PysarCoreError, Platform
from pysar_core.codec.audio import Audio
from pysar_core.codec.resampling import StreamResampler
from pysar_core.convert.encoding import Loop, SampleFormat, sample_formats
from pysar_core.errors import FormatError
from pysar_core.exporting.files import export
from pysar_core.filesystem import save_file
from pysar_core.formats import FileKind
from pysar_core.formats.detection import detect
from pysar_core.formats.wav import read_wav, write_wav
from pysar_core.handles import Sounds
from pysar_core.handles.waves import Wave
from pysar_core.model import items as model_items
from pysar_core.model import wave_contents
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.files import SoundFile
from pysar_core.model.stored_waves import WaveHeader, stored_waves, wave_audio, wave_header, wave_players
from pysar_core.playback.playing import render
from pysar_core.playback.renderers import source_renderer
from pysar_core.rendering import CHANNELS
from pysar_core.rendering.engine import to_pcm16

from pysar.ui.common import is_int, sound_name
from pysar.ui.metadata.platform_names import platform_name
from pysar.ui.views.details import CODECS, DS_CODECS, UNREADABLE
from pysar.ui.playback.output import FRAME_BYTES
from pysar.ui.playback.previews import Previews
from pysar.ui.archives.sessions import Session, Sessions
from pysar.ui.views.view_edits import editing

logger = logging.getLogger(__name__)

# Peak buckets per wave, and how many waves' peaks are cached
PEAK_BUCKETS = 600
KEPT_PEAKS = 128
FULL_SCALE = 32768
# Render lead ahead of playback, and the feeder thread's poll interval (seconds)
LEAD_SECONDS = 0.08
FEED_SECONDS = 0.01
# Play limits for looping and one-shot waves. The stop fade avoids a click.
LOOP_SECONDS = 30.0
MAX_SECONDS = 600.0
FADE_SECONDS = 0.02
# Listed first in the export and replace dialogs
WAV_FILES = FileType("WAV audio", ("wav",))
# Sample format codes in JAudio wave systems, the same in JAudio1 and JAudio2
JAUDIO_WAVE_CODECS = {0: "AFC ADPCM4", 1: "AFC ADPCM2", 2: "PCM8", 3: "PCM16"}
JAUDIO_FAMILIES = (Family.JAUDIO1, Family.JAUDIO2)
READ_ONLY = "This archive is read-only. Waves can't be replaced."
# Characters not allowed in file names on some systems
UNSAFE_NAME = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')


class WavesView:
    """Lists, plays, exports and replaces the waves of open archives."""

    def __init__(self, sessions: Sessions, previews: Previews, on_edit: Callable[[], None] | None = None,
                 report: Callable[..., None] | None = None) -> None:
        self._sessions = sessions
        # Called after an edit changes an archive. The page then shows it's unsaved.
        self._on_edit = on_edit
        # Archives.report
        self._report = report
        self._lock = threading.Lock()
        # Last listing per session. The per-session lock makes concurrent requests build it
        # once.
        self._listings: dict[str, _Listing] = {}
        self._making: dict[str, threading.Lock] = {}
        # By wave data digest, most recent last
        self._peaks: OrderedDict[bytes, dict[str, list[float]] | None] = OrderedDict()
        self._player = _WavePlayer(previews)

    def expose(self, window: Any) -> None:
        """Register the Waves view's calls on a window's page.

        window is an app.windows.Page. File dialogs open in the calling window.
        """
        expose = window.content.expose
        expose("desktop.getWaves", lambda args: self.waves(*args))
        expose("desktop.getWave", lambda args: self.wave(*args))
        expose("desktop.getWavePreview", lambda args: self.preview(*args))
        expose("desktop.playWave", lambda args: self.play(*args))
        expose("desktop.stopWave", lambda args: self.stop(*args))
        expose("desktop.getWavePlayback", lambda args: self.playback())
        expose("desktop.exportWave", lambda args: self.export(*args, window=calling_window() or window))
        expose("desktop.replaceWave", lambda args: self.replace(*args, window=calling_window() or window))

    def waves(self, session_id: str) -> dict[str, Any]:
        """Return the archive's WaveList."""
        return self._listing(self._sessions.get(session_id)).page

    def wave(self, session_id: str, archive_index: int, wave_index: int) -> dict[str, Any] | None:
        """Return a wave's ArchiveWave details, None if the archive doesn't have it (anymore)."""
        session = self._sessions.get(session_id)
        found = self._wave_data(session, archive_index, wave_index)
        if found is None:
            return None
        listing, row, data = found
        users = listing.users.get((archive_index, wave_index), _Users())
        version = None
        try:
            version = str(detect(data).version) if isinstance(data, bytes) else None
        except FormatError:
            pass
        rate = row["sampleRate"]
        return {
            "editRevision": listing.revision,
            "platform": listing.page["platform"],
            "extension": listing.page["extension"],
            "archive": listing.page["archives"][archive_index],
            "row": row,
            "version": version,
            "duration": row["samples"] / rate if rate > 0 else 0,
            "peaks": None if "error" in row else self._peaks_of(data),
            "instruments": [{"bankId": bank_id, "bank": listing.banks[bank_id][0], "program": program,
                             "group": None if group_id == NO_GROUP else listing.groups[group_id],
                             "regions": [{"keys": keys, "velocities": velocities} for keys, velocities in regions]}
                            for (bank_id, program, group_id), regions in sorted(users.regions.items())],
            "sounds": [{"soundId": sound_id, "name": listing.sound_names[sound_id], "type": "WAVE"}
                       for sound_id in users.sounds],
            "banks": [{"bankId": bank_id, "name": listing.banks[bank_id][1], "sounds": listing.banks[bank_id][2]}
                      for bank_id in sorted({bank_id for bank_id, _, _ in users.regions})],
        }

    def preview(self, session_id: str, archive_index: Any, wave_index: Any) -> dict[str, Any] | None:
        """Return a wave's WavePreview: its header fields and peaks, None if the archive doesn't have it.

        Unlike wave() it reads only that wave, not the listing of all waves and what plays them.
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
                data: bytes | Audio
                if capabilities_of(model).wave_systems:
                    data = wave_audio(model, wave_archive, wave_index)
                else:
                    data = wave_contents.wave(model, wave_archive, wave_index)
            except (*UNREADABLE, LookupError):
                return None
        header = stored.headers[wave_index] if stored.headers is not None else None
        row = _row(family, platform, stored.waves[wave_index], stored.files, header)
        return {"row": row, "peaks": None if "error" in row else self._peaks_of(data)}

    def close_session(self, session_id: str) -> None:
        """Drop the cached data of a closed archive."""
        with self._lock:
            self._listings.pop(session_id, None)
            self._making.pop(session_id, None)

    def _listing(self, session: Session) -> "_Listing":
        """Return the listing for the archive's current revision, reusing the cached one."""
        with self._lock:
            making = self._making.get(session.id)
            if making is None:
                making = threading.Lock()
                # Sessions.close() sets closed before close_session() runs. Don't cache for a closed tab.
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

    def _wave_data(self, session: Session, archive_index: Any,
                   wave_index: Any) -> tuple["_Listing", dict[str, Any], bytes | Audio] | None:
        """Return the current listing, the wave's row and its data.

        The data is the wave file bytes, or decoded Audio for JAudio which has no wave files.
        None if the archive doesn't have the wave.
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
                    # Edited meanwhile. Rebuild the listing and retry.
                    continue
                try:
                    wave_archive = model.wave_archives[archive_index]
                    data: bytes | Audio
                    if capabilities_of(model).wave_systems:
                        data = wave_audio(model, wave_archive, wave_index)
                    else:
                        data = wave_contents.wave(model, wave_archive, wave_index)
                except (*UNREADABLE, LookupError):
                    return None
            return listing, row, data
        return None

    def _peaks_of(self, data: bytes | Audio) -> dict[str, list[float]] | None:
        """Return a wave's peaks, cached by a digest of its bytes or samples."""
        digest = hashlib.blake2b(digest_size=16)
        for part in [data] if isinstance(data, bytes) else data.channels:
            digest.update(part)
        key = digest.digest()
        with self._lock:
            if key in self._peaks:
                self._peaks.move_to_end(key)
                return self._peaks[key]
        found = _peaks_or_none(data)
        with self._lock:
            self._peaks[key] = found
            while len(self._peaks) > KEPT_PEAKS:
                self._peaks.popitem(last=False)
        return found

    def play(self, session_id: str, archive_index: int, wave_index: int) -> dict[str, Any]:
        """Play a wave, replacing any playing one.

        Returns:
            WavePlayback, or {"error": ...}.
        """
        session = self._sessions.get(session_id)
        found = self._wave_data(session, archive_index, wave_index)
        if found is None:
            return {"error": "The archive doesn't have that wave anymore."}
        _, row, data = found
        if "error" in row:
            return {"error": row["error"]}
        try:
            return self._player.play(data, row)
        except UNREADABLE as error:
            return {"error": f"The wave can't be played: {_message(error)}"}
        except Exception as error:
            logger.exception("couldn't play a wave")
            return {"error": f"The wave can't be played: {_message(error)}"}

    def stop(self, token: Any = None) -> None:
        """Stop the playing wave with a short fade. With token, only if it's that wave."""
        self._player.stop(token if isinstance(token, str) else None)

    def playback(self) -> dict[str, Any]:
        """Return the WavePlaybackState."""
        return self._player.state()

    def export(self, session_id: str, archive_index: int, wave_index: int, window: Any = None) -> bool:
        """Export a wave where the user picks, as WAV with its loop or as the platform's wave file.

        Errors go to the report callback. Returns whether it was saved.
        """
        session = self._sessions.get(session_id)
        found = self._wave_data(session, archive_index, wave_index)
        if found is None or window is None:
            return False
        listing, _, data = found
        extension = listing.page["extension"]
        label = listing.page["archives"][archive_index]["label"]
        name = f"{_file_name(label)}_{wave_index}.wav"
        # JAudio waves have no wave file type of their own
        own = [FileType(f"{listing.page['platform']} wave", (extension[1:],))] if extension else []
        chosen = window.save_dialog([WAV_FILES, *own], name=name, directory=session.path.parent)
        if chosen is None:
            return False
        # Without an offered extension it's WAV, the dialog's first type
        offered = (".wav", extension) if extension else (".wav",)
        path = chosen if chosen.suffix.lower() in offered else chosen.with_name(f"{chosen.name}.wav")
        try:
            if isinstance(data, Audio):
                save_file(path, write_wav(data))
            else:
                export(data, to=path)
        except Exception as error:
            if not isinstance(error, UNREADABLE):
                logger.exception("couldn't export a wave to %s", path)
            self._tell(f"Couldn't export {path.name}", error)
            return False
        return True

    def replace(self, session_id: str, archive_index: int, wave_index: int, revision: Any = None,
                window: Any = None) -> dict[str, Any]:
        """Replace a wave with a file the user picks, as one undoable edit.

        A WAV file is encoded like the old wave. Its loop is kept, or the user is asked when
        it has none. A platform wave file goes in as is.

        Args:
            revision: The editRevision the page saw. The replace is refused if it differs.

        Returns:
            WaveReplaceResult.
        """
        session = self._sessions.get(session_id)
        if window is None:
            return {"error": "Couldn't open the file picker."}
        found = self._wave_data(session, archive_index, wave_index)
        if found is None:
            return {"error": "The archive doesn't have that wave anymore."}
        listing, row, data = found
        # JAudio waves live in .aw files and take WAV files only (pysar_core's
        # model/jaudio_waves.py)
        records = isinstance(data, Audio)
        with session.lock:
            read_only = capabilities_of(session.archive.model).read_only
        if read_only:
            return {"error": READ_ONLY}
        if is_int(revision) and listing.revision != revision:
            return {"error": "The archive changed. Try again."}
        picked = _replacement(window, session, listing.page, row, records)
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
                # Refused if the tab closed while the file was picked
                with editing(session, f"Replace wave {wave_index} of {label}") as edited:
                    # An .aw wave keeps its own format
                    code = None if records else _sample_format(model.family, row["code"])
                    Wave(archive, wave_archive, wave_index).replace(replacement, loop=loop, sample_format=code)
            except (*UNREADABLE, LookupError) as error:
                # Includes safe mode refusals. Their message says what it keeps.
                return {"error": _message(error)}
        if edited.changed and self._on_edit is not None:
            self._on_edit()
        return {"replaced": edited.changed, "editRevision": edited.revision, "dirty": edited.dirty}

    def _tell(self, title: str, error: BaseException | str) -> None:
        if self._report is not None:
            self._report(title, error)


@dataclass
class _Users:
    """What plays a wave.

    regions maps (bank index, program, group index) to (keys, velocities) ranges. The group
    is the one whose copy of the bank file has the region, NO_GROUP for the bank's own file.
    sounds holds wave sound ids.
    """
    regions: dict[tuple[int, int, int], list[tuple[list[int], list[int]]]] = field(default_factory=dict)
    sounds: list[int] = field(default_factory=list)


NO_GROUP = -1


@dataclass
class _Listing:
    """An archive's wave list at one revision. page is the WaveList."""
    revision: int
    page: dict[str, Any]
    # By (wave archive index, wave index)
    rows: dict[tuple[int, int], dict[str, Any]]
    users: dict[tuple[int, int], _Users]
    # (display name, own name or None, sequence sound count) per bank
    banks: list[tuple[str, str | None, int]]
    # Display names
    groups: list[str]
    sound_names: dict[int, str]


@dataclass
class _Stored:
    """A wave archive's stored waves, taken under the lock."""
    waves: list[Any]
    # Whole wave files, as opposed to the DS's SNDWaveData or JAudio's raw data
    files: bool
    # Headers kept outside the wave data, as JAudio wave systems do
    headers: list[WaveHeader] | None = None


def _list(session: Session) -> _Listing:
    """Build a listing. Takes the stored data under the lock and parses headers after."""
    with session.lock:
        model = session.archive.model
        sounds = session.archive.sounds
        revision = model.history.revision
        family, platform = model.family, model.platform
        stored: list[_Stored | str] = [_stored(model, wave_archive) for wave_archive in model.wave_archives]
        users = _users(model)
        archives = _archives(model, stored, sounds)
        banks = _banks(model)
        groups = [group.name or f"GROUP_{group_id}" for group_id, group in enumerate(model.groups)]
        sound_names = {sound_id: sound_name(sound_id, sounds[sound_id])
                       for found in users.values() for sound_id in found.sounds}
    try:
        extension = FileKind.WAVE.extension(family)
    except ValueError:
        # JAudio waves are in .aw files and have no file type of their own
        extension = ""
    rows: dict[tuple[int, int], dict[str, Any]] = {}
    for archive_index, waves in enumerate(stored):
        if isinstance(waves, str):
            continue
        for wave_index, wave in enumerate(waves.waves):
            found = users.get((archive_index, wave_index))
            header = waves.headers[wave_index] if waves.headers is not None else None
            row = _row(family, platform, wave, waves.files, header)
            sounds = found.sounds if found is not None else []
            rows[archive_index, wave_index] = {
                "archive": archive_index, "index": wave_index,
                "name": sound_names[sounds[0]] if sounds else None,
                **row,
                "instruments": len(found.regions) if found is not None else 0,
                "sounds": len(sounds),
            }
    page = {"editRevision": revision, "platform": platform_name(model), "extension": extension,
            "archives": archives, "waves": list(rows.values())}
    return _Listing(revision, page, rows, users, banks, groups, sound_names)


def _stored(model: Any, wave_archive: Any) -> _Stored | str:
    """Return the wave archive's stored waves, or the UI message for why they can't be read.

    Call with the lock held.
    """
    if wave_archive.is_empty:
        # Newer platforms can keep a wave archive in a separate group file
        stored = wave_archive.external_path
        return (f"Its waves are in {stored}, outside the archive." if stored
                else "The archive doesn't hold its waves: they're in a group file next to it.")
    try:
        found = stored_waves(model, wave_archive)
    except UNREADABLE as error:
        return f"Its waves can't be read: {_message(error)}"
    headers = list(found.headers) if found.headers is not None else None
    return _Stored(list(found.waves), found.whole, headers)


def _row(family: Family, platform: Platform, wave: Any, whole: bool, header: WaveHeader | None = None) -> dict[str, Any]:
    """Build a wave's row fields from its header (wave_header(), or the given header)."""
    size = len(wave)
    try:
        if header is None:
            header = wave_header(family, platform, wave, whole=whole)
    except UNREADABLE as error:
        return {"codec": "", "code": None, "channels": 0, "sampleRate": 0, "samples": 0, "loop": None, "size": size,
                "error": f"The wave can't be read: {_message(error)}"}
    code = header.sample_format
    codecs = JAUDIO_WAVE_CODECS if family in JAUDIO_FAMILIES else DS_CODECS if platform is Platform.DS else CODECS
    codec = codecs.get(code, f"Format {code}")
    loop = None if header.loop is None else [header.loop[0], header.loop[1]]
    return {"codec": codec, "code": code, "channels": header.channel_count, "sampleRate": header.sample_rate,
            "samples": header.sample_count, "loop": loop, "size": size}


def _users(model: Any) -> dict[tuple[int, int], _Users]:
    """Map (wave archive index, wave index) to what plays it. Call with the lock held.

    Uses pysar_core's wave_players() for all waves at once. Includes regions in group copies
    of bank files, since some games renumber a bank's waves per group. A wave sound counts
    by its entry's first note. That's the note the game plays.
    """
    try:
        players = wave_players(model)
    except UNREADABLE:
        logger.exception("couldn't find what plays the waves")
        return {}
    numbers = _numbers(model.wave_archives)
    banks, groups, sounds = _numbers(model.banks), _numbers(model.groups), _numbers(model.sounds)
    found: dict[tuple[int, int], _Users] = {}
    for (wave_archive, index), playing in players.items():
        number = numbers.get(id(wave_archive))
        if number is None:
            continue
        users = found[number, index] = _Users()
        for region in playing.regions:
            group_id = NO_GROUP if region.group is None else groups[id(region.group)]
            keys = [region.keys.start, region.keys.stop - 1]
            velocities = [region.velocities.start, region.velocities.stop - 1]
            users.regions.setdefault((banks[id(region.bank)], region.program, group_id), []).append((keys, velocities))
        users.sounds = [sounds[id(sound)] for sound in playing.sounds]
    return found


def _numbers(items: list[Any]) -> dict[int, int]:
    """Map id(item) to its index."""
    return {id(item): index for index, item in enumerate(items)}


def _archives(model: Any, stored: list[_Stored | str], handles: Sounds) -> list[dict[str, Any]]:
    """Build WaveArchiveSummary entries. Call with the lock held.

    Unnamed wave archives are labelled after the bank or wave sounds that play from them.
    """
    try:
        playing = wave_contents.WaveArchiveUsers(model)
    except UNREADABLE:
        playing = None
    banks_of: dict[int, list[str]] = {}
    for bank_id, bank in enumerate(model.banks):
        if bank.file is not None:
            banks_of.setdefault(id(bank.file), []).append(bank.name or f"BANK_{bank_id}")
    # Group copies of bank files, labelled "bank · group"
    for group_id, group in enumerate(model.groups):
        for item in group.items:
            if isinstance(item.copy, SoundFile) and id(item.file) in banks_of:
                named = f"{banks_of[id(item.file)][0]} · {group.name or f'Group {group_id}'}"
                banks_of.setdefault(id(item.copy), []).append(named)
    sounds_of: dict[int, list[str]] = {}
    for sound_id, sound in enumerate(model.sounds):
        if isinstance(sound, model_items.WaveSound) and sound.file is not None:
            sounds_of.setdefault(id(sound.file), []).append(sound_name(sound_id, handles[sound_id]))
    summaries = []
    for index, wave_archive in enumerate(model.wave_archives):
        files = playing.of(wave_archive) if playing is not None else []
        banks = [name for file in files for name in banks_of.get(id(file), [])]
        sounds = [name for file in files for name in sounds_of.get(id(file), [])]
        owner, names = ("bank", banks) if banks else ("waveSounds", sounds) if sounds else (None, [])
        if wave_archive.name:
            label = wave_archive.name
        elif names:
            label = names[0] if len(names) == 1 else f"{names[0]} +{len(names) - 1}"
        else:
            label = f"Wave archive {index}"
        waves = stored[index]
        summaries.append({"index": index, "name": wave_archive.name or None, "label": label, "owner": owner,
                          "owners": names[:8], "ownerCount": len(names),
                          "count": None if isinstance(waves, str) else len(waves.waves),
                          "error": waves if isinstance(waves, str) else None})
    return summaries


def _banks(model: Any) -> list[tuple[str, str | None, int]]:
    """Return (display name, own name, sequence sound count) per bank. Call with the lock held."""
    numbers = {id(bank): index for index, bank in enumerate(model.banks)}
    playing: Counter[int] = Counter()
    for sound in model.sounds:
        if isinstance(sound, model_items.SequenceSound):
            playing.update({numbers[id(bank)] for bank in sound.banks if bank is not None and id(bank) in numbers})
    return [(bank.name or f"BANK_{index}", bank.name or None, playing[index]) for index, bank in enumerate(model.banks)]


def _peaks_or_none(data: bytes | Audio) -> dict[str, list[float]] | None:
    """Return _peaks(), or None if the wave can't be decoded. Its row reports that already."""
    try:
        return _peaks(data)
    except UNREADABLE:
        return None
    except Exception:
        logger.exception("couldn't work out the peaks of a wave")
        return None


def _peaks(data: bytes | Audio) -> dict[str, list[float]] | None:
    """Return min and max per PEAK_BUCKETS bucket across all channels, as a fraction of full scale."""
    # Lazy: numpy is slow to import and only needed here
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


class _Voice:
    """A playing wave, rendered like the platform plays a stream at the device's rate.

    Not thread-safe. The starting thread renders it first, then only the feeder thread.
    """

    def __init__(self, renderer: Any, rate: int, limit: float) -> None:
        self.token = uuid.uuid4().hex
        self.key = ("pysar-wave", self.token)
        self.rate = rate
        # Frames given to the Output so far, and the cap
        self.fed = 0
        self.limit = max(1, round(limit * rate))
        self.complete = False
        self.stopped = False
        self._renderer = renderer
        system = renderer.system
        self._frame_samples = system.frame_samples
        self._step = system.output_rate / rate
        # Resample to the device rate like previews and keyboard notes do
        self._resampler = None if round(system.output_rate) == rate else StreamResampler(system.output_rate, rate, CHANNELS)

    def render(self, frames: int) -> bytes:
        """Render roughly the next frames at the device rate, fading out at the play limit."""
        count = max(1, math.ceil(frames * self._step / self._frame_samples))
        samples = to_pcm16(self._renderer.render(count)).tobytes()
        over = self._renderer.finished
        if self._resampler is not None:
            samples = self._resampler.process(samples) + (self._resampler.flush() if over else b"")
        rendered = len(samples) // FRAME_BYTES
        if self.fed + rendered >= self.limit:
            samples = _faded(samples[:(self.limit - self.fed) * FRAME_BYTES], round(FADE_SECONDS * self.rate))
            over = True
        self.fed += len(samples) // FRAME_BYTES
        self.complete = over
        return samples


class _WavePlayer:
    """Plays one wave at a time on Previews' Output, fed ahead by a daemon thread."""

    def __init__(self, previews: Previews) -> None:
        self._previews = previews
        self._output = previews.output
        # Guards _current and _last. The feeder waits on _wake while nothing plays.
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._current: _Voice | None = None
        # Kept after it ends so state() can report it finished
        self._last: _Voice | None = None
        self._thread: threading.Thread | None = None

    def play(self, data: bytes | Audio, row: dict[str, Any]) -> dict[str, Any]:
        loops = row["loop"] is not None
        renderer = source_renderer(data)
        rate = self._previews.open_output()
        voice = _Voice(renderer, rate, LOOP_SECONDS if loops else MAX_SECONDS)
        first = voice.render(round(LEAD_SECONDS * rate))
        with self._lock:
            self._silence()
            if not self._output.add_voice(voice.key, first, rate):
                # Output was closed meanwhile after a long silence
                return {"error": "The speakers weren't ready. Play the wave again."}
            if voice.complete:
                self._output.feed_voice(voice.key, b"", last=True)
            self._current = self._last = voice
            self._start()
            self._wake.notify()
        rate, loop = row["sampleRate"], row["loop"]
        timed = rate > 0
        return {"token": voice.token, "duration": row["samples"] / rate if timed else 0,
                "loop": {"start": loop[0] / rate, "end": loop[1] / rate} if loop is not None and timed else None,
                "limit": LOOP_SECONDS if loops else None}

    def stop(self, token: str | None) -> None:
        with self._lock:
            if self._current is not None and token in (None, self._current.token):
                self._silence()

    def state(self) -> dict[str, Any]:
        with self._lock:
            voice = self._last
            if voice is None:
                return {"token": None, "playing": False, "elapsed": 0}
            queued = self._output.voice_queued(voice.key) if voice is self._current else None
            playing = voice is self._current and queued is not None
            heard = voice.fed - (queued or 0)
            return {"token": voice.token, "playing": playing, "elapsed": max(0, heard) / voice.rate}

    def _silence(self) -> None:
        """Stop the playing wave with a short fade. Call with the lock held."""
        voice, self._current = self._current, None
        if voice is not None:
            voice.stopped = True
            self._output.fade_voice(voice.key, round(FADE_SECONDS * voice.rate))

    def _start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(target=self._feed, name="pysar-wave-preview", daemon=True)
            self._thread.start()

    def _feed(self) -> None:
        while True:
            with self._lock:
                while self._current is None:
                    self._wake.wait()
                voice = self._current
            try:
                self._top_up(voice)
            except Exception:
                logger.exception("a wave failed to play")
                with self._lock:
                    if self._current is voice:
                        self._silence()
            time.sleep(FEED_SECONDS)

    def _top_up(self, voice: _Voice) -> None:
        """Keep a wave rendered LEAD_SECONDS ahead and drop it once it has all played."""
        queued = self._output.voice_queued(voice.key)
        if queued is not None and not voice.complete:
            lead = round(max(LEAD_SECONDS, 2 * self._output.callback_seconds) * voice.rate)
            if queued < lead:
                with self._lock:
                    if self._current is not voice:
                        return
                samples = voice.render(lead - queued)
                if not self._output.feed_voice(voice.key, samples, last=voice.complete):
                    queued = None
        if queued is None:
            # The Output dropped it: played out, stopped or the device went away
            with self._lock:
                if self._current is voice:
                    self._current = None


def _faded(samples: bytes, frames: int) -> bytes:
    """Fade the last frames of 16-bit stereo samples to silence."""
    import numpy

    count = len(samples) // FRAME_BYTES
    frames = min(count, max(0, frames))
    if not frames:
        return samples
    stereo = numpy.frombuffer(samples, dtype=numpy.int16, count=count * 2).reshape(count, 2).astype(numpy.float32)
    stereo[count - frames:] *= numpy.linspace(1.0, 0.0, frames)[:, None]
    return stereo.astype(numpy.int16).tobytes()


def _replacement(window: Window, session: Session, page: dict[str, Any], row: dict[str, Any],
                 records: bool) -> tuple[Audio | bytes, Loop] | dict[str, Any]:
    """Ask the user for a replacement file and how it loops.

    Args:
        page: The archive's WaveList.
        records: Whether the wave is JAudio .aw data. Those only take WAV files.

    Returns:
        (audio or wave file bytes, loop), or a WaveReplaceResult if there's none.
    """
    extension = page["extension"]
    own = [] if records else [FileType(f"{page['platform']} wave", (extension[1:],))]
    chosen = window.open_dialog([WAV_FILES, *own, ALL_FILES], directory=session.path.parent)
    if not chosen:
        return {"replaced": False}
    path = Path(chosen[0])
    try:
        data = path.read_bytes()
    except OSError as error:
        return {"error": f"{path.name} can't be read: {error.strerror or error}"}
    # A WAV file (loop from its smpl chunk), else a platform wave file as is
    try:
        audio = read_wav(data)
    except PysarCoreError:
        audio = None
        if records:
            return {"error": f"{path.name} isn't a WAV file. Choose a WAV file."}
        if not _is_wave_file(data):
            return {"error": f"Unsupported file: {path.name}. Choose a WAV or {page['platform']} wave file."}
    loop: Loop = True
    if audio is not None and audio.loop is None and row["loop"] is not None:
        asked = _ask_loop(window, path.name, row, audio)
        if asked is None:
            return {"replaced": False}
        loop = asked
    return (audio if audio is not None else data), loop


def _ask_loop(window: Window, name: str, row: dict[str, Any], audio: Any) -> Loop | None:
    """Ask how loopless new audio should loop when the old wave looped.

    Offers the old loop if the audio is long enough at the same rate, else looping all of
    it, or not looping. Returns None if the user cancels.
    """
    start, end = row["loop"]
    rate = row["sampleRate"]
    fits = audio.sample_rate == rate and end <= audio.sample_count
    keep = "Keep loop" if fits else "Loop entire wave"
    looped = (f"The existing loop runs from {_seconds(start, rate)} to {_seconds(end, rate)} and sustains instrument notes. ")
    detail = looped
    answer = window.message_box(f"Loop {name}?", detail, (keep, "Don't loop", "Cancel"),
                                default=0, cancel=2)
    if answer == 2:
        return None
    if answer == 1:
        return False
    return (start, end) if fits else (0, audio.sample_count)


def _is_wave_file(data: bytes) -> bool:
    """Whether data is a wave file of any platform. pysar_core rejects a foreign one itself."""
    try:
        return detect(data).kind is FileKind.WAVE
    except FormatError:
        return False


def _sample_format(family: Family, code: Any) -> SampleFormat | None:
    """Return the encodable SampleFormat for a header code, None for the family's ADPCM."""
    return next((each for each in sample_formats(family, FileKind.WAVE) if each.code == code), None)


def _seconds(samples: int, rate: int) -> str:
    """Format a sample position like the page does: 0:01.25."""
    hundredths = round(samples / rate * 100) if rate > 0 else 0
    return f"{hundredths // 6000}:{hundredths // 100 % 60:02d}.{hundredths % 100:02d}"


def _file_name(label: str) -> str:
    """Make a label safe for use in a file name."""
    return UNSAFE_NAME.sub("_", label.replace(" +", "_and_")).strip(" .") or "wave"


def _message(error: BaseException) -> str:
    return str(error) or type(error).__name__
