import re

# The IMET header starts at 0x40 on a disc and 0x80 in a NAND channel banner.
IMET = b"IMET"
IMET_OFFSETS = (0x40, 0x80)

# Titles start 0x1C into the header: ten zero-padded UTF-16BE slots of 0x54
# bytes. Seven language slots come first (Japanese through Dutch), followed by
# three mostly empty slots.
TITLES = 0x1C
TITLE_SIZE = 0x54
LANGUAGES = 10
ENGLISH = 1

GAMECUBE_BANNERS = {b"BNR1": 1, b"BNR2": 6}
GAMECUBE_INFO = 0x1820
GAMECUBE_INFO_SIZE = 0x140
GAMECUBE_SHORT_NAME = (0x00, 0x20)
GAMECUBE_FULL_NAME = (0x40, 0x40)

# Read enough bytes to cover the titles of either banner kind.
BANNER_READ = max(
    max(IMET_OFFSETS) + TITLES + LANGUAGES * TITLE_SIZE,
    GAMECUBE_INFO + max(GAMECUBE_BANNERS.values()) * GAMECUBE_INFO_SIZE,
)

# Words that stay lowercase in title case unless they come first.
SMALL_WORDS = frozenset(
    ("a", "an", "and", "as", "at", "but", "by", "for", "in", "of", "on", "or", "the", "to", "vs", "vs.")
)

# Roman numerals I to XXXIX stay uppercase.
ROMAN = re.compile(r"(?=[IVX])X{0,3}(?:IX|IV|V?I{0,3})")

# Include apostrophes so MARIO'S remains one word.
LETTERS = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)*")


def banner_title(data: bytes) -> str | None:
    """Return a banner's title in title case, or None if unreadable.

    Wii banners prefer the English title and then the first non-empty language
    slot. GameCube banners prefer a full name over a short name.
    """
    if data[:4] in GAMECUBE_BANNERS:
        return gamecube_title(data)

    for start in IMET_OFFSETS:
        if data[start : start + len(IMET)] == IMET:
            break
    else:
        return None

    for language in (ENGLISH, 0, *range(2, LANGUAGES)):
        at = start + TITLES + language * TITLE_SIZE
        raw = data[at : at + TITLE_SIZE]
        text = raw[: len(raw) - len(raw) % 2].decode("utf-16-be", errors="replace")
        if len(raw) < TITLE_SIZE and "\0" not in text:
            # Truncated. Better no title than half of one.
            continue

        text = text.split("\0", 1)[0]
        printable = "".join(char for char in text if char.isprintable() or char.isspace())
        title = " ".join(printable.split())
        if title:
            return title_case(title)

    return None


def gamecube_title(data: bytes) -> str | None:
    """Return the game's name from a BNR1 or BNR2 banner in title case.

    Prefers the first non-empty full name, then the first short name. Returns
    None when neither exists.
    """
    count = GAMECUBE_BANNERS.get(data[:4], 0)
    for place in (GAMECUBE_FULL_NAME, GAMECUBE_SHORT_NAME):
        for language in range(count):
            at = GAMECUBE_INFO + language * GAMECUBE_INFO_SIZE + place[0]
            raw = data[at : at + place[1]]
            if len(raw) < place[1] and b"\0" not in raw:
                # Truncated. Better no name than half of one.
                continue

            text = _banner_text(raw.split(b"\0", 1)[0])
            printable = "".join(char for char in text if char.isprintable() or char.isspace())
            title = " ".join(printable.split())
            if title:
                return title_case(title)

    return None


def _banner_text(raw: bytes) -> str:
    """Decode a GameCube banner name as Shift JIS or Windows-1252."""
    if raw.isascii():
        return raw.decode("ascii")

    try:
        text = raw.decode("shift_jis")
    except UnicodeDecodeError:
        text = None

    if text is not None and any(ord(char) > 0x3000 for char in text):
        return text

    return raw.decode("cp1252", errors="replace")


def title_case(title: str) -> str:
    """Put an all-caps title into title case.

    SUPER MARIO GALAXY 2 becomes Super Mario Galaxy 2. Roman numerals like IV
    and words with digits like 3D keep their case. Small words like "of" and
    "the" go lowercase unless they start the title or follow a colon or dash.
    A title that already has lowercase letters is returned unchanged.
    """
    if title != title.upper() or title == title.lower():
        return title

    words = title.split(" ")
    cased = []
    for index, word in enumerate(words):
        after_colon = index > 0 and words[index - 1].endswith((":", "-", "–", "—"))
        if ROMAN.fullmatch(word.strip(".,:;!?()")) or any(char.isdigit() for char in word):
            cased.append(word)
        elif index > 0 and not after_colon and word.lower() in SMALL_WORDS:
            cased.append(word.lower())
        else:
            cased.append(LETTERS.sub(lambda match: match.group().capitalize(), word))

    return " ".join(cased)
