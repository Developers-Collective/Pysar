// Edit menu Copy and Paste for sounds. Copy stores the list selection in the
// host, where all windows share it (desktop.copySounds). Paste opens the
// paste sheet.
//
// Text fields and selected page text keep the native copy and paste. On
// macOS, gui_lib routes those itself. Where the page draws the menu,
// menuState.ts routes them. A view with a clipboard of its own takes over
// Copy and Paste while it shows.

import { useEffect, useRef } from "react";
import { showError } from "../../core/pageErrors";
import { selectedSounds } from "../../core/workspace/soundSelection";
import { showCopyToast } from "./CopyToast";
import { copySounds, getCopiedSounds, onCopySoundsRequested, onPasteSoundsRequested } from "./pasteHost";
import { currentPasteRequest, requestPaste } from "./pasteRequests";
import { accentKind, copiedMessage } from "./pasteWords";
import { viewClipboard } from "./viewClipboard";

/**
 * Answer the host's Copy and Paste requests for sounds. A request names an
 * archive. When that archive isn't open in this window, the active tab gets
 * the request.
 */
export function usePasteCommands(tabs: readonly { id: string }[], activeId: string | null): void {
  // The host's listeners are added once. They read the latest tabs through
  // this ref.
  const latest = useRef({ tabs, activeId });
  latest.current = { tabs, activeId };

  useEffect(() => {
    const tabOf = (id: string | null) => {
      const { tabs, activeId } = latest.current;
      return id !== null && tabs.some(tab => tab.id === id) ? id : activeId;
    };
    const stopCopying = onCopySoundsRequested(({ id }) => {
      const view = viewClipboard();
      if (view) {
        view.copy();
        return;
      }
      const tab = tabOf(id);
      if (!tab) {
        return;
      }

      // Nothing selected: keep the previous clipboard.
      const sounds = selectedSounds(tab);
      if (!sounds.length) {
        return;
      }

      copySounds({ sourceId: tab, sounds }).then(
        () => showCopyToast(copiedMessage(sounds), "copied", accentKind(sounds)),
        (error: unknown) => showError("Couldn't copy the sounds", error),
      );
    });

    const stopPasting = onPasteSoundsRequested(({ id }) => {
      const view = viewClipboard();
      if (view) {
        view.paste();
        return;
      }
      const tab = tabOf(id);

      // Ignore while a sheet is already open.
      if (!tab || currentPasteRequest()) {
        return;
      }

      getCopiedSounds().then(
        transfer => {
          if (!transfer?.sounds.length) {
            showCopyToast("Nothing to paste", "empty");
          } else if (!currentPasteRequest()) {
            requestPaste(transfer, tab);
          }
        },
        (error: unknown) => showError("Couldn't paste the sounds", error),
      );
    });
    return () => {
      stopCopying();
      stopPasting();
    };
  }, []);
}
