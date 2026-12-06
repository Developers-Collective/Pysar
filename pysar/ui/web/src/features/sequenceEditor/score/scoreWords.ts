// Wording for the score's transport, ruler and track lanes. Event editing and
// overview controls share these labels. Shortcuts come from the command table.

import { keysText, modifierText } from "../../../core/commands/commandTable";
import { FACT_GAP, plural } from "../../../core/wording/words";

/**
 * Format the score position, like "Bar 4.4", with an optional tempo after an
 * em space. The tempo has a quarter note symbol before its BPM value. The
 * player bar shows the position before its time, like Logic's display.
 */
export const positionText = (bar: string, bpm: number | null): string =>
  bpm === null ? `Bar ${bar}` : `Bar ${bar}${FACT_GAP}♩ ${bpm}`;
const METER = "Bars are counted in 4/4. Sequences don't store a meter.";
export const CLOCK_TITLE = `Where it plays: the time, then the bar and beat.\n${METER}`;
export const ORIGINAL_PLAYING =
  "The archive's version plays without the draft's changes. The playhead follows it, so the" +
  " draft's score may differ. Click to hear it from the start again.";
export const HEAR_ORIGINAL = "Hear the sound as the archive has it, without the draft's changes";

export const GLOBAL_TITLE = "Show the labels and the song's controls, like its tempo";

/** Label a lane's follow button, like "Follow track 3 in the code". */
export const followLabel = (track: number): string => `Follow track ${track} in the code`;
export const followTitle = (track: number, followed: boolean): string =>
  followed
    ? `The code follows track ${track}. Click again to follow the track the score points at.`
    : `Follow track ${track} in the code`;

/** Tooltips for the switch that auditions selected notes. */
export const HEAR_NOTES = "Hear notes as you pick them";
export const STOP_HEARING_NOTES = "Stop hearing notes as you pick them";
export const NO_SCORES =
  "This version of Pysar's host doesn't work out scores. The MML, playing and the " + "keyboard work as before.";

/** Format selected source lines as "line 12" or "4 lines". */
export const selectionLines = (lines: readonly number[]): string =>
  lines.length === 1 ? `line ${lines[0]}` : plural(lines.length, "line");

export const snapTitle = (): string =>
  "The grid that notes snap to as you move, draw or lengthen them in an open lane.\n" +
  modifierText("Alt") +
  " while dragging: snap to the tick.";
export const ZOOM_OUT_TITLE = "Zoom out (− or pinch)";
export const zoomInTitle = (): string => `Zoom in (+, pinch or ${modifierText("Mod")}-scroll)`;

export const tempoTitle = (low: number, high: number): string => `Tempo from ${low} to ${high} BPM`;
export const notesOnTracks = (notes: number, tracks: number, truncated: boolean): string =>
  "" +
  plural(notes, "note") +
  " on " +
  plural(tracks, "track") +
  (truncated ? ". The score shows only some of them." : "");
export const RULER_TITLE =
  "Click to play from here. While it plays, a click moves it there.\n" +
  "Drag to pick a stretch and its notes. Play plays it to its end and repeats it while Loop is on.\n" +
  METER;
export const HOLDS_TITLE = "It ends holding its last notes. They sound until the game stops the sound.";
export const loopFlagTitle = (start: string, bar: number | string, end: string): string =>
  `The loop runs from ${start} (bar ${bar}) to ${end}. Then it plays again from here.`;

/** Format a flag tooltip, like "Tempo change in bar 12 at 0:24, line 80". */
export const flagTitle = (name: string, bar: number | string, at: string, line: number | null): string =>
  `${name} in bar ${bar} at ${at}${line ? `, line ${line}` : ""}`;
export const noNotesFrom = (label: string): string => `No track plays a note from ${label}.`;

export const showInCode = (track: number): string => `Show track ${track} in the code`;
export const muteTitle = (track: number, muted: boolean): string =>
  muted ? `Hear track ${track} again` : `Mute track ${track}`;
export const soloTitle = (track: number, soloed: boolean): string =>
  soloed ? "Hear all tracks again" : `Hear track ${track} alone`;
export const keysLabel = (track: number): string => `Keys of track ${track}`;
export const pianoKeyTitle = (key: string): string => `Play ${key} with the track's instrument`;
export const VELOCITY_TITLE = "Velocities: drag a bar up or down. With notes picked, they all move along.";

export const SONG_TITLE = "What the song sets once, like its tempo and main volume";
export const setupTitle = (track: number): string => `What track ${track} sets once`;
export const stripTitle = (label: string, changes: number): string =>
  `${label}: ${plural(changes, "change")} in the pass`;
export const valueLabel = (name: string): string => `Value of ${name}`;

export const PASS_TITLE = "The whole pass. Drag the window to move through it.";
export const staleTitle = (message: string): string =>
  "The score waits for the MML to check out: " + message.replace(/\.$/, "") + ". Click to see the mistakes.";
export const pausedLabel = (message: string): string => `Score paused: ${message}`;

/** An event's tooltip line on what editing it does. Delete takes it out. */
export const eventEditHint = (step: boolean): string =>
  "" +
  (step ? "Drag up or down or double-click" : "Double-click") +
  " to type a value. " +
  keysText("Del") +
  " takes it out.";

/** Explain why an event value set elsewhere must be edited in code. */
export const eventFixedHint = (text: string): string =>
  `${text}: its value is set elsewhere. Change it in the code. ${keysText("Del")} takes it out.`;
export const CLOSE_ROLL = "Click to close its piano roll";
export const OPEN_ROLL = "Click to open it as a piano roll";
export const SCORE_STALE = "Fix the MML's errors to load the score.";

export const SCORE_INCOMPLETE = "The score isn't complete here. Add the command in the code.";

export const eventInsertPrompt = (value: number, value2: string): string =>
  `Double-click a note or event start on track ${value} to add ${value2}.`;

export const repeatedEventLine = (value: number, runs: number): string =>
  `Line ${value} runs ${runs} times, so an event here changes every run. Add it in the code.`;

export const COMMAND_CHANGED = "The command changed. Wait for the score to update.";

export const valueRange = (command: string, min: number, max: number): string =>
  `Enter a ${command} value from ${min} to ${max}.`;

export const conditionalCommand = (command: string): string => `${command} is conditional (_if). Edit it in the code.`;

export const externalCommand = (command: string, value: string): string =>
  `${command} uses ${value}. Edit it in the code.`;

export const SWITCH_ARGUMENTS = "Switch has unexpected arguments. Edit it in the code.";

export const missingCommandValue = (command: string): string => `${command} has no value. Edit it in the code.`;

export const expressionCommand = (command: string, text: string): string =>
  `${command} uses an expression (${text}). Edit it in the code.`;

export const labelWithoutCommand = (value: string): string =>
  `Label ${value} would have no command. Edit it in the code.`;

export const loopWithoutWait = (name: string): string =>
  `Removing this command creates a loop with no wait at ${name}.`;

export const NO_LINE_COMMAND = "No command on this line. Choose a line with a command.";

export const CONDITIONAL_LINE = "Line is conditional (_if). Add the command in the code.";

export const eventPosition = (track: number, barOf: string, time: string, value: number, value2: string): string =>
  `track ${track} in bar ${barOf} at ${time}, line ${value}${value2}`;

export const eventRepetitions = (runs: number): string => ` (sets it ${runs}× in the pass)`;

export const randomEventValue = (eventValue: string, eventValue2: string, played: string): string =>
  `random ${eventValue}–${eventValue2}, ${played} this pass`;

export const sharedNoteEdit = (plays: number, value: string): string =>
  `Plays ${plays}×${value}: editing changes all of them`;

export const pendingNotePosition = (keyName: string, velocity: number, where: string, value: number | string): string =>
  `${keyName} at velocity ${velocity} in ${where}, line ${value}\nNew, its score is on the way`;

export const notePosition = (keyName: string, velocity: number, where: string, value: number, value2: string): string =>
  `${keyName} at velocity ${velocity} in ${where}, line ${value}${value2}`;

export const OPEN_CODE_TO_EDIT = "Open the code to edit events.";

export const CHANGES_APPLYING = "The changes are being applied. Edit again once that's done.";

export const unknownValueRange = (kind: string): string =>
  `Pysar doesn't know the values that ${kind} takes. Edit it in the code.`;

export const SOURCE_LINE_MISSING = "The score doesn't know this code line yet. Wait for it to update.";

export const repeatedTrackCode = (track: number, plays: number): string =>
  "Track " + track + " runs this code " + plays + " times, so an event here changes every run. Add it in the code.";

export const externalValue = (text: string): string => `${text} uses an external value. Edit it in the code.`;

export const invalidEventValue = (value: string): string => `The ${value} can't take that value. Enter another.`;

/** Format a lane's program tooltip, like "Program 3 of BANK_SE: Piano". */
export const programLine = (
  program: number,
  bank: string | null | undefined,
  label: string | null | undefined,
): string => `Program ${program}${bank ? ` of ${bank}` : ", without a bank"}${label ? `: ${label}` : ""}`;

/**
 * The first line of a lane's tooltip, like "Track 2: 40 notes, C3 to G5".
 * Pass the key range only when the track plays notes.
 */
export const trackLine = (track: number, notes: number, range: { low: string; high: string } | null): string =>
  `Track ${track}: ${plural(notes, "note")}${range ? `, ${range.low} to ${range.high}` : ""}`;

/** Join the old and new event values with a right arrow during a drag. */
export const changedValue = (from: string, to: string): string => `${from} → ${to}`;
export const editedValue = (value: string): string => `${value} (edited)`;
export const rampLine = (ticks: number): string => `over ${ticks} ticks`;

/** Report how many events were removed from a repeated source line. */
export const eventsRemoved = (events: number): string => `Removed ${events} events.`;

/** Explain why unreadable MML prevents score updates. */
export const MML_HAS_ERRORS = "The MML has errors";
