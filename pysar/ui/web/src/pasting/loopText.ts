import type { PastedSound, SequenceTracks } from "../../shared/pasting";

/** Like "0:12.345" or "1:02:03.456". */
export function loopTime(seconds: number): string {
  const millis = Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 1000);
  const whole = Math.floor(millis / 1000);
  const minutes = Math.floor(whole / 60);
  const rest = `${String(whole % 60).padStart(2, "0")}.${String(millis % 1000).padStart(3, "0")}`;
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/** Loop text for a sequence about to become a stream.

    The stream's loop has the same length as the sequence's but starts a little later.
    pysar_core's render_loops picks the point where notes from before the loop have faded,
    so the loop joins without a click. */
export function sequenceLoopText(tracks: SequenceTracks): string {
  const { loop } = tracks;
  return loop ? `Loops ${loopTime(loop.start)} – ${loopTime(loop.end)}, like the sequence` : "Doesn't loop";
}

export const SEQUENCE_LOOP_HINT = "The sequence's loop, starting a moment later where the notes from before it have faded, so it joins without a click";

/** Loop text for a pasted stream or wave. Null when the host didn't report one (a copy, or
    not pasted). */
export function newLoopText(sound: PastedSound): string | null {
  if (sound.newLoop === undefined || sound.newSoundId === null) return null;
  return sound.newLoop ? `Loops ${loopTime(sound.newLoop.start)} – ${loopTime(sound.newLoop.end)}` : "Doesn't loop";
}

// Seconds of tolerance when comparing loop points. Stream loops snap to sample positions.
const SAME_TIME = 0.01;

/** Compares a pasted stream's loop with its sequence's, for the result line and its tooltip.

    Null when they match or either is unknown. A same-length loop that starts later is
    expected. Stream loops start on a block boundary, and pysar_core unrolls the loop to
    reach one. */
export function loopComparison(made: { start: number; end: number } | null | undefined, sequence: SequenceTracks | null): { note: string; detail: string } | null {
  if (made === undefined || !sequence) return null;
  const was = sequence.loop;
  if (!was && !made) return null;
  if (!was) return { note: "the sequence doesn't loop", detail: "The sequence it was made from doesn't loop" };
  const told = `The sequence loops ${loopTime(was.start)} – ${loopTime(was.end)}`;
  if (!made) return { note: told.replace("The", "the"), detail: told };
  if (Math.abs(made.start - was.start) <= SAME_TIME && Math.abs(made.end - was.end) <= SAME_TIME) return null;
  if (Math.abs((made.end - made.start) - (was.end - was.start)) <= SAME_TIME) {
    return { note: "loop aligned to a stream block",
      detail: `${told}. A stream starts its loop where one of its blocks does, so it plays a little further into the loop first, and sounds the same` };
  }
  return { note: told.replace("The", "the"), detail: told };
}
