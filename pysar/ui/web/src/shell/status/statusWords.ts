// Status bar labels and tooltips for archive state and MIDI inputs. Each view
// supplies its own selection text and readouts separately.

import type { ExternalFiles } from "../../../shared/archives";
import { commandSpec, type Platform, shortcutText } from "../../core/commands/commandTable";
import { plural as counted, count as number } from "../../core/wording/words";
import type { StatusHint } from "../../core/workspace/viewStatus";
import { missingFilesHint, missingFilesPill } from "../../features/missingFiles/missingFiles";

/** Format a shortcut suffix, like " (Ctrl+Z)", or "" for no shortcut. */
function keyOf(id: string, platform: Platform): string {
  const text = shortcutText(commandSpec(id), platform);

  return text ? ` (${text})` : "";
}

export const BAR_LABEL = "Status bar";
export const MORE_LABEL = "More status";
export const SHORTCUTS_LABEL = "Keyboard shortcuts";

/**
 * Format the shortcuts button's tooltip.
 *
 * The view's keys come one per line, like "Space  Play". A last line names
 * the full list that a click opens.
 */
export function shortcutsHint(hints: readonly StatusHint[]): string {
  const keys = hints.map(hint => (hint.keys ? `${hint.keys}  ${hint.label}` : hint.label));

  return [...keys, "More shortcuts…"].join("\n");
}

/**
 * Format opening status for a nonempty list of file names.
 *
 * The text is "Opening a.brsar" or "Opening a.brsar and 2 more", followed by
 * an ellipsis.
 */
export function openingText(names: readonly string[]): string {
  const more = names.length - 1;
  if (more > 0) {
    return `Opening ${names[0]} and ${number(more)} more…`;
  }

  return `Opening ${names[0]}…`;
}

/** Visible status text with an accessible label and a tooltip. */
export interface ItemWords {
  /** Visible text in the status bar. */
  text: string;

  /** What a screen reader hears when the item is a button. */
  label: string;

  /** Tooltip text with one fact per line. */
  title: string;
}

/**
 * Format unsaved status text such as "Unsaved (3 edits)" with its tooltip.
 *
 * Pass null for unknown counts. Unknown edits show "Unsaved" alone.
 */
export function unsavedWords(edits: number | null, changedSounds: number | null, platform: Platform): ItemWords {
  let text = "Unsaved";
  let label = "Unsaved changes";
  let since = "Changes since the last save";
  if (edits) {
    const editCount = counted(edits, "edit");
    text = `Unsaved (${editCount})`;
    label = `${editCount} not saved`;
    since = `${editCount} since the last save`;
  }

  const lines = [since];
  if (changedSounds) {
    lines.push(`${counted(changedSounds, "sound")} changed`);
  }

  lines.push(`Click for version control${keyOf("view.history", platform)}`);

  return { text, label: `${label}. Open version control`, title: lines.join("\n") };
}

/** Format the Problems count, like "4", with group counts in its tooltip. */
export function problemWords(
  count: number,
  groups: readonly { title: string; count: number }[],
  platform: Platform,
): ItemWords {
  const problems = counted(count, "problem");

  return {
    text: number(count),
    label: `${problems}. Open the Problems view`,
    title: [
      problems,
      ...groups.map(group => `${number(group.count)} ${group.title.toLowerCase()}`),
      `Click for the Problems view${keyOf("view.problems", platform)}`,
    ].join("\n"),
  };
}

/**
 * Format missing file status such as "111 missing".
 *
 * While Pysar looks for the files, append Finding with an ellipsis in
 * parentheses. Return null when no files are missing and no search is running.
 */
export function missingWords(files: ExternalFiles, busy: boolean, archivePath: string): ItemWords | null {
  const pill = missingFilesPill(files, busy);
  if (!pill) {
    return null;
  }

  return {
    text: busy ? `${pill.count} missing (${pill.action})` : `${pill.count} missing`,
    label: pill.label,
    title: missingFilesHint(files, archivePath),
  };
}

/**
 * Format MIDI input status such as "MIDI: Keystation 49" or "MIDI: 2 devices".
 *
 * With several devices, the tooltip lists each one on its own line.
 */
export function midiWords(devices: readonly string[]): ItemWords {
  const named = devices.length === 1 ? devices[0]! : counted(devices.length, "device");

  const lines = [`MIDI input plays the keys from ${named}`];
  if (devices.length > 1) {
    lines.push(...devices);
  }

  lines.push("Click to pick the devices in the settings");

  return {
    text: `MIDI: ${named}`,
    label: `MIDI input from ${named}. Open the settings`,
    title: lines.join("\n"),
  };
}
