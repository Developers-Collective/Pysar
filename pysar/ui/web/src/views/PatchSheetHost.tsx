import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import { choosePatch, closePatch, currentPatchRequest, exportPatch, subscribePatchRequests } from "./patchRequests";
import { PatchSheet } from "./PatchSheet";

/** Shows the patch sheet, and answers File > Apply patch… and Export patch… for the active tab */
export function PatchSheetHost({ archives, activeId }: { archives: readonly ArchiveDocument[]; activeId: string | null }) {
  const request = useSyncExternalStore(subscribePatchRequests, currentPatchRequest);
  const latest = useRef({ archives, activeId });
  latest.current = { archives, activeId };

  useEffect(() => {
    // Falls back to the active tab if the requested archive isn't in this window
    const tabOf = (id: string | null) => {
      const { archives, activeId } = latest.current;
      return id !== null && archives.some(archive => archive.id === id) ? id : activeId;
    };
    const stopApplying = window.desktop.onApplyPatchRequested(({ id }) => {
      const tab = tabOf(id);
      if (tab) choosePatch(tab);
    });
    const stopExporting = window.desktop.onExportPatchRequested(({ id }) => {
      const tab = tabOf(id);
      if (tab) exportPatch(tab);
    });
    return () => {
      stopApplying();
      stopExporting();
    };
  }, []);

  if (!request) return null;
  const target = archives.find(archive => archive.id === request.archiveId) ?? null;
  return <PatchSheet key={request.archiveId} request={request} target={target} onClose={closePatch} />;
}
