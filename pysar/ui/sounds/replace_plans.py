from pathlib import Path
from typing import Any

from pysar_core import Family, PysarCoreError, SequenceSound, StreamSound, WaveSound
from pysar_core.convert.encoding import SampleFormat, sample_format_name
from pysar_core.game_audio.alto import editing as alto_editing
from pysar_core.model import stream_regions as region_edits
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.items import StreamFileType
from pysar_core.model.sequence_files import sequence_archive_of
from pysar_core.model.stream_edits import own_stream_path
from pysar_core.model.stream_regions import KeptRegions
from pysar_core.sounds import stream_regions

from pysar.ui.common import UNREADABLE, sound_name
from pysar.ui.sessions.sessions import Session
from pysar.ui.sessions.wav_files import WavFile
from pysar.ui.sounds.loop_edits import loop_edit
from pysar.ui.sounds.replace_files import Replacement, current_facts, read_replacement
from pysar.ui.wording.edits import READ_ONLY
from pysar.ui.wording.errors import unreadable
from pysar.ui.wording.words import labelled, plural

# Preserve the Opus container instead of converting to a native stream file.
OPUS_ENCODING = "opus"

# Sound kinds in the page's protocol.
KINDS = {StreamSound: "strm", WaveSound: "wave", SequenceSound: "seq"}

# Choices for preserving region boundaries when the audio length changes.
REGION_CHOICES = {KeptRegions.SAME_TIMES: "Same times", KeptRegions.SCALED: "Scale to fit", KeptRegions.NONE: "Drop"}


def build_plan(session: Session, sound_id: int, path: Path, wav: Replacement | None = None) -> dict[str, Any]:
    """Build replacement choices, validation results and a revision snapshot.

    The returned ReplacePlan has no audition token yet. Call with the session
    lock held.

    Args:
        wav: Audio already decoded outside the lock. If omitted, read the
            replacement file during this call.
    """
    archive = session.archive
    model = archive.model
    sound = session.sound(sound_id)
    kind = KINDS.get(type(sound))
    name = sound_name(sound_id, sound)
    plan: dict[str, Any] = {
        "soundId": sound_id,
        "name": name,
        "kind": kind,
        "path": str(path),
        "fileName": path.name,
        "format": None,
        "current": None,
        "replacement": None,
        "shared": None,
        "encodings": [],
        "encoding": None,
        "loopEdit": None,
        "checks": [],
        "blocked": None,
        "revision": archive.history.revision,
        "storedPath": None,
        "audition": None,
        "regions": None,
    }
    if kind is None:
        plan["blocked"] = f"{name} plays no file of its own, so there's nothing to replace."
        return plan

    if capabilities_of(model).read_only:
        plan["blocked"] = READ_ONLY
        return plan

    current = current_facts(sound)
    try:
        replacement = read_replacement(session, sound, path, wav)
    except UNREADABLE as error:
        plan.update(current=current, blocked=unreadable(error, path.name))
        return plan

    plan.update(format=replacement.format, current=current, replacement=replacement.facts)
    if replacement.blocked:
        plan["blocked"] = replacement.blocked
        return plan

    checks = [_check(True, "Keeps its name and ID. The game still finds it.")]
    if isinstance(sound, SequenceSound):
        checks += _sequence_checks(session, sound)
    else:
        checks += _audio_checks(current, replacement)
        file = sound.item.file
        if file is not None:
            plan["storedPath"] = file.external_path
        plan.update(_encodings(sound, replacement, current))
        plan["loopEdit"] = _loop_edit(replacement, current)
        if isinstance(sound, StreamSound):
            plan["shared"] = shared_file(session, sound)
            plan["regions"] = _region_choices(sound, replacement)
            checks += _stream_checks(sound, current, replacement)
        else:
            checks += _wave_checks(session, sound)
    plan["checks"] = checks
    return plan


def _check(ok: bool, text: str) -> dict[str, Any]:
    tone = "ok" if ok else "warn"
    return {"tone": tone, "text": text}


def _audio_checks(current: dict[str, Any] | None, replacement: Replacement) -> list[dict[str, Any]]:
    new = replacement.facts or {}
    name = replacement.path.name
    channels = new.get("channels")
    old = (current or {}).get("channels")
    checks = []
    if channels is not None and old is not None:
        if channels == old:
            checks.append(_check(True, f"Same channel count as the original ({old})."))
        else:
            checks.append(_check(False, f"{name} has {plural(channels, 'channel')}. The original has {old}."))
    elif channels is not None and current and current.get("missing"):
        checks.append(_check(False, f"The original's file isn't here to compare with {plural(channels, 'channel')}."))
    if not replacement.native:
        # The sheet sets the loop of decoded audio and says how it loops.
        return checks

    loop = new.get("loop")
    looped = (current or {}).get("loop")
    if loop is not None:
        checks.append(_check(True, f"Loops from {_time(loop['start'])} to {_time(loop['end'])}."))
    elif looped is None:
        known = current is not None and current.get("channels") is not None
        if known:
            text = "Plays once like the original."
        else:
            text = "Plays once without a loop."
        checks.append(_check(True, text))
    else:
        checks.append(_check(False, f"{name} has no loop. The original loops."))

    return checks


def _stream_checks(
    sound: StreamSound, current: dict[str, Any] | None, replacement: Replacement
) -> list[dict[str, Any]]:
    """Describe region and prefetch data lost when replacing a stream.

    A native stream replacement brings its own regions. The old prefetch
    file must be removed because it contains the start of the old audio.
    """
    checks = []
    regions = (current or {}).get("regions") or 0
    if regions and replacement.native and not (replacement.facts or {}).get("regions"):
        if regions > 1:
            marks = "They mark parts of the old audio for the game to jump between."
        else:
            marks = "It marks a part of the old audio for the game to jump to."

        checks.append(_check(False, f"Drops its {plural(regions, 'region')}. {marks}"))
    if sound.item.prefetch is not None:
        checks.append(_check(True, "Removes its prefetch file so the game doesn't play the old start."))
    return checks


def _region_choices(sound: StreamSound, replacement: Replacement) -> dict[str, Any] | None:
    """Return options for preserving regions when replacing stream audio.

    Return None if the original has no regions or the replacement is a native
    stream file. Each option describes the regions kept or removed. Call with
    the session lock held.
    """
    audio = replacement.audio
    if replacement.native or audio is None:
        return None

    model = sound.archive.model
    old = region_edits.regions_file(model, sound.item)
    if old is None:
        return None

    regions = stream_regions.stream_regions(old)
    old_count = sound.timing().sample_count
    new_count = audio.sample_count
    if audio.loop:
        new_count = audio.loop[1]
    count = len(regions)
    choices = []
    for how, label in REGION_CHOICES.items():
        _, kept = region_edits.kept_ranges(regions, old_count, new_count, audio.sample_rate, how)
        choices.append({"value": how.value, "label": label, "consequence": _kept_text(kept, count)})

    _, auto = region_edits.kept_ranges(regions, old_count, new_count, audio.sample_rate, KeptRegions.AUTO)
    return {"count": count, "choices": choices, "default": auto.how.value}


def _kept_text(kept: Any, count: int) -> str:
    if kept.how is KeptRegions.NONE:
        return f"Drops its {plural(count, 'region')}."

    if kept.how is KeptRegions.SCALED:
        return f"Scales {plural(count, 'region')} to the new length."

    if not kept.kept:
        return f"Drops its {plural(count, 'region')}. They start past the new end."

    text = f"Keeps {plural(kept.kept, 'region')} at the same times."
    if kept.dropped:
        text += f" Drops {kept.dropped} past the new end."

    return text


def _wave_checks(session: Session, sound: WaveSound) -> list[dict[str, Any]]:
    """Return a check naming other sounds that share the wave sound's entry.

    The replacement gets its own entry so those sounds keep their audio.
    Return an empty list when no entry is shared.
    """
    item = sound.item
    others = []
    for index, each in enumerate(session.archive.model.sounds):
        if not isinstance(each, type(item)) or each is item:
            continue

        if each.file is item.file and each.index == item.index:
            others.append(index)
    if not others:
        return []

    return [_check(True, f"Gets its own entry. {_listed(session, others)} {_keep(others, 'audio')}.")]


def _sequence_checks(session: Session, sound: SequenceSound) -> list[dict[str, Any]]:
    item = sound.item
    others = []
    for index, each in enumerate(session.archive.model.sounds):
        if each is not item and isinstance(each, type(item)) and each.file is not None and each.file is item.file:
            others.append(index)
    if not others:
        return []

    # NintendoWare sounds get a file of their own. DS sequence archives and
    # JAudio collections change in place.
    model = sound.archive.model
    own = model.family in (Family.NW4R, Family.CTR, Family.CAFE) and sequence_archive_of(model, item) is None
    if own:
        start = "Gets its own sequence file."
    else:
        start = "Only its own notes change."

    return [_check(True, f"{start} {_listed(session, others)} {_keep(others, 'notes')}.")]


def _keep(indices: list[int], what: str) -> str:
    return f"keeps its {what}" if len(indices) == 1 else f"keep their {what}"


def _listed(session: Session, indices: list[int]) -> str:
    """Name a few sounds, like "#125 STRM_N_CASTLE_N".

    More than one sound reads like "#3 A and 4 other sounds".
    """
    sounds = session.archive.sounds
    first = labelled(indices[0], sounds[indices[0]])
    if len(indices) == 1:
        return first

    return f"{first} and {plural(len(indices) - 1, 'other sound')}"


def shared_file(session: Session, sound: StreamSound) -> dict[str, Any] | None:
    """Return the stream file's other sounds and the path the sound would get.

    The path is where the sound's own file would go if it stopped sharing.
    Return None for unshared files, sounds without a file or Alto collections.

    The result includes others (up to 20 sounds), otherCount and canSplit.
    ownPath is None for DS streams or when canSplit is False.
    """
    model = session.archive.model
    item = sound.item
    file = item.file
    if file is None or model.family is Family.ALTO:
        return None

    others = [index for index, each in enumerate(model.sounds) if each is not item and each.file is file]
    if not others:
        return None

    sounds = session.archive.sounds
    stored = file.external_path

    # JAudio games find streams through their own tables. Splitting a file
    # would leave the new path outside those tables.
    splits = model.family.letter is not None
    own = None
    try:
        if splits:
            own = own_stream_path(model, item)
    except PysarCoreError:
        own, splits = None, False

    file_name = None
    if stored:
        file_name = stored.replace("\\", "/").rsplit("/", 1)[-1]

    return {
        "storedPath": stored,
        "fileName": file_name,
        "ownPath": own,
        "canSplit": splits,
        "others": [{"soundId": index, "name": sound_name(index, sounds[index])} for index in others[:20]],
        "otherCount": len(others),
    }


def _encodings(sound: Any, replacement: Replacement, current: dict[str, Any] | None) -> dict[str, Any]:
    """Return encoding choices and their default for replacement audio.

    Put the original's encoding first when it is supported. Native files
    have no choices because their encoded audio is used unchanged.
    """
    model = sound.archive.model
    if replacement.native:
        return {"encodings": [], "encoding": None}

    if model.family is Family.ALTO:
        codes = alto_editing.codecs_of(model)
        options = [{"value": str(code), "label": alto_editing.CODEC_NAMES[code]} for code in codes]
    else:
        # Older Wii archive versions support only DSP-ADPCM streams.
        sound_type = WaveSound if isinstance(sound, WaveSound) else StreamSound
        formats = list(sound.archive.sample_formats(sound_type))
        if isinstance(sound.archive, WavFile):
            # WAV edits are saved as PCM16, regardless of the input encoding.
            formats = [each for each in formats if each is SampleFormat.PCM16]

        options = [{"value": each.value, "label": sample_format_name(each)} for each in formats]
        if plays_opus(sound):
            # Other encodings replace the Opus container with a stream file.
            options.insert(0, {"value": OPUS_ENCODING, "label": "Opus"})

    original = (current or {}).get("codec")
    from_original = False
    for index, option in enumerate(options):
        if option["label"] == original:
            original_option = options.pop(index)
            options.insert(0, original_option)
            from_original = True
            break

    encoding = None
    if options:
        encoding = options[0]["value"]

    return {
        "encodings": options,
        "encoding": encoding,
        "encodingFromOriginal": from_original,
    }


def _loop_edit(replacement: Replacement, current: dict[str, Any] | None) -> dict[str, Any] | None:
    """Return the initial loop settings for the replacement sheet.

    Audio with its own loop starts with that loop. Otherwise enable looping
    when the original loops, ending at the new audio's end. Keep the original
    start only if sample rates match and that start fits inside the new audio.
    Use zero otherwise. Positions are in samples.

    Returns:
        None for native files because their existing loop cannot be changed
        during replacement.
    """
    audio = replacement.audio
    if audio is None or replacement.native:
        return None

    count = audio.sample_count
    if audio.loop is not None:
        return loop_edit(audio, True, *audio.loop)

    old = (current or {}).get("loop")
    start = 0
    if old is not None and current["sampleRate"] == audio.sample_rate:
        start = old["startSample"]
        if start >= count:
            start = 0

    return loop_edit(audio, old is not None, start, count)


def plays_opus(sound: Any) -> bool:
    return isinstance(sound, StreamSound) and sound.item.file_type is StreamFileType.OPUS


def _time(seconds: float) -> str:
    """Format seconds like 1:02.40, as the page's formatPlaybackTime() does."""
    minutes, hundredths = divmod(round(max(0.0, seconds) * 100), 6000)
    return f"{minutes}:{hundredths // 100:02}.{hundredths % 100:02}"
