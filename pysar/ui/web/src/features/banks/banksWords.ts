// Copy for browsing banks and editing programs, regions and JAudio instruments.
// Shared labels and hints keep the map and Details consistent.

import type { ListPermissions } from "../../../shared/listEdits";
import { modifierText, type Platform } from "../../core/commands/commandTable";
import { andList, count, fileName, plural } from "../../core/wording/words";
import { type Hints, itemCounts, listHints } from "../../ui/itemViews/itemStatusWords";
import type { RegionChecks } from "./bankChecksModel";

/** Hints for region settings in Details, indexed by field key. */
export const REGION_HINTS = {
  rootKey: "The key that plays the wave at its own pitch, as a number or a note like C4 or F#3.",
  semitones: "Shifts the region's pitch by semitones on top of the root key. Decimals move into the cents.",
  cents: "Shifts the region's pitch by cents, a hundredth of a semitone.",
  volume: "The region's volume: 127 plays the wave as it is.",
  pan: "Where the region is heard: 0 is full left and 127 full right. 64 is the middle.",
  surroundPan: "How far back the region is heard with surround sound: 0 is the front and 127 the back.",
  alternateAssign: "Notes of the same group cut each other off, like an open and a closed hi-hat. 0 is no group.",
} as const;

/** Hints for the parts of a region's volume envelope. */
export const ENVELOPE_HINTS = {
  attack: "How fast the note rises to full volume: 127 at once. Lower values take longer.",
  hold: "How long the note stays at full volume before it decays.",
  decay: "How fast the note falls from full volume to the sustain: 127 at once.",
  sustain: "The level the note holds while its key is down: 127 is full volume.",
  release: "How fast the note fades out once its key is let go: 127 at once.",
} as const;

export const ROOT_KEY_HINT = "JAudio waves keep their own root key. Change the tune instead.";
export const REPLACE_WAVE_TITLE =
  "Replace this wave's audio with a file. Every region and sound that plays it changes too.";

/** The Replace button's label with the wave's ID and a trailing ellipsis. */
export const replaceWaveButtonLabel = (wave: number): string => `Replace #${wave}…`;
export const NO_WAVE_MATCHES = "No wave matches.";
export const NEW_WAVE_TITLE = "The bank doesn't use this wave yet. Picking it adds the wave to the bank.";
export const DELETE_REGION_TITLE = "The keys it played play nothing. Undo brings it back.";
export const deleteRegionsLabel = (regions: number): string =>
  regions === 1 ? "Delete region" : `Delete ${plural(regions, "region")}`;

/** The Add region button's tooltip, like "Add a region on E4". */
export const addRegionHint = (keys: string): string => `Add a region on ${keys}`;

/** The Split button's tooltip, naming the key range and split point. */
export const splitRegionHint = (keys: string, note: string): string => `Split ${keys} at ${note}`;
export const NO_REGION_PICKED = "No region is selected.";
export const SEVERAL_REGIONS_PICKED = "Several regions are selected.";
export const NO_FREE_KEY = "Every key has a region of its own.";
export const SET_FOR_PROGRAM = "Set for the whole program";
export const ENVELOPE_TABLE_NOTE =
  "An approximate ADSR. Changing any value but the release replaces the envelope table.";
export const RELEASE_SOME = "The release changes only for regions that don't play to the end.";
export const EFFECTS_DIFFER = "The picked keys have different effects. Pick one to change them.";
export const PLAYS_TO_END_TITLE =
  "The note plays its wave to the end like a drum hit, however briefly the game holds it.";
export const INTERPOLATION_TITLE = "How the console resamples the wave to the note's pitch. Polyphase sounds cleanest.";
export const APPLIED = "Changes applied. Save the archive to keep them.";
export const NO_CHANGES = "No changes to apply.";
export const RELEASE_UNREAD = "Pysar couldn't read back the release. Try again.";
export const ENVELOPE_UNREAD = "Pysar couldn't read back the envelope. Try again.";

export const playLabel = (key: string): string => `Play ${key}`;
export const PLAY_REGION_TITLE = "Play the picked region at its root key";

/**
 * The play button's tooltip for a region whose root key is none of its keys,
 * like "Play the picked region at A1, its key nearest to the root key C4".
 */
export const playNearRootTitle = (key: string, root: string): string =>
  `Play the picked region at ${key}, its key nearest to the root key ${root}`;

/**
 * Explain the pitch and speed change when a region excludes its root key.
 * The note under Root key shows negative semitones as lower pitches and speed
 * as a percentage of the original speed: a ratio of 0.5 becomes 50%.
 */
export const rootOutsideNote = (root: string, keys: string, semitones: number, speed: number): string =>
  `${root} is outside ${keys}. Its nearest key plays the wave ${plural(Math.abs(semitones), "semitone")} ` +
  `${semitones < 0 ? "lower" : "higher"}, at ${count(Math.round(speed * 100))}% of its speed.`;

export const LOOP_REGION_TITLE = "Play the note again after each pass. Applied changes play on the next pass.";
export const regionsLabel = (regions: number): string => plural(regions, "region");
export const REGION_AUTOPLAY_TITLE = "Plays each region as you select it.";

/** A region's Used tooltip, like "Played 34 times". */
export const timesPlayed = (notes: number): string => (notes === 1 ? "Played once" : `Played ${count(notes)} times`);
export const NEVER_PLAYED = "Never played";

/** The program menu's Duplicate item, like "Duplicate to #12". */
export const duplicateToLabel = (program: number): string => `Duplicate to #${program}`;
export const wavesLabel = (waves: number): string => plural(waves, "wave");

/** Count unused regions, like "Nothing plays 2 of them". */
export const regionsUnplayed = (silent: number): string => `Nothing plays ${count(silent)} of them`;

/**
 * Like "Played on 3 keys (120 notes)". notes is null for velocity layers
 * because they share their keys' notes.
 */
export const playedOn = (keys: number, notes: number | null): string =>
  `Played on ${plural(keys, "key")}${notes === null ? "" : ` (${plural(notes, "note")})`}`;

export const programLabel = (program: number): string => `Program ${program}`;

/**
 * The tooltip of the number that a program moves or copies to. low and high
 * bound the numbers that no sequence plays yet.
 */
export const moveTitle = (low: number, high: number): string =>
  `A program number nothing plays yet, from ${low} to ${high}. Sequences pick programs by number.`;
export const MOVE_PROGRAM_TITLE = "Sequences that play this number play nothing then.";
export const COPY_PROGRAM_TITLE = "Copy the program and its waves to paste into another bank of any game";
export const ADD_KEYS_TITLE = "Add audio files as one key each after the program's highest key, like a drum kit";
export const DELETE_PROGRAM_TITLE = "Sequences that play this number play nothing then. Undo brings it back.";
export const INCOMPLETE = "Some sequences that use the bank can't be read in full. They may play more of it.";
export const keysLabel = (keys: number): string => plural(keys, "key");
const notesLabel = (notes: number): string => plural(notes, "note");

/**
 * The note under Played by when no sound plays the program. complete is false
 * when Pysar couldn't read every sequence that uses the bank.
 */
export const noPlayers = (complete: boolean): string =>
  complete ? "No sequence plays this program." : "No sequence is known to play this program.";
export const showAll = (items: number): string => `Show all ${count(items)}`;
export const NO_BANK_USERS = "No sound uses this bank.";

/** The DS sound hardware's part of a bank's waves, like "3 of the PSG". */
/** A bank's waves of the DS's sound hardware, like "(3 of the PSG)". */
export const ofThePsg = (psg: number): string => `(${count(psg)} of the PSG)`;

/** The keys that a program's sequences play, like "16 notes on C4". */
export const notesOn = (notes: number, keys: string): string => `${notesLabel(notes)} on ${keys}`;

/** Name the export selection, like "program 3" or "4 programs". */
export const programsNamed = (programs: readonly number[]): string =>
  programs.length > 1 ? plural(programs.length, "program") : `program ${programs[0]}`;
export const exportFailed = (what: string, error: string): string => `Couldn't export ${what}. ${error}`;
export const savedFiles = (paths: readonly string[]): string => `Saved ${paths.map(fileName).join(" and ")}.`;

/**
 * The export button's tooltip. extension names the platform's bank format where
 * Pysar writes one, such as "BFBNK".
 */
export const exportProgramsTitle = (extension: string | null | undefined): string =>
  "Save as a DLS file (.dls) or a SoundFont (.sf2)" + (extension ? `, or as a ${extension} file with its waves` : "");
export const INSTRUMENTS_IMPORTED = "Imported the instruments.";
export const NO_INSTRUMENT_CHANGES = "The instruments are the same. Nothing changed.";
export const importFailed = (error: string): string => `Couldn't import the instruments. ${error}`;
export const FITTED = "Some values changed to fit the bank.";
export const playsDifferently = (what: string): string => `${what} Some of it plays differently here.`;
export const programCopied = (program: number): string => `Copied program ${program}.`;
export const presetsLabel = (file: string): string => `Presets of ${file}`;
export const IMPORT_PRESET_TITLE = "Import it as a program at the lowest free number";
export const NO_PRESETS = "The file has no presets.";
export const presetMeta = (bank: number, program: number, regions: number): string =>
  `${bank}:${program} (${regionsLabel(regions)})`;

export const FILTER_LABEL = "Filter banks by name, ID or wave archive";
export const SELECT_BANK = "Select a bank to see its programs.";

/** How an empty bank gets its programs. The buttons below it do both. */
export const NO_PROGRAMS = "Import a DLS file or SoundFont, or make programs from audio files.";

// The two ways to fill a bank. The empty bank's buttons, the toolbar, the
// bank's menu and the programs' Add menu name them alike.
export const IMPORT_INSTRUMENTS = "Import instruments…";
export const PROGRAMS_FROM_AUDIO = "Programs from audio…";
export const IMPORT_INSTRUMENTS_TITLE = "Take the instruments of a DLS file or SoundFont";

/** The Export button's hint with the bank's name and a trailing ellipsis. */
export const exportBankLabel = (bank: string): string => `Export ${bank}…`;

// Why a bank's toolbar button can't run.
export const BANK_BUSY = "An export or import of this bank still runs.";
export const BANK_LOADING = "The bank is still loading.";
export const BANK_UNREADABLE = "The bank can't be read.";
export const NO_BANK_FILE = "The bank has no file in the archive to take them.";
export const PROGRAMS_FROM_AUDIO_TITLE = "Make a program from each audio file, like WAV or FLAC";

/** The tooltip of a bank that the archive doesn't name. Pysar made one up. */
export const unnamedTitle = (name: string): string => `${name} is the name Pysar gave it. The archive has none.`;
export const unreadableLabel = (error: string): string => `Can't be read. ${error}`;
export const programsLabel = (programs: number): string => plural(programs, "program");

/** Format the filtered count, like "12 of 42". */
export const shownOf = (shown: number, total: number): string => `${count(shown)} of ${count(total)}`;
export const KEYS_VELOCITY_TITLE =
  "The velocity the keys play. The program plays other instruments at other velocities.";
export const zoomInTitle = (): string => `Zoom in (pinch or ${modifierText("Mod")}-scroll)`;

/**
 * A region's tooltip on the map, one fact per line. The lines give its keys
 * and velocities, its wave and root key and how the bank's sequences play
 * it. Pass used as "" when nothing is known about that.
 */
export const regionTitle = (keys: string, velocity: string | null, wave: string, root: string, used: string): string =>
  [velocity ? `${keys} at velocity ${velocity}` : keys, `${wave}, root ${root}`, used].filter(Boolean).join("\n");

/** A region's keys on the map, and its velocities when they're a range. */
export const zoneSpan = (keys: string, velocity: string | null): string =>
  velocity ? `${keys} (vel ${velocity})` : keys;

/** The region player's tooltip, like "Program 3 / C4 (WAVE_SE #3)". */
export const regionPlayerTitle = (program: number, keys: string, wave: string): string =>
  `${programLabel(program)} / ${keys} (${wave})`;

export const pointCurve = (point: number): string => `Point ${point} curve`;
export const pointTime = (point: number): string => `Point ${point} time`;
export const pointLevel = (point: number): string => `Point ${point} level`;
export const removePoint = (point: number): string => `Remove point ${point}`;
export const tableEnd = (table: string): string => `${table} end`;
export const removeOscillator = (oscillator: number): string => `Remove oscillator ${oscillator}`;
export const removeEffect = (effect: number): string => `Remove effect ${effect}`;
export const oscillatorLabel = (oscillator: number): string => `Oscillator ${oscillator}`;
export const CURVE_TITLE = "The curve the level follows to this point";

/** A curve that Pysar has no name for, like "Mode 5". */
export const curveMode = (mode: number): string => `Mode ${mode}`;
export const RELEASE_TITLE = "What plays once the note ends";
export const OSCILLATOR_HINTS = {
  target: "What the oscillator moves. Volume and pitch multiply and pan shifts.",
  rate: "How fast the tables run: 1 is 600 ticks a second.",
  width: "The tables' levels are multiplied by this.",
  vertex: "Added to the tables' levels.",
} as const;
export const EFFECT_HINTS = {
  base: "The middle of the values a note picks from.",
  range: "How far a note's value may be from the base, each way.",
  pivot: "Where the effect is 1. At 0 or 127 it goes straight from the start to the end.",
  start: "The factor at velocity or key 0.",
  end: "The factor at velocity or key 127.",
} as const;
export const ENVELOPE_AS_TABLE =
  "Stored as a table and shown as the closest ADSR. Changes other than the release replace it.";
export const ENVELOPE_REPLACES = "The envelope replaces the first oscillator's tables.";

/**
 * A part of the bank that can't be read, like "Couldn't read the instruments.
 * <the host's sentence>".
 */
export const readFailed = (what: string, error: string): string => `Couldn't read ${what}. ${error}`;
export const SELECT_PROGRAM = "Select a program.";
export const KEYS_ADDED = "Added the keys.";
export const PROGRAMS_ADDED = "Added the programs.";
export const PRESET_IMPORTED = "Imported the preset.";

/**
 * What a paste of copied programs did, like "Pasted 2 programs from Galaxy."
 */
export const pastedFrom = (programs: number, source: string | undefined): string =>
  "Pasted " +
  (programs === 1 ? "a program" : plural(programs, "program")) +
  " from " +
  (source ?? "the clipboard") +
  ".";
export const NO_WAVES = "The bank has no waves. Add a WAV file first.";

/**
 * The errors of a typed region setting, like "Root key needs a number from 0
 * to 127 or a note like C4."
 */
export const needsKey = (label: string): string => `${label} needs a number from 0 to 127 or a note like C4.`;
export const needsNumber = (label: string): string => `${label} needs a number.`;
export const needsRange = (label: string, whole: boolean, min: number, max: number): string =>
  `${label} needs a ${whole ? "whole " : ""}number from ${count(min)} to ${count(max)}.`;

/** Explain why regions that play to the end cannot retain a release. */
export const noReleaseLock = (platform: string): string => `${platform} regions that play to the end keep no release.`;

export const REGION_UNAVAILABLE = "The region isn't there anymore. Select another region.";

export const DS_VELOCITY_SPLIT = "DS banks can't split regions by velocity.";

export const dsKeySplitLimit = (limit: number): string =>
  `A DS key split holds at most ${limit} key ranges, gaps included.`;

export const SINGLE_KEY_SPLIT = "A region of one key can't be split.";

export const CHOOSE_REGION_KEY = "Choose a key within the region.";

export const CHOOSE_LATER_KEY = "Choose a key after the region's first key.";

export const SINGLE_VELOCITY_SPLIT = "A region of one velocity can't be split.";

export const CHOOSE_REGION_VELOCITY = "Choose a velocity within the region.";

export const CHOOSE_HIGHER_VELOCITY = "Choose a velocity above the region's minimum.";

export const keyRange = (value: number): string => `Keys run from 0 to ${value}.`;

export const regionOccupied = (noteName: string): string => `${noteName} already has a region.`;

export const DELETE_PROGRAM_REGIONS = "Delete the program to remove all its regions.";

export const NO_WAVE_ARCHIVE = "Plays from no wave archive";

export const ownWaveFiles = (named: string): string => `The bank's file carries its waves (${named})`;

export const KEY_REGION_EXPLANATION =
  "The bank's file stores key regions, which a drum set and a key split both are: " +
  "Pysar tells them by their regions";

export const otherBankUsers = (soundsText: string): string => `${soundsText} may also play the bank.`;

export const VELOCITY_UNUSED = "Nothing plays at this velocity";
export const playedBy = (sounds: string): string => `Played by ${sounds}`;

export const SPLIT_VELOCITY_ACTION = "Split a region by velocity";

/**
 * The map menu's split, like "Split at C4". The region's new part starts at
 * the key.
 */
export const splitAtKeyLabel = (note: string): string => `Split at ${note}`;

/** Describe a bank list failure using the host's explanation. */
export const banksFailed = (error: string): string => `Couldn't read the banks: ${error}`;
export const noBankMatch = (query: string): string => `No banks match “${query}”.`;

export const pasteFrom = (source: string): string => `Paste from ${source}`;
export const presetLabel = (index: number): string => `Preset ${index}`;

/**
 * What a program's checks found, like "3 keys play nothing and 2 regions
 * overlap". "" when they found nothing.
 */
export function checksText(checks: RegionChecks): string {
  const silent = checks.gaps.reduce((sum, [low, high]) => sum + high - low + 1, 0);
  const missing = checks.missingWave.length;
  const found = [
    silent ? `${plural(silent, "key")} ${silent === 1 ? "plays" : "play"} nothing` : "",
    checks.overlapping.length ? `${plural(checks.overlapping.length, "region")} overlap` : "",
    missing ? `${plural(missing, "region")} ${missing === 1 ? "has" : "have"} no wave` : "",
  ];

  return andList(found.filter(Boolean));
}

/** Describe the selected region's root key in the keyboard tooltip. */
export const ROOT_DRAG_HINT = "Drag the dot to another key to make that the root key.";

/** Format Banks status counts, like ["12 banks", "340 programs"]. */
export function bankCounts(banks: number, programs: number, shown: number | null): string[] {
  if (shown !== null) {
    return itemCounts(banks, shown, ["bank", "banks"]);
  }

  return [plural(banks, "bank"), plural(programs, "program")];
}

/** Keyboard hints shown in the status bar while the Banks view is open. */
export function bankHints(platform: Platform, can: ListPermissions): Hints {
  const pick = { keys: `${modifierText("Mod", platform)}/Shift-click`, label: "Pick several regions" };

  return { hints: [...listHints(can, platform).hints, pick] };
}

/** Why a bank's delete asks first, like "3 sounds play it." */
export const soundsNeedBank = (sounds: number): string =>
  `${plural(sounds, "sound")} play it. Pick the bank they play instead.`;

/** What the sheet says when the archive has no other bank for those sounds. */
export const noBankTakes = (sounds: number): string =>
  `${plural(sounds, "sound")} play it and the archive has no other bank. Add a bank first.`;
