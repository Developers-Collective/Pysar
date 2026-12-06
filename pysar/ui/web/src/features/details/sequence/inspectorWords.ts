// Wording for sequence Details, including timing facts and settings. Source
// descriptions explain shared sequence files and their editing consequences.

import { count, noun, plural, soundLabel } from "../../../core/wording/words";

export const HINTS = {
  volume: "127 is full volume. Higher values play up to about twice as loud.",
  priority: "Which sound plays when its player is full. The higher, the likelier.",
  channelPriority:
    "Which notes keep playing when the console runs out of voices. The higher, the " + "likelier. 64 is the default.",
  releasePriorityFix: "Its notes keep their channel priority while they fade out. Other notes then don't cut them off.",
  player: "The player the game plays the sound on. It limits how many of its sounds play at once.",
};
export const KEEP_PRIORITY = "Keep priority while fading out";
export const UNREADABLE = "Pysar couldn't read the sequence.";
export const startOffset = (offset: string): string => `It starts at ${offset} in its file`;
export const unknownPlayer = (id: string): string => `Unknown player ${id}`;

/**
 * Name the Player field's choice when the archive has no such player:
 * "None" for a sound without a player (-1), else like "Unknown player 7".
 */
export const absentPlayer = (id: string): string => (id === "-1" ? "None" : unknownPlayer(id));

/** Explain how editing a shared sequence archive affects its other sounds. */
export const SSAR_SHARED = [
  "Sounds that play this sequence archive (SSAR) from labels of their own.",
  "In the editor its MML is the whole archive. Applying an edit rewrites the archive " + "for every sound in it.",
  "Each sound keeps starting at its label, and their open drafts load the new version.",
  "An edit that drops a label another sound starts at gives this sound a sequence of its own instead.",
].join("\n");

/** Explain file sharing and whether editing creates a separate file. */
export const sharedFile = (readOnly: boolean): string =>
  "Sounds that play the same file from labels of their own." +
  (readOnly ? "" : "\nEditing the sequence gives this sound a file of its own. The others keep playing theirs.");

export const sharerTitle = (soundId: number, name: string): string => soundLabel(soundId, name);
export const showAll = (value: number): string => `Show all ${count(value)}`;
export const andMore = (value: number): string => `And ${count(value)} more.`;

export const bankLabel = (slot: number): string => `Bank ${slot}`;
export const bankHint = (slot: number | null): string =>
  slot === null ? "The bank its instruments come from" : `The bank in slot ${slot}. Tracks pick it with bank_select.`;

/**
 * The warning under the bank, like "The bank lacks 2 programs that the tracks
 * play. Their notes play nothing."
 */
export const missingProgramsText = (programs: number): string =>
  programs === 1
    ? "The bank lacks a program that a track plays. Its notes play nothing."
    : `The bank lacks ${count(programs)} programs that the tracks play. Their notes play nothing.`;

/** The warning's tooltip. programs is written as runs, like "4, 7 and 9". */
export const missingProgramsTitle = (programs: string): string => `Missing programs: ${programs}`;

export const FILE_ALONE =
  "A sequence plays the instruments of a bank in its archive. On its own it shows its tracks and" +
  " code but plays nothing. Add it to an archive with a bank to hear it.";

/**
 * The tooltip of Open in editor. Pass readOnly with the reason when the code
 * can only be shown as a listing.
 */
export const editorHint = (readOnly: string | null | undefined, language: string): string =>
  readOnly
    ? `Show its code as a read-only listing. ${readOnly}`
    : `Edit its notes, timing and control flow as ${language}`;

/**
 * The tooltip of the File row in Source. It names the file with its size and
 * version.
 */
export function fileHint(file: { kind: string; size: number; version?: string | null }): string {
  const kind = file.kind === "SSAR" ? "A sequence archive of many sequences" : "The sequence file";
  return `${kind}: ${plural(file.size, "byte")}${file.version ? `, version ${file.version}` : ""}`;
}

export const NO_TIMELINE = "Pysar couldn't work out the timeline.";
export const noTimeline = (why: string): string => `No timeline: ${why}`;
export const NO_NOTES = "The start label plays no notes.";
export const playsNothing = (reason: string): string => `Plays nothing: ${reason}`;

/**
 * The timeline for a screen reader: "4 tracks over 1:20. Loops from 0:10 to
 * 1:20."
 */
export function timelineLabel(
  tracks: number,
  length: string,
  loop: { start: string; end: string } | null,
  cut: string | null,
): string {
  return (
    "" +
    plural(tracks, "track") +
    " over " +
    length +
    "." +
    (loop ? ` Loops from ${loop.start} to ${loop.end}.` : "") +
    (cut ? ` Drawn up to ${cut}.` : "")
  );
}
export const cutTitle = (at: string): string =>
  `What it plays after ${at} takes too long to work out. The score stops there.`;
export const ENDLESS = "It doesn't end by itself, so it can't be timed.";
export const LENGTH = "How long it plays once through";
export const holdsTitle = (loop: { start: string; end: string } | null): string =>
  `Its last notes hold until the game stops the sound.${
    loop ? ` Their waves loop from ${loop.start} to ${loop.end}.` : ""
  }`;
export const loopTitle = (start: string, end: string): string =>
  `Plays again from ${start} when it gets to ${end}. It repeats until the game stops it.`;
export const loopRange = (start: string, end: string): string => `${start}–${end}`;
export const moreTempos = (value: number): string => `And ${count(value)} more`;

/**
 * The Tracks fact's tooltip, like "4 tracks run. 3 of them play notes. The
 * sound reserves 4 tracks."
 */
export const tracksTitle = (tracks: number, sounding: number, reserved: number): string =>
  `${plural(tracks, "track")} ${noun(tracks, "runs", "run")}.${
    sounding < tracks ? ` ${count(sounding)} of them play notes.` : ""
  }` + ` The sound reserves ${plural(reserved, "track")}.`;
