// Toolbar actions apply to one or more selected sounds. Sound-specific actions
// such as Open in editor belong to the Details header.

import { commandSpec, shortcutText, titleOf } from "../core/commands/commandTable";
import { exportTitle, REPLACE_EITHER, REPLACE_NAME, soundMenuTitle } from "../features/soundActions/actionWords";
import type { Availability, CommandContext } from "../features/soundActions/commandTypes";
import { availability } from "./commands/availability";
import { NO_SOUND, NOT_IN_LIST } from "./commands/commandWords";

// Platforms whose archive support is still in development. The shared Switch
// label is here too because a BWAV alone can't tell its console.
const PREVIEW_PLATFORMS = new Set(["GameCube", "Switch", "Switch 2", "Switch / Switch 2"]);

/** Return whether archives from this platform show the preview notice. */
export function isPreviewPlatform(platform: string | null | undefined): boolean {
  return platform !== undefined && platform !== null && PREVIEW_PLATFORMS.has(platform);
}

/**
 * The commands on the toolbar, left to right. A divider separates the groups.
 *
 * The first group adds a sound and the second changes one sound. The third
 * takes the selected sounds elsewhere and the last deletes them.
 */
export const TOOLBAR_GROUPS = [
  ["file.newSound"],
  ["sound.replace", "sound.changeKind"],
  ["edit.copy", "sound.duplicate", "file.exportSounds"],
  ["sound.delete"],
] as const;

export type ToolbarActionId = (typeof TOOLBAR_GROUPS)[number][number];

// A button's name never changes with the selection, so the buttons stay in
// place. These two commands have a shorter name there than in the menus.
const SHORT_NAMES: Partial<Record<ToolbarActionId, string>> = {
  "sound.replace": REPLACE_NAME,
  "file.exportSounds": exportTitle(1),
};

/** One toolbar button: a command with its text, shortcut and current state. */
export interface ToolbarAction {
  id: ToolbarActionId;

  /** The button's text when it shows a name. */
  name: string;

  /** Button hint with any selection count. */
  label: string;

  /** The command's shortcut, like "Ctrl+E". */
  shortcut?: string;

  state: Availability["state"];

  /** Why the command can't run. Not set while the button is enabled. */
  reason?: string;
}

/**
 * Return the toolbar's sound actions in their groups.
 *
 * Return no groups when no archive is in front or the sequence editor is
 * open. Otherwise every action shows, and an action that can't run now is
 * disabled with a reason.
 */
export function toolbarActions(context: CommandContext): ToolbarAction[][] {
  const { archive, selection } = context;
  if (!archive || archive.editing) {
    return [];
  }

  const type = context.focused?.soundType ?? "";

  const action = (id: ToolbarActionId): ToolbarAction => {
    const spec = commandSpec(id);
    const can = canRun(id, context);
    const title = titleOf(spec, context.platform);

    const button: ToolbarAction = {
      id,
      name: SHORT_NAMES[id] ?? title,
      label: labelOf(id, title, selection.length, type),
      shortcut: shortcutText(spec, context.platform),
      state: can.state,
    };
    if (can.state === "disabled") {
      button.reason = can.reason;
    }

    return button;
  };

  return TOOLBAR_GROUPS.map(group => group.map(action));
}

// A button's hint. Replace opens a menu on a sequence, so its hint names both
// things that the menu replaces.
function labelOf(id: ToolbarActionId, title: string, selected: number, type: string): string {
  if (id === "file.newSound") {
    return title;
  }

  if (id === "sound.replace" && type === "SEQ") {
    return REPLACE_EITHER;
  }

  return soundMenuTitle(id, selected, type);
}

function canRun(id: ToolbarActionId, context: CommandContext): Availability {
  const { archive, selection } = context;

  // Copy acts on the list's selection. Other views copy their own items.
  if (id === "edit.copy" && archive && !context.list) {
    return { state: "disabled", reason: NOT_IN_LIST };
  }

  // These commands run without a selection and then do nothing or say that
  // there is none. A button shows that up front.
  const takesSelection = id === "edit.copy" || (id === "file.exportSounds" && !archive?.file);
  if (takesSelection && archive && !selection.length) {
    return { state: "disabled", reason: NO_SOUND };
  }

  return availability(commandSpec(id), context);
}
