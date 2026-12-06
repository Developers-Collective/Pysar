import { useEffect } from "react";
import type { ArchiveTab } from "../core/workspace/useArchiveTabs";
import { setActivity } from "./shellHost";

/**
 * Report the active tab's view and sound kind to Discord Rich Presence.
 *
 * Only the focused window reports. Another window takes over when focused.
 * Pass null or undefined when no archive is open.
 */
export function useDiscordActivity(tab: ArchiveTab | null | undefined): void {
  const platform = tab?.platform ?? null;
  const readOnly = Boolean(tab?.readOnly);

  // An open sequence editor reports the sound list with a sequence in it.
  let view: string | null = null;
  let soundType: string | null = null;
  if (tab?.sequence) {
    view = "sounds";
    soundType = "SEQ";
  } else if (tab) {
    view = tab.view;
    soundType = tab.inspected?.sound_type ?? null;
  }

  useEffect(() => {
    const report = (): void => {
      // Presence is best effort. A failed report changes nothing the user sees.
      if (document.hasFocus()) {
        setActivity(view, soundType, platform, readOnly).catch(() => {});
      }
    };

    report();
    window.addEventListener("focus", report);

    return () => window.removeEventListener("focus", report);
  }, [view, soundType, platform, readOnly]);
}
