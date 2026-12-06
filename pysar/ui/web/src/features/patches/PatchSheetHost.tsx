import { type ReactElement, useEffect, useRef, useSyncExternalStore } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { PatchSheet } from "./PatchSheet";
import { onApplyPatchRequested, onExportPatchRequested } from "./patchHost";
import { choosePatch, closePatch, currentPatchRequest, exportPatch, subscribePatchRequests } from "./patchRequests";

interface PatchSheetHostProps {
  archives: readonly ArchiveDocument[];
  activeId: string | null;
}

/**
 * Show the patch sheet, and apply or export a patch when the File menu asks.
 * A request for an archive that isn't in this window goes to the active tab.
 */
export function PatchSheetHost({ archives, activeId }: PatchSheetHostProps): ReactElement | null {
  const request = useSyncExternalStore(subscribePatchRequests, currentPatchRequest);

  // Subscribe once and read the latest tabs through a ref.
  const latest = useRef({ archives, activeId });
  latest.current = { archives, activeId };

  useEffect(() => {
    const tabOf = (id: string | null): string | null => {
      const tabs = latest.current;
      const inWindow = tabs.archives.some(archive => archive.id === id);
      return inWindow ? id : tabs.activeId;
    };

    const stopApplying = onApplyPatchRequested(({ id }) => {
      const tab = tabOf(id);
      if (tab) {
        choosePatch(tab);
      }
    });

    const stopExporting = onExportPatchRequested(({ id }) => {
      const tab = tabOf(id);
      if (tab) {
        exportPatch(tab);
      }
    });

    return () => {
      stopApplying();
      stopExporting();
    };
  }, []);

  if (!request) {
    return null;
  }

  const target = archives.find(archive => archive.id === request.archiveId) ?? null;

  return <PatchSheet key={request.archiveId} request={request} target={target} onClose={closePatch} />;
}
