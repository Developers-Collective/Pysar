import { useEffect } from "react";
import type { ArchiveTab } from "./useArchiveTabs";

/** Report what the active tab shows to Discord Rich Presence (pysar/ui/app/discord_activity.py).
    Only the window in front reports. Another window takes over when it comes to the front. */
export function useDiscordActivity(tab: ArchiveTab | null | undefined) {
  const view = tab ? (tab.sequence ? "sounds" : tab.view) : null;
  const soundType = tab ? (tab.sequence ? "SEQ" : tab.inspected?.sound_type ?? null) : null;
  const platform = tab?.platform ?? null;
  const readOnly = Boolean(tab?.readOnly);
  useEffect(() => {
    const report = () => {
      // Presence is best effort. A failed report changes nothing the user sees.
      if (document.hasFocus()) window.desktop.setActivity(view, soundType, platform, readOnly).catch(() => {});
    };
    report();
    window.addEventListener("focus", report);
    return () => window.removeEventListener("focus", report);
  }, [view, soundType, platform, readOnly]);
}
