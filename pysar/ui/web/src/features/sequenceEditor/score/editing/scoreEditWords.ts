import { type Code } from "./mmlLines";
import type { Refusal } from "./scoreEditTypes";

export const refuse = (reason: string): Refusal => ({ ok: false, reason });

export const WAIT_UNKNOWN = "Pysar can't tell whether notewait is on here. Edit it in the code.";

export const FOLLOW = "The score can't edit the control flow here. Edit it in the code.";

export const PENDING = "\u0000pending";

/** Why a note's wait can't be counted while notewait is on. */
export const uncounted = (code: Code) =>
  code.conditional
    ? "The note's timing depends on a condition (_if). Edit it in the code."
    : code.length === 0
      ? "The note waits for the track's notes to end (notewait_on). Edit it in the code."
      : "Pysar can't tell how long the note waits. Edit it in the code.";

export const SCORE_UPDATING = "The score is updating. Edit again once it's done.";

export const noteDragPosition = (keyName: string, barOf: string, length: number): string =>
  `${keyName} in bar ${barOf}, ${length} ticks`;

export const noteWaitMismatch = (plural: string, ticks: number): string =>
  `With notewait the note advances ${plural}, not ${ticks}. Edit it in the code.`;

export const NOTEWAIT_INSERT = "A notewait switch changes the timing of what follows. Add it in the code.";

export const NONZERO_COMMAND_DURATION = "Only commands that take no time can go here.";

export const POSITION_BEFORE_SECTION = "That's before this part of the code. Choose a later position.";

export const SURROUNDING_TIMING = "The timing here depends on the code around it. Edit it in the code.";

export const POSITION_AFTER_SECTION = "That's past the end of this part of the code. Edit it in the code.";

export const PRECEDING_NOTE_WAIT = "A preceding note is still waiting (notewait_on). Choose a later position.";

export const ZERO_NOTE_WAIT = "Length 0 waits for all track notes (notewait_on). Choose a nonzero length.";

export const WAIT_LENGTH_UNKNOWN = "Pysar can't tell how long the note waits. Edit it in the code.";

export const TRANSPOSE_CROSSING =
  "The move crosses a transpose command and would change the pitch. Edit it in the code.";

export const SUBSEQUENT_TIMING = "Couldn't keep the timing of what follows. Edit it in the code.";

export const NOTE_POSITION_UNAVAILABLE = "Couldn't place the note at this time. Edit it in the code.";

export const SURROUNDING_TIMING_CHANGED = "Couldn't keep the timing around the note. Edit it in the code.";

export const TRANSPOSE_CHANGE_UNKNOWN = "Pysar can't tell how the transposition changes here. Edit it in the code.";

export const TRANSPOSE_AMOUNT_UNKNOWN = "Pysar can't tell how far the notes are transposed here. Edit it in the code.";

export const CONDITIONAL_TRANSPOSE = "A transpose here depends on a condition. Edit it in the code.";

export const PITCH_TOO_HIGH = "That's above key 127 (G9). Choose a lower pitch.";

export const PITCH_TOO_LOW = "That's below key 0. Choose a higher pitch.";

export const RANDOM_LENGTH = "The length is random (_r). Edit it in the code.";

export const VARIABLE_LENGTH = "The length comes from a variable (_v). Edit it in the code.";

export const EXPRESSION_LENGTH = "The length is an expression. Edit it in the code.";

export const LENGTH_RANGE = "The length is out of range. Choose another length.";

export const NO_NOTES_SELECTED = "No notes to delete. Select notes in the code or the score.";

export const KEY_RANGE = "The key is out of range. Choose a key from 0 to 127.";

export const NOTE_ABSENT = "The note isn't in the score anymore.";

export const EDIT_NOT_PRESERVED = "Couldn't keep this edit. Edit it in the code.";

export const NOTE_NOT_FOUND = "The note isn't in the code anymore.";

export const POSITION_BEFORE_START = "That's before the start. Choose a later position.";

export const noTrackTiming = (track: number): string =>
  `Pysar can't tell the timing of track ${track} here. Edit it in the code.`;

export const NO_EDITABLE_SECTION = "No code that the score can edit plays here. Edit it in the code.";

export const TRACK_CONTROL_FLOW = (track: number): string =>
  `The score can't edit the control flow of track ${track} here. Edit it in the code.`;

export const TRACK_NOTEWAIT_MISMATCH = "The tracks use different notewait settings. Edit it in the code.";

export const SCORE_NOTEWAIT_MISMATCH = "The score and the code use different notewait settings. Edit it in the code.";

export const EDITING_UNAVAILABLE = "The score can't be edited right now. Try again in a moment.";

export const FIX_SCORE_ERRORS = "Fix the MML's errors to edit the score.";

export const SOURCE_LINE_UNAVAILABLE = "The score doesn't know this code line yet. Wait for it to update.";

export const NO_SCORE = "There's no score to edit right now.";

export const ONLY_NOTES_HERE = "Only notes and commands without a wait can go here.";

/** Explain that a score edit was undone because it produced invalid MML. */
export const EDIT_UNDONE = "Undid the edit. The MML it made has errors.";
