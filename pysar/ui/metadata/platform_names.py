from pysar_core import Archive, Family, FileArchive, SoundArchive


def platform_name(archive: Archive | SoundArchive) -> str:
    """Return the console label shown for archive.

    A WAV file opened on its own belongs to no console and gets "". An Alto
    archive gets "Switch / Switch 2" because its format is shared by both.
    """
    if isinstance(archive, FileArchive) and archive.extension == ".wav":
        return ""

    if archive.family is Family.ALTO:
        return "Switch / Switch 2"

    return archive.platform.value
