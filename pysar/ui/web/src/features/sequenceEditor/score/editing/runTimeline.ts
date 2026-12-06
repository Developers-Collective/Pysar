import { type Code } from "./mmlLines";
import type { Piece, SourceChange, Timeline } from "./scoreEditTypes";

/**
 * Whether a note waits a known number of ticks: a plain length above 0,
 * without _if, _r or _v.
 */
export const certain = (code: Code) =>
  !code.conditional && !code.value && code.length !== null && code.length !== undefined && code.length > 0;

/** The ticks that a command waits with the given notewait state, or null. */
export function advance(code: Code, state: boolean | null): number | null {
  if (code.kind === "wait") {
    return code.ticks!;
  }

  if (code.kind !== "note" || state === false) {
    return 0;
  }

  return state === true && certain(code) ? code.length! : null;
}

/**
 * Where each piece starts and the notewait state there. entry is the notewait
 * state when the run starts, or null when it's unknown.
 */
export function timelineOf(pieces: readonly Piece[], entry: boolean | null): Timeline {
  const at: (number | null)[] = [];
  const state: (boolean | null)[] = [];
  let now: number | null = 0;
  let waits = entry;
  for (const piece of pieces) {
    at.push(now);
    state.push(waits);
    if (piece.removed) {
      continue;
    }

    if (piece.code.kind === "switch") {
      waits = piece.code.on!;
    }
    const ticks = advance(piece.code, waits);
    now = now === null || ticks === null ? null : now + ticks;
  }
  return { at, state, end: now, last: waits };
}

export const sameTimeline = (a: Timeline, b: Timeline) => a.end === b.end && a.at.every((at, i) => at === b.at[i]);

/**
 * Sort changes and merge the ones that overlap. Two inserts at the same spot
 * merge too.
 *
 * Touching changes stay separate. Merging them would shift neighbouring lines
 * in CodeMirror's mapping.
 */
export function normalize(
  changes: {
    from: number;
    to: number;
    insert: string;
  }[],
  text: string,
) {
  const sorted = [...changes].sort((a, b) => a.from - b.from || a.to - b.to);
  const out: SourceChange[] = [];
  for (const change of sorted) {
    const last = out.at(-1);
    if (
      last &&
      (change.from < last.to || (change.from === last.from && change.to === last.from && last.to === last.from))
    ) {
      last.insert += text.slice(last.to, Math.max(last.to, change.from)) + change.insert;
      last.to = Math.max(last.to, change.to);
    } else {
      out.push({ ...change });
    }
  }
  return out;
}

/** Applies sorted, non-overlapping changes to a text. */
export function applyChanges(text: string, changes: readonly SourceChange[]): string {
  let out = "";
  let at = 0;
  for (const change of changes) {
    out += text.slice(at, change.from) + change.insert;
    at = change.to;
  }
  return out + text.slice(at);
}
