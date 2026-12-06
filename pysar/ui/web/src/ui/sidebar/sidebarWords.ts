// Sidebar labels include the destination or the current toggle action.
// Keep them out of components so headings and tooltips use the same words.

import { keysText } from "../../core/commands/commandTable";
import type { Claim } from "./sidebarModel";

export const SHOW_FAILED = "Couldn't show the sound in the list";
export const closeSidebarHint = (): string => `Close sidebar (${keysText("Esc")})`;

export function toggleSidebarLabel(label: string, open: boolean): string {
  const verb = open ? "Hide" : "Show";

  return `${verb} ${label.toLowerCase()} sidebar`;
}

/**
 * Return the tooltip for a takeover's sidebar heading. An explicit hint wins.
 * Otherwise a title that differs from the label shows as "label: title".
 */
export function sidebarHint(takeover: Claim | null): string | undefined {
  if (takeover?.hint !== undefined) {
    return takeover.hint;
  }

  if (!takeover || takeover.title === takeover.label) {
    return undefined;
  }

  return `${takeover.label}: ${takeover.title}`;
}
