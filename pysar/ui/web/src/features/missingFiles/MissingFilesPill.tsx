import { type ReactElement, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { errorMessage } from "../../core/common";
import { useMounted } from "../../core/useMounted";
import { labelPath } from "../../core/workspace/archiveLabel";
import { WarningIcon } from "../../ui/icons";
import { showToast } from "../../ui/notify/Toasts";
import type { SoundPlayer } from "../player/SoundPlayer";
import styles from "./MissingFilesPill.module.css";
import { findResult, missingFilesHint, missingFilesPill } from "./missingFiles";

/**
 * Search a folder for the archive's missing files.
 *
 * Calling find lets the user pick a folder and searches it and its
 * subfolders. A toast then shows what the search found. busy is true while
 * the search runs.
 */
export function useFindMissingFiles(archiveId: string, player: SoundPlayer): { busy: boolean; find(): void } {
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();

  // Blocks a second search before busy reaches the next render.
  const pending = useRef(false);

  async function search(): Promise<void> {
    if (pending.current) {
      return;
    }

    pending.current = true;
    setBusy(true);

    try {
      // The search needs no selected sound, so it passes null. Searching a
      // folder never starts playback.
      const result = await player.findFiles(archiveId, null, "folder");
      const found = findResult(result);
      if (found) {
        showToast(found);
      }
    } catch (reason) {
      showToast({ text: errorMessage(reason), error: true });
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  return {
    busy,
    find: () => {
      void search();
    },
  };
}

interface MissingFilesPillProps {
  archive: ArchiveDocument;
  player: SoundPlayer;
}

/**
 * Show a pill in the list heading while files that the archive refers to are
 * missing, like "111 stream files missing" followed by Find. Missing files of
 * several kinds read "113 files missing".
 *
 * The pill's tooltip names the kinds and where Pysar looked. Pressing the
 * pill searches a folder, and a toast shows what the search found.
 */
export function MissingFilesPill({ archive, player }: MissingFilesPillProps): ReactElement | null {
  const { busy, find } = useFindMissingFiles(archive.id, player);
  const pill = missingFilesPill(archive.externalFiles, busy);
  if (!pill) {
    return null;
  }

  const hint = missingFilesHint(archive.externalFiles, labelPath(archive));

  return (
    <button
      type="button"
      className={styles.pill}
      disabled={busy}
      aria-busy={busy}
      aria-label={pill.label}
      title={hint}
      onClick={find}
    >
      <WarningIcon className={styles.icon} />
      <span className={styles.count}>
        {pill.count}
        <span className={styles.noun}> {pill.noun}</span>
        <span className={styles.short}> missing</span>
      </span>
      <span className={styles.find}>{pill.action}</span>
    </button>
  );
}
