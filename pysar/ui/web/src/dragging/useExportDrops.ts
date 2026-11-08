import { useEffect } from "react";
import { openSoundExport } from "../exporting/soundExport";
import { isExportDrop, openDroppedExport } from "./exportDrops";

/** Opens the export sheet for sounds dropped on a folder outside Pysar. App mounts it once. */
export function useExportDrops() {
  useEffect(() => window.desktop.onExportDropped(drop => {
    if (isExportDrop(drop)) {
      openDroppedExport(drop, openSoundExport, window.desktop.finishExportDrop);
      return;
    }
    const token = (drop as { token?: unknown } | null)?.token;
    if (typeof token === "string") void window.desktop.finishExportDrop(token, false).catch(() => {});
  }), []);
}
