import type { PastedSound, SequenceTracks } from "../../../shared/pasting";
import {
  BLOCK_ALIGNED_DESCRIPTION,
  BLOCK_ALIGNED_LOOP,
  LOOP_JOINS_QUIETLY,
  SEQUENCE_LOOP_FADE,
  SOURCE_DOES_NOT_LOOP,
  sequenceLoopRange,
  sourceLoopRange,
} from "./transferWords";

/**
 * Write a loop point in seconds as minutes and seconds, like "0:12.345".
 * From one hour on the hours come first, like "1:02:03.456".
 */
export function loopTime(seconds: number): string {
  const millis = Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 1000);
  const whole = Math.floor(millis / 1000);
  const minutes = Math.floor(whole / 60);
  const rest = `${String(whole % 60).padStart(2, "0")}.${String(millis % 1000).padStart(3, "0")}`;
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

/**
 * The loop text for a sequence about to become a stream, like "Loops from
 * 0:01.000 to 0:12.345, like the sequence" or "Doesn't loop".
 *
 * The stream's loop has the same length as the sequence's but starts a little
 * later. pysar_core's render_loops picks the point where notes from before the
 * loop have faded, so the loop joins without a click.
 */
export function sequenceLoopText(tracks: SequenceTracks): string {
  const { loop } = tracks;
  return loop ? sequenceLoopRange(loopTime(loop.start), loopTime(loop.end)) : "Doesn't loop";
}

export const SEQUENCE_LOOP_HINT = SEQUENCE_LOOP_FADE + LOOP_JOINS_QUIETLY;

/**
 * The loop text for a pasted stream or wave: start and end times joined by an
 * en dash, or "Doesn't loop".
 *
 * Null when the host didn't report a loop. That happens for a copy and for a
 * sound that wasn't pasted.
 */
export function newLoopText(sound: PastedSound): string | null {
  if (sound.newLoop === undefined || sound.newSoundId === null) {
    return null;
  }

  return sound.newLoop ? `Loops ${loopTime(sound.newLoop.start)} – ${loopTime(sound.newLoop.end)}` : "Doesn't loop";
}

// Seconds of tolerance when comparing loop points. Stream loops snap to sample
// positions.
const SAME_TIME = 0.01;

/**
 * Compares the loop of a stream made from a sequence with the sequence's loop.
 * The note goes in the result line and the detail in its tooltip.
 *
 * Null when the loops match or either loop is unknown. made is undefined when
 * the stream's loop is unknown and null when the stream doesn't loop.
 *
 * A same-length loop that starts later is expected. Stream loops start on a
 * block boundary, and pysar_core unrolls the loop to reach one.
 */
export function loopComparison(
  made: { start: number; end: number } | null | undefined,
  sequence: SequenceTracks | null,
): { note: string; detail: string } | null {
  if (made === undefined || !sequence) {
    return null;
  }

  const was = sequence.loop;
  if (!was && !made) {
    return null;
  }

  if (!was) {
    return { note: "the sequence doesn't loop", detail: SOURCE_DOES_NOT_LOOP };
  }

  const told = sourceLoopRange(loopTime(was.start), loopTime(was.end));
  if (!made) {
    return { note: told.replace("The", "the"), detail: told };
  }

  if (Math.abs(made.start - was.start) <= SAME_TIME && Math.abs(made.end - was.end) <= SAME_TIME) {
    return null;
  }

  if (Math.abs(made.end - made.start - (was.end - was.start)) <= SAME_TIME) {
    return {
      note: BLOCK_ALIGNED_LOOP,
      detail: BLOCK_ALIGNED_DESCRIPTION(told),
    };
  }
  return { note: told.replace("The", "the"), detail: told };
}
