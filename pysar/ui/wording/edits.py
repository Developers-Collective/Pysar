CHANGED = "The archive changed. Review it and try again."
CHANGED_WHILE_ENCODING = "The archive changed while the audio was encoded. Try again."

CHANGED_SINCE = "The archive changed after this edit. Undo it in Version control."

CLOSED = "The archive was closed. Open it again to continue."
BUSY = "Another edit is running. Try again when it finishes."
READ_ONLY = "This archive is read-only. Pysar can't change it yet."
NOTHING = "No changes to apply."
NO_PICKER = "Pysar couldn't show the file dialog. Try again."
NO_BANKS = "The archive has no banks for a sequence to play. Add one in Banks first."
NO_PLAYERS = "The archive has no players for a sound to play on. Add one in Players first."
FILE_GONE = "The file was moved or deleted. Pick it again."

INVALID = "That encoding isn't available for this file."
SOURCE_GONE = "The audio is no longer available. Select it again."
FAILED = "The audio couldn't be encoded"
HISTORY = "Change audio encoding"
ALIGNED = "Loop points were aligned to the encoding's sample boundaries."


def changed(label: str, aligned: bool) -> str:
    """Report the new encoding, for example "Changed encoding to PCM16."

    When aligned is true, add a notice that loop points moved to sample
    boundaries required by the encoding.
    """
    message = f"Changed encoding to {label}."
    if aligned:
        message += f" {ALIGNED}"

    return message
