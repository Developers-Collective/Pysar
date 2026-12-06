NO_FILES = "This group loads files through its load entries. Edit those entries instead."
NO_LOADS = "This group stores files without load entries."
ALREADY_STORED = "The destination group already stores this file."
SAME_GROUP = "Choose another group."
COPY_CONFLICT = "The destination group stores different data for this file."
EDIT_CONTENTS = "Edit group contents"

WII_HEAP_LIMIT = (
    "NW4R reserves one heap per playable sound. All player heaps share one RAM bank of at most 64 MiB. "
    "The game's audio budget is smaller."
)

GONE = "That wave sound data is no longer in the archive."
ENTRY_GONE = "That entry is no longer in the file."
IN_USE = "Sounds or groups still use this file."
ENTRY_IN_USE = "Sounds still use this entry."
MISSING = "The wave sound data file is missing. Locate it before editing."
INVALID = "That change isn't valid for this wave sound data."
NO_WAVE = "Choose a wave for this entry."
STANDALONE = "Open the sound archive to add or delete wave sound data files."
UNSUPPORTED = "This archive doesn't support wave sound data."
COMPANION_MISSING = "The companion wave archive is missing. Open it with the WSD before importing audio."
COMPLEX = "This entry has several notes. Its wave references cannot be changed here."
ADDED_FILE = "Added wave sound data."
DELETED_FILE = "Deleted wave sound data."
ADDED_ENTRY = "Added entry."
DELETED_ENTRY = "Deleted entry."
EDITED_ENTRY = "Changed entry."
DUPLICATED_ENTRY = "Duplicated entry."
CREATED_SOUND = "Created sound."
NO_PLAYER = "Choose a player for the sound."


def wii_heap_total(size: int) -> str:
    """Explain why Wii player heaps requiring size bytes cannot be allocated."""
    return (
        f"The player heaps alone require {size:,} bytes and cannot fit in a 64 MiB RAM bank. "
        "Reduce the heap size or maximum sound count."
    )
