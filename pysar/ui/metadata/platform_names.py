from pysar_core import Archive, Family, SoundArchive

from pysar.ui.metadata.switch_games import identify


def platform_name(archive: Archive | SoundArchive) -> str:
    """The console label, without treating a shared format target as provenance."""
    if archive.family is Family.ALTO:
        identity = identify(archive)
        return identity.game.platform.value if identity is not None else "Switch / Switch 2"
    return archive.platform.value
