// Console library labels and sound-kind colours for archive badges. These
// choices are shared by badges and archive details.

import type { SoundFile } from "../../shared/archives";

// DECISIONS.md gives each sound kind one colour across formats. Banks and
// wave archives stay neutral. The tooltip also names the kind.
const FILE_COLORS: Record<SoundFile["kind"], string | null> = {
  STRM: "strm",
  WAVE: "wave",
  SEQ: "seq",
  BANK: null,
  WSD: "wave",
  WARC: null,
};

/** Return the sound kind's CSS key, or undefined for a neutral file badge. */
export function fileColor(kind: SoundFile["kind"]): string | undefined {
  return FILE_COLORS[kind] ?? undefined;
}

/** Return the badge's library family, or null for the console SDK's own. */
export function badgeFamily(archive: { family?: string; sdkFamily?: boolean }): string | null {
  return archive.family && archive.sdkFamily === false ? archive.family : null;
}
