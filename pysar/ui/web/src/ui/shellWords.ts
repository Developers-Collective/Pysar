// Copy shared by archive headers and window chrome. Value-dependent labels
// live here so components only wire them to controls.

import type { SoundFile } from "../../shared/archives";
import { consoleArchive, count, noun, plural, soundFileName } from "../core/wording/words";

/** Explain libraries outside the console SDK in badge tooltips. */
export const LIBRARIES: Readonly<Record<string, string>> = {
  Alto: "Alto: the sound library of BARS resources and BWAV recordings. Pysar opens it read-only.",
  JAudio2:
    "JAudio2: Nintendo EAD's sound library of its later GameCube and Wii games, like Super Mario Galaxy." +
    " Pysar opens it read-only for now.",
  JAudio1:
    "JAudio1: Nintendo EAD's older sound library of its first GameCube games, like Luigi's Mansion." +
    " Pysar opens it read-only for now.",
};

/** Describe a sound library for its badge tooltip. */
export const libraryText = (family: string): string => LIBRARIES[family] ?? `${family} sound library`;

/** Combine console and library descriptions. Null if the badge says it all. */
export function badgeTitle(platform: string, family: string | null): string | null {
  if (family) {
    return `${consoleArchive(platform)}. ${libraryText(family)}`;
  }

  return platform === "Switch / Switch 2" ? consoleArchive(platform) : null;
}

/** Describe the format and kind of a standalone file. */
export const fileBadgeTitle = (format: string, kind: SoundFile["kind"]): string =>
  `A ${soundFileName(format, kind)}, opened on its own`;

export const renameTabLabel = (name: string): string => `Name of the ${name} tab`;
export const popOutLabel = (name: string): string => `Open ${name} in a new window`;
export const closeLabel = (name: string): string => `Close ${name}`;
export const tabMenuLabel = (name: string): string => `${name} tab`;
export const listTabsTitle = (tabs: number): string => `List all ${plural(tabs, "tab")}`;
export const NO_MATCHING_TABS = "No matching tabs. Try another search.";
export const OPENS_NEW_WINDOW = "Opens in a new window";
export const DROP_ON_TABS = "Drop on another window's tabs";
export const RESTORE_FAILED = "Couldn't restore the previous session";

/** Describe a segment's count and any unsaved changes. */
export function memberAbout(sounds: number | undefined, matches: boolean, dirty: boolean): string {
  let counted = "Searching…";
  if (sounds !== undefined) {
    counted = matches ? plural(sounds, "match", "matches") : plural(sounds, "sound");
  }

  return dirty ? `${counted}. Unsaved changes` : counted;
}

export const memberLabel = (name: string, about: string): string => `${name}: ${about}`;
export const memberTitle = (name: string, about: string): string => `${name}\n${about}`;

/** Name the archive and its search hit count. */
export const hitsIn = (total: number, name: string): string =>
  `${count(total)} ${noun(total, "match", "matches")} in ${name}`;

/**
 * Join the first hit names, like "SE_JUMP, SE_LAND". Append an ellipsis when
 * total counts more hits than names holds.
 */
export function hitNames(names: readonly string[], total: number): string {
  const listed = names.join(", ");

  return total > names.length ? `${listed}, …` : listed;
}

export const SEARCH_PLACEHOLDER = "Search the archive or type > for commands";
export const STILL_COUNTING = "Pysar is still finding out about the archive's other sounds";
export const NO_FILTERS = "No filters available.";

/** Explain ID filter syntax and the archive's available ID range. */
export const idNote = (sounds: number): string =>
  `Enter an ID or a range like 100–200. IDs go from 0 to ${count(Math.max(0, sounds - 1))}.`;

/** Explain that no filter values match and suggest another name. */
export const noValues = (things: string): string => `No matching ${things} with sounds. Try another name.`;

export const chipLabel = (key: string, value: string): string =>
  `Filter ${key}: ${value}. Press to change it or Delete to remove it`;
export const removeChipLabel = (key: string, value: string): string => `Remove the filter ${key}: ${value}`;

export const sidebarLabel = (title: string): string => `${title} sidebar`;
export const closeSidebarLabel = (title: string): string => `Close ${title.toLowerCase()} sidebar`;
export const resizeSidebarLabel = (title: string): string => `Resize ${title.toLowerCase()} sidebar`;
export const resizeColumnLabel = (title: string): string => `Resize ${title.toLowerCase()} column`;
export const widthText = (width: number): string => `${count(Math.round(width))} pixels wide`;
export const RESIZE_HINT = "Drag or use the arrow keys to resize. Double-click or press Enter to reset.";

export const updateLabel = (version: string): string => `Update to ${version}`;
export const MINIMIZE_FULLSCREEN_HINT = "Minimize unavailable in fullscreen";

export const UNKNOWN_VIEW_ERROR = "Unknown error.";

/** Suggest reloading after a chunk failure or retrying another view error. */
export function viewFailedHint(chunk: boolean): string {
  if (chunk) {
    return "This view couldn't load. Reload the window: open archives stay open.";
  }

  return "Retry this view. If it fails again, include the app log in a bug report.";
}
