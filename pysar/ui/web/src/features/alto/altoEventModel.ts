import type { AltoProperties, AltoProperty, AltoValue } from "../../../shared/altoEvents";
import { booleanRequired, SEED_RANGE } from "./altoWords";

export const noSubscribe = () => () => {};

export const noSnapshot = () => null;

// Poll interval in ms while the host finishes linking events to recordings.
export const PENDING_MS = 400;

interface LiveInputState {
  inputs: Record<string, string>;
  pending: Record<string, PendingLiveInput>;
}

export function initialEventInputs(properties: readonly AltoProperty[]): Record<string, string> {
  return Object.fromEntries(properties.map(property => [property.id, String(property.initial)]));
}

/**
 * A property edit on its way to a live preview.
 *
 * revision is null until the host answers. The host answers with the
 * first revision of the preview's state that includes the edit.
 */
export interface PendingLiveInput {
  value: AltoValue;
  revision: number | null;
}

/**
 * Return the text of a live preview's controls after a poll of the preview.
 *
 * actual and revision come from the poll. Each control takes the polled
 * value of its property. A control named in editing keeps its text,
 * because it holds the user's draft. A control with an edit in pending
 * keeps its text too.
 *
 * The result also holds the pending edits that the poll's revision
 * doesn't include yet.
 */
export function liveEventInputs(
  inputs: Record<string, string>,
  actual: AltoProperties,
  revision: number,
  editing: ReadonlySet<string>,
  pending: Record<string, PendingLiveInput>,
): LiveInputState {
  const next = { ...inputs };
  const waiting = { ...pending };
  for (const [id, value] of Object.entries(actual)) {
    if (!(id in inputs)) {
      continue;
    }

    const command = waiting[id];
    if (command?.revision !== null && command?.revision !== undefined && revision >= command.revision) {
      delete waiting[id];
    }
    if (!editing.has(id) && !(id in waiting)) {
      next[id] = String(value);
    }
  }
  return { inputs: next, pending: waiting };
}

/**
 * Return the pending edits after the host answered the request that sent
 * the edits in sent.
 *
 * Each sent edit gets the revision of the host's answer. Pass null for
 * revision when the request failed. The sent edits are then dropped.
 *
 * A property that was edited again since the request keeps its newer
 * edit, even when both edits have the same value.
 */
export function acknowledgeLiveInputs(
  pending: Record<string, PendingLiveInput>,
  sent: Record<string, PendingLiveInput>,
  revision: number | null,
) {
  const next = { ...pending };
  for (const [id, command] of Object.entries(sent)) {
    if (next[id] !== command) {
      continue;
    }

    if (revision === null) {
      delete next[id];
    } else {
      next[id] = { ...command, revision };
    }
  }
  return next;
}

/**
 * The kind of control that edits a property.
 *
 * A type that Pysar doesn't know is edited by the type of its initial value.
 * BeatUnits is one. A number then edits as a Float.
 */
export function inputKind(property: AltoProperty): "Bool" | "String" | "Int" | "Float" {
  if (property.kind === "Bool" || property.kind === "String" || property.kind === "Int" || property.kind === "Float") {
    return property.kind;
  }

  return typeof property.initial === "boolean" ? "Bool" : typeof property.initial === "string" ? "String" : "Float";
}

/**
 * Parse the controls' text and the seed into the values the host takes.
 *
 * Text that isn't a valid value of its property gives an error instead,
 * like "BeatTime needs a finite number." An empty number field gives an
 * error too. So does a seed outside 0 to 4294967295.
 */
export function eventInputs(
  properties: readonly AltoProperty[],
  inputs: Record<string, string>,
  seed: string,
):
  | {
      values: AltoProperties;
      seed: number;
      error: null;
    }
  | {
      values: null;
      seed: null;
      error: string;
    } {
  const values: AltoProperties = {};
  for (const property of properties) {
    const raw = inputs[property.id] ?? String(property.initial);
    const kind = inputKind(property);
    const label = property.name ?? property.id;
    if (kind === "Bool") {
      if (raw !== "true" && raw !== "false") {
        return {
          values: null,
          seed: null,
          error: booleanRequired(label),
        };
      }
      values[property.id] = raw === "true";
    } else if (kind === "String") {
      values[property.id] = raw;
    } else {
      const value = raw.trim() ? Number(raw) : NaN;
      if (!Number.isFinite(value) || (kind === "Int" && !Number.isSafeInteger(value))) {
        return {
          values: null,
          seed: null,
          error: `${label} needs ${kind === "Int" ? "a whole" : "a finite"} number.`,
        };
      }
      values[property.id] = value;
    }
  }
  const number = seed.trim() ? Number(seed) : NaN;
  if (!Number.isSafeInteger(number) || number < 0 || number > 0xffffffff) {
    return { values: null, seed: null, error: SEED_RANGE };
  }

  return { values, seed: number, error: null };
}
