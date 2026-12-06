// Wording for the Groups view. It covers the group list and the picked group's
// files and load entries. It also covers the breakdown by kind of data and
// the picker that adds a sound's files.

import { count, plural, soundLabel } from "../../core/wording/words";
import type { BreakdownCategory, GroupChange, GroupSortKey, GroupTab, GroupWarning } from "./groupsModel";

export const SIZE_HINT = "What its files take, with the waves a Wii file is stored with";

/** A group row's tooltip, like "3 files, 12 sounds". */
export const rowTitle = (files: number, sounds: number): string =>
  `${plural(files, "file")}, ${plural(sounds, "sound")}`;

const SORT_NAMES: Record<GroupSortKey, string> = {
  index: "ID",
  name: "name",
  size: "size",
  files: "files",
  sounds: "sounds",
};

/**
 * A sort button's name. While the list is sorted by the column it says which
 * way, like "Sorted by size, descending". Otherwise it says what a click
 * does, like "Sort by size".
 */
export function sortLabel(key: GroupSortKey, direction: "asc" | "desc" | null): string {
  if (!direction) {
    return `Sort by ${SORT_NAMES[key]}`;
  }

  return `Sorted by ${SORT_NAMES[key]}, ${direction === "asc" ? "ascending" : "descending"}`;
}

export const NOT_STORED_TITLE = "The archive lists the group without storing its file.";

/** The tooltip of a group row's warning icon. */
export const WARNING_TITLES: Record<GroupWarning, string> = {
  notStored: NOT_STORED_TITLE,
};

export const FACT_HINTS = {
  files: "The files it has the game load",
  size: "What those files take",
  linked: "It only names its files. The game loads them from where the archive stores them.",
  shipsAs: "A group file of its own next to the archive, which holds its files",
  stored: NOT_STORED_TITLE,
} as const;
export const bytes = (value: number): string => plural(value, "byte");
export const LINKED = "Loads its files from the archive";
export const NOT_STORED = "Not in the archive";
export const SOUNDS_HINT_DS = "The sequences it loads and those of the sequence archives it loads";
export const SOUNDS_HINT = "The sounds whose file it stores";
export const NO_SOUNDS = "No sound loads directly from this group.";
export const UNNAMED_SEARCH = "Only a group with a name can be searched for.";

// The breakdown by kind of data

export const BREAKDOWN_LABELS: Record<BreakdownCategory, string> = {
  waves: "Waves",
  banks: "Banks",
  sequences: "Sequences",
  streams: "Streams",
  other: "Other",
};

/** A breakdown segment's tooltip, like "Waves: 1.2 MB (40%)". */
export const segmentTitle = (label: string, size: string, share: number): string =>
  `${label}: ${size} (${share < 1 ? "<1" : Math.round(share)}%)`;

// Files and load entries

export const FILES_HINT_DS = "The files the game loads for what the group loads";
export const FILES_HINT = "The files the group stores";
export const LOADS_HINT_DS = "The group's entries: what the game loads and which parts of it";
export const LOADS_HINT = "What the group was made from and which parts of each it loads: the load flags of its file";
export const ADD_FILES_HINT = "Choose files of the archive, like a bank or a sequence";
export const ADD_SOUND_HINT =
  "Choose sounds. The group gets what each needs: its sequence with its banks and waves, or its wave sound data.";
export const NO_FILES = "The group loads no files.";
export const NO_LOADS = "The group has no load entries.";
export const FOR_TITLE = "Which of the things the group loads needs the file";
export const OWN_FILE_DATA = "This group keeps its own copy of some files.";

/**
 * Format a file's size for its tooltip, including the bytes used by waves.
 * For example: "40,960 bytes, 32,768 of them its waves".
 */
export const fileSize = (size: number, waves: number | null): string =>
  `${bytes(size)}${waves ? `, ${count(waves)} of them its waves` : ""}`;

/**
 * The tooltip of a file that shares its waves with an earlier file, like
 * "Uses the waves of BANK_SE_BASE. The group stores them once.".
 */
export const sharesWavesTitle = (file: string): string => `Uses the waves of ${file}. The group stores them once.`;

// The sound picker

export const NO_MATCHES = "No sound matches.";
export const NO_SOUNDS_TO_ADD = "The group loads every sound it can already.";
export const selectSound = (label: string): string => `Select ${label}`;
export const addSoundsLabel = (total: number): string => (total ? `Add ${plural(total, "sound")}` : "Add sounds");

export const NO_FILE_CHOICES = "No files to add.";
export const NO_FILE_MATCHES = "No files match.";
export const NO_DESTINATIONS = "No other groups. Add a group first.";
export const FILE_CHOICES_CHANGED = "The archive changed. Close this sheet and select the files again.";
export const FILE_DRAG_HINT = "Drag to another group. Use the file menu to move within this group.";
export const selectFile = (name: string): string => `Select ${name}`;
export const fileActions = (name: string): string => `Actions for ${name}`;
export const groupOption = (index: number, name: string): string => soundLabel(index, name);
export const addFilesLabel = (total: number): string => (total ? `Add ${plural(total, "file")}` : "Add files");

/** Count a table's rows, like "1 file" or "3 load entries". */
export const entryCount = (tab: GroupTab, total: number): string =>
  tab === "files" ? plural(total, "file") : plural(total, "load entry", "load entries");

/** The move sheet's title, like "Move files" for several files. */
export function moveTitle(tab: GroupTab, total: number): string {
  if (tab === "files") {
    return total === 1 ? "Move file" : "Move files";
  }

  return total === 1 ? "Move load entry" : "Move load entries";
}

/** The move sheet's label beside what moves, like "Load entries". */
export function moveLabel(tab: GroupTab, total: number): string {
  if (tab === "files") {
    return total === 1 ? "File" : "Files";
  }

  return total === 1 ? "Load entry" : "Load entries";
}

// The toolbar's buttons for the selected files or load entries

export const TOOLS_LABEL = "Group actions";
export const MOVE_NAME = "Move to group…";
export const REMOVE_NAME = "Remove";
export const DELETE_NAME = "Delete";
export const NO_ENTRY: Record<GroupTab, string> = { files: "No file selected", loads: "No load entry selected" };
export const WORKS_ON: Record<GroupTab, string> = { files: "Works on files", loads: "Works on load entries" };
export const NO_LOAD_ORDER = "Load entries have no order";
export const NO_OTHER_GROUP = "No other group";
export const ALREADY_FIRST = "Already first";
export const ALREADY_LAST = "Already last";

/** The hint of Move up or Move down on a group, like "Move GROUP_BGM up". */
export const moveGroupHint = (group: string, by: -1 | 1): string => `Move ${group} ${by < 0 ? "up" : "down"}`;

/** The Delete button's hint on a group, like "Delete GROUP_BGM". */
export const deleteGroupHint = (group: string): string => `Delete ${group}`;

/**
 * The Move button's hint, with the selected file or load entry count when
 * nonzero.
 */
export const moveHint = (tab: GroupTab, total: number): string =>
  total ? `Move ${entryCount(tab, total)} to another group…` : MOVE_NAME;

/** The Remove button's hint, like "Remove 3 files from the group". */
export const removeHint = (tab: GroupTab, total: number): string =>
  total ? `Remove ${entryCount(tab, total)} from the group` : "Remove from group";

/** Describe a completed group edit without implying that sound IDs changed. */
export function groupEdited(change: GroupChange, group: string): string {
  if ("rename" in change) {
    return `Renamed group to ${change.rename}.`;
  }

  if ("addFiles" in change) {
    return `Added ${plural(change.addFiles.length, "file")} to ${group}.`;
  }

  if ("moveFiles" in change) {
    return `Moved ${entryCount("files", change.moveFiles.entries.length)} to group #${change.moveFiles.group}.`;
  }

  if ("moveLoads" in change) {
    return `Moved ${entryCount("loads", change.moveLoads.entries.length)} to group #${change.moveLoads.group}.`;
  }

  if ("orderFiles" in change) {
    return `Changed the file order of ${group}.`;
  }

  if ("removeFiles" in change) {
    return `Removed ${entryCount("files", change.removeFiles.length)} from ${group}.`;
  }

  if ("removeLoads" in change) {
    return `Removed ${entryCount("loads", change.removeLoads.length)} from ${group}.`;
  }

  const sounds = "addSounds" in change ? change.addSounds.length : 1;

  return sounds > 1 ? `Added the files of ${count(sounds)} sounds to ${group}.` : `Added a sound's files to ${group}.`;
}
