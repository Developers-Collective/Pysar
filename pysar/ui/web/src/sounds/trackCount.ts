import type { SoundRow } from "../../shared/archives";

// The tracks pill right after a sound's name, in the list and the player bar (TrackCount in
// soundStates.tsx). Sounds of one track and those whose count isn't known get none.

/** The pill's count, null for no pill */
export function trackCount(row: Pick<SoundRow, "tracks"> | null | undefined): number | null {
  const count = row?.tracks;
  return typeof count === "number" && Number.isInteger(count) && count >= 2 ? count : null;
}

/** The pill's text and accessible label, like "8 tracks" */
export function tracksLabel(count: number): string {
  return `${count} tracks`;
}
