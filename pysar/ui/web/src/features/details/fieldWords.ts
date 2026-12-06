// Wording for settings in Details: field hints, form errors and envelope
// readouts. Shared by sound settings and the stream and wave editors.

import { withKeys } from "../../core/commands/commandTable";
import { count, noun, plural } from "../../core/wording/words";

/** Explain why edits cannot be applied after the archive closes. */
export const ARCHIVE_CLOSED = "The archive was closed. Open it again to make changes.";
export const NO_CHANGES = "No changes to apply.";
export const APPLIED = "Applied the changes. Save the archive to keep them.";
export const applyTitle = (): string => withKeys("Apply the changes before switching sounds", "details.apply");
export const sliderLabel = (label: string): string => `${label} slider`;

export const wholeNumberError = (label: string, min: number, max: number): string =>
  `${label} takes a whole number from ${count(min)} to ${count(max)}.`;
export const numberError = (label: string, min: number, max: number): string =>
  `${label} takes a number from ${count(min)} to ${count(max)}.`;
export const wholeNumbersError = (label: string): string => `${label} take whole numbers only.`;

export const VOLUME_HINT = "127 is full volume. Higher values play up to about twice as loud.";
export const PRIORITY_HINT = "Which sound plays when its player is full. The higher, the likelier.";
export const REMOTE_FILTER_HINT = "A low pass filter for the Wii Remote's speaker. 0 turns it off.";
export const FRONT_BYPASS_HINT = "Plays on the front speakers directly, past the surround processing.";
export const ACTOR_PLAYER_HINT =
  "Which of its four players (0 to 3) a character or object plays the sound on." +
  " Each player can be limited to a number of sounds at once, like one voice line per character.";
export const DECAY_RATIO_HINT = "The volume left after each unit of distance: 0.5 halves it.";
export const DOPPLER_HINT = "How much the pitch shifts as the sound moves. 32 is natural.";
export const userValueLabel = (index: number): string => `User value ${index + 1}`;
export const USER_VALUE_HINT =
  "A number for the game's own code. The sound library stores it with the sound and" +
  (" hands it to the game without using it. Each game decides what it means, often a " + "category or flags.");
export const GAME_SWITCHES =
  "Bits of the sound's record in the sound table that the game reads, like whether a sound" +
  " effect ducks the music. What each bit does is the game's.";

export const NO_TRACK = "Pick at least one track that plays.";
export const channelCountHint = (limit: number): string =>
  `The channels the game reserves for the stream, up to ${count(limit)}. 0 reserves all of them.`;
export const START_HINT = "Where the stream starts, in samples.";
export const STREAM_PITCH_HINT = "A multiplier of the speed: 2 plays an octave higher.";
export const MAIN_SEND_HINT = "How much goes to the main output. 127 sends all of it.";
export const effectSendLabel = (bus: string): string => `Effect send ${bus}`;
export const PAN_HINT = "0 is full left and 127 full right. 64 is the middle.";
export const SURROUND_HINT = "0 is the front and 127 the back.";
export const LOW_PASS_HINT = "The filter's cutoff. 64 leaves it open.";

/** Format a track's zero-based channels as "Channels 1 and 2". */
export function channelsTitle(channels: readonly number[]): string {
  const numbers = channels.map(channel => channel + 1);
  if (numbers.length === 1) {
    return `Channel ${numbers[0]}`;
  }

  return `Channels ${numbers.slice(0, -1).join(" ")} and ${numbers[numbers.length - 1]}`;
}
export const PREVIEW_TRACKS = "The player picks which tracks a preview plays.";

export const WAVE_PITCH_HINT =
  "How fast the wave plays as a share of its own speed. 2 is an octave higher and twice as" +
  (" fast. 0.5 is an octave lower and half as fast. The slider moves in semitones up " + "to an octave each way.");
export const WAVE_PAN_HINT = `Where the note is heard. ${PAN_HINT}`;
export const WAVE_SURROUND_HINT = `How far back the note is heard with surround sound. ${SURROUND_HINT}`;
export const ORIGINAL_KEY_HINT = "The note stores the key at which the wave plays at its own pitch.";
export const NOTE_VOLUME_HINT = "The volume the note stores on top of the sound's. 127 is full.";
export const ATTACK_HINT = "How fast the note rises to full volume: 127 at once. Lower values take longer.";
export const HOLD_HINT = "How long the note stays at full volume before it decays.";
export const DECAY_HINT = "How fast the note falls from full volume to the sustain: 127 at once.";
export const SUSTAIN_HINT = "The level the note holds while the sound plays: 127 is full volume.";
export const RELEASE_HINT = "How fast the note fades out once the game stops the sound: 127 at once.";
export const CHANNEL_PRIORITY_HINT =
  "Which notes keep playing when the console runs out of voices. The higher, the" + " likelier. 64 is the default.";
export const RELEASE_FIX_LABEL = "Keep priority while fading out";
export const RELEASE_FIX_HINT =
  "The note keeps its channel priority during its release instead of dropping to the" +
  " lowest. Other notes then don't cut it off.";
export const WAVE_SOUND_TITLE =
  "The volume is the sound's. The pitch and the pan are its note's in the wave sound data," + " like the envelope.";
export const ENVELOPE_TITLE =
  "How the note's volume goes over time, from 0 to 127 each. The times are the sound" + " library's.";
export const PLAYER_TITLE = "The player the game plays the sound on. It limits how many of its sounds play at once.";

/**
 * The error for a note whose entry can't be read, like "The note can't be
 * read: its entry is missing." Pass the host's reason when it gave one.
 */
export const noteUnreadable = (reason: string | null | undefined): string =>
  `The note can't be read: ${reason ?? "its entry is missing."}`;

/** Format a signed pitch shift, like "+2 semitones". */
export function semitoneText(steps: number): string {
  const size = Math.abs(steps);
  const shown = size.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return `${steps > 0 ? "+" : "−"}${shown} ${Math.abs(size - 1) < 0.005 ? "semitone" : "semitones"}`;
}

/**
 * Describe the pitch field's speed multiplier and pitch shift in cents.
 * Set pass to the formatted durations when known, such as "1.2 s". now is the
 * duration at the current pitch and before is the original duration.
 */
export function pitchHint(pitch: number, cents: number, pass: { now: string; before: string } | null): string {
  const speed = pitch.toLocaleString("en-US", { maximumFractionDigits: 5 });
  const shift = `${speed}× the wave's speed: ${count(Math.abs(cents))} cents ${cents > 0 ? "higher" : "lower"}.`;
  return pass ? `${shift} One pass through the wave takes ${pass.now} instead of ${pass.before}.` : shift;
}

// The envelope's readouts. end is when the wave ends, already formatted like
// "120 ms".

export const CUT_BY_END = "Cut by the wave's end";
export const cutBeforeHint = (end: string, part: string): string =>
  `The wave ends after ${end} before the ${part} starts. The ${part} isn't heard.`;
export const cutDuringHint = (end: string, part: string): string => `The wave ends after ${end} during the ${part}.`;
export const attackCutHint = (end: string, level: string): string =>
  "The wave ends after " + end + " when the attack has only reached " + level + ". The note never gets to full volume.";
export const sustainUnreachedHint = (end: string, sustain: string | null): string =>
  `The wave ends after ${end} before the note gets to its sustain${sustain ? ` of ${sustain}` : ""}.`;
export const releaseIfStoppedHint = (end: string): string =>
  "Heard only if the game stops the sound before its wave ends after " +
  end +
  ". Otherwise the sound stops with the wave.";

/** Label an envelope handle whose selected regions have different values. */
export const mixedTitle = (part: string): string => `${part}: mixed`;

export const LOOP_END_HINT = "In samples. An end before the last sample cuts the recording there.";
export const loopRangeError = (samples: number): string =>
  `The loop must start before it ends. Both are within ${count(samples)} ${noun(samples, "sample")}.`;
export const MARKER_ERROR = "Each marker starts at a whole number of samples.";
export const NO_REPLACING = "This version of Pysar can't replace audio.";
export const AUDIO_REPLACED = "Replaced the audio. Save the archive to keep it.";

/** Describe which recording settings changed when applied. */
export function recordingChanged(loop: boolean, markers: boolean): string {
  if (loop && markers) {
    return "Changed the loop and moved the markers.";
  }

  return loop ? "Changed the loop." : "Moved the markers.";
}

/**
 * The envelope graph's label for screen readers. end is when the wave ends, or
 * null when it loops.
 */
export const envelopeLabel = (attack: string, sustain: string, release: string, end: string | null): string =>
  "Envelope. Attack " +
  attack +
  ". Sustain " +
  sustain +
  ". Release " +
  release +
  "." +
  (end ? ` The wave ends after ${end}.` : "");

/** Label the wave's end on the envelope, like "Wave ends at 1.2 s". */
export const waveEnds = (time: string): string => `Wave ends at ${time}`;
export const NOT_STORED = "The file doesn't store this.";

/** Pan curve names indexed by their stored number. */
export const PAN_CURVES = [
  "Square root",
  "Square root, 0 dB",
  "Square root, 0 dB clamped",
  "Sine/cosine",
  "Sine/cosine, 0 dB",
  "Sine/cosine, 0 dB clamped",
  "Linear",
  "Linear, 0 dB",
  "Linear, 0 dB clamped",
];

/** Label an unrecognized menu value, like "Unknown (12)". */
export const unknownValue = (value: string): string => `Unknown (${value})`;

/** Describe how many other sounds play this recording. */
export const alsoPlaysIn = (others: number): string => `Also plays in ${plural(others, "other sound")}.`;
