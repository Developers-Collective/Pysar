import { keyOfNote } from "./eventEdits";
import { type EventStack, formatEventValue } from "./eventLanesModel";

/**
 * The value that a typed text stands for, or null when the text isn't one.
 *
 * Every kind takes decimal and hex numbers, like 80 or 0x50. Porta also takes
 * note names. Pan takes C, L12 or R5. Mute takes its names, like "no stop".
 * On and off stand for 1 and 0.
 */
export function parseInput(kind: string, text: string): number | null {
  const typed = text.trim().replace(/^−/, "-").replace(/^\+/, "");
  if (/^-?\d+$/.test(typed)) {
    return Number(typed);
  }

  if (/^0x[0-9a-f]+$/i.test(typed)) {
    return parseInt(typed.slice(2), 16);
  }

  if (kind === "porta") {
    return keyOfNote(typed.replace("♯", "#"));
  }

  if (kind === "pan" || kind === "init_pan") {
    const pan = /^([lrc])\s*(\d*)$/i.exec(typed);
    if (pan) {
      return pan[1]!.toLowerCase() === "c" ? 64 : 64 + (pan[1]!.toLowerCase() === "l" ? -1 : 1) * Number(pan[2] || 0);
    }
  }
  if (/^(on|off)$/i.test(typed)) {
    return /^on$/i.test(typed) ? 1 : 0;
  }

  const mute = ["off", "no stop", "release", "stop"].indexOf(typed.toLowerCase());
  if (kind === "mute" && mute >= 0) {
    return mute;
  }

  return null;
}

export function formatInput(kind: string, value: number): string {
  if (kind === "porta" || kind === "pan" || kind === "init_pan") {
    return formatEventValue(kind, value).replace("♯", "#");
  }

  return String(value);
}

/** How far in px from an event a click still hits the event. */
export const HIT_PX = 6;

export const stackKey = (stack: EventStack) => (stack.track === null ? "player" : String(stack.track));
