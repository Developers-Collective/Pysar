// Pure helpers for list-and-detail views: row filtering, numeric/byte input
// parsing and DS hardware channel masks.

import type { GroupFileKind, GroupLoadKind } from "../../../shared/groups";
import { count } from "../../core/wording/words";
import {
  byteLimit,
  byteSizeRequired,
  countLimit,
  PSG_CHANNEL_DESCRIPTION,
  wholeBytesRequired,
  wholeNumberRequired,
} from "./listWords";

export const CHANNELS = 16;
export const ALL_CHANNELS = 0xffff;

// DS channels 8-13 also play PSG square waves. Channels 14-15 also play noise.
export const PSG_CHANNELS = 0x3f00;
export const NOISE_CHANNELS = 0xc000;

/**
 * List the DS hardware channels allowed by a player's bitmask.
 *
 * The DS treats a stored mask of 0 as unrestricted, returning all 16 channels.
 */
export function maskChannels(mask: number): number[] {
  const allowed = mask & ALL_CHANNELS || ALL_CHANNELS;
  const channels: number[] = [];
  for (let channel = 0; channel < CHANNELS; channel++) {
    if (allowed & (1 << channel)) {
      channels.push(channel);
    }
  }

  return channels;
}

/**
 * Flip one channel in a DS player mask, or return null when invalid.
 *
 * Clearing the last active channel returns null because the DS would interpret
 * a zero mask as unrestricted ("Any") rather than "none".
 */
export function toggleChannel(mask: number, channel: number): number | null {
  if (!Number.isInteger(channel) || channel < 0 || channel >= CHANNELS) {
    return null;
  }

  const allowed = mask & ALL_CHANNELS || ALL_CHANNELS;
  const next = allowed ^ (1 << channel);

  return next === 0 ? null : next;
}

/** Format channel indices as ranges with en dashes between endpoints. */
export function channelRanges(channels: readonly number[]): string {
  const sorted = [...new Set(channels)].sort((one, other) => one - other);
  const ranges: string[] = [];

  for (let at = 0; at < sorted.length; ) {
    let end = at;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end]! + 1) {
      end++;
    }

    ranges.push(end > at ? `${sorted[at]}\u2013${sorted[end]}` : String(sorted[at]));
    at = end + 1;
  }

  return ranges.join(", ");
}

/** Summarize a DS channel mask, like "Any", "All 16" or "2 of 16: 0, 3". */
export function describeMask(mask: number): string {
  if ((mask & ALL_CHANNELS) === 0) {
    return "Any";
  }

  const channels = maskChannels(mask);

  return channels.length === CHANNELS ? "All 16" : `${channels.length} of 16: ${channelRanges(channels)}`;
}

/** Describe what hardware sources a DS channel supports beyond PCM samples. */
export function channelHardware(channel: number): string {
  if (PSG_CHANNELS & (1 << channel)) {
    return PSG_CHANNEL_DESCRIPTION;
  }

  if (NOISE_CHANNELS & (1 << channel)) {
    return "Samples and the noise";
  }

  return "Samples";
}

export type Parsed = { value: number } | { error: string };

/** Read decimal ("12") or hex ("0x0C") digits, or return NaN. */
function wholeNumber(digits: string): number {
  if (/^0x[0-9a-f]+$/i.test(digits)) {
    return Number.parseInt(digits.slice(2), 16);
  }

  if (/^\d+$/.test(digits)) {
    return Number(digits);
  }

  return Number.NaN;
}

/** Parse a whole number up to max in decimal ("12") or hex ("0x0C"). */
export function parseCount(text: string, max: number, label = "It"): Parsed {
  const value = wholeNumber(text.trim().replace(/[,_\s]/g, ""));
  if (!Number.isSafeInteger(value)) {
    return { error: wholeNumberRequired(label) };
  }

  if (value > max) {
    return { error: countLimit(label, count(max)) };
  }

  return { value };
}

const UNITS: Record<string, number> = {
  b: 1,
  byte: 1,
  bytes: 1,
  k: 1024,
  kb: 1024,
  kib: 1024,
  m: 1024 ** 2,
  mb: 1024 ** 2,
  mib: 1024 ** 2,
};

/** Parse a byte count up to max, like "20000", "0x4E20" or "19.5 KB". */
export function parseBytes(text: string, max: number, label = "The size"): Parsed {
  const match = /^\s*([\d.,_\s]+|0x[0-9a-f]+)\s*([a-z]*)\s*$/i.exec(text);
  if (!match) {
    return { error: byteSizeRequired(label) };
  }

  const unit = UNITS[(match[2] ?? "").toLowerCase() || "b"];
  if (unit === undefined) {
    return { error: byteSizeRequired(label) };
  }

  const digits = match[1]!.replace(/[,_\s]/g, "");
  const number = /^0x/i.test(digits) ? Number.parseInt(digits.slice(2), 16) : Number(digits);
  if (!Number.isFinite(number) || digits === "" || digits === ".") {
    return { error: byteSizeRequired(label) };
  }

  if (unit === 1 && !Number.isInteger(number)) {
    return { error: wholeBytesRequired(label) };
  }

  const value = Math.round(number * unit);
  if (value > max) {
    return { error: byteLimit(label, count(max)) };
  }

  return { value };
}

/** A list row's ID and name, like { index: 3, label: "GRP_FIELD" }. */
export interface ItemRow {
  index: number;
  label: string;
}

/** Filter rows by substring on label or exact numeric ID ("#12" or "12"). */
export function filterRows<T extends ItemRow>(rows: readonly T[], text: string): T[] {
  const words = text.trim().toLowerCase();
  if (!words) {
    return [...rows];
  }

  const number = /^#?\d+$/.test(words) ? Number(words.replace("#", "")) : null;

  return rows.filter(row => row.label.toLowerCase().includes(words) || row.index === number);
}

/** Keep picked while still in rows, or fall back to the first row's index. */
export function shownIndex(picked: number | null, rows: readonly { index: number }[]): number | null {
  if (picked !== null && rows.some(row => row.index === picked)) {
    return picked;
  }

  return rows[0]?.index ?? null;
}

/** Return "and 12 more" for the rows a shortened list leaves out, or "". */
export function moreThan(total: number, shown: number): string {
  return total > shown ? `and ${count(total - shown)} more` : "";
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

/** Return a group load target's label. DS sets read "Sequence archive". */
export function loadKind(kind: GroupLoadKind, platform: string): string {
  return kind === "soundSet" && platform === "DS" ? "Sequence archive" : (LOAD_KINDS[kind] ?? kind);
}
