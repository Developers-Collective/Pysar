import type { AltoProperties, AltoProperty, AltoValue } from "../../shared/altoEvents";

export function initialEventInputs(properties: readonly AltoProperty[]): Record<string, string> {
  return Object.fromEntries(properties.map(property => [property.id, String(property.initial)]));
}

/** A sent edit. revision is the runtime revision the host acknowledged it at, null until then. */
export interface PendingLiveInput { value: AltoValue; revision: number | null }
/** Copies runtime values into idle controls. Local drafts and edits the runtime hasn't reached
    yet stay put. */
export function liveEventInputs(inputs: Record<string, string>, actual: AltoProperties,
  revision: number, editing: ReadonlySet<string>, pending: Record<string, PendingLiveInput>):
  { inputs: Record<string, string>; pending: Record<string, PendingLiveInput> } {
  const next = { ...inputs }, waiting = { ...pending };
  for (const [id, value] of Object.entries(actual)) {
    if (!(id in inputs)) continue;
    const command = waiting[id];
    if (command?.revision !== null && command?.revision !== undefined && revision >= command.revision) delete waiting[id];
    if (!editing.has(id) && !(id in waiting)) next[id] = String(value);
  }
  return { inputs: next, pending: waiting };
}

/** Records the reply's revision on the sent edits, or drops them for null. An older reply can't
    acknowledge or drop a newer edit, even with equal values. */
export function acknowledgeLiveInputs(pending: Record<string, PendingLiveInput>, sent: Record<string, PendingLiveInput>, revision: number | null) {
  const next = { ...pending };
  for (const [id, command] of Object.entries(sent)) {
    if (next[id] !== command) continue;
    if (revision === null) delete next[id];
    else next[id] = { ...command, revision };
  }
  return next;
}

/** How a property is edited. A type Pysar doesn't interpret, like BeatUnits, is edited like its initial value. */
export function inputKind(property: AltoProperty): "Bool" | "String" | "Int" | "Float" {
  if (property.kind === "Bool" || property.kind === "String" || property.kind === "Int" || property.kind === "Float") return property.kind;
  return typeof property.initial === "boolean" ? "Bool" : typeof property.initial === "string" ? "String" : "Float";
}

/** Parses the inputs and seed for the host. Incomplete numeric edits give an error, not a value. */
export function eventInputs(properties: readonly AltoProperty[], inputs: Record<string, string>, seed: string):
  { values: AltoProperties; seed: number; error: null } | { values: null; seed: null; error: string } {
  const values: AltoProperties = {};
  for (const property of properties) {
    const raw = inputs[property.id] ?? String(property.initial);
    const kind = inputKind(property);
    const label = property.name ?? property.id;
    if (kind === "Bool") {
      if (raw !== "true" && raw !== "false") return { values: null, seed: null, error: `${label} must be true or false.` };
      values[property.id] = raw === "true";
    } else if (kind === "String") values[property.id] = raw;
    else {
      const value = raw.trim() ? Number(raw) : NaN;
      if (!Number.isFinite(value) || (kind === "Int" && !Number.isSafeInteger(value)))
        return { values: null, seed: null, error: `${label} needs ${kind === "Int" ? "a whole" : "a finite"} number.` };
      values[property.id] = value;
    }
  }
  const number = seed.trim() ? Number(seed) : NaN;
  if (!Number.isSafeInteger(number) || number < 0 || number > 0xffffffff)
    return { values: null, seed: null, error: "Seed must be a whole number from 0 to 4294967295." };
  return { values, seed: number, error: null };
}
