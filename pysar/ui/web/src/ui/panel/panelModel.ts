// Keyboard navigation and sound kind names shared by the views' lists. Derive
// the target row here and leave DOM focus changes to the components.

/** Short labels of the sound kind pills, matching the sound list. */
export const TYPE_LABELS: Record<string, string> = { SEQ: "SEQ", WAVE: "WAVE", STRM: "STREAM" };

/** Full names of the sound kinds for the pills' tooltips. */
export const TYPE_NAMES: Record<string, string> = { SEQ: "Sequence", WAVE: "Wave", STRM: "Stream" };

/** Clamp arrow navigation to the rows. Start at the first if none has focus. */
export function nextRow(key: string, at: number, length: number): number {
  if (key === "Home") {
    return 0;
  }

  if (key === "End") {
    return length - 1;
  }

  if (at < 0) {
    return 0;
  }

  const step = key === "ArrowUp" ? -1 : 1;

  return Math.max(0, Math.min(length - 1, at + step));
}
