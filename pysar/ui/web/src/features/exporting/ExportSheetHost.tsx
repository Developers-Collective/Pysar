import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { selectedSounds } from "../../core/workspace/soundSelection";
import { showCopyToast } from "../pasting/CopyToast";
import { ExportSheet } from "./ExportSheet";
import { onExportSoundsRequested } from "./exportHost";
import { closeSoundExport, currentSoundExport, openSoundExport, subscribeSoundExport } from "./soundExport";

/**
 * Show the export sheet. File > Export sounds starts an export using the
 * active tab's selection.
 */
export function ExportSheetHost({
  archives,
  activeId,
}: {
  archives: readonly ArchiveDocument[];
  activeId: string | null;
}) {
  const request = useSyncExternalStore(subscribeSoundExport, currentSoundExport);
  const latest = useRef({ archives, activeId });
  latest.current = { archives, activeId };

  useEffect(
    () =>
      onExportSoundsRequested(({ id }) => {
        // Falls back to the active tab if the requested archive isn't in this
        // window.
        const { archives, activeId } = latest.current;
        const tab = id !== null && archives.some(archive => archive.id === id) ? id : activeId;
        if (!tab) {
          return;
        }

        // Single sound files have no list selection, so export sound 0.
        if (archives.find(archive => archive.id === tab)?.file) {
          openSoundExport({ archiveId: tab, soundIds: [0] });
          return;
        }
        const sounds = selectedSounds(tab);
        if (!sounds.length) {
          showCopyToast("No sounds selected", "empty");
        } else {
          openSoundExport({ archiveId: tab, soundIds: sounds.map(sound => sound.soundId) });
        }
      }),
    [],
  );

  const archive = request ? (archives.find(each => each.id === request.archiveId) ?? null) : null;

  // The archive's tab closed or moved to another window.
  const gone = request !== null && archive === null;
  useEffect(() => {
    if (gone && request) {
      closeSoundExport(request, false);
    }
  }, [gone, request]);
  if (!request || gone) {
    return null;
  }

  return (
    <ExportSheet
      key={request.nonce}
      request={request}
      archive={archive}
      onClose={ok => closeSoundExport(request, ok)}
    />
  );
}
