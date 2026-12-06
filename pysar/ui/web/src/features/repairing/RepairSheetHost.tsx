import { type ReactElement, useEffect, useRef, useSyncExternalStore } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { RepairSheet } from "./RepairSheet";
import { onCheckArchiveRequested } from "./repairHost";
import { closeRepair, currentRepairRequest, openRepair, subscribeRepairRequests } from "./repairRequests";

interface RepairSheetHostProps {
  archives: readonly ArchiveDocument[];
  activeId: string | null;
}

/**
 * Show the Repair sheet while a repair is requested. Check archive in the
 * File menu opens the sheet for the archive that the host names, or else for
 * the active tab.
 */
export function RepairSheetHost({ archives, activeId }: RepairSheetHostProps): ReactElement | null {
  const request = useSyncExternalStore(subscribeRepairRequests, currentRepairRequest);

  // Subscribe once and read the latest tabs through a ref.
  const latest = useRef({ archives, activeId });
  latest.current = { archives, activeId };

  useEffect(() => {
    return onCheckArchiveRequested(({ id }) => {
      const tabs = latest.current;

      // Check the active tab when the requested archive isn't in this window.
      const inWindow = tabs.archives.some(archive => archive.id === id);
      const target = inWindow ? id : tabs.activeId;
      if (target) {
        openRepair(target);
      }
    });
  }, []);

  if (!request) {
    return null;
  }

  // A tab opened by Try to repair can arrive just after the request. Until
  // then, the archive is null.
  const archive = archives.find(each => each.id === request.archiveId) ?? null;

  return <RepairSheet key={request.nonce} request={request} archive={archive} onClose={() => closeRepair(request)} />;
}
