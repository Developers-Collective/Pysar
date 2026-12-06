import re

from pysar_core.model.items import called, describe

from pysar.ui.wording.words import as_sentence, capital, quoted

KINDS = {
    "SequenceSound": "sound",
    "StreamSound": "sound",
    "WaveSound": "sound",
    "Sound": "sound",
    "Bank": "bank",
    "Player": "player",
    "Group": "group",
    "SoundSet": "sound set",
    "WaveArchive": "wave archive",
    "RawWaveData": "wave data",
    "SoundFile": "file",
    "PlayerLimits": "player limits",
    "SoundArchive": "archive",
}

# Multi-word class names like PlayerLimits can be matched bare without colliding
# with ordinary English nouns like "Bank" or "Group".
CLASSES = [kind for kind in KINDS if re.fullmatch(r"[A-Z][a-z]+", kind) is None]

DESCRIBED = re.compile(rf"\b({'|'.join(KINDS)}) '([^']*)'|\b({'|'.join(CLASSES)})\b")

# Match single-quoted repr() values and bracketed lists without matching
# contractions like "can't".
REPR = re.compile(r"(?<!\w)'([^'\n]*)'(?!\w)|(\[[^\]]*\])")

RANGE = re.compile(r"([a-z0-9 ]+) is (.+), expected an integer from (\S+) to (\S+)")

UNREADABLE = re.compile(r"(cannot read|cannot save) ([^:]+): .*", re.DOTALL)

CONTRACTIONS = {
    "cannot": "can't",
    "does not": "doesn't",
    "is not": "isn't",
}


def problem_text(message: str, item: object, subject: str | None = None) -> str:
    """Turn a pysar_core validation message into one or two UI sentences.

    Args:
        item: Model item attached to the validation problem.
        subject: Override for how the item is named in context, such as
            "The sound" inside its own Details pane.
    """
    if subject:
        named = subject
    elif item is not None:
        named = called(item, start=True)
    else:
        named = "The archive"

    rest = _after_item(message, item)

    if rest is None:
        text = _unreadable(message) or message
    elif match := RANGE.fullmatch(rest):
        label, value, low, high = match.groups()
        if subject:
            setting = f"{named}'s {label}"
        else:
            setting = f"The {label} of {called(item)}"

        text = f"{setting} is {value}. It takes a whole number from {low} to {high}"
    else:
        text = f"{named} {rest}"

    text = DESCRIBED.sub(_kind_and_name, text)
    text = REPR.sub(_quoted, text)
    text = _contracted(text)
    parts = re.split(r"(?<=\.)\s+", text.strip())
    sentences = [capital(part) for part in parts if part]

    return as_sentence(" ".join(sentences))


def _after_item(message: str, item: object) -> str | None:
    if item is None:
        return None

    described = describe(item)
    for prefix in (f"invalid {described}: ", f"check {described}: "):
        if message.startswith(prefix):
            return message.removeprefix(prefix)

    return None


def _unreadable(message: str) -> str | None:
    match = UNREADABLE.fullmatch(message)
    if match is None:
        return None

    verb = "read" if match[1] == "cannot read" else "saved"
    what = DESCRIBED.sub(_kind_and_name, match[2])
    if what != match[2]:
        prefix = capital(what)
    else:
        prefix = f"The {what}"

    return f"{prefix} can't be {verb}"


def _kind_and_name(match: re.Match[str]) -> str:
    if match[3]:
        return f"the {KINDS[match[3]]}"

    return f"{KINDS[match[1]]} {match[2]}"


def _quoted(match: re.Match[str]) -> str:
    value = match[1]
    if value is None:
        value = match[2]

    return quoted(value)


def _contracted(text: str) -> str:
    for long, short in CONTRACTIONS.items():
        text = re.sub(rf"\b{long}\b", short, text)

    return text
