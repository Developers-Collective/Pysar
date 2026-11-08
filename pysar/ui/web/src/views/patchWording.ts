import type { PatchLeftOut, PatchOutcome, SettingChange, ShownValue, VersionChange } from "../../shared/sidebar";

// What the patch sheet (PatchSheet.tsx), the export notice and the version changes (VersionChangeList.tsx) say about
// patch operations and changes. Items are named by their names. The text says what changes, after the name.

const KINDS: Record<string, string> = {
  sounds: "sound", sound_sets: "sound set", banks: "bank", players: "player", groups: "group", files: "file",
  wave_archives: "wave archive", limits: "player limits",
};

const SKIPS: Record<NonNullable<PatchOutcome["skip"]>, string> = {
  "missing": "Not in this archive",
  "other kind": "Different kind",
  "needs": "Needs",
  "other data": "Different original",
  "taken": "Name taken",
  "in use": "In use",
  "failed": "Failed",
};

const LEFT_OUT: Record<PatchLeftOut["reason"], string> = {
  "game data": "uses the game's files",
  "kind": "changed kind",
  "other file": "uses another file",
  "group": "changed group entries",
  "added": "is a new {kind}",
  "unnamed": "has no name",
};

export function kindName(list: string | null): string {
  return list ? KINDS[list] ?? list.replace(/_/g, " ") : "file";
}

/** Like "Volume, pan curve" for ["volume", "pan_curve"] */
export function settingsText(settings: readonly string[]): string {
  const text = settings.map(name => name.replace(/_/g, " ")).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What an operation does to the item it names */
export function operationText(outcome: PatchOutcome): string {
  switch (outcome.action) {
    case "add": return `New ${kindName(outcome.kind)}`;
    case "remove": return "Removed";
    case "rename": return `Renamed to ${outcome.to ?? ""}`;
    case "data": return "File data";
    case "set": return outcome.kind === "limits" ? "Player limits" : settingsText(outcome.settings);
  }
}

/** Why an operation doesn't apply, null if it does */
export function skipText(outcome: PatchOutcome): string | null {
  if (!outcome.skip) return null;
  if ((outcome.skip === "needs" || outcome.skip === "failed") && outcome.detail) {
    return outcome.skip === "needs" ? `Needs ${outcome.detail}` : outcome.detail;
  }
  return SKIPS[outcome.skip];
}

/** One line per change an export left out, like "SE_COIN_2 uses the game's files" */
export function leftOutText(leftOut: readonly PatchLeftOut[]): string {
  return leftOut.map(each => {
    const kind = kindName(each.kind);
    if (each.name === null) return each.reason === "added" ? `A new ${kind}` : `A ${kind} ${LEFT_OUT[each.reason]}`;
    return `${each.name} ${LEFT_OUT[each.reason].replace("{kind}", kind)}`;
  }).join("\n");
}

/** What a version changed about an item, after its name. Settings with values aren't named. */
export function versionChangeText(change: VersionChange): string {
  switch (change.change) {
    case "added": return `New ${kindName(change.list)}`;
    case "removed": return "Removed";
    case "data": return "File data";
    case "changed": {
      if (change.list === "limits") return "Player limits";
      // Settings with values show them beside the change instead
      const shown = (setting: string) => change.values.some(value => value.setting === setting || value.setting.startsWith(`${setting}.`));
      const rest = change.settings.filter(setting => !shown(setting));
      const settings = rest.length ? settingsText(rest) : "";
      if (!change.to) return settings;
      return settings ? `Renamed to ${change.to}, ${settings.charAt(0).toLowerCase()}${settings.slice(1)}` : `Renamed to ${change.to}`;
    }
  }
}

/** Like "3D decay ratio" for "sound_3d.decay_ratio" */
export function settingLabel(setting: string): string {
  const text = setting.split(".").map(part => part === "sound_3d" ? "3D" : part.replace(/_/g, " ")).join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function valueText(value: ShownValue): string {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (Array.isArray(value)) return value.length ? value.map(valueText).join(", ") : "None";
  return String(value);
}

/** Like "Volume", "127", "90" */
export function settingChangeText(change: SettingChange): [string, string, string] {
  return [settingLabel(change.setting), valueText(change.before), valueText(change.after)];
}
