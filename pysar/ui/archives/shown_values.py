"""Settings' values as the page shows what changed in versions (version_changes.py) and edits (edit_history.py)."""

import dataclasses
import enum
from typing import Any

from pysar_core.model.files import StoredFile

# Lists longer than this show as a count
LISTED = 16


class _Unshown(Exception):
    """A value the page can't show, like a file. Its setting shows without values."""


def setting_values(setting: str, before: Any, after: Any) -> list[dict[str, Any]]:
    """A setting's values before and after. A changed group of settings, like 3D, lists the ones that changed."""
    if dataclasses.is_dataclass(before) and type(before) is type(after):
        prefix = f"{setting}." if setting else ""
        changed = [(field.name, getattr(before, field.name), getattr(after, field.name))
                   for field in dataclasses.fields(before)]
        return [value for name, old, new in changed if old != new for value in setting_values(prefix + name, old, new)]
    try:
        return [{"setting": setting, "before": _shown(before), "after": _shown(after)}]
    except _Unshown:
        return []


def _shown(value: Any) -> Any:
    """A value as JSON the page shows: items by name, choices by their name, long lists by their length."""
    if value is None or isinstance(value, bool | str):
        return value
    if isinstance(value, enum.Enum):
        return value.name.lower().replace("_", " ")
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return round(value, 4)
    if isinstance(value, list | tuple):
        if len(value) > LISTED or any(dataclasses.is_dataclass(each) for each in value):
            return f"{len(value)} entries"
        return [_shown(each) for each in value]
    if isinstance(value, StoredFile) or not hasattr(value, "name"):
        raise _Unshown
    return value.name
