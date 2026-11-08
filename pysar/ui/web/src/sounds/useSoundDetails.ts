import { useCallback, useEffect, useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../shared/archives";
import { errorMessage } from "../common";

// Debounce so arrowing through the list doesn't fetch every sound on the way.
const SETTLE_MS = 80;
// Poll interval while the host is still computing peaks.
const PEAKS_AGAIN_MS = 400;

/** Fetches a sound's details from the host. Refetches after every archive edit and polls while
    peaks are pending. */
export function useSoundDetails<T extends { peaksPending?: boolean }>(archive: ArchiveDocument, sound: SoundRow,
  get: (id: string, soundId: number) => Promise<T | null>) {
  const [details, setDetails] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void get(archive.id, sound.sound_id).then(result => {
        if (current) { setDetails(result); setError(result ? "" : "This archive is no longer available."); }
      }).catch(reason => { if (current) setError(errorMessage(reason)); });
    }, SETTLE_MS);
    return () => { current = false; window.clearTimeout(timer); };
    // safeMode changes which settings are kept. streams changes when missing files are found.
  }, [archive.id, archive.streams, archive.editRevision, archive.safeMode, sound.sound_id, revision]);
  useEffect(() => {
    if (!details?.peaksPending) return;
    const timer = window.setTimeout(refresh, PEAKS_AGAIN_MS);
    return () => window.clearTimeout(timer);
  }, [details, refresh]);
  const retry = useCallback(() => { setError(""); refresh(); }, [refresh]);
  return { details, setDetails, error, retry, refresh };
}

/** Like 1.4 MB. */
export function formatBytes(size: number): string {
  if (size < 1024) return `${size} bytes`;
  const units = ["KB", "MB", "GB"];
  let value = size / 1024, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}
