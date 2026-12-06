from typing import Any

from gui_lib import Window
from pysar_core import SequenceSound
from pysar_core.model import bank_usage, sources
from pysar_core.model import items as model_items
from pysar_core.model.capabilities import capabilities_of
from pysar_core.model.wave_systems import numbered_banks
from pysar_core.sequence.key_usage import KeyUsage, KeyUse

from pysar.ui.common import expose_rpcs, rpc, sound_name
from pysar.ui.sessions.sessions import Sessions
from pysar.ui.views.bank_common import EXPECTED, bank_name
from pysar.ui.views.bank_details import bank_wave_row, wave_archive_numbers
from pysar.ui.views.wave_users import Users, users_of
from pysar.ui.wording.errors import failed


class SequenceWaves:
    """Resolve the waves used by a sequence's bank programs and played keys."""

    def __init__(self, sessions: Sessions) -> None:
        self._sessions = sessions

    def expose(self, window: Window) -> None:
        """Register desktop.getSequenceWaves on a window's page."""
        expose_rpcs(self, window)

    @rpc("desktop.getSequenceWaves")
    def waves(self, session_id: str, sound_id: int) -> dict[str, Any]:
        """Return the source waves used by the selected sequence sound.

        The waves are the ones that the sound's notes reach through its
        banks, in the order of bank, program and key. Reading the notes of a
        long sequence can take a moment, so call it off the GUI thread.

        Returns:
            The waves with the archive's editRevision, or an error when the
            sound isn't a sequence or its notes can't be read.
        """
        session = self._sessions.get(session_id)
        with session.lock:
            sound = session.sound(sound_id)
            if not isinstance(sound, SequenceSound):
                return {"error": f"{sound_name(sound_id, sound)} isn't a sequence."}

            model = session.archive.model
            try:
                played = bank_usage.sound_keys(model, sound.item)
                rows = _rows(model, sound.item, played)
            except EXPECTED as error:
                return failed(error)

            return {"editRevision": model.history.revision, "complete": played.complete, "waves": rows}


def _rows(model: Any, sound: model_items.SequenceSound, played: KeyUsage) -> list[dict[str, Any]]:
    """Return one row per stored wave used by the analyzed sequence notes.

    Include every wave of a program when its played keys are unknown. The
    caller must hold the session lock.
    """
    banks = _banks(model, sound)
    numbers = wave_archive_numbers(model)
    indexes = {id(bank): index for index, bank in enumerate(model.banks)}
    users = users_of(model)
    rows: dict[tuple[Any, ...], dict[str, Any]] = {}
    reached: set[tuple[int, int]] = set()
    for (slot, number), keys in sorted(played.programs.items()):
        bank = banks.get(slot)
        if bank is None:
            continue

        instruments = sources.instruments_of(model, bank).bank
        if not 0 <= number < len(instruments.programs):
            continue

        program = instruments.programs[number]
        if program is None:
            continue

        bank_index = indexes[id(bank)]
        reached.add((bank_index, number))
        whole = played.partial or (slot, number) in played.unknown_keys
        for wave in _played_waves(program, keys, whole):
            row = bank_wave_row(model, bank, instruments.waves, wave, numbers)
            stored = row["waveArchive"]
            key = bank_index, wave
            if stored is not None:
                key = stored["index"], row["index"]
            row["bank"] = bank_name(bank_index, bank)
            row["bankIndex"] = bank_index
            row["program"] = number
            rows.setdefault(key, row)

    for row in rows.values():
        stored = row["waveArchive"]
        playing = None
        if stored is not None:
            playing = users.get((stored["index"], row["index"]))
        row["others"] = _others(playing, reached)

    return list(rows.values())


def _banks(model: Any, sound: model_items.SequenceSound) -> dict[int, model_items.Bank]:
    """Map the bank numbers of a sound's notes to banks.

    The numbers are IBNK IDs in a JAudio archive and slots of the sound's
    bank list everywhere else.
    """
    if capabilities_of(model).archive_banks:
        return numbered_banks(model)

    return {slot: bank for slot, bank in enumerate(sound.banks) if bank is not None}


def _played_waves(program: Any, keys: dict[int, KeyUse], whole: bool) -> list[int]:
    """Return wave numbers reached by the program's played keys and velocities.

    Pass whole=True when some played keys are unknown to include every region.
    Return each wave number once, in the program's region order.
    """
    waves: list[int] = []
    for key_region in program:
        uses = [use for key, use in keys.items() if key in key_region.keys]
        for velocity_region in key_region.velocities:
            low = velocity_region.velocities[0]
            high = velocity_region.velocities[-1]
            if whole or any(use.lowest <= high and use.highest >= low for use in uses):
                waves.append(velocity_region.instrument.wave)

    return list(dict.fromkeys(waves))


def _others(playing: Users | None, reached: set[tuple[int, int]]) -> int:
    """Count other bank programs and wave sounds that reference a wave.

    Exclude the programs already used by the selected sequence. Other
    sequences sharing those programs cannot be counted separately because
    the reference index records programs rather than sequence sounds.
    """
    if playing is None:
        return 0

    programs = {(bank, program) for bank, program, _ in playing.regions}

    return len(programs - reached) + len(playing.sounds)
