import { useEffect, useRef } from "react";
import { showError } from "../shell/ArchiveErrors";
import { selectedSounds } from "../sounds/soundSelection";
import { showCopyToast } from "./CopyToast";
import { currentPasteRequest, requestPaste } from "./pasteRequests";
import { viewClipboard } from "./viewClipboard";
import { accentKind, copiedMessage } from "./pasteWording";

// Edit menu Copy and Paste for sounds. Copy stores the list selection in the host, shared by
// all windows (desktop.copySounds). Paste opens the paste sheet. Text fields and selected
// page text keep native copy and paste. On macOS gui_lib routes those itself, and
// menuState.ts does it where the page draws the menu. A view with a clipboard of its own takes
// them over while it shows (viewClipboard.ts).

/** Handles the host's copy and paste requests. Falls back to the active tab if the requested
    archive isn't in this window. */
export function usePasteCommands(tabs: readonly { id: string }[], activeId: string | null): void {
  const latest = useRef({ tabs, activeId });
  latest.current = { tabs, activeId };

  useEffect(() => {
    const tabOf = (id: string | null) => {
      const { tabs, activeId } = latest.current;
      return id !== null && tabs.some(tab => tab.id === id) ? id : activeId;
    };
    const stopCopying = window.desktop.onCopySoundsRequested(({ id }) => {
      const view = viewClipboard();
      if (view) { view.copy(); return; }
      const tab = tabOf(id);
      if (!tab) return;
      // Nothing selected: keep the previous clipboard.
      const sounds = selectedSounds(tab);
      if (!sounds.length) return;
      window.desktop.copySounds({ sourceId: tab, sounds }).then(
        () => showCopyToast(copiedMessage(sounds), "copied", accentKind(sounds)),
        (error: unknown) => showError("Couldn't copy the sounds", error));
    });
    const stopPasting = window.desktop.onPasteSoundsRequested(({ id }) => {
      const view = viewClipboard();
      if (view) { view.paste(); return; }
      const tab = tabOf(id);
      // Ignore while a sheet is already open.
      if (!tab || currentPasteRequest()) return;
      window.desktop.getCopiedSounds().then(transfer => {
        if (!transfer?.sounds.length) showCopyToast("Nothing to paste", "empty");
        else if (!currentPasteRequest()) requestPaste(transfer, tab, "paste");
      }, (error: unknown) => showError("Couldn't paste the sounds", error));
    });
    return () => {
      stopCopying();
      stopPasting();
    };
  }, []);
}
