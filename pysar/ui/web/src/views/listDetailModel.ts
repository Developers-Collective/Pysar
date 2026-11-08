// Pure helpers for the Groups and Players views: list filtering, typed settings and DS channel
// masks.
import type { GroupFileKind, GroupLoadKind } from "../../shared/groups";

/** DS hardware channel count, and the mask of all of them */
export const CHANNELS = 16;
export const ALL_CHANNELS = 0xffff;
/** Channels 8-13 can also play PSG square waves. Channels 14-15 can also play noise. */
export const PSG_CHANNELS = 0x3f00;
export const NOISE_CHANNELS = 0xc000;

/** Channels a player's sequences may use. The DS reads a mask of 0 as any channel. */
export function maskChannels(mask: number): number[] {
  const allowed = mask & ALL_CHANNELS || ALL_CHANNELS;
  return Array.from({ length: CHANNELS }, (_, channel) => channel).filter(channel => allowed & (1 << channel));
}

/** Toggles one channel. Turning one off from "any" (0) keeps the other 15. Returns null instead
    of an empty mask because the DS would read 0 as any again. */
export function toggleChannel(mask: number, channel: number): number | null {
  if (!Number.isInteger(channel) || channel < 0 || channel >= CHANNELS) return null;
  const allowed = mask & ALL_CHANNELS || ALL_CHANNELS;
  const next = allowed ^ (1 << channel);
  return next === 0 ? null : next;
}

/** Channels as ranges, like "0–3, 8, 14–15" */
export function channelRanges(channels: readonly number[]): string {
  const sorted = [...new Set(channels)].sort((one, other) => one - other);
  const ranges: string[] = [];
  for (let at = 0; at < sorted.length;) {
    let end = at;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end]! + 1) end++;
    ranges.push(end > at ? `${sorted[at]}–${sorted[end]}` : String(sorted[at]));
    at = end + 1;
  }
  return ranges.join(", ");
}

/** Mask summary for the list: "Any" for 0, "All 16", or "N of 16: ranges" */
export function describeMask(mask: number): string {
  if ((mask & ALL_CHANNELS) === 0) return "Any";
  const channels = maskChannels(mask);
  return channels.length === CHANNELS ? "All 16" : `${channels.length} of 16: ${channelRanges(channels)}`;
}

/** What a channel can play besides samples */
export function channelHardware(channel: number): string {
  if (PSG_CHANNELS & (1 << channel)) return "Samples and the PSG's square waves";
  if (NOISE_CHANNELS & (1 << channel)) return "Samples and the noise";
  return "Samples";
}

export type Parsed = { value: number } | { error: string };

/** Parses a whole number from 0 to max, decimal or hex (12 or 0x0C) */
export function parseCount(text: string, max: number, label = "It"): Parsed {
  const trimmed = text.trim().replace(/[,_\s]/g, "");
  const value = /^0x[0-9a-f]+$/i.test(trimmed) ? Number.parseInt(trimmed.slice(2), 16) : /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
  if (!Number.isSafeInteger(value)) return { error: `${label}: enter a whole number.` };
  if (value > max) return { error: `${label}: enter ${max.toLocaleString("en-US")} or less.` };
  return { value };
}

const UNITS: Record<string, number> = { b: 1, byte: 1, bytes: 1, k: 1024, kb: 1024, kib: 1024, m: 1024 ** 2, mb: 1024 ** 2, mib: 1024 ** 2 };

/** Parses a byte size up to max: 20000, 0x4E20, 19.5 KB or 1 MB (units of 1024) */
export function parseBytes(text: string, max: number, label = "The size"): Parsed {
  const match = /^\s*([\d.,_\s]+|0x[0-9a-f]+)\s*([a-z]*)\s*$/i.exec(text);
  const unit = match ? UNITS[(match[2] ?? "").toLowerCase() || "b"] : undefined;
  if (!match || unit === undefined) return { error: `${label}: enter a size, such as 20000 or 19.5 KB.` };
  const digits = match[1]!.replace(/[,_\s]/g, "");
  const number = /^0x/i.test(digits) ? Number.parseInt(digits.slice(2), 16) : Number(digits);
  if (!Number.isFinite(number) || digits === "" || digits === ".") return { error: `${label}: enter a size, such as 20000 or 19.5 KB.` };
  const value = Math.round(number * unit);
  if (unit === 1 && !Number.isInteger(number)) return { error: `${label}: enter a whole number of bytes.` };
  if (value > max) return { error: `${label}: enter ${max.toLocaleString("en-US")} bytes or less.` };
  return { value };
}

/** Rows whose name contains the filter text, or whose ID is the filter's number */
export function filterRows<T extends { index: number; label: string }>(rows: readonly T[], text: string): T[] {
  const words = text.trim().toLowerCase();
  if (!words) return [...rows];
  const number = /^#?\d+$/.test(words) ? Number(words.replace("#", "")) : null;
  return rows.filter(row => row.label.toLowerCase().includes(words) || row.index === number);
}

/** The picked index while it's still listed, else the first row's */
export function shownIndex(picked: number | null, rows: readonly { index: number }[]): number | null {
  if (picked !== null && rows.some(row => row.index === picked)) return picked;
  return rows[0]?.index ?? null;
}

/** "and 401 more" for the rows of count not shown, or "" */
export function moreThan(count: number, shown: number): string {
  return count > shown ? `and ${(count - shown).toLocaleString("en-US")} more` : "";
}

export const FILE_KINDS: Record<GroupFileKind, string> = {
  sequence: "Sequence",
  sequenceArchive: "Sequence archive",
  bank: "Bank",
  waveArchive: "Wave archive",
  waveSoundData: "Wave sound data",
  streamPrefetch: "Stream prefetch",
  stream: "Stream",
  group: "Group",
  waves: "Wave data",
  other: "Other data",
};

export const LOAD_KINDS: Record<GroupLoadKind, string> = {
  sequence: "Sequence",
  waveSound: "Wave sound",
  stream: "Stream",
  soundSet: "Set",
  bank: "Bank",
  waveArchive: "Wave archive",
  none: "Nothing",
};

/** Display name of a load kind. The DS calls a set a sequence archive. */
export function loadKind(kind: GroupLoadKind, platform: string): string {
  return kind === "soundSet" && platform === "DS" ? "Sequence archive" : LOAD_KINDS[kind] ?? kind;
}
