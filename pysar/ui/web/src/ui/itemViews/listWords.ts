// Shared UI strings for list-and-detail views (Groups, Players and Alto views).

import { count, noun, plural } from "../../core/wording/words";

export const filterLabel = (many: string): string => `Filter ${many}`;

export const shownOf = (shown: number, total: number): string => `${count(shown)} of ${count(total)}`;

export const unavailable = (named: string): string => `${named} unavailable`;

export const unavailableNote = (named: string): string => `${named} unavailable.`;

export const listFailed = (many: string, error: string): string => `Couldn't list the ${many}. ${error}`;

export const noneOf = (many: string): string => `No ${many}`;

export const noMatches = (many: string): string => `No ${many} match.`;

export const rowLabel = (label: string, index: number): string => `${label}, ID ${index}`;

export const ENTER_NAME = "The name is empty. Enter one.";

export const changeLabel = (label: string): string => `Change ${label}`;

export const searchTitle = (query: string): string => `Searches the sound list for ${query}`;

export const EDIT_RUNNING = "Another edit is running. Wait for it to finish.";

/** Summary below a truncated sound list, like "and 12 more.". */
export const moreLine = (more: string, searching: boolean): string =>
  searching ? `${more}. Show sounds lists them all.` : `${more}.`;

export const PSG_CHANNEL_DESCRIPTION = "Samples and the PSG's square waves";

export const wholeNumberRequired = (label: string): string => `${label}: enter a whole number.`;

export const countLimit = (label: string, countText: string): string => `${label}: enter ${countText} or less.`;

export const byteSizeRequired = (label: string): string => `${label}: enter a size, such as 20000 or 19.5 KB.`;

export const wholeBytesRequired = (label: string): string => `${label}: enter a whole number of bytes.`;

export const byteLimit = (label: string, countText: string): string => `${label}: enter ${countText} bytes or less.`;

export const showFailed = (one: string, error: string): string => `Couldn't show the ${one}: ${error}`;

// The words below report adding, moving and deleting the items of a list.

/** The singular and plural of what a list holds, like ["group", "groups"]. */
export type Noun = readonly [one: string, many: string];

export const newItemLabel = (one: string): string => `New ${one}`;
export const MOVE_NEEDS_ORDER = "Sort by # and clear the filter to move it.";

/**
 * Say how many items got a new ID, like "3 groups got new IDs". The game
 * finds items by ID, so every edit of a list says it.
 */
function newIds(renumbered: number, [one, many]: Noun): string {
  if (renumbered === 0) {
    return `No ${one} got a new ID`;
  }

  return `${plural(renumbered, one, many)} got ${noun(renumbered, "a new ID", "new IDs")}`;
}

/** A new item's toast, like "Added GROUP_NEW. No group got a new ID." */
export const addedToast = (label: string, [one]: Noun): string => `Added ${label}. No ${one} got a new ID.`;

/** A moved item's toast, like "Moved GRP_FIELD to #0. 3 groups got new IDs." */
export const movedToast = (label: string, index: number, renumbered: number, names: Noun): string =>
  `Moved ${label} to #${index}. ${newIds(renumbered, names)}.`;

/** A deleted item's toast, like "Deleted GRP_FIELD. 1 group got a new ID." */
export const deletedToast = (label: string, renumbered: number, names: Noun): string =>
  `Deleted ${label}. ${newIds(renumbered, names)}.`;

/** The title of the sheet that asks what takes over a deleted item's users. */
export const deleteTitle = (label: string): string => `Delete ${label}?`;
