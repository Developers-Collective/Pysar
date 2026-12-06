from dataclasses import dataclass
from pathlib import Path
from typing import Any

from gui_lib import FileType, Window
from pysar_core import Family, FileArchive, FileKind, Platform, PysarCoreError, new_stream_file, new_wave_file
from pysar_core.codec.audio import Audio
from pysar_core.convert.encoding import EXTENSIONS, Loop, SampleFormat, sample_format_name, sample_formats
from pysar_core.exporting.files import OPUS_EXTENSION
from pysar_core.formats.support import Target
from pysar_core.handles import Archive
from pysar_core.importing import read_audio_file
from pysar_core.model import SoundArchive
from pysar_core.model.capabilities import CAPABILITIES
from pysar_core.model.items import Player
from pysar_core.model.stream_edits import OPUS_CHANNELS

from pysar.ui.common import DECODED_EXTENSIONS, expose_rpcs, rpc
from pysar.ui.sessions.archives import Archives
from pysar.ui.sessions.edits import Refused
from pysar.ui.sessions.sessions import Sessions
from pysar.ui.sounds.loop_edits import chosen_loop, loop_edit
from pysar.ui.wording.edits import NO_PICKER
from pysar.ui.wording.errors import details, failed, unreadable


@dataclass(frozen=True)
class NewFormat:
    """A console and file format available when creating a new file.

    The value identifies the choice on the page, such as "switch". The
    platform distinguishes consoles sharing an extension, such as .bfstm.
    Archive formats always specify a platform.
    """

    value: str
    console: str
    extension: str
    platform: Platform | None = None

    @property
    def name(self) -> str:
        """Return the format label shown in sheets and tabs, like "BFSTM"."""
        return self.extension[1:].upper()


STREAMS = (
    NewFormat("wii", "Wii", ".brstm"),
    # The streams of Super Mario Galaxy
    NewFormat("wii-ast", "Wii", ".ast"),
    NewFormat("3ds", "3DS", ".bcstm"),
    NewFormat("wiiu", "Wii U", ".bfstm"),
    NewFormat("switch", "Switch", ".bfstm", Platform.SWITCH),
    NewFormat("switch-opus", "Switch", OPUS_EXTENSION),
    # Newer Switch games keep their streams as BWAV apparently?
    NewFormat("switch-bwav", "Switch", ".bwav"),
    NewFormat("switch2", "Switch 2", ".bwav"),
    NewFormat("ds", "DS", ".strm"),
    NewFormat("gamecube", "GameCube", ".afc"),
)
WAVES = (
    NewFormat("wii", "Wii", ".brwav"),
    NewFormat("3ds", "3DS", ".bcwav"),
    NewFormat("wiiu", "Wii U", ".bfwav"),
    NewFormat("switch", "Switch", ".bfwav", Platform.SWITCH),
    NewFormat("ds", "DS", ".swav"),
)
ARCHIVES = (
    NewFormat("wii", "Wii", ".brsar", Platform.WII),
    NewFormat("3ds", "3DS", ".bcsar", Platform.THREE_DS),
    NewFormat("wiiu", "Wii U", ".bfsar", Platform.WII_U),
    NewFormat("switch", "Switch", ".bfsar", Platform.SWITCH),
    NewFormat("ds", "DS", ".sdat", Platform.DS),
)
FORMATS = {"stream": (FileKind.STREAM, STREAMS), "wave": (FileKind.WAVE, WAVES)}

# The encoding of an Opus file, and of a BWAV recording that holds Opus.
OPUS = {"value": "opus", "label": "Opus"}

AUDIO = FileType("Audio files", tuple(extension[1:] for extension in DECODED_EXTENSIONS))
UNTITLED = "Untitled"

# Two initial players every new archives starts with
STARTING_PLAYERS = (("PLAYER_BGM", 1), ("PLAYER_SE", 8))


class NewFiles:
    """Provide format choices and create unsaved sound files and archives."""

    def __init__(self, sessions: Sessions, archives: Archives) -> None:
        self._sessions = sessions
        self._archives = archives

    def expose(self, window: Window) -> None:
        expose_rpcs(self, window)

    @rpc("desktop.getNewFileChoices")
    def choices(self, kind: Any) -> dict[str, Any]:
        """Get the NewFileChoices for the page's New stream or wave file sheet.

        Each console's format comes with its encodings, the usual one first.
        previewSession is the session that plays the audio file with the
        loop set in the sheet, before any file is made.
        """
        file_kind, formats = _formats(kind)
        listed = []
        for each in formats:
            encodings = _encodings(file_kind, each)
            channels = _most_channels(file_kind, each)
            listed.append(
                {
                    "value": each.value,
                    "console": each.console,
                    "format": each.name,
                    "extension": each.extension,
                    "encodings": encodings,
                    "channels": channels,
                }
            )

        preview = self._sessions.scratch()

        return {"formats": listed, "previewSession": preview.id}

    @rpc("desktop.readNewFileAudio", pass_window=True)
    def read_audio(self, path: Any = None, window: Window | None = None) -> dict[str, Any] | None:
        """Read source audio metadata, duration in seconds and loop settings.

        Open a file picker when path is omitted.

        Returns:
            NewFileAudio, with error when it can't be read. None if the user
            cancelled the picker.
        """
        if path is None:
            if window is None:
                return {"error": NO_PICKER}

            chosen = window.open_dialog([AUDIO], directory=self._folder())
            if not chosen:
                return None

            path = str(chosen[0])

        if not isinstance(path, str):
            raise TypeError(f"path must be a string, got {path!r}")

        file = Path(path)
        answer: dict[str, Any] = {"path": path, "fileName": file.name}
        try:
            audio = read_audio_file(file).audio
        except (PysarCoreError, OSError, ValueError) as error:
            answer["error"] = unreadable(error, file.name, "an audio file")
            answer["details"] = details(error)
            return answer

        rate, count = audio.sample_rate, audio.sample_count
        start, end = audio.loop or (0, count)
        duration = 0
        if rate:
            duration = count / rate

        looping = audio.loop is not None
        loop = loop_edit(audio, looping, start, end)
        answer.update(
            {
                "channels": audio.channel_count,
                "sampleRate": rate,
                "duration": duration,
                "loop": looping,
                "loopEdit": loop,
            }
        )

        return answer

    @rpc("desktop.makeNewFile", pass_window=True)
    def make(self, request: Any, window: Window | None = None) -> dict[str, Any]:
        """Make a stream or wave file from a NewFileRequest and open its tab.

        The new file counts as unsaved.

        Returns:
            {id} of the new tab, or {error}.
        """
        file, kind, made, encoding, loop = _request(request)
        name = f"{file.stem}{made.extension}"
        try:
            audio = read_audio_file(file).audio
            most = _most_channels(kind, made)
            if most is not None and audio.channel_count > most:
                raise Refused(f"{file.name} has {audio.channel_count} channels. {made.name} files take at most {most}.")

            chosen = chosen_loop(audio, loop)
            archive = _made(audio, kind, made, encoding, chosen, name)
        except Refused as error:
            return failed(error)
        except (PysarCoreError, OSError, ValueError) as error:
            noun = "stream" if kind is FileKind.STREAM else "wave"
            return failed(error, f"Couldn't make the {noun} file")

        session = self._archives.open_new(file.with_name(name), archive, window)
        if session is None:
            return {"error": f"Couldn't open {name}."}

        return {"id": session.id}

    @rpc("desktop.getNewArchiveChoices")
    def archive_choices(self) -> dict[str, Any]:
        """Get the consoles that the page's New archive sheet offers."""
        formats = [{"value": each.value, "console": each.console, "format": each.name} for each in ARCHIVES]

        return {"formats": formats}

    @rpc("desktop.makeNewArchive", pass_window=True)
    def make_archive(self, value: Any, window: Window | None = None) -> dict[str, Any]:
        """Make a new archive for a console and open it in a tab.

        The archive has STARTING_PLAYERS and nothing else. It has no file
        until it's saved. Saving asks where it goes.

        Args:
            value: The value of one of the getNewArchiveChoices formats.

        Returns:
            {id} of the new tab, or {error}.
        """
        made = None
        for each in ARCHIVES:
            if each.value == value:
                made = each
                break

        if made is None or made.platform is None:
            allowed = [each.value for each in ARCHIVES]
            raise ValueError(f"format must be one of {allowed}, got {value!r}")

        try:
            model = SoundArchive(Target.newest(made.platform))
        except PysarCoreError as error:
            return failed(error, "Couldn't make the archive")

        # Add the initial players before creating the archive's history. They
        # belong to its starting state and must not become an undoable edit.
        model.players.extend(Player(name, sounds) for name, sounds in STARTING_PLAYERS)
        archive = Archive(model)

        path = self._untitled(made.extension)
        session = self._archives.open_new(path, archive, window)
        if session is None:
            return {"error": f"Couldn't open {path.name}."}

        return {"id": session.id}

    def _folder(self) -> Path | None:
        """Return the newest recent archive's folder that still exists."""
        recents = self._archives.recents
        if recents is None:
            return None

        for path in recents.paths():
            folder = path.parent
            if folder.is_dir():
                return folder

        return None

    def _untitled(self, extension: str) -> Path:
        """Return a unique Untitled path in the initial Save folder.

        Use the extension and a number when needed, like "Untitled 2.brsar".
        Only open tabs are checked for name conflicts.
        """
        folder = self._folder() or Path.home()
        taken = {session.path.name.lower() for session in self._sessions.all()}
        number = 1
        while True:
            name = f"{UNTITLED}{extension}"
            if number > 1:
                name = f"{UNTITLED} {number}{extension}"

            if name.lower() not in taken:
                return folder / name

            number += 1


def _formats(kind: Any) -> tuple[FileKind, tuple[NewFormat, ...]]:
    """Return the file kind and the formats of a sheet: "stream" or "wave".

    Raises:
        ValueError: If kind names neither.
    """
    found = None
    if isinstance(kind, str):
        found = FORMATS.get(kind)

    if found is None:
        raise ValueError(f"kind must be one of {list(FORMATS)}, got {kind!r}")

    return found


def _encodings(kind: FileKind, made: NewFormat) -> list[dict[str, str]]:
    """List a format's encodings as {value, label}, the usual one first."""
    if made.extension == OPUS_EXTENSION:
        return [OPUS]

    family = EXTENSIONS[made.extension][1]
    found = []
    for each in sample_formats(family, kind):
        found.append({"value": each.value, "label": sample_format_name(each)})

    # A BWAV recording holds Opus as well. Streams of Switch games often do.
    if family is Family.ALTO:
        found.append(OPUS)

    return found


def _most_channels(kind: FileKind, made: NewFormat) -> int | None:
    """Return how many channels a new stream of a format takes at most.

    None for a wave file. It takes the channels that its audio has.
    """
    if kind is not FileKind.STREAM:
        return None

    if made.extension == OPUS_EXTENSION:
        return OPUS_CHANNELS

    family = EXTENSIONS[made.extension][1]
    return CAPABILITIES[family].stream_channels


def _request(request: Any) -> tuple[Path, FileKind, NewFormat, str | None, Any]:
    """Check a NewFileRequest: {kind, path, format, encoding, loop}.

    Returns:
        The audio file, the kind of file to make and its format. Then the
        encoding's value and the loop as the sheet set it. An encoding of
        None stands for the format's usual one.

    Raises:
        TypeError: If it isn't a request.
        ValueError: If a value isn't one of the choices.
    """
    if not isinstance(request, dict) or not isinstance(request.get("path"), str):
        raise TypeError(f"request must be a NewFileRequest, got {request!r}")

    kind, formats = _formats(request.get("kind"))
    made = None
    for each in formats:
        if each.value == request.get("format"):
            made = each
            break

    if made is None:
        choices = [each.value for each in formats]
        raise ValueError(f"format must be one of {choices}, got {request!r}")

    encoding = request.get("encoding")
    allowed = [each["value"] for each in _encodings(kind, made)]
    if encoding is not None and encoding not in allowed:
        raise ValueError(f"{made.name} files take one of {allowed}, got {encoding!r}")

    return Path(request["path"]), kind, made, encoding, request.get("loop")


def _made(audio: Audio, kind: FileKind, made: NewFormat, encoding: str | None, loop: Loop, name: str) -> FileArchive:
    """Encode audio as a new file of a format and return it unsaved.

    name is the new filename, like "song.bfstm". The sound is named after it.
    """
    opus = encoding == OPUS["value"]
    sample_format = None
    if encoding is not None and not opus:
        sample_format = SampleFormat(encoding)

    if kind is FileKind.WAVE:
        return new_wave_file(
            audio, made.extension, name=name, loop=loop, sample_format=sample_format, platform=made.platform
        )

    return new_stream_file(
        audio,
        made.extension,
        name=name,
        loop=loop,
        sample_format=sample_format,
        platform=made.platform,
        opus=opus and made.extension != OPUS_EXTENSION,
    )
