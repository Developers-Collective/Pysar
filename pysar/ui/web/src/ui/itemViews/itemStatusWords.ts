// Status bar counts and key hints for item lists like Groups and Players.
// Views without editable rows share NAVIGATE and LIST_HINTS.

import type { ListPermissions } from "../../../shared/listEdits";
import { currentPlatform, modifierText, type Platform } from "../../core/commands/commandTable";
import { count, plural } from "../../core/wording/words";
import type { StatusHint, ViewStatus } from "../../core/workspace/viewStatus";
import type { Noun } from "./listWords";

export type Hints = Pick<ViewStatus, "hints">;

/** Format list status counts, like ["42 banks", "12 shown"] when filtered. */
export function itemCounts(total: number, shown: number | null, [one, many]: Noun): string[] {
  const all = plural(total, one, many);
  if (shown === null || shown === total) {
    return [all];
  }

  return [all, `${count(shown)} shown`];
}

export const NAVIGATE: StatusHint = { keys: "↑ ↓", label: "Navigate" };

export const LIST_HINTS: Hints = { hints: [NAVIGATE] };

/**
 * Return the status bar's key hints for a list. A list that takes no edits
 * shows only the keys that move in it.
 */
export function listHints(can: ListPermissions, platform: Platform = currentPlatform()): Hints {
  const hints: StatusHint[] = [NAVIGATE];
  if (can.rename) {
    hints.push({ keys: "F2", label: "Rename" });
  }

  if (can.move) {
    hints.push({ keys: `${modifierText("Alt", platform)} ↑ ↓`, label: "Move" });
  }

  if (can.remove) {
    hints.push({ keys: "Del", label: "Delete" });
  }

  return { hints };
}
