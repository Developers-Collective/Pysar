// Playback times as every player of the page shows them, and how far a key
// moves a seek slider. No React here: models and their tests import it.

/** What a seek bar shows for a sound, in seconds. */
export interface PlaybackTimeline {
  /** The sound's length, or null while the length is unknown. */
  duration: number | null;

  /** The position, never past duration. */
  position: number;

  /** The played part of duration in percent, or null while it's unknown. */
  progress: number | null;
}

/**
 * Format seconds as m:ss.hh, like "1:05.25". From an hour on the format is
 * h:mm:ss, like "1:02:03". Hundredths keep sub-second effects readable.
 */
export function formatPlaybackTime(seconds: number): string {
  const finite = Number.isFinite(seconds) ? seconds : 0;
  const hundredths = Math.round(Math.max(0, finite) * 100);
  const whole = Math.floor(hundredths / 100);
  const minutes = Math.floor(whole / 60);
  const remainder = String(whole % 60).padStart(2, "0");
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const pastHour = String(minutes % 60).padStart(2, "0");
    return `${hours}:${pastHour}:${remainder}`;
  }

  const fraction = String(hundredths % 100).padStart(2, "0");
  return `${minutes}:${remainder}.${fraction}`;
}

/**
 * Return what a seek bar shows for a length and a position in seconds.
 *
 * A position below 0 or not finite counts as 0. A length below 0 or not
 * finite counts as unknown, like null.
 */
export function playbackTimeline(duration: number | null, position: number): PlaybackTimeline {
  const elapsed = Math.max(0, Number.isFinite(position) ? position : 0);
  if (duration === null || !Number.isFinite(duration) || duration < 0) {
    return { duration: null, position: elapsed, progress: null };
  }

  const progress = duration > 0 ? Math.min(elapsed / duration, 1) * 100 : 0;
  return { duration, position: Math.min(elapsed, duration), progress };
}

/**
 * Return the position in seconds that a seek key moves to, or null for keys
 * that don't seek. A slider with step="any" seeks precisely by pointer but
 * needs these explicit steps for keys.
 *
 * The arrow keys step 0.1 s in a sound shorter than 10 s and 1 s otherwise.
 * Pass shift for steps ten times larger. Page Up and Page Down move a tenth
 * of maximum. Home and End go to either end.
 */
export function keyboardSeek(key: string, position: number, maximum: number, shift = false): number | null {
  const increment = (maximum < 10 ? 0.1 : 1) * (shift ? 10 : 1);
  let value: number;
  switch (key) {
    case "Home":
      value = 0;
      break;
    case "End":
      value = maximum;
      break;
    case "ArrowLeft":
    case "ArrowDown":
      value = position - increment;
      break;
    case "ArrowRight":
    case "ArrowUp":
      value = position + increment;
      break;
    case "PageDown":
      value = position - maximum / 10;
      break;
    case "PageUp":
      value = position + maximum / 10;
      break;
    default:
      return null;
  }

  return Math.max(0, Math.min(maximum, value));
}
