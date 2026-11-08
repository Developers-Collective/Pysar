import type { SoundFilters, SoundStateName } from "../../shared/archives";
import { STATE_LABELS, tokenAt, type FilterKey, type KindValue, type SearchChip, type SuggestContext, type Token } from "../sounds/soundSearch";
import { archiveCache } from "./archiveCaches";

// Labels and hints for the archive search's suggestions and chips (ArchiveSearch.tsx), and the
// chip names cached from the host

export const KEY_LABELS: Record<FilterKey, string> = { is: "State", type: "Type", player: "Player", bank: "Bank", group: "Group", id: "Sound ID" };
export const KEY_TITLES: Record<FilterKey, string> = { is: "States", type: "Types", player: "Players", bank: "Banks", group: "Groups", id: "Sound IDs" };
export const KIND_LABELS: Record<KindValue, string> = { seq: "Sequences", wave: "Waves", stream: "Streams" };
export const KIND_CODES: Record<KindValue, string> = { seq: "SEQ", wave: "WAVE", stream: "STRM" };
export type Named = "player" | "bank" | "group";
export const NOUNS: Record<Named, [string, string]> = { player: ["player", "players"], bank: ["bank", "banks"], group: ["group", "groups"] };
export const isNamed = (key: FilterKey | null): key is Named => key === "player" || key === "bank" || key === "group";

// Chip names per archive, fetched on first focus and kept until the edit revision changes
export interface Known { revision: number; filters?: SoundFilters; asked: Promise<void> }
export const known = archiveCache<Known>();
export function namesOf(id: string, revision: number): Known {
  const kept = known.get(id);
  if (kept?.revision === revision) return kept;
  const entry: Known = { revision, asked: Promise.resolve() };
  entry.asked = window.desktop.getSoundFilters(id).then(found => { entry.filters = found; }, () => { if (known.get(id) === entry) known.delete(id); });
  known.set(id, entry);
  return entry;
}

/** The token at the caret, cut off at the caret. Suggestions match only the part before it. */
export function typedAt(text: string, caret: number): Token {
  const word = tokenAt(text, caret);
  if (!word.key) {
    const raw = word.raw.slice(0, Math.max(0, caret - word.start));
    return { ...word, raw, value: raw };
  }
  const head = word.start + word.key.length + 1 + (word.raw[word.key.length + 1] === '"' ? 1 : 0);
  return { ...word, value: word.value.slice(0, Math.max(0, caret - head)) };
}

export function filterWords(keys: FilterKey[]): string {
  const words = keys.map(key => key === "is" ? "state" : key === "id" ? "ID" : key);
  return words.length > 3 ? `${words.slice(0, 3).join(", ")}…` : words.join(", ");
}

export function chipLabel(chip: SearchChip): string {
  if (chip.key === "id") return chip.value.endsWith("-") ? `${chip.value.slice(0, -1)}+` : chip.value.replace("-", "–");
  return chip.value;
}

export function chipHint(chip: SearchChip): string {
  if (chip.key === "is") return `Only the sounds that are ${STATE_LABELS[chip.value as SoundStateName].toLowerCase()} (or of the other states picked)`;
  if (chip.key === "type") return `Only the ${KIND_LABELS[chip.value as KindValue].toLowerCase()} (or the other types picked)`;
  if (chip.key === "id") return chip.value.includes("-") ? `Only the sounds of the IDs ${chipLabel(chip)}` : `Only the sound of the ID ${chip.value}`;
  const [one, many] = NOUNS[chip.key as Named];
  return `Only the sounds of the ${one} ${chip.value} (or of the other ${many} picked)`;
}

/** The detail text for a filter key's suggestion, like counts per state */
export function keyDetail(key: FilterKey, context: SuggestContext): string {
  if (key === "is") {
    const counts = context.states?.counts;
    if (!counts) return "loops, holds, edited, missing, empty";
    const some = (["loops", "holds", "edited", "missing", "empty"] as SoundStateName[]).filter(state => counts[state] > 0);
    return some.length ? some.map(state => `${state} ${counts[state].toLocaleString("en-US")}`).join(" · ") : "none known yet";
  }
  if (key === "type") return (["seq", "wave", "stream"] as KindValue[]).filter(kind => context.kinds[kind] > 0)
    .map(kind => `${kind} ${context.kinds[kind].toLocaleString("en-US")}`).join(" · ");
  if (key === "id") return context.sounds ? `0–${(context.sounds - 1).toLocaleString("en-US")}` : "";
  const count = context.filters?.[`${key as Named}s`].length ?? context.counts[key as Named];
  return `${count.toLocaleString("en-US")} ${NOUNS[key as Named][count === 1 ? 0 : 1]}`;
}
