// Wording for the sequence editor's controls, navigator and notices. Keyboard
// shortcuts come from the command table's Sequence editor group.

import { keysOf, withKeys } from "../../core/commands/commandTable";
import { count, noun, plural } from "../../core/wording/words";

export const APPLYING = "Applying…";
export const APPLIED = "Applied the changes. Save the archive to keep them.";
export const NO_CHANGES = "No changes to apply.";
export const ARCHIVE_CLOSED = "The archive isn't open anymore. Reopen it.";
export const CHECKING_MML = "Checking the MML…";

/** Explain that the selected start label is no longer in the MML. */
export const startMissing = (label: string): string =>
  `${label} isn't a label of the MML anymore. Pick the label the sound starts at.`;

/** Describe the sound, its file and file sharing in the sidebar tooltip. */
export function sidebarHint(
  name: string,
  fileName: string,
  size = "",
  { archiveSounds = 0, sharedBy = 0 } = {},
): string {
  const shared = archiveSounds
    ? `, a sequence archive of ${plural(archiveSounds, "sound")}`
    : sharedBy > 1
      ? `, shared by ${plural(sharedBy, "sound")}`
      : "";
  return `${name}\nPlays ${fileName}${size ? ` (${size})` : ""}${shared}`;
}

export const BACK_TITLE = "Back to the sound list";
export const DISCARD_QUESTION = "Discard the MML changes not applied?";

/** Format the sound title tooltip with its file and sharing count. */
export const soundTitle = (soundName: string, fileName: string, fileSounds: number): string =>
  `${soundName}\n${fileName}: ${
    fileSounds === 1 ? "only this sound plays it" : `${plural(fileSounds, "sound")} play it`
  }`;

/** Format the label button's tooltip with its symbol and palette shortcut. */
export const labelTitle = (symbol: string): string => `${symbol}\n${withKeys("Go to a label", "editor.label")}`;

/** Format the validation pill for the draft's current check state. */
export function validationLabel(state: {
  busy: boolean;
  checking: boolean;
  checked: boolean;
  errors: number;
  warnings: number;
}): string {
  if (state.busy) {
    return "Working…";
  }

  if (state.checking) {
    return "Checking";
  }

  if (!state.checked) {
    return "Unavailable";
  }

  if (state.errors) {
    return plural(state.errors, "error");
  }

  return state.warnings ? plural(state.warnings, "warning") : "No issues";
}

/** Explain Apply or the reason it is unavailable. */
export function applyHint(state: {
  dirty: boolean;
  busy: boolean;
  checking: boolean;
  valid: boolean;
  entryExists: boolean;
  entryLabel: string;
}): string {
  if (!state.dirty) {
    return "Nothing to apply. The draft is the archive's version.";
  }

  if (state.busy) {
    return APPLYING;
  }

  if (state.checking) {
    return CHECKING_MML;
  }

  if (!state.valid) {
    return "Fix the MML's errors to apply the draft.";
  }

  if (!state.entryExists) {
    return startMissing(state.entryLabel);
  }

  return "Put the draft into the archive. Save the archive to keep it.";
}

export const UNDO_TITLE = (): string => withKeys("Undo", "editor.undo");
export const REDO_TITLE = (): string => withKeys("Redo", "editor.redo");
export const FIND_TITLE = (): string => withKeys("Find and replace", "editor.find");
export const findKeys = (): string => keysOf("editor.find");
export const KEYBOARD_TITLE = "Play the sequence's instruments on a keyboard";

/** Describe the Notes menu with the current platform's shortcuts. */
export const notesTitle = (): string =>
  [
    "Move the notes of the lines selected or picked in the score up or down. Or make " + "them louder or quieter.",
    `${keysOf("editor.noteUp")} ${keysOf("editor.noteDown")}: a semitone`,
    `${keysOf("editor.octaveUp")} ${keysOf("editor.octaveDown")}: an octave`,
  ].join("\n");

/**
 * Describe the Notes menu's selection, like "3 note lines: selected in the
 * score". With no selection, explain how to select notes.
 */
export function notesTarget(target: { count: number; picked: boolean; cursor: boolean }): string {
  if (!target.count) {
    return "Select notes in the code or the score.";
  }

  return (
    "" +
    plural(target.count, "note line") +
    ": " +
    (target.picked ? "selected in the score" : target.cursor ? "at the cursor" : "selected")
  );
}

/** Format a transpose tooltip with the current platform's shortcut. */
export function transposeTitle(semitones: number): string {
  const octave = Math.abs(semitones) === 12;
  const up = semitones > 0;
  const id = octave ? (up ? "editor.octaveUp" : "editor.octaveDown") : up ? "editor.noteUp" : "editor.noteDown";
  return withKeys(`${octave ? "An octave" : "A semitone"} ${up ? "up" : "down"}`, id);
}

export const velocityTitle = (by: number): string => `Velocities × ${by}, kept within 1 to 127`;

/** Describe the sequence export formats in the Export tooltip. */
export const exportTitle = (platform: string): string =>
  "The MML as it is with its comments, or what it plays from its start label as MIDI " +
  "or a " +
  platform +
  " sequence file.";

export const NOTES_OUT_OF_RANGE = "Notes would leave the key range. Use a smaller transposition.";
export const VELOCITY_EXPRESSIONS = "Velocity uses expressions. Edit it in the code.";
export const NO_NOTES_TO_CHANGE = "No notes to change. Select notes in the code or the score.";
export const CHECKED_UNCHANGED = "Checked the MML. It plays the same.";
export const ARCHIVE_STALE =
  "The sequence archive changed. Applying this draft overwrites the newer changes of " + "every sound in it.";
export const KEEP_ARCHIVE_TITLE =
  "Applying the draft replaces the whole archive. The other sounds' changes since then are lost.";
export const STALE = "The sequence changed. Applying this draft overwrites the newer version.";
export const KEEP_TITLE = "Go on with the draft. Applying it replaces the archive's version.";

export const SPLIT_TITLE =
  "Drag to give the score or the code more room. Double-click for the code alone or both again.";
export const splitValue = (percent: number): string => `Score at ${percent}%`;
export const referencesLabel = (symbol: string): string => `References to ${symbol}`;
export const referenceCount = (value: number): string => plural(value, "reference");
export const CHECKING_REFERENCES = "Checking references…";
export const NO_REFERENCES = "No references to this label.";

/** Instructions shown before a label's references are requested. */
export const PICK_REFERENCES = "Click the references after a label in the code to list them here.";
export const LABEL_MISSING = "The label is missing. Choose another label.";
export const FIX_TO_REFERENCE = "Fix the MML's errors to show references.";
export const NO_ISSUES = "No issues.";

/** Explain why the score is waiting, like "2 errors in the MML". */
export const mmlErrors = (value: number): string => `${plural(value, "error")} in the MML`;
export const REFERENCES_TITLE = "Show the archive's sounds and the sequence commands that use this label";

/** Format a reference's kind and line, like "Call (line 120)". */
export const referenceLine = (kind: string, line: number): string => `${kind} (line ${line})`;

export const goToLineTitle = (line: number): string => `Go to line ${line} in the code (Enter)`;
export const playsFromTitle = (symbol: string, line: number): string =>
  `The editor shows and plays what runs from ${symbol} on line ${line}. Click to show it in the code.`;
export const playAgainLabel = (name: string): string => `Play from ${name} again`;
export const restartTitle = (name: string): string => `Restart from ${name}`;
export const filterTitle = (shared: boolean): string =>
  "Type a label's name" +
  (shared ? " or the name of a sound that starts at it" : "") +
  ", or a line number. Enter goes to the first match.";
export const NO_MATCHING_LABELS = "No labels match. Try another search.";
export const NO_LABELS = "No labels";

/** Format a label with its enclosing scope, like "loop (under main)". */
export const underScope = (name: string, scope: string): string => `${name} (under ${scope})`;
export const goToLine = (line: number): string => `Go to line ${line}`;

/** Name the start-label or track-group section. */
export const outlineCaption = (caption: "start" | "tracks"): string => (caption === "start" ? "Start" : "Tracks");

/** Format a track group heading, like "Track 3". */
export const groupName = (group: number | "shared"): string =>
  group === "shared" ? "Shared by several tracks" : `Track ${group}`;

/** Describe a track group, like "12 labels that only track 3 plays". */
export const groupTitle = (group: number | "shared", labels: number): string =>
  `${plural(labels, "label")} that ${group === "shared" ? "several tracks play" : `only track ${group} plays`}`;

/** Format the open draft menu's label, like "Open drafts (2)". */
export const openDraftsLabel = (drafts: number): string => `Open drafts (${count(drafts)})`;

/** Format the draft's changed line count, like "3 lines changed". */
export const linesChanged = (lines: number): string => `${plural(lines, "line")} changed`;

/** Format the label count, like "12 of 340" while filtering. */
export const labelCount = (found: number, listed: number, searching: boolean): string =>
  searching ? `${count(found)} of ${count(listed)}` : count(listed);

/** Explain the Starts at picker or its missing label. */
export const startsAtTitle = (value: string, missing: boolean, choices: boolean): string =>
  missing
    ? startMissing(value)
    : "The label the sound starts at once applied." +
      (choices ? " Pick another to start there." : "") +
      " Renaming it in the MML takes it along.";

/**
 * The line under Starts at, like "Reserves tracks 0 and 2". ranges is the
 * tracks written as runs with en dashes between endpoints. Commas and a final
 * "and" separate runs.
 */
export const reservesTracks = (tracks: number, ranges: string): string => `Reserves ${noun(tracks, "track")} ${ranges}`;

/**
 * The warning about tracks that the code opens without reserving them, like
 * "The code opens 2 tracks that aren't reserved. The game doesn't play
 * them." Details shows it too.
 */
export const unreservedText = (tracks: number): string =>
  tracks === 1
    ? "The code opens a track that isn't reserved. The game doesn't play it."
    : `The code opens ${count(tracks)} tracks that aren't reserved. The game doesn't play them.`;
export const unreservedTitle = (ranges: string): string =>
  `Opened but not reserved: ${ranges}. An alloc_track at the start label can reserve them.`;

// Where the tracks that a start label reserves come from. Each is the tooltip
// of the reservation line.

/** Explain track reservations for a start label that is not yet applied. */
export const startFromHint = (label: string, alloctrack: boolean): string =>
  alloctrack
    ? `Once applied, it starts at ${label} and reserves the tracks of the alloc_track there.`
    : `Once applied, it starts at ${label}. That label has no alloc_track, so it reserves track 0 alone.`;
export const noLabelHint = (stored: string): string =>
  `It starts where no label is. It reserves the tracks the archive stores for it (${stored}).`;
export const noAllocHint = (label: string): string => `${label} has no alloc_track, so it reserves track 0 alone.`;
export const allocHint = (label: string, stored: string | null): string =>
  stored
    ? "The alloc_track at " +
      label +
      " reserves them. The archive stores them with track 0 (" +
      stored +
      ") for the game to read."
    : `The alloc_track at ${label} reserves them as it starts.`;
export const customHint = (stored: string, label: string): string =>
  "The archive stores other tracks (" +
  stored +
  ") than " +
  label +
  " reserves. Another tool left them, and the game reserves the archive's.";

export const FOLD_TITLE = "Fold this label's code";
export const UNFOLD_TITLE = "Show this label's code";

export const lineTitle = (line: number): string => `Line ${line}`;
export const START_LABEL_TITLE = "The label the sound starts at";
export const LISTING_FIND_TITLE = (): string => withKeys("Find", "editor.find");
export const labelOptionTitle = (symbol: string, line: number): string => `${symbol} (line ${line})`;

export const BANK_UNAVAILABLE = "The bank couldn't load. Reopen the editor.";
export const trackChipTitle = (track: number): string =>
  `Track ${track}. A key shows the colors of every track that plays it.`;
export const OUT_OF_RANGE = "Some notes are outside these keys. Show all keys";
export const playKeyLabel = (note: string): string => `Play ${note}`;
export const keyTitle = (note: string, tracks: readonly number[]): string =>
  tracks.length ? `${note} (${noun(tracks.length, "track")} ${tracks.join(", ")})` : note;
export const programOptionLabel = (id: number, tracks: readonly number[]): string =>
  tracks.length ? `Program ${id} (${noun(tracks.length, "track")} ${tracks.join(", ")})` : `Program ${id}`;

/**
 * A label's tooltip line when the editor plays from it, like "The editor plays
 * from it (SEQ_X starts at main)".
 */
export const editorPlaysFrom = (sound: string | null, entry: string | null): string =>
  "The editor plays from it (" + (sound && entry ? `${sound} starts at ${entry}` : "the sound starts elsewhere") + ")";
export const SHOW_IN_CODE = "Click to show it in the code";

export const INVALID_SEARCH_PATTERN = "Invalid regular expression. Check the syntax.";

export const UNUSED_LABEL = (what: string): string => `${what}: nothing in the code goes to it`;

export const flowTargetTitle = (value: string, kind: string, target: string, targetLine: number): string =>
  `${value}${kind} → ${target} (line ${targetLine}). Click to follow.`;

export const OPEN_DRAFT_CONFLICT = "Apply or revert an open draft before opening another sequence.";

export const missingInstrument = ": the bank has no instrument there, so its notes play nothing";

export const COMPILER_UNAVAILABLE = "The sequence compiler is unavailable.";

export const EDIT_OUTSIDE_SEQUENCE = "The edit reaches code outside this sequence. Choose Entire file to edit it.";

export const EDIT_TOO_LONG = "The code is over 4_000_000 characters. Shorten it.";

export const labelPlayers = (tracksText: string): string => `, played by ${tracksText}`;

export const LABEL_UNUSED_BY_CODE = (value: string): string => `, not in the code ${value} runs`;
