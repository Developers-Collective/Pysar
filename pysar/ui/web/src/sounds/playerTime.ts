/** m:ss.hh, or h:mm:ss from an hour on. Hundredths keep sub-second effects readable. */
export function formatPlaybackTime(seconds: number): string {
  const hundredths = Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 100);
  const whole = Math.floor(hundredths / 100);
  const minutes = Math.floor(whole / 60);
  const remainder = String(whole % 60).padStart(2, "0");
  if (minutes >= 60) return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${remainder}`;
  const fraction = String(hundredths % 100).padStart(2, "0");
  return `${minutes}:${remainder}.${fraction}`;
}

/** Position and progress (percent) for the seek bar. progress is null while the duration is unknown. */
export function playbackTimeline(duration: number | null, position: number) {
  const elapsed = Math.max(0, Number.isFinite(position) ? position : 0);
  const total = duration !== null && Number.isFinite(duration) && duration >= 0 ? duration : null;
  return {
    duration: total,
    position: total === null ? elapsed : Math.min(elapsed, total),
    progress: total === null ? null : total > 0 ? Math.min(elapsed / total, 1) * 100 : 0,
  };
}

/** The new position for a seek key, or null for other keys. The slider uses step="any" for
    precise pointer seeks, so keys need explicit steps. */
export function keyboardSeek(key: string, position: number, maximum: number, shift = false): number | null {
  const increment = (maximum < 10 ? 0.1 : 1) * (shift ? 10 : 1);
  let value: number;
  switch (key) {
    case "Home": value = 0; break;
    case "End": value = maximum; break;
    case "ArrowLeft": case "ArrowDown": value = position - increment; break;
    case "ArrowRight": case "ArrowUp": value = position + increment; break;
    case "PageDown": value = position - maximum / 10; break;
    case "PageUp": value = position + maximum / 10; break;
    default: return null;
  }
  return Math.max(0, Math.min(maximum, value));
}
