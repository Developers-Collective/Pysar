from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

Finish = Callable[[bool], None]


@dataclass(frozen=True)
class DragOut:
    """A file drag out of a window into a file manager.

    folder_dropped receives the destination folder and a callback that reports
    whether writing succeeded. render writes files into a temporary folder for
    targets that pull concrete file paths instead.
    """

    label: str
    folder_dropped: Callable[[Path, Finish], None]
    render: Callable[[Path], Sequence[Path]] | None = None
