import { useEffect, useState, useSyncExternalStore } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { PasteSheet } from "./PasteSheet";
import { currentPasteRequest, dismissPaste, type PasteRequest, subscribePasteRequests } from "./pasteRequests";

interface PasteSheetHostProps {
  archives: readonly ArchiveDocument[];
}

/**
 * Shows the sheet for the latest paste request.
 *
 * A new request replaces the open sheet until a paste starts. After that the
 * sheet is held until closed, and newer requests wait.
 */
export function PasteSheetHost({ archives }: PasteSheetHostProps) {
  const latest = useSyncExternalStore(subscribePasteRequests, currentPasteRequest);
  const [held, setHeld] = useState<PasteRequest | null>(null);
  const request = held ?? latest;
  const target = request ? (archives.find(archive => archive.id === request.targetId) ?? null) : null;

  // The source archive, if this window has it open. The sheet then replans
  // when the source changes.
  const source = request ? (archives.find(archive => archive.id === request.transfer.sourceId) ?? null) : null;

  // The target's tab closed before the paste started.
  const gone = request !== null && held === null && target === null;
  useEffect(() => {
    if (gone && request) {
      dismissPaste(request);
    }
  }, [gone, request]);
  if (!request || gone) {
    return null;
  }

  return (
    <PasteSheet
      key={request.nonce}
      request={request}
      target={target}
      source={source}
      onStarted={() => setHeld(request)}
      onClose={() => {
        setHeld(null);
        dismissPaste(request);
      }}
    />
  );
}
