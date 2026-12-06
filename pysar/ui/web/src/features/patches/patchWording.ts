// Descriptions of patch operations and version changes, and the patch errors.
// Lists show the item's name separately, so most text describes the change,
// like "Renamed to SE_HOP".

import type { PatchLeftOut, PatchOutcome, SettingChange, ShownValue, VersionChange } from "../../../shared/sidebar";

export const OPEN_FAILED = "Couldn't open the patch";
export const APPLY_FAILED = "Couldn't apply the patch";
export const EXPORT_FAILED = "Couldn't export the patch";

const KINDS: Record<string, string> = {
  sounds: "sound",
  sound_sets: "sound set",
  banks: "bank",
  players: "player",
  groups: "group",
  files: "file",
  wave_archives: "wave archive",
  limits: "player limits",
};

const SKIPS: Record<NonNullable<PatchOutcome["skip"]>, string> = {
  missing: "Not in this archive",
  "other kind": "Different kind",
  needs: "Needs",
  "other data": "Different original",
  taken: "Name taken",
  "in use": "In use",
  failed: "Failed",
};

const LEFT_OUT: Record<PatchLeftOut["reason"], string> = {
  "game data": "uses the game's files",
  kind: "changed kind",
  "other file": "uses another file",
  group: "changed group entries",
  added: "is a new {kind}",
  unnamed: "has no name",
};

/** Name the kind of item in an archive list, like "wave archive". */
function kindName(list: string | null): string {
  if (!list) {
    return "file";
  }

  return KINDS[list] ?? list.replace(/_/g, " ");
}

/** Format setting names, like "Volume, pan curve" for volume and pan_curve. */
function settingsText(settings: readonly string[]): string {
  const text = settings.map(name => name.replace(/_/g, " ")).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Describe what a patch operation does to its target item. */
export function operationText(outcome: PatchOutcome): string {
  switch (outcome.action) {
    case "add":
      return `New ${kindName(outcome.kind)}`;
    case "remove":
      return "Removed";
    case "rename":
      return `Renamed to ${outcome.to ?? ""}`;
    case "data":
      return "File data";
    case "set":
      return outcome.kind === "limits" ? "Player limits" : settingsText(outcome.settings);
  }
}

/** Explain why an operation is skipped, or return null if it applies. */
export function skipText(outcome: PatchOutcome): string | null {
  if (!outcome.skip) {
    return null;
  }

  if (outcome.skip === "needs" && outcome.detail) {
    return `Needs ${outcome.detail}`;
  }

  if (outcome.skip === "failed" && outcome.detail) {
    return outcome.detail;
  }

  return SKIPS[outcome.skip];
}

/**
 * Format one line per change omitted from an export, like "SE_COIN_2 uses the
 * game's files".
 */
export function leftOutText(leftOut: readonly PatchLeftOut[]): string {
  return leftOut
    .map(each => {
      const kind = kindName(each.kind);
      if (each.name === null) {
        return each.reason === "added" ? `A new ${kind}` : `A ${kind} ${LEFT_OUT[each.reason]}`;
      }

      return `${each.name} ${LEFT_OUT[each.reason].replace("{kind}", kind)}`;
    })
    .join("\n");
}

/** Format the notice after an export, like "Exported mod.patch". */
export const exportedTitle = (name: string): string => `Exported ${name}`;

/**
 * Format the export notice's list of the changes that the patch format can't
 * carry. Return an empty string when the export left nothing out.
 */
export function exportNote(leftOut: readonly PatchLeftOut[]): string {
  if (!leftOut.length) {
    return "";
  }

  return `Left out:\n${leftOutText(leftOut)}`;
}

/**
 * Describe what a version changed about an item, like "Renamed to SE_HOP,
 * volume". The text follows the item's name. It leaves out the settings that
 * come with values because the list shows those settings with their values.
 */
export function versionChangeText(change: VersionChange): string {
  switch (change.change) {
    case "added":
      return `New ${kindName(change.list)}`;
    case "removed":
      return "Removed";
    case "data":
      return "File data";
    case "changed": {
      if (change.list === "limits") {
        return "Player limits";
      }

      const shown = (setting: string): boolean =>
        change.values.some(value => value.setting === setting || value.setting.startsWith(`${setting}.`));
      const settings = settingsText(change.settings.filter(setting => !shown(setting)));
      if (!change.to) {
        return settings;
      }

      const renamed = `Renamed to ${change.to}`;
      if (!settings) {
        return renamed;
      }

      return `${renamed}, ${settings.charAt(0).toLowerCase()}${settings.slice(1)}`;
    }
  }
}

/** Format a setting path as a label, like "3D decay ratio". */
function settingLabel(setting: string): string {
  const text = setting
    .split(".")
    .map(part => (part === "sound_3d" ? "3D" : part.replace(/_/g, " ")))
    .join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function valueText(value: ShownValue): string {
  if (value === null) {
    return "None";
  }

  if (typeof value === "boolean") {
    return value ? "On" : "Off";
  }

  if (Array.isArray(value)) {
    return value.length ? value.map(valueText).join(", ") : "None";
  }

  return String(value);
}

/**
 * Return the label of a changed setting with its values before and after,
 * like ["Volume", "127", "90"].
 */
export function settingChangeText(change: SettingChange): [string, string, string] {
  return [settingLabel(change.setting), valueText(change.before), valueText(change.after)];
}
