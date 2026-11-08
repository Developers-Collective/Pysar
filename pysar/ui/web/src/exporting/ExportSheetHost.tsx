import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import { showCopyToast } from "../pasting/CopyToast";
import { selectedSounds } from "../sounds/soundSelection";
import { ExportSheet } from "./ExportSheet";
import { closeSoundExport, currentSoundExport, openSoundExport, subscribeSoundExport } from "./soundExport";

/** Shows the export sheet, and answers File > Export sounds… with the active tab's selection */
export function ExportSheetHost({ archives, activeId }: { archives: readonly ArchiveDocument[]; activeId: string | null }) {
  const request = useSyncExternalStore(subscribeSoundExport, currentSoundExport);
  const latest = useRef({ archives, activeId });
  latest.current = { archives, activeId };

  useEffect(() => window.desktop.onExportSoundsRequested(({ id }) => {
    // Falls back to the active tab if the requested archive isn't in this window
    const { archives, activeId } = latest.current;
    const tab = id !== null && archives.some(archive => archive.id === id) ? id : activeId;
    if (!tab) return;
    const sounds = selectedSounds(tab);
    if (!sounds.length) showCopyToast("No sounds selected", "empty");
    else openSoundExport({ archiveId: tab, soundIds: sounds.map(sound => sound.soundId) });
  }), []);

  const archive = request ? archives.find(each => each.id === request.archiveId) ?? null : null;
  // The archive's tab closed or moved to another window
  const gone = request !== null && archive === null;
  useEffect(() => {
    if (gone && request) closeSoundExport(request, false);
  }, [gone, request]);
  if (!request || gone) return null;
  return <ExportSheet key={request.nonce} request={request} archive={archive} onClose={ok => closeSoundExport(request, ok)} />;
}
