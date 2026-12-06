from collections import Counter
from typing import Any

from pysar_core import Family
from pysar_core.convert.encoding import SampleFormat, sample_format_name
from pysar_core.formats import FileKind
from pysar_core.formats.detection import detect
from pysar_core.formats.support import format_of
from pysar_core.handles import Archive, Sound, StreamSound, WaveSound
from pysar_core.model import items as model_items
from pysar_core.model.stream_edits import STREAM_FOLDER

from pysar.ui.common import UNREADABLE, is_int
from pysar.ui.sessions.edits import Refused
from pysar.ui.sounds.audio_info import CODECS, DS_CODECS
from pysar.ui.sounds.new_sound_checks import KINDS
from pysar.ui.wording.edits import NO_BANKS
from pysar.ui.wording.words import labelled

KIND_WORDS = {"stream": "music track", "wave": "sound effect", "sequence": "sequence"}

# Suggest a prefix such as STRM_ when 90% of the named streams share it.
PREFIX_SHARE = 0.9


def next_id(archive: Archive) -> dict[str, Any]:
    """Return the ID a new sound gets and the sound it follows.

    The sheet's consequence line shows both, like {nextId: 412, after:
    "the game's last sound"}.
    """
    model = archive.model
    count = len(model.sounds)
    if not count:
        return {"nextId": 0, "after": None}

    last = model.sounds[-1]
    after = "the game's last sound"
    if model.provenance.added(last):
        after = labelled(count - 1, archive.sounds[count - 1])

    return {"nextId": count, "after": after}


def pick_template(
    archive: Archive, kind: str, sounds: list[tuple[int, Sound[Any]]], like: Any, selected: Any
) -> tuple[int | None, str | None]:
    """Choose an existing sound as the template for a new sound.

    Pass sounds in archive order, filtered to the requested kind. Prefer like
    when present in sounds, then selected. Otherwise use the game's last sound
    of this kind or the last added sound.

    Returns:
        The picked sound's ID and why it was picked. The reason is None when
        like was picked. Both are None when there are no sounds.
    """
    ids = {sound_id for sound_id, _ in sounds}
    if is_int(like) and like in ids:
        return like, None

    if is_int(selected) and selected in ids:
        return selected, "Selected in the list."

    added = archive.model.provenance.added
    games = [sound_id for sound_id, sound in sounds if not added(sound.item)]
    if games:
        return games[-1], f"The game's last {KIND_WORDS[kind]}."

    if sounds:
        return sounds[-1][0], f"The last {KIND_WORDS[kind]}."

    return None, None


def template_of(archive: Archive, kind: str, like: Any) -> Any:
    """Return the template sound identified by like.

    Return None when no template ID was supplied. Call with the session lock
    held.

    Raises:
        Refused: If there's no such sound or it's of another kind.
    """
    if like is None:
        return None

    if not is_int(like) or not 0 <= like < len(archive.sounds):
        raise Refused(f"The archive has no sound #{like}.")

    sound = archive.sounds[like]
    if not isinstance(sound, KINDS[kind]):
        raise Refused(f"{labelled(like, sound)} isn't a {KIND_WORDS[kind]}.")

    return sound


def copies(archive: Archive, kind: str) -> str:
    """Describe which settings a new sound copies from its template."""
    if kind == "sequence":
        return "Player and volume, group and bank come from this sound."

    if kind == "wave" and archive.family is not Family.NITRO:
        return "Player, volume and group come from this sound."

    return "Player and volume come from this sound."


def first_player(archive: Archive) -> Any:
    players = archive.players
    return players[0] if len(players) else None


def own_choices(archive: Archive, kind: str) -> dict[str, Any]:
    """Return player and bank choices for creating a sound without a template.

    Each choice contains its index and name. Bank choices are provided only
    for sequence sounds.
    """
    players = []
    for index, player in enumerate(archive.players):
        players.append({"id": index, "name": player.name or f"PLAYER_{index}"})

    banks = []
    if kind == "sequence":
        for index, bank in enumerate(archive.banks):
            banks.append({"id": index, "name": bank.name or f"BANK_{index}"})

    return {"players": players, "banks": banks}


def own_setup(archive: Archive, setup: Any) -> tuple[Any, Any]:
    """Return the player and the bank that the form chose for a new sound.

    setup contains player and bank indices. Return None for either missing
    choice so the caller can use the archive's first player or bank.

    Raises:
        Refused: If the archive has no such player or bank.
    """
    chosen = setup if isinstance(setup, dict) else {}
    player, bank = chosen.get("player"), chosen.get("bank")
    if player is not None and (not is_int(player) or not 0 <= player < len(archive.players)):
        raise Refused(f"The archive has no player {player!r}.")

    if bank is not None and (not is_int(bank) or not 0 <= bank < len(archive.banks)):
        raise Refused(f"The archive has no bank {bank!r}.")

    if player is not None:
        player = archive.players[player]
    if bank is not None:
        bank = archive.banks[bank]

    return player, bank


def banks_of(archive: Archive, template: Any, own: Any = None) -> list[Any]:
    """Return the banks a new sequence plays.

    Use template's banks if any are assigned. Without a template, use own when
    supplied. Otherwise use the archive's first bank, or raise Refused if the
    archive has no banks.
    """
    if template is not None and any(bank is not None for bank in template.banks):
        return list(template.banks)

    if template is None and own is not None:
        return [own]

    if not len(archive.banks):
        raise Refused(NO_BANKS)

    return [archive.banks[0]]


def name_prefix(archive: Archive, kind: str) -> str:
    """Return a shared prefix for stream names, like STRM_.

    The prefix must occur in at least 90% of the archive's named streams.
    Return "" for other sound kinds or when no prefix meets that threshold.
    """
    if kind != "stream":
        return ""

    names = []
    for sound in archive.model.sounds:
        if sound.name and isinstance(sound, model_items.StreamSound):
            names.append(sound.name)

    starts = Counter(name.split("_", 1)[0] + "_" for name in names if "_" in name)
    if not starts:
        return ""

    start, count = starts.most_common(1)[0]
    if count < PREFIX_SHARE * len(names):
        return ""

    return start


def stored_folder(archive: Archive) -> dict[str, Any] | None:
    """Return the suggested stream folder, extension and path editability.

    Prefer the archive's most common stream folder. Return None for DS
    archives because they store stream files internally.
    """
    if archive.family is Family.NITRO:
        return None

    paths = []
    for sound in archive.model.sounds:
        if not isinstance(sound, model_items.StreamSound) or sound.file is None:
            continue

        if sound.file.external_path:
            paths.append(sound.file.external_path)

    folders = Counter(path.rpartition("/")[0] for path in paths)
    folder = STREAM_FOLDER
    if folders:
        folder = folders.most_common(1)[0][0]

    return {
        "folder": folder,
        "extension": FileKind.STREAM.extension(archive.family),
        "canChange": archive.model.directory is not None,
    }


def formats_of(archive: Archive, kind: str) -> tuple[SampleFormat, ...]:
    """Return supported encodings for a new stream or wave sound.

    The default comes first. Support depends on the archive's version as
    well as its console. Older Wii archives take only DSP-ADPCM streams.
    Call with the session lock held.
    """
    sound_type = StreamSound if kind == "stream" else WaveSound
    return archive.sample_formats(sound_type)


def encoding_choices(formats: tuple[SampleFormat, ...], platform: Any, kind: str, usual: str | None) -> dict[str, Any]:
    """Return encoding choices and the selected default with its explanation.

    Pass formats supported by the archive for this sound kind. Sequence
    sounds have no audio encoding choices. usual is the game's encoding
    label, like "DSP-ADPCM". Select it when supported, otherwise the first
    format.
    """
    if kind == "sequence":
        return {"encodings": [], "encoding": None, "encodingWhy": None}

    options = [{"value": each.value, "label": sample_format_name(each)} for each in formats]
    for encoding in formats:
        if sample_format_name(encoding) == usual:
            return {"encodings": options, "encoding": encoding.value, "encodingWhy": "Same as the game's music."}

    if len(formats) == 1:
        sounds = "streams" if kind == "stream" else "wave sounds"
        why = f"The only one {platform.value} {sounds} take."
    else:
        why = f"The usual one for {platform.value} games."

    return {"encodings": options, "encoding": formats[0].value, "encodingWhy": why}


def chosen_format(archive: Archive, kind: str, value: Any) -> SampleFormat | None:
    """Resolve the page's encoding value to a supported sample format.

    Return None for sequences or when no encoding was selected.

    Raises:
        Refused: If the archive's platform doesn't take that format.
    """
    if kind == "sequence" or value is None:
        return None

    for encoding in formats_of(archive, kind):
        if encoding.value == value:
            return encoding

    raise Refused(f"{archive.platform.value} games don't take {value!r} audio.")


def game_stream_codec(archive: Archive) -> str | None:
    """Return the encoding label of the game's first readable stream file.

    Return None if no game stream can be read or the first readable stream's
    encoding is unknown. Call with the session lock held.
    """
    model = archive.model
    added = model.provenance.added
    codecs = DS_CODECS if archive.family is Family.NITRO else CODECS
    for sound in archive.sounds:
        if not isinstance(sound, StreamSound) or added(sound.item) or sound.item.file is None:
            continue

        external = sound.item.file.external_path
        if external is not None and archive.external_files.find(external) is None:
            continue

        try:
            data = sound.file.data
            detected = detect(data)
            if detected is None or detected.kind is not FileKind.STREAM:
                continue

            contents = format_of(detected.family, detected.platform, FileKind.STREAM).read(data)
        except UNREADABLE:
            continue

        info = getattr(contents, "info", None) or getattr(contents, "header", None)
        for field in ("format", "encode_method", "encoding", "codec"):
            if hasattr(info, field):
                code = getattr(info, field)
                if isinstance(code, int):
                    return codecs.get(code)

                return None

        return None

    return None
