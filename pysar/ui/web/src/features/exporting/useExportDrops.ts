import { useEffect } from "react";
import { isExportDrop, openDroppedExport } from "./exportDrops";
import { finishExportDrop, onExportDropped } from "./exportHost";
import { openSoundExport } from "./soundExport";

/**
 * Open the export sheet for sounds dropped on a folder outside Pysar. App
 * mounts it once.
 */
export function useExportDrops() {
  useEffect(
    () =>
      onExportDropped(drop => {
        if (isExportDrop(drop)) {
          openDroppedExport(drop, openSoundExport, finishExportDrop);
          return;
        }

        const token = (drop as { token?: unknown } | null)?.token;
        if (typeof token === "string") {
          void finishExportDrop(token, false).catch(() => {});
        }
      }),
    [],
  );
}
