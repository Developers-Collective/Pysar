// The details of the sound that Details shows, fetched from the host.
import { useCallback, useEffect, useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { type InlineError, inlineError } from "../../ui/notify/ErrorDetails";
import { ARCHIVE_UNAVAILABLE } from "./detailsWords";

// Wait in ms before asking for a sound's details. Arrowing through the list
// shouldn't fetch every sound on the way.
const SETTLE_MS = 80;

// Poll interval in ms while the host is still computing peaks.
const PEAKS_AGAIN_MS = 100;

/**
 * Fetches a sound's details from the host. Refetches after every archive edit
 * and polls while peaks are pending.
 */
export function useSoundDetails<T extends { peaksPending?: boolean }>(
  archive: ArchiveDocument,
  sound: SoundRow,
  get: (id: string, soundId: number) => Promise<T | null>,
) {
  const [details, setDetails] = useState<T | null>(null);
  const [error, setError] = useState<InlineError | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void get(archive.id, sound.sound_id)
        .then(result => {
          if (current) {
            setDetails(result);
            setError(result ? null : { message: ARCHIVE_UNAVAILABLE });
          }
        })
        .catch(reason => {
          if (current) {
            setError(inlineError(reason));
          }
        });
    }, SETTLE_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };

    // archive.externalFiles changes when missing stream files are found.
  }, [archive.id, archive.externalFiles, archive.editRevision, sound.sound_id, revision]);
  useEffect(() => {
    if (!details?.peaksPending) {
      return;
    }

    const timer = window.setTimeout(refresh, PEAKS_AGAIN_MS);
    return () => window.clearTimeout(timer);
  }, [details, refresh]);
  const retry = useCallback(() => {
    setError(null);
    refresh();
  }, [refresh]);

  // errorDetails is the technical text of error for its Details disclosure.
  return { details, setDetails, error: error?.message ?? "", errorDetails: error?.details, retry, refresh };
}

/** A size in bytes as text: "512 bytes", "1.4 MB" or "23 MB". */
export function formatBytes(size: number): string {
  if (size < 1024) {
    return `${size} bytes`;
  }

  const units = ["KB", "MB", "GB"];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}
