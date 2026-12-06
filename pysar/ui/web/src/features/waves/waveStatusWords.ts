import { plural as counted, count as number } from "../../core/wording/words";
import { type Hints, NAVIGATE } from "../../ui/itemViews/itemStatusWords";

/**
 * The Waves view's counts for the status bar, like ["340 waves in 12 wave
 * archives", "20 unused"].
 */
export function waveCounts(
  waves: number,
  archives: number,
  unused: number,
  unreadable: number,
  shown: number | null,
): string[] {
  return [
    `${counted(waves, "wave")} in ${counted(archives, "wave archive")}`,
    ...(shown !== null && shown !== waves ? [`${number(shown)} shown`] : []),
    ...(unused ? [`${number(unused)} unused`] : []),
    ...(unreadable ? [`${counted(unreadable, "archive")} not readable`] : []),
  ];
}

/**
 * The Waves view's keys for the status bar's key hints. Del shows only
 * where the archive lets a wave be deleted.
 */
export function waveHints(canDelete: boolean): Hints {
  const hints = [NAVIGATE, { keys: "Space", label: "Play / stop" }];
  if (canDelete) {
    hints.push({ keys: "Del", label: "Delete" });
  }

  return { hints };
}
