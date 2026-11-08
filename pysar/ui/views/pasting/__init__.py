"""Copying and pasting sounds between archives of any platform.

The page copies with Edit > Copy and pastes with Edit > Paste, or drags sounds from the sound
list onto another tab or window (web/src/pasting/useSoundDrag.ts). Before anything changes, the
paste sheet (web/src/pasting/PasteSheet.tsx) shows a plan. Then it pastes what the user picked.
The messages are typed in web/shared/pasting.ts.

Pasting is the service __main__ builds. protocol checks what the page sends, planning makes
the plan, choices and applying do the paste. dragging relays drags between windows and tracks
lists the tracks of a sequence that becomes a stream.
"""

from pysar.ui.views.pasting.service import Pasting

__all__ = ["Pasting"]
